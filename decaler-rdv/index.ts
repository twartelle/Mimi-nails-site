// Supabase Edge Function « decaler-rdv » (déclencheur sur la table slots) :
// rendez-vous validé dont la gérante a changé le jour ou l'heure (bouton « Décaler » de l'espace perso)
// -> Google Agenda du salon mis à jour (ancien retiré, nouveau ajouté)
// -> e-mail « Votre rendez-vous a été décalé » à la cliente, avec le nouvel horaire et le fichier agenda (.ics).
// Le lien d'annulation de la cliente reste valable. L'ancien créneau redevient libre tout seul.
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

function adminKey(): string {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"); if (k.default) return k.default; } catch { /* rien */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
const db = () => createClient(Deno.env.get("SUPABASE_URL")!, adminKey(), { auth: { persistSession: false } });

const USER = Deno.env.get("GMAIL_USER") ?? "";
const PASS = Deno.env.get("GMAIL_APP_PASSWORD") ?? "";
const SECRET = Deno.env.get("WEBHOOK_SECRET");
// Envoi par Brevo (adresse contact@chezmiminails.com, domaine signé DKIM) dès que la clé SMTP est enregistrée ; sinon Gmail.
const BREVO_KEY = Deno.env.get("BREVO_SMTP_KEY") ?? "";
const BREVO_LOGIN = Deno.env.get("BREVO_SMTP_LOGIN") || "c6d96c001@smtp-brevo.com";
const FROM = `Chez Mimi nails <${BREVO_KEY ? "contact@chezmiminails.com" : USER}>`;
const OWNER = Deno.env.get("OWNER_EMAIL") ?? USER;
// Adresse et secret du script Google Agenda : dans le coffre-fort Supabase (fonction gcal_config),
// ou à défaut dans les secrets GCAL_SCRIPT_URL / GCAL_SECRET.
let gcalCfg: { url: string; secret: string } | null = null;
async function gcalConfig() {
  if (gcalCfg) return gcalCfg;
  let url = Deno.env.get("GCAL_SCRIPT_URL") ?? "", secret = Deno.env.get("GCAL_SECRET") ?? "";
  if (!url || !secret) {
    const { data } = await db().rpc("gcal_config");
    url = url || data?.url || ""; secret = secret || data?.secret || "";
  }
  return (gcalCfg = { url, secret });
}
const MINUTES = Number(Deno.env.get("SLOT_MINUTES") ?? "90") || 90;

const SITE = "https://chezmiminails.com";
const LOGO = Deno.env.get("LOGO_URL") ?? "https://chezmiminails.com/logo-rond.png";
const REVIEWS = "https://g.page/r/CbaGeW4ZalWOEAE/review";
const INSTAGRAM = "https://www.instagram.com/chez.mimi.nails";
const ADDRESS = "26 rue Henri Fourmanoir, 59310 Nomain";
const MAPS = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(ADDRESS);
const PHONE = "06 52 78 90 16";

const one = (v: unknown) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 500);
const esc = (v: unknown) =>
  one(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
// Heure de Paris -> instant UTC (gère heure d'été / d'hiver).
function parisToUtc(day: string, hour: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = String(hour).slice(0, 5).split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Paris", hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]),
  );
  const asParis = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return new Date(guess - (asParis - guess));
}
// Objet d'e-mail encodé ici (RFC 2047, base64) : denomailer 1.6.0 coupe mal les objets longs
// accentués, ce qui casse tout l'e-mail. Un objet commençant par du texte ASCII n'est pas retouché.
// Mode test : tous les objets commencent par « TEST - » (e-mails d'essai envoyés à la gérante).
let TEST = false;
function mimeSubject(s: string): string {
  if (TEST) s = "TEST - " + s;
  if (!/[^\x00-\x7f]/.test(s)) return s;
  const i = s.search(/[^\x00-\x7f]/);
  let cut = s.lastIndexOf(" ", i);
  if (cut <= 0) { s = "RDV " + s; cut = 3; }
  const head = s.slice(0, cut + 1), rest = s.slice(cut + 1);
  const enc = new TextEncoder();
  const words: string[] = [];
  let chunk = "";
  for (const ch of rest) {
    if (enc.encode(chunk + ch).length > 45) { words.push(chunk); chunk = ""; }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  const b64 = (w: string) => btoa(String.fromCharCode(...enc.encode(w)));
  return head + words.map((w) => `=?utf-8?B?${b64(w)}?=`).join(" ");
}
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
const icsEsc = (v: unknown) => one(v).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,");

function ics(r: any, start: Date, end: Date) {
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Chez Mimi nails//RDV//FR", "METHOD:PUBLISH", "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${r.id}-${new Date(r.booked_at ?? Date.now()).getTime()}@chezmiminails`,
    `DTSTAMP:${stamp(new Date())}`,
    // Rendez-vous décalé : numéro de version plus grand, pour que l'agenda de la cliente remplace l'ancien horaire.
    ...(r._moved ? [`SEQUENCE:${Math.floor(Date.now() / 60000) % 1000000}`] : []),
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${icsEsc("Chez Mimi nails – " + one(r.service))}`,
    `LOCATION:${icsEsc(ADDRESS)}`,
    `DESCRIPTION:${icsEsc("Pour modifier ou annuler : " + PHONE)}`,
    "BEGIN:VALARM", "TRIGGER:-PT2H", "ACTION:DISPLAY", "DESCRIPTION:Rendez-vous Chez Mimi nails", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ];
  return lines.join("\r\n") + "\r\n";
}

function googleLink(r: any, start: Date, end: Date) {
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: "Chez Mimi nails – " + one(r.service),
    dates: `${stamp(start)}/${stamp(end)}`,
    details: "Pour modifier ou annuler : " + PHONE,
    location: ADDRESS,
    ctz: "Europe/Paris",
  });
  return "https://calendar.google.com/calendar/render?" + q.toString();
}

function button(href: string, label: string, filled: boolean) {
  const bg = filled ? "#6B432F" : "#FBF7F1";
  const fg = filled ? "#FBF7F1" : "#6B432F";
  return `<a href="${href}" style="display:inline-block;background:${bg};color:${fg};border:1px solid #6B432F;` +
    `border-radius:999px;padding:12px 22px;font:600 15px Helvetica,Arial,sans-serif;text-decoration:none;margin:4px 2px">${label}</a>`;
}

function clientHtml(r: any, dayLabel: string, hourLabel: string, gLink: string, cancelUrl = "", movedFrom = "") {
  const row = (k: string, v: string) =>
    `<tr><td align="center" style="padding:7px 0;text-align:center">` +
    `<div style="color:#7D6253;font:13px Helvetica,Arial,sans-serif">${k}</div>` +
    `<div style="color:#5A3A2A;font:600 16px Helvetica,Arial,sans-serif">${v}</div></td></tr>`;
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light"><title>Votre rendez-vous chez Mimi nails</title></head>
<body style="margin:0;padding:0;background:#F0E8DD">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F0E8DD"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td align="center" style="padding:8px 0 16px"><a href="${SITE}"><img src="${LOGO}" width="170" height="170" alt="Chez Mimi nails" style="display:block;margin:0 auto;width:170px;height:170px;border:0"></a></td></tr>
<tr><td align="center" style="background:#FBF7F1;border:1px solid #E2D2C2;border-radius:18px;padding:28px 26px;text-align:center">
<h1 style="margin:0 0 8px;font:700 26px Georgia,'Times New Roman',serif;color:#6B432F">${movedFrom ? "Votre rendez-vous a été décalé" : "Votre rendez-vous est confirmé"}</h1>
<p style="margin:0 0 18px;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:24px;color:#5A3A2A">${movedFrom
  ? `Bonjour ${esc(r.client_name)}, votre rendez-vous prévu ${esc(movedFrom)} a été déplacé. Voici le nouvel horaire. À très vite&nbsp;!`
  : `Bonjour ${esc(r.client_name)}, votre rendez-vous est bien validé. À très vite&nbsp;!`}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E2D2C2;border-bottom:1px solid #E2D2C2;margin:0 0 20px">
${row("Date", esc(dayLabel))}
${row("Heure", esc(hourLabel))}
${row("Prestation", esc(r.service))}
${row("Adresse", `<a href="${MAPS}" style="color:#6B432F">${esc(ADDRESS)}</a>`)}
</table>
<p style="margin:0 0 8px;font:600 15px Helvetica,Arial,sans-serif;color:#5A3A2A">${movedFrom ? "Mettez à jour votre agenda" : "Ajoutez-le à votre agenda"}</p>
<div>${button(gLink, "Google Agenda", true)}</div>
<p style="margin:8px 0 0;font-family:Helvetica,Arial,sans-serif;font-size:14px;line-height:21px;color:#7D6253">Sur iPhone&nbsp;: touchez la pièce jointe <b>rendez-vous.ics</b> en bas de cet e-mail, puis «&nbsp;Ajouter au calendrier&nbsp;».</p>
</td></tr>
<tr><td align="center" style="padding:22px 10px 6px">
<p style="margin:0 0 10px;font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:24px;color:#6B432F">Envie de partager votre avis ou de voir les dernières créations&nbsp;?</p>
${button(REVIEWS, "★ Laisser un avis Google", false)}${button(INSTAGRAM, "Instagram", false)}
</td></tr>
<tr><td align="center" style="padding:18px 10px 0;font-family:Helvetica,Arial,sans-serif;font-size:13px;line-height:21px;color:#7D6253">
${cancelUrl ? `Un empêchement&nbsp;? <a href="${cancelUrl}" style="color:#6B432F;font-weight:600">Annuler mon rendez-vous</a> (jusqu'à 24&nbsp;h avant).<br>` : ""}Pour modifier, répondez à cet e-mail ou appelez le <a href="tel:+33652789016" style="color:#6B432F">${PHONE}</a>.<br>
Chez Mimi nails · ${esc(ADDRESS)} · <a href="${SITE}" style="color:#6B432F">chezmiminails.com</a>
</td></tr>
</table></td></tr></table></body></html>`;
}

function labels(r: any) {
  return {
    dayLabel: new Date(r.day + "T12:00:00Z").toLocaleDateString("fr-FR", {
      weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris",
    }),
    hourLabel: String(r.hour).slice(0, 5).replace(":", "h"),
  };
}
function smtp() {
  return new SMTPClient({
    connection: BREVO_KEY
      ? { hostname: "smtp-relay.brevo.com", port: 465, tls: true, auth: { username: BREVO_LOGIN, password: BREVO_KEY } }
      : { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: USER, password: PASS } },
  });
}

async function gcal(payload: Record<string, unknown>) {
  const { url: GCAL_URL, secret: GCAL_SECRET } = await gcalConfig();
  if (!GCAL_URL || !GCAL_SECRET) { console.log("Google Agenda non configuré : ignoré"); return; }
  try {
    const res = await fetch(GCAL_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, secret: GCAL_SECRET }),
    });
    console.log("Google Agenda :", res.status, (await res.text()).slice(0, 200));
  } catch (e) {
    console.log("Google Agenda injoignable :", String(e));
  }
}
const slotKey = (r: any) => `${r.id}-${new Date(r.booked_at ?? 0).getTime()}`;
// Durée réelle du rendez-vous (selon la prestation, nail art compris) et plage affichée « 14h00 – 15h15 ».
const minutesOf = (r: any) => Number(r?.duration) > 0 ? Number(r.duration) : MINUTES;
function rangeLabel(r: any) {
  const [h, m] = String(r.hour).slice(0, 5).split(":").map(Number);
  const e = h * 60 + m + minutesOf(r);
  const f = (x: number) => `${String(Math.floor(x / 60) % 24).padStart(2, "0")}h${String(x % 60).padStart(2, "0")}`;
  return `${f(h * 60 + m)} – ${f(e)}`;
}

// Désinscription : lien signé (même secret que le webhook), vérifié par la fonction « unsubscribe ».
async function sign(msg: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET ?? ""), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 32);
}
// Annulation par la cliente : lien signé, valable pour cette réservation précise (vérifié par la fonction « cancel-booking »).
async function cancelLink(r: any) {
  const b = new Date(r.booked_at ?? 0).getTime();
  return `${SITE}/annuler?i=${r.id}&b=${b}&t=${await sign(`annulation:${r.id}:${b}`)}`;
}
async function pushOwner(title: string, body: string) {
  try {
    const r = await fetch(Deno.env.get("SUPABASE_URL") + "/functions/v1/push-notify", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-webhook-secret": SECRET ?? "" },
      body: JSON.stringify({ push: { title, body } }),
    });
    console.log("notification :", r.status, (await r.text()).slice(0, 120));
  } catch (e) { console.log("notification impossible :", String(e)); }
}

async function moved(record: any, old: any, test = false) {
  const start = parisToUtc(record.day, record.hour);
  const end = new Date(start.getTime() + minutesOf(record) * 60000);
  const { dayLabel, hourLabel } = labels(record);
  const movedFrom = `le ${labels(old).dayLabel} à ${labels(old).hourLabel}`;
  const email = one(record.client_email);
  const cancelUrl = await cancelLink(record);

  // 1. Google Agenda du salon : on retire l'ancien horaire et on ajoute le nouveau.
  if (!test) await gcal({ action: "delete", key: slotKey(old), day: old.day, hour: String(old.hour).slice(0, 5) });
  if (!test) await gcal({
    action: "create", key: slotKey(record),
    day: record.day, hour: String(record.hour).slice(0, 5), minutes: minutesOf(record),
    title: `${one(record.client_name)} – ${one(record.service)}`,
    description: [
      `Prestation : ${one(record.service)}`,
      `Prénom : ${one(record.client_name)}`,
      `Téléphone : ${one(record.client_contact)}`,
      `E-mail : ${email}`,
      record.message ? `Message : ${one(record.message)}` : "",
      `(Décalé, avant : ${movedFrom})`,
    ].filter(Boolean).join("\n"),
    location: ADDRESS,
  });

  // 2. E-mail à la cliente.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "sans e-mail";
  const c = smtp();
  try {
    await c.send({
      from: FROM, to: email, replyTo: USER,
      subject: mimeSubject(`Rendez-vous décalé chez Mimi nails – ${dayLabel} à ${hourLabel}`),
      content: [
        `Bonjour ${one(record.client_name)},`, ``,
        `Votre rendez-vous prévu ${movedFrom} a été déplacé. Nouvel horaire :`,
        `${dayLabel}, ${rangeLabel(record)} – ${one(record.service)}`,
        `Adresse : ${ADDRESS}`, ``,
        `Mettre à jour Google Agenda : ${googleLink(record, start, end)}`,
        `Sur iPhone : ouvrez la pièce jointe rendez-vous.ics.`, ``,
        `Un empêchement ? Annuler mon rendez-vous (jusqu'à 24 h avant) : ${cancelUrl}`,
        `Pour modifier : répondez à cet e-mail ou appelez le ${PHONE}.`, ``,
        `À bientôt,`, `Chez Mimi nails`,
      ].join("\n"),
      html: clientHtml(record, dayLabel, rangeLabel(record), googleLink(record, start, end), cancelUrl, movedFrom),
      attachments: [{ filename: "rendez-vous.ics", contentType: "text/calendar", encoding: "text", content: ics({ ...record, _moved: true }, start, end) }],
    });
  } finally {
    await c.close();
  }
  return "e-mail envoyé";
}

Deno.serve(async (req) => {
  const got = (req.headers.get("x-webhook-secret") ?? "").trim();
  if (!SECRET || got !== SECRET.trim()) return new Response("forbidden", { status: 403 });
  // {"test":true} : e-mail d'essai (objet « TEST - »), sans toucher à Google Agenda.
  const { record, old_record: old, test } = await req.json();
  TEST = !!test;
  if (old?.status !== "booked" || record?.status !== "booked" ||
      (old.day === record.day && String(old.hour).slice(0, 5) === String(record.hour).slice(0, 5))) {
    return new Response("ignored");
  }
  try {
    const r = await moved(record, old, !!test);
    console.log("rendez-vous décalé :", record.id, r);
    return new Response(r);
  } catch (e) {
    console.log("erreur :", String(e));
    await pushOwner("⚠️ E-mail non envoyé", `L'e-mail « rendez-vous décalé » pour ${one(record.client_name) || "une cliente"} n'a pas pu partir. Prévenez-la par téléphone.`);
    return new Response("erreur d'envoi", { status: 500 });
  }
});
