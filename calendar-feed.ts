// Supabase Edge Function : agenda des rendez-vous au format .ics, pour s'abonner depuis l'iPhone (iCloud).
// Désactivez « Verify JWT » ; l'accès est protégé par le secret FEED_TOKEN dans l'adresse.
// Adresse en ligne : fonction « rapid-responder » (nom technique donné par Supabase).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

// Comparaison à durée constante (ne révèle pas, par le temps de réponse, combien de caractères sont justes).
function sameText(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

const esc = (v: unknown) =>
  String(v ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

const fold = (line: string) => {
  const out: string[] = [];
  let s = line;
  while (s.length > 73) { out.push(s.slice(0, 73)); s = " " + s.slice(73); }
  out.push(s);
  return out.join("\r\n");
};

function stamp(day: string, hour: string, plusMinutes = 0) {
  const d = new Date(`${day}T${String(hour).slice(0, 5)}:00Z`);
  d.setUTCMinutes(d.getUTCMinutes() + plusMinutes);
  return d.toISOString().replace(/[-:]/g, "").slice(0, 15); // heure « flottante » : 20261208T140000
}

function buildIcs(rows: any[], minutes: number) {
  const now = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Chez Mimi nails//RDV//FR", "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:Chez Mimi nails", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
  ];
  for (const r of rows) {
    const desc = [
      `Téléphone : ${r.client_contact ?? ""}`,
      `E-mail : ${r.client_email ?? ""}`,
      r.message ? `Message : ${r.message}` : "",
    ].filter(Boolean).join("\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${r.id}@chezmimi-nails`,
      `DTSTAMP:${now}`,
      `DTSTART:${stamp(r.day, r.hour)}`,
      `DTEND:${stamp(r.day, r.hour, Number(r.duration) || minutes)}`,
      `SUMMARY:${esc(`${r.service ?? "Rendez-vous"} – ${r.client_name ?? ""}`)}`,
      `DESCRIPTION:${esc(desc)}`,
      "LOCATION:26 rue Henri Fourmanoir\\, 59310 Nomain",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

Deno.serve(async (req) => {
  const secret = Deno.env.get("FEED_TOKEN");
  if (!secret || !sameText(new URL(req.url).searchParams.get("token") ?? "", secret)) return new Response("forbidden", { status: 403 });

  // Clé secrète du projet (sb_secret_…) enregistrée dans le secret SB_SECRET_KEY ; à défaut, l'ancienne clé service_role.
  const key = Deno.env.get("SB_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) { console.log("secret SB_SECRET_KEY absent"); return new Response("configuration incomplète", { status: 500 }); }
  const supa = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const since = new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);
  const { data, error } = await supa.from("slots").select("*").eq("status", "booked").gte("day", since).order("day");
  if (error) { console.log("lecture impossible :", error.message); return new Response("erreur", { status: 500 }); }

  const minutes = Number(Deno.env.get("SLOT_MINUTES") ?? "90") || 90;
  return new Response(buildIcs(data ?? [], minutes), {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-cache" },
  });
});
