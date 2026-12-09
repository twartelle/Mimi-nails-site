// Supabase Edge Function : lit la photo du planning de travail et renvoie les plages travaillées.
// Réservée au compte de la gérante : la fonction vérifie elle-même la connexion et le droit d'accès.
// Adresse en ligne : « swift-task » (nom technique donné par Supabase).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

// Autorise l'appel depuis le site (y compris les en-têtes ajoutés par les versions récentes de supabase-js).
let cors: Record<string, string> = {};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  cors = {
    "Access-Control-Allow-Origin": "https://chezmiminails.com",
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

const isDate = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isTime = (t: unknown) => typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const weekOf = (start: string) => {
  const d0 = new Date(start + "T12:00:00Z");
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(d0); d.setUTCDate(d0.getUTCDate() + i); return d.toISOString().slice(0, 10);
  });
};

const PROMPT = (weekStart: string) => `Tu lis la photo d'un ticket de planning de travail (France). Sois extrêmement précis : chaque chiffre compte.

Format habituel du ticket :
- En haut : le nom, puis « Du JJ/MM/AAAA au JJ/MM/AAAA » (la semaine couverte).
- Puis une ligne par jour, commençant par l'initiale du jour et le numéro du jour : L (lundi), M (mardi), M (mercredi), J (jeudi), V (vendredi), S (samedi), D (dimanche). Le premier « M » est mardi, le second mercredi.
- Sur chaque ligne, une ou plusieurs plages « HH:MM-HH:MM » suivies d'un libellé de poste (caisses, Administrat, MAB, scanachat, rampe…). Une ligne peut continuer sur la ligne du dessous : ces plages appartiennent au même jour.
- « Repos » ou « Congé » = jour non travaillé.
- La colonne de droite (ex. 07:00, 06:00, 30:00) est une DURÉE TOTALE, pas un horaire : ignore-la complètement.

Méthode :
1. Lis la période imprimée en haut et convertis-la en dates AAAA-MM-JJ. Si elle est illisible, la semaine probable commence le ${weekStart}.
2. Pour chaque jour, recopie d'abord fidèlement le texte de la ligne (y compris sa suite éventuelle sur la ligne du dessous) dans "texte".
3. Puis liste toutes les plages de cette ligne dans "plages", dans l'ordre, sans en oublier et sans en inventer.

Réponds UNIQUEMENT avec ce JSON, sans texte autour :
{"debut":"AAAA-MM-JJ","fin":"AAAA-MM-JJ","jours":[{"date":"AAAA-MM-JJ","texte":"...","repos":false,"plages":[{"debut":"HH:MM","fin":"HH:MM"}]}],"notes":""}
Mets dans "notes" tout doute de lecture (chiffre flou, ligne coupée). N'invente jamais une heure illisible.`;

async function handle(req: Request): Promise<Response> {
  // Seule une personne réellement connectée peut utiliser (et facturer) cette fonction.
  const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: { user }, error: authErr } = await supa.auth.getUser();
  if (!user) { console.log("non connecté :", authErr?.message); return json({ error: "non connecté" }, 401); }
  const { data: admin } = await supa.rpc("is_admin");
  if (admin !== true) return json({ error: "accès réservé" }, 403);
  if (!Deno.env.get("ANTHROPIC_API_KEY")) { console.log("secret ANTHROPIC_API_KEY absent"); return json({ error: "clé API absente" }, 500); }

  const { image, weekStart } = await req.json();
  if (typeof image !== "string" || image.length > 8_000_000 || !isDate(weekStart)) {
    return json({ error: "requête invalide" }, 400);
  }

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: Deno.env.get("ANTHROPIC_MODEL") || "claude-opus-5-5",
      max_tokens: 3000,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
          { type: "text", text: PROMPT(weekStart) },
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
  try {
    const raw = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
    parsed = JSON.parse(raw);
  } catch {
    console.log("réponse non JSON :", text.slice(0, 300));
    return json({ error: "réponse illisible" }, 502);
  }

  // Semaine : celle imprimée sur le ticket si elle est lisible, sinon celle choisie sur le site.
  const start = isDate(parsed.debut) ? parsed.debut : weekStart;
  const days = weekOf(start);

  const shifts: { date: string; start: string; end: string }[] = [];
  const lines: { date: string; texte: string }[] = [];
  for (const j of parsed.jours ?? []) {
    if (!days.includes(j?.date)) continue;
    if (typeof j.texte === "string") lines.push({ date: j.date, texte: j.texte.slice(0, 200) });
    if (j.repos) continue;
    for (const p of j.plages ?? []) {
      if (!isTime(p?.debut) || !isTime(p?.fin) || p.debut === p.fin) continue;
      if (p.debut < p.fin) shifts.push({ date: j.date, start: p.debut, end: p.fin });
      else { // poste de nuit : jusqu'à minuit, puis le lendemain jusqu'à l'heure de fin
        shifts.push({ date: j.date, start: p.debut, end: "23:59" });
        const next = days[days.indexOf(j.date) + 1];
        if (next) shifts.push({ date: next, start: "00:00", end: p.fin });
      }
    }
  }
  shifts.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  console.log("planning lu :", start, JSON.stringify(shifts));
  return json({ shifts, days, lines, fromTicket: start !== weekStart, notes: String(parsed.notes ?? "").slice(0, 300) });
}
