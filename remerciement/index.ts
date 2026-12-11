// Supabase Edge Function « remerciement » (déclencheur sur la table ledger, encaissement d'un rendez-vous) :
// e-mail de remerciement à la cliente (fidélité, parrainage, avis Google) avec son reçu numéroté en PDF joint.
// Le double du reçu est rangé dans le stockage privé « recus » (conservé au moins 2 ans).
// {"job":"test_recu"} : envoie seulement ce mail à la gérante, marqué « TEST », avec un reçu d'essai (rien n'est enregistré).
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { receiptPdf } from "./recu.ts";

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
const SITE = "https://chezmiminails.com";
const LOGO = Deno.env.get("LOGO_URL") ?? "https://chezmiminails.com/logo-rond.png";
const REVIEWS = "https://g.page/r/CbaGeW4ZalWOEAE/review";
const INSTAGRAM = "https://www.instagram.com/chez.mimi.nails";
const ADDRESS = "26 rue Henri Fourmanoir, 59310 Nomain";

const one = (v: unknown) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 500);
const esc = (v: unknown) =>
  one(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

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

function button(href: string, label: string, filled: boolean) {
  const bg = filled ? "#6B432F" : "#FBF7F1";
  const fg = filled ? "#FBF7F1" : "#6B432F";
  return `<a href="${href}" style="display:inline-block;background:${bg};color:${fg};border:1px solid #6B432F;` +
    `border-radius:999px;padding:12px 22px;font:600 15px Helvetica,Arial,sans-serif;text-decoration:none;margin:4px 2px">${label}</a>`;
}

const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
function smtp() {
  return new SMTPClient({
    connection: BREVO_KEY
      ? { hostname: "smtp-relay.brevo.com", port: 465, tls: true, auth: { username: BREVO_LOGIN, password: BREVO_KEY } }
      : { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: USER, password: PASS } },
  });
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
  const receipt = await makeReceipt(d, ledgerId, r);
  const c = smtp();
  try {
    await thankMail(c, r, email, visit, ref, unsub, receipt);
    console.log("remerciement envoyé");
  } catch (e) {
    console.log("remerciement non envoyé :", String(e));
    await d.from("slots").update({ thanked_at: null }).eq("id", slotId);
  } finally {
    await c.close();
  }
}

// Reçu numéroté de l'encaissement : numéro attribué une seule fois, PDF rangé dans le stockage « recus »
// (double conservé au moins 2 ans), puis joint au remerciement. En cas d'échec, le remerciement part sans reçu.
type Receipt = { no: string; pdf: Uint8Array };
async function makeReceipt(d: any, ledgerId: string, r: any): Promise<Receipt | null> {
  try {
    const { data: no, error: ne } = await d.rpc("receipt_number_srv", { p_id: ledgerId });
    if (ne) throw new Error(ne.message);
    const { data: op } = await d.from("ledger").select("op_date,client,amount,method,label").eq("id", ledgerId).maybeSingle();
    const pdf = await receiptPdf({
      no, issued: parisToday(), client: one(op?.client || r.client_name), day: r.day, hour: String(r.hour),
      service: one(r.service || op?.label), total: Number(op?.amount ?? 0), method: String(op?.method ?? ""),
    });
    const { error: ue } = await d.storage.from("recus").upload(`${String(no).slice(1, 5)}/${no}.pdf`, pdf, { contentType: "application/pdf", upsert: true });
    if (ue) console.log("copie du reçu non rangée :", ue.message);
    return { no, pdf };
  } catch (e) {
    console.log("reçu non créé :", String(e));
    return null;
  }
}
function parisToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
}
function pdfBase64(u: Uint8Array) {
  let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

// E-mail de remerciement (aussi utilisé par l'envoi de test), avec le reçu PDF joint quand il existe.
async function thankMail(c: any, r: any, email: string, visit: number, ref: Ref | null, unsub: { page: string; oneClick: string }, receipt: Receipt | null = null) {
  await c.send({
      from: FROM, to: email, replyTo: USER,
      subject: mimeSubject(`Merci pour votre visite chez Mimi nails`),
      content: [
        `Bonjour ${one(r.client_name)},`, ``,
        `Merci pour votre visite et pour votre confiance ! J'espère que vos nouveaux ongles vous plaisent.`, ``,
        ...(receipt ? [`Votre reçu n° ${receipt.no} est joint à cet e-mail (PDF).`, ``] : []),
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
      html: thanksHtml(r, visit, ref, unsub.page, receipt?.no ?? ""),
      ...(receipt ? { attachments: [{ filename: `recu-${receipt.no}.pdf`, contentType: "application/pdf", encoding: "base64", content: pdfBase64(receipt.pdf) }] } : {}),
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
async function unsubLinks(email: string) {
  const e = email.toLowerCase();
  const t = await sign("desinscription:" + e);
  const q = `e=${encodeURIComponent(e)}&t=${t}`;
  return { page: `${SITE}/desinscription?${q}`, oneClick: `https://jxwoodkzinmskagkjyce.supabase.co/functions/v1/unsubscribe?${q}` };
}

function thanksHtml(r: any, visit: number, ref: Ref | null = null, unsub = "", receiptNo = "") {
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
${receiptNo ? `<p style="margin:18px 0 0;padding-top:14px;border-top:1px solid #E2D2C2;font-family:Helvetica,Arial,sans-serif;font-size:14px;line-height:21px;color:#7D6253">📎 Votre reçu n° <b style="color:#5A3A2A">${esc(receiptNo)}</b> est joint à cet e-mail (PDF).</p>` : ""}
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

// Reçu d'essai : numéro « TEST-0001 », rien n'est enregistré ni rangé.
async function testReceipt(r: any): Promise<Receipt> {
  return { no: "TEST-0001", pdf: await receiptPdf({ no: "TEST-0001", issued: parisToday(), client: one(r.client_name), day: r.day, hour: String(r.hour), service: r.service, total: 52, method: "carte" }) };
}
// {"job":"test_recu"} : seulement le remerciement avec reçu, envoyé à la gérante (objet « TEST - »).
async function sendTestReceipt() {
  const r = {
    id: "00000000-0000-4000-8000-000000000000", day: parisToday(), hour: "15:00:00", status: "booked",
    service: "Gel / Remplissage gel (40€) + french / chrome (5€) + nail art (prix sur devis)", client_name: "Julie (test)",
    client_contact: "06 12 34 56 48", client_email: OWNER, duration: 120, booked_at: new Date().toISOString(),
  };
  const ref = { code: "TEST-JULIE", link: `${SITE}/?parrain=TEST-JULIE#reserver`, forNew: 5, forSponsor: 5 };
  const unsub = await unsubLinks("test@example.com");
  TEST = true;
  const c = smtp();
  try { await thankMail(c, r, OWNER, 3, ref, unsub, await testReceipt(r)); } finally { await c.close(); TEST = false; }
  return { sent: OWNER };
}

Deno.serve(async (req) => {
  const got = (req.headers.get("x-webhook-secret") ?? "").trim();
  if (!SECRET || got !== SECRET.trim()) return new Response("forbidden", { status: 403 });
  const body = await req.json();
  if (body.job === "test_recu") return Response.json(await sendTestReceipt());
  const record = body.record;
  if (body.table === "ledger" && body.type === "INSERT" && record?.kind === "recette" && record?.slot_id) {
    // @ts-ignore EdgeRuntime est fourni par Supabase
    EdgeRuntime.waitUntil(thank(record.id, record.slot_id));
    return new Response("thanks scheduled");
  }
  return new Response("ignored");
});
