// Supabase Edge Function : lit la photo du planning de travail et renvoie les plages travaillées.
// Réservée à la personne connectée (Mimi). Laissez « Verify JWT » activé.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

// Autorise l'appel depuis le site (y compris les en-têtes ajoutés par les versions récentes de supabase-js).
let cors: Record<string, string> = {};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
      req.headers.get("access-control-request-headers") ?? "authorization, x-client-info, apikey, content-type",
    "Access-Control-Max-Age": "86400",
  };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    return await handle(req);
  } catch (e) {
    console.log("erreur inattendue :", String(e));
    return json({ error: "erreur interne" }, 500);
  }
});

async function handle(req: Request): Promise<Response> {

  // Seule une personne réellement connectée peut utiliser (et facturer) cette fonction.
  const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: { user }, error: authErr } = await supa.auth.getUser();
  if (!user) { console.log("non connecté :", authErr?.message); return json({ error: "non connecté" }, 401); }
  if (!Deno.env.get("ANTHROPIC_API_KEY")) { console.log("secret ANTHROPIC_API_KEY absent"); return json({ error: "clé API absente" }, 500); }

  const { image, weekStart } = await req.json();
  if (typeof image !== "string" || image.length > 6_000_000 || !/^\d{4}-\d{2}-\d{2}$/.test(String(weekStart))) {
    return json({ error: "requête invalide" }, 400);
  }
  const d0 = new Date(weekStart + "T12:00:00Z");
  const days: string[] = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(d0); d.setUTCDate(d0.getUTCDate() + i); return d.toISOString().slice(0, 10);
  });

  const prompt =
    `Cette photo montre le planning de travail d'une personne pour la semaine du ${days[0]} (lundi) au ${days[6]} (dimanche). ` +
    `Relève, pour chaque jour travaillé, les plages horaires de travail (début et fin). Un jour de repos ou de congé n'a aucune plage. ` +
    `Réponds uniquement avec du JSON, sans texte autour : {"shifts":[{"date":"AAAA-MM-JJ","start":"HH:MM","end":"HH:MM"}],"notes":""}. ` +
    `Les dates possibles sont : ${days.join(", ")}. Ne devine rien : si un jour est illisible ou ambigu, ne l'invente pas et explique-le brièvement dans notes.`;

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: Deno.env.get("ANTHROPIC_MODEL") ?? "claude-sonnet-5-5",
      max_tokens: 1000,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
          { type: "text", text: prompt },
        ],
      }],
    }),
  });
  if (!r.ok) {
    const detail = (await r.text()).slice(0, 300);
    console.log("Anthropic a refusé :", r.status, detail);
    return json({ error: `service de lecture : erreur ${r.status}` }, 502);
  }

  const out = await r.json();
  const text = (out.content ?? []).map((b: any) => b.text ?? "").join("");
  let parsed: any;
  try { parsed = JSON.parse(text.replace(/```json|```/g, "").trim()); }
  catch { console.log("réponse non JSON :", text.slice(0, 300)); return json({ error: "réponse illisible" }, 502); }

  const ok = (t: unknown) => typeof t === "string" && /^\d{2}:\d{2}$/.test(t);
  const shifts: { date: string; start: string; end: string }[] = [];
  for (const s of parsed.shifts ?? []) {
    if (!days.includes(s?.date) || !ok(s.start) || !ok(s.end) || s.start === s.end) continue;
    if (s.start < s.end) shifts.push({ date: s.date, start: s.start, end: s.end });
    else { // poste de nuit : jusqu'à minuit, puis le lendemain jusqu'à l'heure de fin
      shifts.push({ date: s.date, start: s.start, end: "23:59" });
      const next = days[days.indexOf(s.date) + 1];
      if (next) shifts.push({ date: next, start: "00:00", end: s.end });
    }
  }
  return json({ shifts, notes: String(parsed.notes ?? "").slice(0, 300), days });
}
