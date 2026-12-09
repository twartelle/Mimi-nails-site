// Supabase Edge Function (webhook sur la table slots) :
// - libre -> en attente  : demande de la cliente ; e-mail « demande envoyée » + e-mail « nouvelle demande » à la gérante
// - en attente -> validé : confirmation à la cliente (logo, .ics, avis, Instagram) + ajout dans Google Agenda
// - en attente -> libre  : demande refusée ; e-mail à la cliente
// - validé -> libre      : annulation ; retrait de Google Agenda + e-mails à la cliente et à la gérante
// Webhook sur la table ledger (encaissement d'un rendez-vous) : e-mail de remerciement + avis Google.
// Chaque matin (pg_cron, {"job":"daily"}) : rappel la veille, rappel URSSAF, sauvegarde mensuelle.
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// Clé secrète (nouveau système de clés Supabase), sinon l'ancienne clé service_role.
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

function clientHtml(r: any, dayLabel: string, hourLabel: string, gLink: string, cancelUrl = "") {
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
<h1 style="margin:0 0 8px;font:700 26px Georgia,'Times New Roman',serif;color:#6B432F">Votre rendez-vous est confirmé</h1>
<p style="margin:0 0 18px;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:24px;color:#5A3A2A">Bonjour ${esc(r.client_name)}, votre rendez-vous est bien validé. À très vite&nbsp;!</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E2D2C2;border-bottom:1px solid #E2D2C2;margin:0 0 20px">
${row("Date", esc(dayLabel))}
${row("Heure", esc(hourLabel))}
${row("Prestation", esc(r.service))}
${row("Adresse", `<a href="${MAPS}" style="color:#6B432F">${esc(ADDRESS)}</a>`)}
</table>
<p style="margin:0 0 8px;font:600 15px Helvetica,Arial,sans-serif;color:#5A3A2A">Ajoutez-le à votre agenda</p>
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

function ownerHtml(r: any, dayLabel: string, hourLabel: string, request = false) {
  const tel = one(r.client_contact).replace(/[^0-9+]/g, "");
  const row = (k: string, v: string) =>
    `<tr><td align="center" style="padding:7px 0;text-align:center">` +
    `<div style="color:#7D6253;font:13px Helvetica,Arial,sans-serif">${k}</div>` +
    `<div style="color:#5A3A2A;font:600 16px Helvetica,Arial,sans-serif">${v}</div></td></tr>`;
  const email = esc(r.client_email);
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light"><title>Nouveau rendez-vous</title></head>
<body style="margin:0;padding:0;background:#F0E8DD">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F0E8DD"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td align="center" style="padding:8px 0 16px"><img src="${LOGO}" width="110" height="110" alt="Chez Mimi nails" style="display:block;margin:0 auto;width:110px;height:110px;border:0"></td></tr>
<tr><td align="center" style="background:#FBF7F1;border:1px solid #E2D2C2;border-radius:18px;padding:28px 26px;text-align:center">
<p style="margin:0 0 6px;font:600 13px Helvetica,Arial,sans-serif;color:#B9807A;letter-spacing:.08em">${request ? "NOUVELLE DEMANDE" : "NOUVELLE RÉSERVATION"}</p>
<h1 style="margin:0;font:700 28px Georgia,'Times New Roman',serif;color:#6B432F">${esc(dayLabel)}</h1>
<p style="margin:4px 0 18px;font:700 40px Georgia,'Times New Roman',serif;color:#6B432F">${esc(hourLabel)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E2D2C2;border-bottom:1px solid #E2D2C2;margin:0 0 20px">
${row("Prestation", esc(r.service))}
${row("Cliente", esc(r.client_name))}
${row("Téléphone", `<a href="tel:${tel}" style="color:#6B432F">${esc(r.client_contact)}</a>`)}
${row("E-mail", `<a href="mailto:${email}" style="color:#6B432F">${email}</a>`)}
${r.message ? row("Message", `<span style="font-weight:400;font-style:italic">« ${esc(r.message)} »</span>`) : ""}
${r.photo ? row("Photo d'inspiration", "En pièce jointe de cet e-mail") : ""}
</table>
${button(`tel:${tel}`, "Appeler", true)}${button(`${SITE}/sms.html?n=${encodeURIComponent(tel)}`, "Envoyer un SMS", false)}
<p style="margin:14px 0 0;font-family:Helvetica,Arial,sans-serif;font-size:14px;line-height:21px;color:#7D6253">${request
    ? "Cette demande attend votre réponse. Le créneau est bloqué en attendant : validez-la ou refusez-la dans votre Espace personnel."
    : "Le rendez-vous est déjà dans votre agenda Google."}</p>
</td></tr>
<tr><td align="center" style="padding:20px 10px 0">
${request ? button(`${SITE}/espace-2ny389nhapcgkal4t79r.html`, "Valider ou refuser la demande", true) : button(`${SITE}/espace-2ny389nhapcgkal4t79r.html`, "Ouvrir mon Espace personnel", false)}
</td></tr>
</table></td></tr></table></body></html>`;
}

function cancelHtml(r: any, dayLabel: string, hourLabel: string, forClient: boolean) {
  const tel = one(r.client_contact).replace(/[^0-9+]/g, "");
  const email = esc(r.client_email);
  const row = (k: string, v: string) =>
    `<tr><td align="center" style="padding:7px 0;text-align:center">` +
    `<div style="color:#7D6253;font:13px Helvetica,Arial,sans-serif">${k}</div>` +
    `<div style="color:#5A3A2A;font:600 16px Helvetica,Arial,sans-serif">${v}</div></td></tr>`;
  const top = forClient
    ? `<h1 style="margin:0 0 8px;font:700 26px Georgia,'Times New Roman',serif;color:#6B432F">Votre rendez-vous est annulé</h1>
<p style="margin:0 0 18px;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:24px;color:#5A3A2A">Bonjour ${esc(r.client_name)}, votre rendez-vous a bien été annulé.</p>`
    : `<p style="margin:0 0 6px;font:600 13px Helvetica,Arial,sans-serif;color:#B9807A;letter-spacing:.08em">${r.client_cancel ? "ANNULÉ PAR LA CLIENTE" : "RENDEZ-VOUS ANNULÉ"}</p>
<h1 style="margin:0;font:700 28px Georgia,'Times New Roman',serif;color:#6B432F;text-decoration:line-through">${esc(dayLabel)}</h1>
<p style="margin:4px 0 18px;font:700 40px Georgia,'Times New Roman',serif;color:#6B432F;text-decoration:line-through">${esc(hourLabel)}</p>`;
  const rows = forClient
    ? `${row("Date", esc(dayLabel))}${row("Heure", esc(hourLabel))}${row("Prestation", esc(r.service))}`
    : `${row("Prestation", esc(r.service))}${row("Cliente", esc(r.client_name))}` +
      `${row("Téléphone", `<a href="tel:${tel}" style="color:#6B432F">${esc(r.client_contact)}</a>`)}` +
      `${row("E-mail", `<a href="mailto:${email}" style="color:#6B432F">${email}</a>`)}`;
  const bottom = forClient
    ? `<p style="margin:0 0 8px;font:600 15px Helvetica,Arial,sans-serif;color:#5A3A2A">Envie de choisir un autre créneau ?</p>
${button(`${SITE}/#reserver`, "Reprendre rendez-vous", true)}`
    : `<p style="margin:0 0 12px;font-family:Helvetica,Arial,sans-serif;font-size:14px;line-height:21px;color:#7D6253">La cliente a été prévenue par e-mail. Le rendez-vous est retiré de votre agenda Google et le créneau est de nouveau proposé sur le site.</p>
${button(`${SITE}/espace-2ny389nhapcgkal4t79r.html`, "Ouvrir mon Espace personnel", false)}`;
  const foot = forClient
    ? `<tr><td align="center" style="padding:18px 10px 0;font-family:Helvetica,Arial,sans-serif;font-size:13px;line-height:21px;color:#7D6253">
Une question ? Répondez à cet e-mail ou appelez le <a href="tel:+33652789016" style="color:#6B432F">${PHONE}</a>.<br>
Chez Mimi nails · ${esc(ADDRESS)}</td></tr>`
    : "";
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light"><title>Rendez-vous annulé</title></head>
<body style="margin:0;padding:0;background:#F0E8DD">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F0E8DD"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td align="center" style="padding:8px 0 16px"><img src="${LOGO}" width="${forClient ? 170 : 110}" height="${forClient ? 170 : 110}" alt="Chez Mimi nails" style="display:block;margin:0 auto;border:0"></td></tr>
<tr><td align="center" style="background:#FBF7F1;border:1px solid #E2D2C2;border-radius:18px;padding:28px 26px;text-align:center">
${top}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E2D2C2;border-bottom:1px solid #E2D2C2;margin:0 0 20px">
${rows}
</table>
${bottom}
</td></tr>
${foot}
</table></td></tr></table></body></html>`;
}

async function sendCancel(r: any, clientToo = true) {
  const dayLabel = new Date(r.day + "T12:00:00Z").toLocaleDateString("fr-FR", {
    weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris",
  });
  const hourLabel = String(r.hour).slice(0, 5).replace(":", "h");
  const from = FROM;
  const email = one(r.client_email);
  const client = smtp();
  try {
    await client.send({
      from, to: OWNER,
      subject: mimeSubject(`${r.client_cancel ? "Annulé par la cliente" : "Rendez-vous annulé"} : ${dayLabel} à ${hourLabel}`),
      content: [
        r.client_cancel ? `La cliente a annulé elle-même son rendez-vous (lien de l'e-mail de confirmation).` : `Rendez-vous annulé.`, ``,
        `Rendez-vous : ${dayLabel}, ${rangeLabel(r)}`,
        `Prestation : ${one(r.service)}`,
        `Prénom : ${one(r.client_name)}`,
        `Téléphone : ${one(r.client_contact)}`,
        `E-mail : ${email}`, ``,
        `La cliente a été prévenue. Le créneau est de nouveau proposé sur le site.`,
      ].join("\n"),
      html: cancelHtml(r, dayLabel, rangeLabel(r), false),
    });
    if (clientToo && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      await client.send({
        from, to: email, replyTo: USER,
        subject: mimeSubject(`Votre rendez-vous chez Mimi nails est annulé – ${dayLabel} à ${hourLabel}`),
        content: [
          `Bonjour ${one(r.client_name)},`, ``,
          `Votre rendez-vous du ${dayLabel} à ${hourLabel} (${one(r.service)}) est annulé.`, ``,
          `Pour choisir un autre créneau : ${SITE}/#reserver`,
          `Une question ? Répondez à cet e-mail ou appelez le ${PHONE}.`, ``,
          `À bientôt,`, `Chez Mimi nails`,
        ].join("\n"),
        html: cancelHtml(r, dayLabel, rangeLabel(r), true),
      });
    }
  } finally {
    await client.close();
  }
}

const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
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

// E-mail simple à la cliente (demande envoyée, demande refusée).
function noticeHtml(r: any, dayLabel: string, hourLabel: string, title: string, intro: string, bottom: string) {
  const row = (k: string, v: string) =>
    `<tr><td align="center" style="padding:7px 0;text-align:center">` +
    `<div style="color:#7D6253;font:13px Helvetica,Arial,sans-serif">${k}</div>` +
    `<div style="color:#5A3A2A;font:600 16px Helvetica,Arial,sans-serif">${v}</div></td></tr>`;
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light"><title>${title}</title></head>
<body style="margin:0;padding:0;background:#F0E8DD">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F0E8DD"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td align="center" style="padding:8px 0 16px"><img src="${LOGO}" width="170" height="170" alt="Chez Mimi nails" style="display:block;margin:0 auto;width:170px;height:170px;border:0"></td></tr>
<tr><td align="center" style="background:#FBF7F1;border:1px solid #E2D2C2;border-radius:18px;padding:28px 26px;text-align:center">
<h1 style="margin:0 0 8px;font:700 26px Georgia,'Times New Roman',serif;color:#6B432F">${title}</h1>
<p style="margin:0 0 18px;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:24px;color:#5A3A2A">${intro}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E2D2C2;border-bottom:1px solid #E2D2C2;margin:0 0 20px">
${row("Date", esc(dayLabel))}${row("Heure", esc(hourLabel))}${row("Prestation", esc(r.service))}
</table>
${bottom}
</td></tr>
<tr><td align="center" style="padding:18px 10px 0;font-family:Helvetica,Arial,sans-serif;font-size:13px;line-height:21px;color:#7D6253">
Une question ? Répondez à cet e-mail ou appelez le <a href="tel:+33652789016" style="color:#6B432F">${PHONE}</a>.<br>
Chez Mimi nails · ${esc(ADDRESS)}</td></tr>
</table></td></tr></table></body></html>`;
}

// Photo d'inspiration déposée par la cliente (stockage privé), en pièce jointe pour la gérante.
async function inspiration(r: any) {
  if (!r.photo || !/^inspi\/[0-9a-f-]{36}\.jpg$/.test(r.photo)) return [];
  try {
    const { data, error } = await db().storage.from("inspirations").download(r.photo);
    if (error || !data) { console.log("photo introuvable :", error?.message); return []; }
    const bytes = new Uint8Array(await data.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return [{ filename: "inspiration.jpg", contentType: "image/jpeg", encoding: "base64" as const, content: btoa(bin) }];
  } catch (e) {
    console.log("photo illisible :", String(e));
    return [];
  }
}

async function sendRequest(r: any) {
  const { dayLabel, hourLabel } = labels(r);
  const from = FROM, email = one(r.client_email);
  const photo = await inspiration(r);
  const c = smtp();
  try {
    await c.send({
      from, to: OWNER,
      subject: mimeSubject(`Nouvelle demande : ${dayLabel} à ${hourLabel}`),
      content: [
        `Nouvelle demande de rendez-vous, à valider.`, ``,
        `Rendez-vous : ${dayLabel}, ${rangeLabel(r)}`,
        `Prestation : ${one(r.service)}`,
        `Prénom : ${one(r.client_name)}`,
        `Téléphone : ${one(r.client_contact)}`,
        `E-mail : ${email}`,
        r.message ? `Message : ${one(r.message)}` : "",
        photo.length ? `Photo d'inspiration : en pièce jointe` : "",
        ``, `Valider ou refuser : ${SITE}/espace-2ny389nhapcgkal4t79r.html`,
      ].join("\n"),
      html: ownerHtml(r, dayLabel, rangeLabel(r), true),
      ...(photo.length ? { attachments: photo } : {}),
    }).catch(async (e) => {
      // L'e-mail à la gérante a échoué : on la prévient par notification, et on envoie quand même celui de la cliente.
      console.log("e-mail gérante non envoyé :", String(e));
      await pushOwner("⚠️ E-mail non reçu", `La demande de ${one(r.client_name)} (${dayLabel} à ${hourLabel}) n'a pas pu vous être envoyée par e-mail. Elle est bien dans votre espace.`);
    });
    if (validEmail(email)) {
      await c.send({
        from, to: email, replyTo: USER,
        subject: mimeSubject(`Votre demande de rendez-vous chez Mimi nails – ${dayLabel} à ${hourLabel}`),
        content: [
          `Bonjour ${one(r.client_name)},`, ``,
          `Votre demande de rendez-vous a bien été envoyée à Chez Mimi nails :`,
          `${dayLabel}, ${rangeLabel(r)} – ${one(r.service)}`, ``,
          `Vous recevrez un e-mail de confirmation dès qu'elle aura été validée. En attendant, ce créneau vous est réservé.`, ``,
          `Une question ? Répondez à cet e-mail ou appelez le ${PHONE}.`, ``,
          `À bientôt,`, `Chez Mimi nails`,
        ].join("\n"),
        html: noticeHtml(r, dayLabel, rangeLabel(r), "Votre demande est envoyée",
          `Bonjour ${esc(r.client_name)}, votre demande de rendez-vous a bien été envoyée à Chez Mimi nails.`,
          `<p style="margin:0;font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:22px;color:#5A3A2A">Vous recevrez un <b>e-mail de confirmation</b> dès qu'elle aura été validée.<br>En attendant, ce créneau vous est réservé.</p>`),
      });
    }
  } finally {
    await c.close();
  }
}

async function sendRefusal(r: any) {
  const email = one(r.client_email);
  if (!validEmail(email)) return;
  const { dayLabel, hourLabel } = labels(r);
  const c = smtp();
  try {
    await c.send({
      from: FROM, to: email, replyTo: USER,
      subject: mimeSubject(`Votre demande chez Mimi nails n'a pas pu être acceptée – ${dayLabel} à ${hourLabel}`),
      content: [
        `Bonjour ${one(r.client_name)},`, ``,
        `Le créneau du ${dayLabel} à ${hourLabel} n'est malheureusement pas disponible.`,
        `Pour choisir un autre créneau : ${SITE}/#reserver`, ``,
        `Une question ? Répondez à cet e-mail ou appelez le ${PHONE}.`, ``,
        `À bientôt,`, `Chez Mimi nails`,
      ].join("\n"),
      html: noticeHtml(r, dayLabel, rangeLabel(r), "Créneau indisponible",
        `Bonjour ${esc(r.client_name)}, ce créneau n'est malheureusement pas disponible.`,
        `<p style="margin:0 0 8px;font:600 15px Helvetica,Arial,sans-serif;color:#5A3A2A">Envie de choisir un autre créneau ?</p>
${button(`${SITE}/#reserver`, "Choisir un autre créneau", true)}`),
    });
  } finally {
    await c.close();
  }
}

// Google Agenda via le script Apps Script du salon (voir LISEZMOI.md).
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

// Rendez-vous validé : Google Agenda + confirmation à la cliente (et à la gérante si elle n'a pas validé elle-même).
async function confirmBooking(record: any, notifyOwner: boolean, skipAgenda = false) {
  const start = parisToUtc(record.day, record.hour);
  const end = new Date(start.getTime() + minutesOf(record) * 60000);
  const dayLabel = new Date(record.day + "T12:00:00Z").toLocaleDateString("fr-FR", {
    weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris",
  });
  const hourLabel = String(record.hour).slice(0, 5).replace(":", "h");
  const from = FROM;
  const email = one(record.client_email);
  const invite = ics(record, start, end);
  const cancelUrl = await cancelLink(record);

  // 1. Google Agenda du salon
  if (!skipAgenda) await gcal({
    action: "create", key: slotKey(record),
    day: record.day, hour: String(record.hour).slice(0, 5), minutes: minutesOf(record),
    title: `${one(record.client_name)} – ${one(record.service)}`,
    description: [
      `Prestation : ${one(record.service)}`,
      `Prénom : ${one(record.client_name)}`,
      `Téléphone : ${one(record.client_contact)}`,
      `E-mail : ${email}`,
      record.message ? `Message : ${one(record.message)}` : "",
    ].filter(Boolean).join("\n"),
    location: ADDRESS,
  });

  // 2. E-mails
  const client = smtp();
  try {
    if (notifyOwner) await client.send({
      from, to: OWNER,
      subject: mimeSubject(`Nouveau rendez-vous : ${dayLabel} à ${hourLabel}`),
      content: [
        `Nouvelle réservation sur le site.`, ``,
        `Rendez-vous : ${dayLabel}, ${rangeLabel(record)}`,
        `Prestation : ${one(record.service)}`,
        `Prénom : ${one(record.client_name)}`,
        `Téléphone : ${one(record.client_contact)}`,
        `E-mail : ${email}`,
        record.message ? `Message : ${one(record.message)}` : "",
        ``, `À gérer dans votre espace : ${SITE}/espace-2ny389nhapcgkal4t79r.html`,
      ].join("\n"),
      html: ownerHtml(record, dayLabel, rangeLabel(record)),
    });
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      await client.send({
        from, to: email, replyTo: USER,
        subject: mimeSubject(`Rendez-vous confirmé chez Mimi nails – ${dayLabel} à ${hourLabel}`),
        content: [
          `Bonjour ${one(record.client_name)},`, ``,
          `Votre rendez-vous est validé :`,
          `${dayLabel}, ${rangeLabel(record)} – ${one(record.service)}`,
          `Adresse : ${ADDRESS}`, ``,
          `Ajouter à Google Agenda : ${googleLink(record, start, end)}`,
          `Sur iPhone : ouvrez la pièce jointe rendez-vous.ics.`, ``,
          `Laisser un avis Google : ${REVIEWS}`,
          `Instagram : ${INSTAGRAM}`, ``,
          `Un empêchement ? Annuler mon rendez-vous (jusqu'à 24 h avant) : ${cancelUrl}`,
          `Pour modifier : répondez à cet e-mail ou appelez le ${PHONE}.`, ``,
          `À bientôt,`, `Chez Mimi nails`,
        ].join("\n"),
        html: clientHtml(record, dayLabel, rangeLabel(record), googleLink(record, start, end), cancelUrl),
        attachments: [{ filename: "rendez-vous.ics", contentType: "text/calendar", encoding: "text", content: invite }],
      });
    }
  } finally {
    await client.close();
  }
}

// Encaissement : remerciement + demande d'avis Google, une seule fois par rendez-vous.
// On attend un peu : le bouton « Annuler » de l'espace personnel peut retirer l'encaissement juste après.
async function thank(ledgerId: string, slotId: string) {
  await new Promise((ok) => setTimeout(ok, 30000));
  const d = db();
  const { data: op, error: opErr } = await d.from("ledger").select("id").eq("id", ledgerId).maybeSingle();
  if (opErr) { console.log("lecture impossible :", opErr.message); return; }
  if (!op) { console.log("encaissement annulé : pas de remerciement"); return; }
  const { data: claimed } = await d.from("slots").update({ thanked_at: new Date().toISOString() })
    .eq("id", slotId).is("thanked_at", null).select("*");
  const r = claimed?.[0];
  if (!r) { console.log("déjà remerciée ou rendez-vous introuvable"); return; }
  const email = one(r.client_email);
  if (!validEmail(email)) return;
  const { data: out } = await d.from("email_optout").select("email").eq("email", email.toLowerCase()).maybeSingle();
  if (out) { console.log("cliente désinscrite : pas de remerciement"); return; }
  const unsub = await unsubLinks(email);
  const { data: lb } = await d.rpc("loyalty_before", { p_ids: [slotId] });
  const visit = (lb?.[0]?.visits ?? 0) + 1;
  const ref = await referral(d, slotId);
  const c = smtp();
  try {
    await thankMail(c, r, email, visit, ref, unsub);
    console.log("remerciement envoyé");
  } catch (e) {
    console.log("remerciement non envoyé :", String(e));
    await d.from("slots").update({ thanked_at: null }).eq("id", slotId);
  } finally {
    await c.close();
  }
}

// E-mail de remerciement (aussi utilisé par l'envoi de test).
async function thankMail(c: any, r: any, email: string, visit: number, ref: Ref | null, unsub: { page: string; oneClick: string }) {
  await c.send({
      from: FROM, to: email, replyTo: USER,
      subject: mimeSubject(`Merci pour votre visite chez Mimi nails`),
      content: [
        `Bonjour ${one(r.client_name)},`, ``,
        `Merci pour votre visite et pour votre confiance ! J'espère que vos nouveaux ongles vous plaisent.`, ``,
        loyaltyText(visit), ``,
        `Votre avis compte beaucoup pour moi et aide d'autres clientes à me découvrir. Cela ne prend qu'une minute :`,
        `Laisser un avis Google : ${REVIEWS}`, ``,
        ...(ref ? [`Parrainage : offrez −${euro(ref.forNew)} à une amie sur sa première visite, et recevez −${euro(ref.forSponsor)} sur votre prochain rendez-vous.`,
          `Votre code : ${ref.code}`, `Lien à partager : ${ref.link}`, ``] : []),
        `Retrouvez les dernières créations sur Instagram : ${INSTAGRAM}`,
        `Prochain rendez-vous : ${SITE}/#reserver`, ``,
        `À bientôt,`, `Chez Mimi nails`, ``,
        `Ne plus recevoir ces e-mails : ${unsub.page}`,
      ].join("\n"),
      html: thanksHtml(r, visit, ref, unsub.page),
      headers: { "List-Unsubscribe": `<${unsub.oneClick}>, <mailto:${USER}?subject=desinscription>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    });
}

// Fidélité : −15 % tous les 6 passages (le 6e passage est remisé).
const LOYALTY_EVERY = 6;
function loyaltyInfo(visit: number) {
  const k = visit % LOYALTY_EVERY, left = LOYALTY_EVERY - k;
  if (k === 0) return { filled: LOYALTY_EVERY, title: "Carte de fidélité complétée", text: "C'était votre 6e passage : vous avez profité de −15\u00a0%. Votre carte repart à zéro, merci pour votre fidélité !" };
  if (left === 1) return { filled: k, title: "Votre prochain passage est à −15\u00a0%", text: "Plus qu'une visite : la remise de 15\u00a0% sera appliquée automatiquement lors de votre prochain rendez-vous." };
  return { filled: k, title: `Carte de fidélité : ${k}/${LOYALTY_EVERY}`, text: `Encore ${left} passages et votre 6e visite sera à −15\u00a0%.` };
}
function loyaltyText(visit: number) { const l = loyaltyInfo(visit); return `${l.title}. ${l.text}`; }
function loyaltyHtml(visit: number) {
  const l = loyaltyInfo(visit);
  let cells = "";
  for (let i = 1; i <= LOYALTY_EVERY; i++) {
    const on = i <= l.filled, last = i === LOYALTY_EVERY;
    cells += `<td align="center" style="padding:0 3px"><div style="width:38px;height:38px;border-radius:50%;text-align:center;font:700 ${last ? "10px" : "15px"} Helvetica,Arial,sans-serif;line-height:34px;letter-spacing:${last ? "-0.3px" : "0"};box-sizing:border-box;${on ? "background:#6B432F;color:#FBF7F1;border:2px solid #6B432F" : "background:#FBF7F1;color:#B9807A;border:2px dashed #C9B3A2"}">${last ? "−15%" : on ? "✓" : i}</div></td>`;
  }
  return `<tr><td align="center" style="background:#F6E9E4;border-radius:18px;padding:22px 18px;text-align:center">
<p style="margin:0 0 12px;font:700 19px Georgia,'Times New Roman',serif;color:#6B432F">${esc(l.title)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 12px"><tr>${cells}</tr></table>
<p style="margin:0;font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:22px;color:#5A3A2A">${esc(l.text)}</p>
</td></tr><tr><td style="height:14px"></td></tr>`;
}

// Parrainage : code personnel de la cliente (créé au besoin) et montants réglés dans l'espace perso.
type Ref = { code: string; link: string; forNew: number; forSponsor: number };
const euro = (n: number) => (n % 1 ? n.toFixed(2).replace(".", ",") : String(n)) + "\u00a0€";
async function referral(d: any, slotId: string): Promise<Ref | null> {
  try {
    const { data: st } = await d.from("compta_settings").select("referral_on,referral_new,referral_sponsor").eq("id", 1).maybeSingle();
    if (!st?.referral_on) return null;
    const { data: code } = await d.rpc("ensure_referral_code", { p_slot: slotId });
    if (!code) return null;
    return { code, link: `${SITE}/?parrain=${encodeURIComponent(code)}#reserver`, forNew: Number(st.referral_new), forSponsor: Number(st.referral_sponsor) };
  } catch (e) { console.log("parrainage indisponible :", String(e)); return null; }
}
function referralHtml(ref: Ref | null) {
  if (!ref) return "";
  const msg = `Je te conseille Chez Mimi nails ! Avec mon code ${ref.code}, tu as −${euro(ref.forNew)} sur ta première visite : ${ref.link}`;
  return `<tr><td align="center" style="background:#FBF7F1;border:2px solid #B9807A;border-radius:18px;padding:24px 20px;text-align:center">
<p style="margin:0 0 6px;font:700 12px Helvetica,Arial,sans-serif;letter-spacing:.08em;color:#B9807A">PARRAINAGE</p>
<p style="margin:0 0 8px;font:700 22px Georgia,'Times New Roman',serif;color:#6B432F">Offrez −${euro(ref.forNew)} à une amie</p>
<p style="margin:0 0 14px;font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:22px;color:#5A3A2A">Elle a <b>−${euro(ref.forNew)}</b> sur sa première visite, et vous <b>−${euro(ref.forSponsor)}</b> sur votre prochain rendez-vous.</p>
<div style="border:2px dashed #B9807A;border-radius:14px;padding:12px;margin:0 auto 14px;max-width:260px;background:#FFFFFF;font:700 24px Georgia,'Times New Roman',serif;letter-spacing:2px;color:#6B432F">${esc(ref.code)}</div>
${button("https://wa.me/?text=" + encodeURIComponent(msg), "Partager sur WhatsApp", true)}${button("sms:?&body=" + encodeURIComponent(msg), "Partager par SMS", false)}
<p style="margin:12px 0 0;font-family:Helvetica,Arial,sans-serif;font-size:13px;line-height:20px;color:#7D6253">Ou envoyez ce lien : <a href="${ref.link}" style="color:#6B432F">${esc(ref.link.replace("https://", ""))}</a><br>Valable pour une amie qui vient pour la première fois.</p>
</td></tr><tr><td style="height:14px"></td></tr>`;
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
async function unsubLinks(email: string) {
  const e = email.toLowerCase();
  const t = await sign("desinscription:" + e);
  const q = `e=${encodeURIComponent(e)}&t=${t}`;
  return { page: `${SITE}/desinscription?${q}`, oneClick: `https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/unsubscribe?${q}` };
}

function thanksHtml(r: any, visit: number, ref: Ref | null = null, unsub = "") {
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light"><title>Merci pour votre visite</title></head>
<body style="margin:0;padding:0;background:#F0E8DD">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F0E8DD"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td align="center" style="padding:8px 0 16px"><a href="${SITE}"><img src="${LOGO}" width="170" height="170" alt="Chez Mimi nails" style="display:block;margin:0 auto;width:170px;height:170px;border:0"></a></td></tr>
<tr><td align="center" style="background:#FBF7F1;border:1px solid #E2D2C2;border-radius:18px;padding:28px 26px;text-align:center">
<h1 style="margin:0 0 8px;font:700 26px Georgia,'Times New Roman',serif;color:#6B432F">Merci pour votre visite&nbsp;!</h1>
<p style="margin:0 0 18px;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:24px;color:#5A3A2A">Bonjour ${esc(r.client_name)}, merci pour votre confiance&nbsp;! J'espère que vos nouveaux ongles vous plaisent.</p>
<p style="margin:0 0 12px;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:24px;color:#5A3A2A">Votre avis compte beaucoup pour moi et aide d'autres clientes à me découvrir. Cela ne prend qu'une minute&nbsp;:</p>
${button(REVIEWS, "★ Laisser un avis Google", true)}
</td></tr>
<tr><td style="height:14px"></td></tr>
${loyaltyHtml(visit)}
${referralHtml(ref)}
<tr><td align="center" style="padding:22px 10px 6px">
<p style="margin:0 0 10px;font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:24px;color:#6B432F">Envie de voir les dernières créations ou de revenir&nbsp;?</p>
${button(INSTAGRAM, "Instagram", false)}${button(`${SITE}/#reserver`, "Reprendre rendez-vous", false)}
</td></tr>
<tr><td align="center" style="padding:18px 10px 0;font-family:Helvetica,Arial,sans-serif;font-size:13px;line-height:21px;color:#7D6253">
Chez Mimi nails · ${esc(ADDRESS)} · <a href="${SITE}" style="color:#6B432F">chezmiminails.com</a>
${unsub ? `<br><a href="${unsub}" style="color:#7D6253">Ne plus recevoir ces e-mails</a>` : ""}
</td></tr>
</table></td></tr></table></body></html>`;
}

// ---------------------------------------------------------------------------
// Tâches automatiques, lancées chaque matin par pg_cron (body {"job":"daily"}).
// 1. Rappel la veille du rendez-vous   2. Rappel de déclaration URSSAF (7 jours et 1 jour avant)
// 3. Sauvegarde de la compta le 1er du mois
// ---------------------------------------------------------------------------
const parisDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const addDays = (iso: string, n: number) => { const t = new Date(iso + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const ymAdd = (ym: string, n: number) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
const lastDay = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const monthName = (ym: string) => new Date(ym + "-15T12:00:00Z").toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "Europe/Paris" });
const longDate = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" });

async function daily(force?: string) {
  const d = db();
  const today = /^\d{4}-\d{2}-\d{2}$/.test(force ?? "") ? force! : parisDay();
  const out: Record<string, unknown> = { today };
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { out[name] = await fn(); } catch (e) { out[name] = "erreur : " + String(e); console.log(name, "en erreur :", String(e)); }
  };
  await step("rappels", () => reminders(d, addDays(today, 1)));
  await step("urssaf", () => urssafReminder(d, today));
  await step("sauvegarde", () => monthlyBackup(d, today));
  await step("nettoyage", () => purge(d));
  console.log("tâches du jour :", JSON.stringify(out));
  return out;
}

// Conservation 12 mois (mentions légales) : la base anonymise les clientes sans rendez-vous depuis 12 mois
// (fonction purge_old_data), puis on supprime leurs photos. On supprime aussi les photos d'inspiration
// envoyées il y a plus de 2 jours sans demande de rendez-vous associée.
async function purge(d: any) {
  const { data: rows, error } = await d.rpc("purge_old_data");
  if (error) throw error;
  const byBucket: Record<string, string[]> = {};
  for (const r of rows ?? []) (byBucket[r.bucket] ??= []).push(r.path);
  const { data: files } = await d.storage.from("inspirations").list("inspi", { limit: 1000 });
  const old = Date.now() - 2 * 86400000;
  const candidates = (files ?? []).filter((f: any) => Date.parse(f.created_at ?? "") < old).map((f: any) => "inspi/" + f.name);
  if (candidates.length) {
    const { data: used } = await d.from("slots").select("photo").in("photo", candidates);
    const keep = new Set((used ?? []).map((u: any) => u.photo));
    (byBucket.inspirations ??= []).push(...candidates.filter((p: string) => !keep.has(p)));
  }
  let removed = 0;
  for (const [bucket, paths] of Object.entries(byBucket)) {
    if (!paths.length) continue;
    const { error: e } = await d.storage.from(bucket).remove(paths);
    if (e) console.log("photos non supprimées :", bucket, e.message); else removed += paths.length;
  }
  return { anonymises: (rows ?? []).length, photos_supprimees: removed };
}

// Notification sur le téléphone de la gérante (fonction push-notify).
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

// Mise en page simple (e-mails à la gérante).
function simpleHtml(title: string, intro: string, bottom: string, unsub = "") {
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#F0E8DD">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F0E8DD"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td align="center" style="padding:8px 0 16px"><a href="${SITE}"><img src="${LOGO}" width="140" height="140" alt="Chez Mimi nails" style="display:block;margin:0 auto;width:140px;height:140px;border:0"></a></td></tr>
<tr><td align="center" style="background:#FBF7F1;border:1px solid #E2D2C2;border-radius:18px;padding:28px 26px;text-align:center">
<h1 style="margin:0 0 10px;font:700 26px Georgia,'Times New Roman',serif;color:#6B432F">${esc(title)}</h1>
<p style="margin:0 0 18px;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:24px;color:#5A3A2A">${intro}</p>
${bottom}
</td></tr>
<tr><td align="center" style="padding:18px 10px 0;font-family:Helvetica,Arial,sans-serif;font-size:13px;line-height:21px;color:#7D6253">
Une question ? Répondez à cet e-mail ou appelez le <a href="tel:+33652789016" style="color:#6B432F">${PHONE}</a>.<br>
Chez Mimi nails · ${esc(ADDRESS)}
${unsub ? `<br><a href="${unsub}" style="color:#7D6253">Ne plus recevoir ces e-mails</a>` : ""}
</td></tr>
</table></td></tr></table></body></html>`;
}

// 1. Rappel la veille (e-mail lié au rendez-vous : envoyé même aux clientes désinscrites des e-mails de fidélité).
async function reminders(d: any, tomorrow: string) {
  const { data, error } = await d.from("slots").select("*").eq("status", "booked").eq("day", tomorrow);
  if (error) throw error;
  let sent = 0;
  for (const r of data ?? []) {
    const email = one(r.client_email);
    if (!validEmail(email) || !r.booked_at) continue;
    if (r.reminded_for && new Date(r.reminded_for).getTime() === new Date(r.booked_at).getTime()) continue;
    const { data: claim } = await d.from("slots").update({ reminded_for: r.booked_at })
      .eq("id", r.id).eq("status", "booked").eq("booked_at", r.booked_at).select("id");
    if (!claim?.length) continue;
    const c = smtp();
    try {
      await reminderMail(c, r, email);
      sent++;
    } catch (e) {
      console.log("rappel non envoyé :", String(e));
      await d.from("slots").update({ reminded_for: null }).eq("id", r.id).eq("booked_at", r.booked_at);
    } finally {
      await c.close();
    }
  }
  return { demain: tomorrow, envoyes: sent };
}

// E-mail de rappel la veille (aussi utilisé par l'envoi de test).
async function reminderMail(c: any, r: any, email: string) {
  const { dayLabel, hourLabel } = labels(r);
  await c.send({
        from: FROM, to: email, replyTo: USER,
        subject: mimeSubject(`Rappel : votre rendez-vous chez Mimi nails demain à ${hourLabel}`),
        content: [
          `Bonjour ${one(r.client_name)},`, ``,
          `Petit rappel de votre rendez-vous de demain :`,
          `${dayLabel}, ${rangeLabel(r)} – ${one(r.service)}`,
          `Adresse : ${ADDRESS}`, `Itinéraire : ${MAPS}`, ``,
          `Un empêchement ? Prévenez-moi au plus vite au ${PHONE} pour libérer le créneau.`, ``,
          `À demain,`, `Chez Mimi nails`,
        ].join("\n"),
        html: noticeHtml(r, dayLabel, rangeLabel(r), "À demain&nbsp;!",
          `Bonjour ${esc(r.client_name)}, petit rappel de votre rendez-vous de demain chez Mimi nails.`,
          `<p style="margin:0 0 10px;font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:22px;color:#5A3A2A">${esc(ADDRESS)}</p>
${button(MAPS, "Voir l'itinéraire", true)}
<p style="margin:14px 0 0;font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:22px;color:#5A3A2A">Un empêchement&nbsp;? Prévenez-moi au plus vite au <a href="tel:+33652789016" style="color:#6B432F;font-weight:600">${PHONE}</a> pour libérer le créneau.</p>`),
      });
}

// 2. Rappel de déclaration URSSAF (mêmes périodes que l'espace perso : les 4 premiers mois ensemble, puis chaque mois).
async function urssafReminder(d: any, today: string) {
  const { data: st } = await d.from("compta_settings").select("activity_start").eq("id", 1).maybeSingle();
  if (!st?.activity_start) return "date de début d'activité non renseignée";
  const start = String(st.activity_start).slice(0, 7), cur = today.slice(0, 7);
  const periods = [{ key: start, from: start, to: ymAdd(start, 3), due: lastDay(ymAdd(start, 4)) }];
  for (let m = ymAdd(start, 4); m <= cur; m = ymAdd(m, 1)) periods.push({ key: m, from: m, to: m, due: lastDay(ymAdd(m, 1)) });
  const { data: done } = await d.from("declarations").select("period").in("period", periods.map((p) => p.key));
  const declared = new Set((done ?? []).map((x: any) => x.period));
  const sent: string[] = [];
  for (const p of periods) {
    if (declared.has(p.key)) continue;
    const left = Math.round((Date.parse(p.due + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86400000);
    // Rattrapage : si la tâche du matin n'a pas tourné à J-7 ou J-1, le rappel part le jour suivant.
    if (left < 0 || left > 7) continue;
    const key = `urssaf-${p.key}-j${left <= 1 ? 1 : 7}`;
    const { error } = await d.from("job_log").insert({ key });
    if (error) continue;
    const { data: ops } = await d.from("ledger").select("amount").eq("kind", "recette").gte("op_date", p.from + "-01").lte("op_date", lastDay(p.to));
    const ca = Math.round((ops ?? []).reduce((s: number, o: any) => s + Number(o.amount || 0), 0) * 100) / 100;
    const { data: env } = await d.from("envelopes").select("pct").eq("kind", "urssaf").maybeSingle();
    const rate = Number(env?.pct ?? 0);
    const label = p.from === p.to ? monthName(p.from) : `${monthName(p.from)} à ${monthName(p.to)}`;
    const when = left <= 0 ? "aujourd'hui" : left === 1 ? "demain" : `dans ${left} jours`;
    const due = longDate(p.due);
    await pushOwner(`Déclaration URSSAF ${when}`, `${label} : ${euro(ca)} de chiffre d'affaires à déclarer avant le ${due}.`);
    const c = smtp();
    try {
      await urssafMail(c, label, when, due, ca, rate);
      sent.push(key);
    } catch (e) {
      console.log("rappel URSSAF non envoyé :", String(e));
      await d.from("job_log").delete().eq("key", key);
    } finally {
      await c.close();
    }
  }
  return sent.length ? sent : "rien à rappeler";
}

// E-mail de rappel URSSAF (aussi utilisé par l'envoi de test).
async function urssafMail(c: any, label: string, when: string, due: string, ca: number, rate: number) {
  await c.send({
        from: FROM, to: OWNER,
        subject: mimeSubject(`Déclaration URSSAF à faire ${when} (${label})`),
        content: [
          `Déclaration URSSAF à faire avant le ${due}.`, ``,
          `Période : ${label}`,
          `Chiffre d'affaires encaissé : ${euro(ca)}`,
          rate ? `Cotisations estimées (${String(rate).replace(".", ",")} %) : ${euro(Math.round(ca * rate) / 100)}` : "", ``,
          `Déclarer : https://www.autoentrepreneur.urssaf.fr`,
          `Puis cochez « Déclarée » dans votre Espace personnel : ${SITE}/espace-2ny389nhapcgkal4t79r.html`,
        ].join("\n"),
        html: simpleHtml(`Déclaration URSSAF ${when}`,
          `Période&nbsp;: <b>${esc(label)}</b><br>Chiffre d'affaires encaissé&nbsp;: <b>${euro(ca)}</b>` +
          (rate ? `<br>Cotisations estimées (${String(rate).replace(".", ",")}&nbsp;%)&nbsp;: <b>${euro(Math.round(ca * rate) / 100)}</b>` : "") +
          `<br>À déclarer avant le <b>${esc(due)}</b>.`,
          button("https://www.autoentrepreneur.urssaf.fr", "Déclarer sur l'URSSAF", true) +
          button(`${SITE}/espace-2ny389nhapcgkal4t79r.html`, "Ouvrir mon Espace", false)),
      });
}

// 3. Sauvegarde : le 1er du mois (ou les 2 jours suivants si l'envoi a échoué), la compta complète en CSV par e-mail.
async function monthlyBackup(d: any, today: string, force = false) {
  if (!force && Number(today.slice(8)) > 3) return "pas aujourd'hui";
  const key = "sauvegarde-" + today.slice(0, 7);
  if (!force) {
    const { error } = await d.from("job_log").insert({ key });
    if (error) return "déjà envoyée ce mois-ci";
  }
  try {
    const { data: ops, error: e1 } = await d.from("ledger").select("op_date,kind,label,client,amount,method").order("op_date");
    if (e1) throw e1;
    const { data: decl } = await d.from("declarations").select("period,amount,declared_at").order("period");
    const cell = (v: unknown) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = "'" + s; return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const num = (v: unknown) => String(Number(v ?? 0).toFixed(2)).replace(".", ",");
    const csv = (rows: string[][]) => "﻿" + rows.map((r) => r.map(cell).join(";")).join("\r\n") + "\r\n";
    const b64 = (s: string) => { const b = new TextEncoder().encode(s); let bin = ""; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(bin); };
    const journal = csv([["Date", "Type", "Libellé", "Cliente", "Montant (€)", "Paiement"],
      ...(ops ?? []).map((o: any) => [o.op_date, o.kind, o.label, o.client, num(o.amount), o.method])]);
    const decls = csv([["Période", "Montant déclaré (€)", "Déclarée le"],
      ...(decl ?? []).map((x: any) => [x.period, num(x.amount), String(x.declared_at ?? "").slice(0, 10)])]);
    const c = smtp();
    try {
      await c.send({
        from: FROM, to: OWNER,
        subject: mimeSubject(`Sauvegarde de votre compta – ${monthName(today.slice(0, 7))}`),
        content: [
          `Voici la sauvegarde automatique de votre compta au ${longDate(today)} : ${(ops ?? []).length} opérations.`, ``,
          `Les fichiers joints s'ouvrent avec Excel ou Google Sheets. Gardez cet e-mail : il sert de copie de secours.`,
        ].join("\n"),
        html: simpleHtml("Sauvegarde de votre compta",
          `Sauvegarde automatique au ${esc(longDate(today))}&nbsp;: <b>${(ops ?? []).length} opérations</b>.<br>Les fichiers joints s'ouvrent avec Excel ou Google Sheets. Gardez cet e-mail&nbsp;: il sert de copie de secours.`, ""),
        attachments: [
          { filename: `journal-${today}.csv`, contentType: "text/csv", encoding: "base64", content: b64(journal) },
          { filename: `declarations-urssaf-${today}.csv`, contentType: "text/csv", encoding: "base64", content: b64(decls) },
        ],
      });
    } finally {
      await c.close();
    }
    return { operations: (ops ?? []).length };
  } catch (e) {
    if (!force) await d.from("job_log").delete().eq("key", key);
    throw e;
  }
}

// Envoi de test : chaque e-mail (gérante et cliente) et chaque notification, avec « TEST » devant,
// tous adressés à la gérante. Rien n'est écrit dans l'agenda ni dans les rendez-vous.
async function sendTests() {
  const out: Record<string, string> = {};
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { await fn(); out[name] = "envoyé"; } catch (e) { out[name] = "erreur : " + String(e); console.log("test", name, String(e)); }
    await new Promise((ok) => setTimeout(ok, 1500));
  };
  const today = parisDay(), tomorrow = addDays(today, 1);
  const r: any = {
    id: "00000000-0000-4000-8000-000000000000", day: tomorrow, hour: "14:00:00", status: "booked",
    service: "Gel / Remplissage gel (40€) + french / chrome (5€)", client_name: "Julie (test)",
    client_contact: "06 12 34 56 48", client_email: OWNER, message: "Ceci est un e-mail de test : ce rendez-vous n'existe pas.",
    duration: 75, booked_at: new Date().toISOString(), photo: null,
  };
  TEST = true;
  try {
    await step("1 demande (gérante + cliente)", () => sendRequest(r));
    await step("2 refus (cliente)", () => sendRefusal(r));
    await step("3 confirmation (gérante + cliente)", () => confirmBooking(r, true, true));
    await step("4 rappel la veille (cliente)", async () => { const c = smtp(); try { await reminderMail(c, r, OWNER); } finally { await c.close(); } });
    await step("5 annulation par la gérante (gérante + cliente)", () => sendCancel({ ...r, client_cancel: false }));
    await step("6 annulation par la cliente (gérante)", () => sendCancel({ ...r, client_cancel: true }, false));
    await step("7 remerciement + fidélité + parrainage (cliente)", async () => {
      const ref = { code: "TEST-JULIE", link: `${SITE}/?parrain=TEST-JULIE#reserver`, forNew: 5, forSponsor: 5 };
      const unsub = await unsubLinks("test@example.com");
      const c = smtp(); try { await thankMail(c, r, OWNER, 5, ref, unsub); } finally { await c.close(); }
    });
    await step("8 rappel URSSAF (gérante)", async () => { const c = smtp(); try { await urssafMail(c, "novembre à février", "dans 7 jours", "31 mars 2027", 170, 21.2); } finally { await c.close(); } });
    await step("9 sauvegarde compta (gérante)", () => monthlyBackup(db(), today, true));
  } finally {
    TEST = false;
  }
  const pushes: [string, string][] = [
    ["TEST · Nouvelle demande · Julie", `${tomorrow} à 14h00\nGel / Remplissage gel (40€) + french / chrome (5€)`],
    ["TEST · Julie dans 15 min (14h00)", "💅 Gel / remplissage gel + french / chrome\n⭐ Fidélité : 3e passage sur 6\n💶 À payer : 45,00 €\n📞 06 12 34 56 48"],
    ["TEST · Annulation · Julie", "demain à 14h00 – le créneau est de nouveau libre."],
    ["TEST · Déclaration URSSAF dans 7 jours", "novembre à février : 170 € de chiffre d'affaires à déclarer avant le 31 mars 2027."],
    ["TEST · Relevé de novembre prêt", "1 284 € encaissés · PDF rangé dans vos relevés et envoyé par e-mail."],
    ["TEST · Chez Mimi nails", "Les notifications fonctionnent sur ce téléphone ✓"],
  ];
  for (const [t, b] of pushes) { await pushOwner(t, b); await new Promise((ok) => setTimeout(ok, 1200)); }
  out.notifications = pushes.length + " envoyées";
  return out;
}

Deno.serve(async (req) => {
  const got = (req.headers.get("x-webhook-secret") ?? "").trim();
  if (!SECRET || got !== SECRET.trim()) {
    console.log(`secret refusé : reçu ${got.length} caractères, attendu ${(SECRET ?? "").trim().length}`);
    return new Response("forbidden", { status: 403 });
  }
  const body = await req.json();
  if (body.job === "daily") return Response.json(await daily(body.date));
  if (body.job === "test") return Response.json(await sendTests());
  const { record, old_record } = body;
  // Encaissement d'un rendez-vous (table ledger) : remerciement en arrière-plan.
  if (body.table === "ledger") {
    if (body.type === "INSERT" && record?.kind === "recette" && record?.slot_id) {
      // @ts-ignore EdgeRuntime est fourni par Supabase
      EdgeRuntime.waitUntil(thank(record.id, record.slot_id));
      return new Response("thanks scheduled");
    }
    return new Response("ignored");
  }
  const was = old_record?.status, now = record?.status;
  try {
    return await dispatch(record, old_record, was, now);
  } catch (e) {
    // Un e-mail n'a pas pu partir (Brevo ou Gmail indisponible) : la gérante est prévenue sur son téléphone.
    console.log("erreur d'envoi :", String(e));
    const who = one((record ?? old_record)?.client_name) || "une cliente";
    await pushOwner("⚠️ E-mail non envoyé", `Un e-mail pour ${who} n'a pas pu partir (${String(e).slice(0, 120)}). Prévenez-la si besoin.`);
    return new Response("erreur d'envoi", { status: 500 });
  }
});

async function dispatch(record: any, old_record: any, was: string | undefined, now: string | undefined) {

  // Rendez-vous validé puis annulé depuis l'Espace personnel.
  if (was === "booked" && now !== "booked") {
    await gcal({
      action: "delete", key: slotKey(old_record),
      day: old_record.day, hour: String(old_record.hour).slice(0, 5),
    });
    await sendCancel(old_record);
    return new Response("cancelled");
  }
  // Demande refusée depuis l'Espace personnel.
  if (was === "pending" && now === "free") { await sendRefusal(old_record); return new Response("refused"); }
  // Nouvelle demande d'une cliente.
  if (was === "free" && now === "pending") { await sendRequest(record); return new Response("requested"); }
  // Demande validée (ou réservation directe).
  if (now === "booked" && was !== "booked") { await confirmBooking(record, was !== "pending"); return new Response("ok"); }
  return new Response("ignored");
}
