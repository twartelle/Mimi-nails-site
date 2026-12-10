// Supabase Edge Function « story-hebdo » : chaque dimanche à 18h (heure de Paris),
// crée l'image « Créneaux libres cette semaine » de la semaine suivante (story Instagram 1080 × 1920)
// à partir des plages d'ouverture moins les rendez-vous en attente ou validés,
// puis l'envoie à la gérante par e-mail (image jointe) et par notification sur son téléphone.
// Appel : pg_cron (dimanche 16h et 17h UTC, la fonction ne garde que 18h à Paris) ;
// {"force":true} pour l'envoyer tout de suite, {"test":true} pour marquer l'e-mail « TEST ».
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { initWasm, Resvg } from "npm:@resvg/resvg-wasm@2.6.2";
import { storySvg, type Ligne } from "./story-svg.ts";

function adminKey(): string {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"); if (k.default) return k.default; } catch { /* rien */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
const URL_SB = Deno.env.get("SUPABASE_URL")!;
const db = () => createClient(URL_SB, adminKey(), { auth: { persistSession: false } });
const SECRET = Deno.env.get("WEBHOOK_SECRET") ?? "";
const USER = Deno.env.get("GMAIL_USER") ?? "";
const PASS = Deno.env.get("GMAIL_APP_PASSWORD") ?? "";
const BREVO_KEY = Deno.env.get("BREVO_SMTP_KEY") ?? "";
const BREVO_LOGIN = Deno.env.get("BREVO_SMTP_LOGIN") || "c6d96c001@smtp-brevo.com";
const FROM = `Chez Mimi nails <${BREVO_KEY ? "contact@chezmiminails.com" : USER}>`;
const OWNER = Deno.env.get("OWNER_EMAIL") ?? USER;
const LOGO = "https://chezmiminails.com/logo-rond.png";
const MIN_LIBRE = 60;   // minutes : en dessous, le trou n'est pas affiché
const MINUTES = 90;     // durée par défaut d'un rendez-vous
const BUCKET = "stories";

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const JOURS = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const min = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const hh = (m: number) => `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, "0") : ""}`;
const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
// Objet encodé par petits morceaux (RFC 2047) : denomailer coupe mal les objets longs accentués.
function subject(s: string): string {
  const i = s.search(/[^\x00-\x7f]/);
  if (i < 0) return s;
  const cut = Math.max(0, s.lastIndexOf(" ", i));
  const head = s.slice(0, cut ? cut + 1 : 0), rest = s.slice(cut ? cut + 1 : 0);
  const enc = new TextEncoder(), words: string[] = [];
  let chunk = "";
  for (const ch of rest) { if (enc.encode(chunk + ch).length > 45) { words.push(chunk); chunk = ""; } chunk += ch; }
  if (chunk) words.push(chunk);
  return head + words.map((w) => `=?utf-8?B?${b64(enc.encode(w))}?=`).join(" ");
}

function paris() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false, weekday: "short" })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, sunday: p.weekday === "Sun" };
}

function sousTitre(a: string, b: string) {
  const [, ma, da] = a.split("-").map(Number), [, mb, db_] = b.split("-").map(Number);
  return ma === mb ? `Du ${da} au ${db_} ${MOIS[mb - 1]}` : `Du ${da} ${MOIS[ma - 1]} au ${db_} ${MOIS[mb - 1]}`;
}

// Créneaux libres de la semaine (lundi → dimanche).
async function lignesSemaine(lundi: string, dimanche: string): Promise<Ligne[]> {
  const d = db();
  const [{ data: ops, error: e1 }, { data: sl, error: e2 }] = await Promise.all([
    d.from("openings").select("day,start_time,end_time").gte("day", lundi).lte("day", dimanche).order("day").order("start_time"),
    d.from("slots").select("day,hour,duration,status").gte("day", lundi).lte("day", dimanche).in("status", ["pending", "booked"]),
  ]);
  if (e1) throw e1; if (e2) throw e2;
  const parJour = new Map<string, string[]>();
  for (const o of ops ?? []) {
    let libres: [number, number][] = [[min(o.start_time), min(o.end_time)]];
    for (const s of (sl ?? []).filter((s) => s.day === o.day)) {
      const a = min(s.hour), b = a + (Number(s.duration) > 0 ? Number(s.duration) : MINUTES);
      libres = libres.flatMap(([x, y]) => (b <= x || a >= y) ? [[x, y]] : [[x, Math.min(a, y)], [Math.max(b, x), y]].filter(([p, q]) => q > p) as [number, number][]);
    }
    const txt = libres.filter(([x, y]) => y - x >= MIN_LIBRE).map(([x, y]) => `${hh(x)} – ${hh(y)}`);
    if (txt.length) parJour.set(o.day, [...(parJour.get(o.day) ?? []), ...txt]);
  }
  return [...parJour.entries()].map(([day, t]) => {
    const dt = new Date(day + "T12:00:00Z");
    return { jour: `${JOURS[dt.getUTCDay()]} ${dt.getUTCDate()}`, heures: t.slice(0, 2).join(" / ") };
  });
}

let pret: Promise<unknown> | null = null;
let etape = "début";
async function fonts() {
  const css = await (await fetch("https://fonts.googleapis.com/css2?family=Figtree:wght@400;700&family=Fraunces:wght@600")).text();
  const urls = [...css.matchAll(/url\((https:[^)]+\.ttf)\)/g)].map((m) => m[1]);
  return await Promise.all(urls.map(async (u) => new Uint8Array(await (await fetch(u)).arrayBuffer())));
}
async function rendu(svg: string): Promise<Uint8Array> {
  pret ??= initWasm(fetch("https://cdn.jsdelivr.net/npm/@resvg/resvg-wasm@2.6.2/index_bg.wasm"));
  const [f] = await Promise.all([fonts(), pret]);
  return new Resvg(svg, { font: { fontBuffers: f, loadSystemFonts: false, defaultFontFamily: "Figtree" } }).render().asPng();
}

async function push(title: string, body: string) {
  const r = await fetch(URL_SB + "/functions/v1/push-notify", {
    method: "POST", headers: { "Content-Type": "application/json", "x-webhook-secret": SECRET },
    body: JSON.stringify({ push: { title, body, tag: "story" } }),
  });
  return r.status;
}

async function run(test: boolean) {
  const { date } = paris();
  const dow = new Date(date + "T12:00:00Z").getUTCDay();
  const lundi = addDays(date, ((8 - dow) % 7) || 7), dimanche = addDays(lundi, 6);
  etape = "créneaux"; const lignes = await lignesSemaine(lundi, dimanche);
  const st = sousTitre(lundi, dimanche);
  const prefix = test ? "TEST - " : "";
  if (!lignes.length) {
    await push(prefix + "Story de la semaine", `Aucun créneau libre ${st.toLowerCase()} : pas de story cette fois.`);
    return { lignes: 0 };
  }
  const logo = "data:image/png;base64," + b64(new Uint8Array(await (await fetch(LOGO)).arrayBuffer()));
  etape = "image"; const png = await rendu(storySvg(st, lignes, logo));
  // Copie dans le stockage (lien public utilisé dans l'e-mail) ; les images de plus de 8 semaines sont effacées.
  const d = db(), nom = `creneaux-${lundi}.png`;
  const { error: up } = await d.storage.from(BUCKET).upload(nom, png, { contentType: "image/png", upsert: true });
  if (up) console.log("stockage impossible :", up.message);
  const lien = `${URL_SB}/storage/v1/object/public/${BUCKET}/${nom}`;
  const { data: vieux } = await d.storage.from(BUCKET).list("", { limit: 100 });
  const limite = addDays(lundi, -56);
  const aEffacer = (vieux ?? []).map((f) => f.name).filter((n) => /^creneaux-\d{4}-\d{2}-\d{2}\.png$/.test(n) && n.slice(9, 19) < limite);
  if (aEffacer.length) await d.storage.from(BUCKET).remove(aEffacer);

  const titre = `Votre story de la semaine`;
  const liste = lignes.map((l) => `<tr><td style="padding:4px 10px;text-align:left;font:600 15px Georgia,serif;color:#6B432F">${l.jour}</td><td style="padding:4px 10px;text-align:right;font:600 15px Helvetica,Arial,sans-serif;color:#5A3A2A">${l.heures}</td></tr>`).join("");
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><title>${titre}</title></head>
<body style="margin:0;padding:0;background:#F0E8DD"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F0E8DD"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td align="center" style="background:#FBF7F1;border:1px solid #E2D2C2;border-radius:18px;padding:26px 22px;text-align:center">
<h1 style="margin:0 0 8px;font:700 24px Georgia,'Times New Roman',serif;color:#6B432F">${titre}</h1>
<p style="margin:0 0 16px;font:16px/24px Helvetica,Arial,sans-serif;color:#5A3A2A">Créneaux libres ${st.toLowerCase()}.<br>Enregistrez l'image jointe, publiez-la en story et ajoutez le sticker <b>« Lien »</b> vers <b>chezmiminails.com</b>.<br>Vous pouvez aussi la publier dans les <b>Actualités</b> de votre fiche Google.</p>
<img src="${lien}" width="270" alt="Story créneaux libres" style="display:block;margin:0 auto 16px;width:270px;max-width:100%;border-radius:14px;border:0">
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto">${liste}</table>
</td></tr></table></td></tr></table></body></html>`;
  const c = new SMTPClient({
    connection: BREVO_KEY
      ? { hostname: "smtp-relay.brevo.com", port: 465, tls: true, auth: { username: BREVO_LOGIN, password: BREVO_KEY } }
      : { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: USER, password: PASS } },
  });
  etape = "e-mail";
  try {
    await c.send({
      from: FROM, to: OWNER,
      subject: subject(`${prefix}Story de la semaine · créneaux ${st.toLowerCase()}`),
      content: `Créneaux libres ${st.toLowerCase()} :\n` + lignes.map((l) => `${l.jour} : ${l.heures}`).join("\n") +
        `\n\nEnregistrez l'image jointe, publiez-la en story et ajoutez le sticker « Lien » vers chezmiminails.com.`,
      html,
      attachments: [{ filename: `story-creneaux-${lundi}.png`, contentType: "image/png", encoding: "base64", content: b64(png) }],
    });
  } finally { await c.close(); }
  const p = await push(prefix + "Votre story de la semaine est prête",
    `Créneaux libres ${st.toLowerCase()} : ${lignes.length} jour${lignes.length > 1 ? "s" : ""}.\nL'image est dans vos e-mails.`);
  return { lignes: lignes.length, push: p, lien };
}

Deno.serve(async (req) => {
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
  if ((req.headers.get("x-webhook-secret") ?? "").trim() !== SECRET.trim() || !SECRET) return json({ error: "non autorisé" }, 401);
  try {
    const body = await req.json().catch(() => ({}));
    const p = paris();
    if (!body.force && !(p.sunday && p.hour === 18)) return json({ ignored: true, ...p });
    return json(await run(!!body.test));
  } catch (e) {
    const m = etape + " : " + (e instanceof Error ? e.message : JSON.stringify(e));
    console.log("erreur :", m);
    return json({ error: m }, 500);
  }
});
