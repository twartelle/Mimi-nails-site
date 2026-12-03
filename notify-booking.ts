// Supabase Edge Function (webhook sur la table slots) :
// - libre -> en attente  : demande de la cliente ; e-mail « demande envoyée » + e-mail « nouvelle demande » à la gérante
// - en attente -> validé : confirmation à la cliente (logo, .ics, avis, Instagram) + ajout dans Google Agenda
// - en attente -> libre  : demande refusée ; e-mail à la cliente
// - validé -> libre      : annulation ; retrait de Google Agenda + e-mails à la cliente et à la gérante
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const USER = Deno.env.get("GMAIL_USER") ?? "";
const PASS = Deno.env.get("GMAIL_APP_PASSWORD") ?? "";
const SECRET = Deno.env.get("WEBHOOK_SECRET");
const OWNER = Deno.env.get("OWNER_EMAIL") ?? USER;
const GCAL_URL = Deno.env.get("GCAL_SCRIPT_URL") ?? "";
const GCAL_SECRET = Deno.env.get("GCAL_SECRET") ?? "";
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
function mimeSubject(s: string): string {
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

function clientHtml(r: any, dayLabel: string, hourLabel: string, gLink: string) {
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
<p style="margin:0 0 18px;font:16px/1.5 Helvetica,Arial,sans-serif;color:#5A3A2A">Bonjour ${esc(r.client_name)}, votre rendez-vous est bien validé. À très vite&nbsp;!</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E2D2C2;border-bottom:1px solid #E2D2C2;margin:0 0 20px">
${row("Date", esc(dayLabel))}
${row("Heure", esc(hourLabel))}
${row("Prestation", esc(r.service))}
${row("Adresse", `<a href="${MAPS}" style="color:#6B432F">${esc(ADDRESS)}</a>`)}
</table>
<p style="margin:0 0 8px;font:600 15px Helvetica,Arial,sans-serif;color:#5A3A2A">Ajoutez-le à votre agenda</p>
<div>${button(gLink, "Google Agenda", true)}</div>
<p style="margin:8px 0 0;font:14px/1.5 Helvetica,Arial,sans-serif;color:#7D6253">Sur iPhone&nbsp;: touchez la pièce jointe <b>rendez-vous.ics</b> en bas de cet e-mail, puis «&nbsp;Ajouter au calendrier&nbsp;».</p>
</td></tr>
<tr><td align="center" style="padding:22px 10px 6px">
<p style="margin:0 0 10px;font:16px/1.5 Georgia,'Times New Roman',serif;color:#6B432F">Envie de partager votre avis ou de voir les dernières créations&nbsp;?</p>
${button(REVIEWS, "★ Laisser un avis Google", false)}${button(INSTAGRAM, "Instagram", false)}
</td></tr>
<tr><td align="center" style="padding:18px 10px 0;font:13px/1.6 Helvetica,Arial,sans-serif;color:#7D6253">
Pour modifier ou annuler, répondez à cet e-mail ou appelez le <a href="tel:+33652789016" style="color:#6B432F">${PHONE}</a>.<br>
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
</table>
${button(`tel:${tel}`, "Appeler", true)}${button(`${SITE}/sms.html?n=${encodeURIComponent(tel)}`, "Envoyer un SMS", false)}
<p style="margin:14px 0 0;font:14px/1.5 Helvetica,Arial,sans-serif;color:#7D6253">${request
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
<p style="margin:0 0 18px;font:16px/1.5 Helvetica,Arial,sans-serif;color:#5A3A2A">Bonjour ${esc(r.client_name)}, votre rendez-vous a bien été annulé.</p>`
    : `<p style="margin:0 0 6px;font:600 13px Helvetica,Arial,sans-serif;color:#B9807A;letter-spacing:.08em">RENDEZ-VOUS ANNULÉ</p>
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
    : `<p style="margin:0 0 12px;font:14px/1.5 Helvetica,Arial,sans-serif;color:#7D6253">La cliente a été prévenue par e-mail. Le rendez-vous est retiré de votre agenda Google et le créneau est de nouveau proposé sur le site.</p>
${button(`${SITE}/espace-2ny389nhapcgkal4t79r.html`, "Ouvrir mon Espace personnel", false)}`;
  const foot = forClient
    ? `<tr><td align="center" style="padding:18px 10px 0;font:13px/1.6 Helvetica,Arial,sans-serif;color:#7D6253">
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

async function sendCancel(r: any) {
  const dayLabel = new Date(r.day + "T12:00:00Z").toLocaleDateString("fr-FR", {
    weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris",
  });
  const hourLabel = String(r.hour).slice(0, 5).replace(":", "h");
  const from = `Chez Mimi nails <${USER}>`;
  const email = one(r.client_email);
  const client = new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: USER, password: PASS } },
  });
  try {
    await client.send({
      from, to: OWNER,
      subject: mimeSubject(`Rendez-vous annulé : ${dayLabel} à ${hourLabel}`),
      content: [
        `Rendez-vous annulé.`, ``,
        `Rendez-vous : ${dayLabel}, ${rangeLabel(r)}`,
        `Prestation : ${one(r.service)}`,
        `Prénom : ${one(r.client_name)}`,
        `Téléphone : ${one(r.client_contact)}`,
        `E-mail : ${email}`, ``,
        `La cliente a été prévenue. Le créneau est de nouveau proposé sur le site.`,
      ].join("\n"),
      html: cancelHtml(r, dayLabel, rangeLabel(r), false),
    });
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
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
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: USER, password: PASS } },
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
<p style="margin:0 0 18px;font:16px/1.5 Helvetica,Arial,sans-serif;color:#5A3A2A">${intro}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E2D2C2;border-bottom:1px solid #E2D2C2;margin:0 0 20px">
${row("Date", esc(dayLabel))}${row("Heure", esc(hourLabel))}${row("Prestation", esc(r.service))}
</table>
${bottom}
</td></tr>
<tr><td align="center" style="padding:18px 10px 0;font:13px/1.6 Helvetica,Arial,sans-serif;color:#7D6253">
Une question ? Répondez à cet e-mail ou appelez le <a href="tel:+33652789016" style="color:#6B432F">${PHONE}</a>.<br>
Chez Mimi nails · ${esc(ADDRESS)}</td></tr>
</table></td></tr></table></body></html>`;
}

async function sendRequest(r: any) {
  const { dayLabel, hourLabel } = labels(r);
  const from = `Chez Mimi nails <${USER}>`, email = one(r.client_email);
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
        ``, `Valider ou refuser : ${SITE}/espace-2ny389nhapcgkal4t79r.html`,
      ].join("\n"),
      html: ownerHtml(r, dayLabel, rangeLabel(r), true),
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
          `<p style="margin:0;font:15px/1.5 Helvetica,Arial,sans-serif;color:#5A3A2A">Vous recevrez un <b>e-mail de confirmation</b> dès qu'elle aura été validée.<br>En attendant, ce créneau vous est réservé.</p>`),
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
      from: `Chez Mimi nails <${USER}>`, to: email, replyTo: USER,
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
async function confirmBooking(record: any, notifyOwner: boolean) {
  const start = parisToUtc(record.day, record.hour);
  const end = new Date(start.getTime() + minutesOf(record) * 60000);
  const dayLabel = new Date(record.day + "T12:00:00Z").toLocaleDateString("fr-FR", {
    weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris",
  });
  const hourLabel = String(record.hour).slice(0, 5).replace(":", "h");
  const from = `Chez Mimi nails <${USER}>`;
  const email = one(record.client_email);
  const invite = ics(record, start, end);

  // 1. Google Agenda du salon
  await gcal({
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
  const client = new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: USER, password: PASS } },
  });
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
          `Pour modifier ou annuler : répondez à cet e-mail ou appelez le ${PHONE}.`, ``,
          `À bientôt,`, `Chez Mimi nails`,
        ].join("\n"),
        html: clientHtml(record, dayLabel, rangeLabel(record), googleLink(record, start, end)),
        attachments: [{ filename: "rendez-vous.ics", contentType: "text/calendar", encoding: "text", content: invite }],
      });
    }
  } finally {
    await client.close();
  }
}

Deno.serve(async (req) => {
  const got = (req.headers.get("x-webhook-secret") ?? "").trim();
  if (!SECRET || got !== SECRET.trim()) {
    console.log(`secret refusé : reçu ${got.length} caractères, attendu ${(SECRET ?? "").trim().length}`);
    return new Response("forbidden", { status: 403 });
  }
  const { record, old_record } = await req.json();
  const was = old_record?.status, now = record?.status;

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
});
