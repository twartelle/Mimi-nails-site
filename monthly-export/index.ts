// Supabase Edge Function « monthly-export » : relevé mensuel des opérations en PDF.
// - Le 1er du mois (pg_cron) : relevé du mois précédent, rangé dans le dossier privé « releves »
//   (lisible uniquement par la gérante), envoyé par e-mail, avec une notification sur son téléphone.
// - Depuis l'Espace personnel (gérante connectée) : relevé d'un mois choisi, à la demande.
// « Verify JWT » désactivé : la fonction vérifie elle-même le secret du déclencheur ou le compte de la gérante.
import * as PDFLib from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { buildPdf } from "./build.js";

const SITE = "https://chezmiminails.com";
const SECRET = Deno.env.get("WEBHOOK_SECRET") ?? "";
const USER = Deno.env.get("GMAIL_USER") ?? "";
const PASS = Deno.env.get("GMAIL_APP_PASSWORD") ?? "";
const BREVO_KEY = Deno.env.get("BREVO_SMTP_KEY") ?? "";
const BREVO_LOGIN = Deno.env.get("BREVO_SMTP_LOGIN") || "c6d96c001@smtp-brevo.com";
const FROM = `Chez Mimi nails <${BREVO_KEY ? "contact@chezmiminails.com" : USER}>`;
const OWNER = Deno.env.get("OWNER_EMAIL") ?? USER;
const CORS = {
  "Access-Control-Allow-Origin": SITE,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function adminKey(): string {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"); if (k.default) return k.default; } catch { /* rien */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
const db = () => createClient(Deno.env.get("SUPABASE_URL")!, adminKey(), { auth: { persistSession: false } });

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
const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const parisDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const lastDay = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const prevMonth = (iso: string) => { const [y, m] = iso.split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); };
const monthLabel = (ym: string) => { const s = new Date(ym + "-15T12:00:00Z").toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }); return s.charAt(0).toUpperCase() + s.slice(1); };
const longDate = (iso: string) => { const d = Number(iso.slice(8, 10)); return (d === 1 ? "1er" : String(d)) + " " + new Date(iso + "T12:00:00Z").toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }); };

let assets: any = null;
async function loadAssets() {
  if (assets) return assets;
  const get = async (p: string) => { const r = await fetch(SITE + p); if (!r.ok) throw new Error("fichier introuvable : " + p); return new Uint8Array(await r.arrayBuffer()); };
  const [regular, bold, serif, logo] = await Promise.all([get("/fonts/Figtree-Regular.ttf"), get("/fonts/Figtree-Bold.ttf"), get("/fonts/Fraunces-SemiBold.ttf"), get("/logo-rond.png")]);
  return (assets = { fonts: { regular, bold, serif }, logo });
}

async function makeReleve(ym: string, opts: { mail: boolean; push: boolean }) {
  const d = db();
  const from = ym + "-01", to = lastDay(ym);
  const { data: ops, error } = await d.from("ledger").select("op_date,kind,label,client,amount,method,envelope_id").gte("op_date", from).lte("op_date", to).order("op_date");
  if (error) throw error;
  const { data: envs } = await d.from("envelopes").select("id,name,pct,color,position").order("position");
  const { fonts, logo } = await loadAssets();
  const label = monthLabel(ym);
  const pdf: Uint8Array = await buildPdf({ PDFLib, fontkit, fonts, logo, data: { label, from, to, ops: ops ?? [], envs: envs ?? [], generated: longDate(parisDay()) } });
  const path = `${ym.slice(0, 4)}/releve-${ym}.pdf`;
  const up = await d.storage.from("releves").upload(path, pdf, { contentType: "application/pdf", upsert: true });
  if (up.error) throw up.error;
  const rec = (ops ?? []).filter((o: any) => o.kind === "recette").reduce((s: number, o: any) => s + Number(o.amount), 0);
  const total = rec.toFixed(2).replace(".", ",") + " €";
  if (opts.mail) {
    const c = new SMTPClient({
      connection: BREVO_KEY
        ? { hostname: "smtp-relay.brevo.com", port: 465, tls: true, auth: { username: BREVO_LOGIN, password: BREVO_KEY } }
        : { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: USER, password: PASS } },
    });
    try {
      await c.send({
        from: FROM, to: OWNER,
        subject: mimeSubject(`Votre relevé des opérations – ${label}`),
        content: [`Voici le relevé des opérations de ${label.toLowerCase()} (${(ops ?? []).length} opérations, ${total} encaissés).`, ``,
          `Il est aussi rangé dans votre Espace personnel, onglet Comptabilité, rubrique « Relevés mensuels ».`].join("\n"),
        html: `<div style="font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:22px;color:#4A2C1E">
<p>Voici le relevé des opérations de <b>${label.toLowerCase()}</b> : ${(ops ?? []).length} opérations, <b>${total}</b> encaissés.</p>
<p>Il est aussi rangé dans votre <a href="${SITE}/espace-2ny389nhapcgkal4t79r.html" style="color:#6B432F">Espace personnel</a>, onglet Comptabilité, rubrique « Relevés mensuels ».</p></div>`,
        attachments: [{ filename: `releve-chez-mimi-nails-${ym}.pdf`, contentType: "application/pdf", encoding: "base64", content: b64(pdf) }],
      });
    } finally {
      await c.close();
    }
  }
  if (opts.push) {
    try {
      await fetch(Deno.env.get("SUPABASE_URL") + "/functions/v1/push-notify", {
        method: "POST", headers: { "Content-Type": "application/json", "x-webhook-secret": SECRET },
        body: JSON.stringify({ push: { title: `Relevé de ${label.toLowerCase()} prêt`, body: `${total} encaissés · PDF rangé dans vos relevés et envoyé par e-mail.`, tag: "releve-" + ym } }),
      });
    } catch (e) { console.log("notification impossible :", String(e)); }
  }
  return { month: ym, path, operations: (ops ?? []).length, mailed: opts.mail };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  try {
    const body = await req.json().catch(() => ({}));
    const got = (req.headers.get("x-webhook-secret") ?? "").trim();
    if (got && SECRET && got === SECRET.trim()) {
      // Déclencheur mensuel : relevé du mois précédent, une seule fois (job_log).
      const ym = /^\d{4}-\d{2}$/.test(body.month ?? "") ? body.month : prevMonth(parisDay());
      const key = "releve-" + ym;
      if (!body.force) {
        const { error } = await db().from("job_log").insert({ key });
        if (error) return json({ skipped: "déjà fait", month: ym });
      }
      try {
        return json(await makeReleve(ym, { mail: body.mail !== false, push: body.push !== false }));
      } catch (e) {
        if (!body.force) await db().from("job_log").delete().eq("key", key);
        throw e;
      }
    }
    // Demande depuis l'Espace personnel : réservée à la gérante.
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db().auth.getUser(token);
    if (!u?.user) return json({ error: "non autorisé" }, 401);
    const { data: adm } = await db().from("admin_users").select("user_id").eq("user_id", u.user.id).maybeSingle();
    if (!adm) return json({ error: "accès réservé" }, 403);
    if (!/^\d{4}-\d{2}$/.test(body.month ?? "")) return json({ error: "mois invalide" }, 400);
    return json(await makeReleve(body.month, { mail: body.mail === true, push: false }));
  } catch (e) {
    console.log("erreur :", String(e));
    return json({ error: "erreur interne" }, 500);
  }
});
