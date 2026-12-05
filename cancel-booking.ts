// Supabase Edge Function « cancel-booking » : la cliente annule elle-même son rendez-vous
// grâce au lien signé de son e-mail de confirmation (page /annuler du site).
// - {action:"info"}   : détails du rendez-vous et possibilité d'annuler
// - {action:"cancel"} : libère le créneau ; la fonction notify-booking envoie alors les e-mails d'annulation
// Annulation en ligne possible jusqu'à 24 h avant ; après, la cliente doit appeler.
// « Verify JWT » désactivé : l'accès est protégé par la signature du lien (secret WEBHOOK_SECRET).
import { createClient } from "npm:@supabase/supabase-js@2";

const SECRET = Deno.env.get("WEBHOOK_SECRET") ?? "";
const LIMIT_HOURS = 24;
const CORS = {
  "Access-Control-Allow-Origin": "https://chezmiminails.com",
  "Access-Control-Allow-Headers": "apikey, content-type, x-client-info, authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function adminKey(): string {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"); if (k.default) return k.default; } catch { /* rien */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
const db = () => createClient(Deno.env.get("SUPABASE_URL")!, adminKey(), { auth: { persistSession: false } });

async function sign(msg: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 32);
}
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
// Heure de Paris -> instant UTC.
function parisToUtc(day: string, hour: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = String(hour).slice(0, 5).split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  return new Date(guess - (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - guess));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  try {
    const { i, b, t, action } = await req.json();
    if (!SECRET || typeof i !== "string" || !/^[0-9a-f-]{36}$/.test(i) || !/^\d{10,16}$/.test(String(b)) || typeof t !== "string") {
      return json({ error: "lien incomplet" }, 400);
    }
    if (!same(t, await sign(`annulation:${i}:${b}`))) return json({ error: "lien non valable" }, 403);
    const d = db();
    const { data: r } = await d.from("slots").select("id,day,hour,status,service,client_name,booked_at,duration").eq("id", i).maybeSingle();
    if (!r || r.status !== "booked" || new Date(r.booked_at ?? 0).getTime() !== Number(b)) {
      return json({ gone: true });
    }
    const hoursLeft = (parisToUtc(r.day, r.hour).getTime() - Date.now()) / 3600000;
    const info = {
      day: r.day, hour: String(r.hour).slice(0, 5), service: r.service, name: r.client_name,
      canCancel: hoursLeft >= LIMIT_HOURS, past: hoursLeft < 0,
    };
    if (action !== "cancel") return json(info);
    if (!info.canCancel) return json({ ...info, error: "trop tard" }, 409);

    // 1. On marque l'annulation comme venant de la cliente (pour l'e-mail de la gérante)…
    const { data: mark } = await d.from("slots").update({ client_cancel: true })
      .eq("id", i).eq("status", "booked").eq("booked_at", r.booked_at).select("id");
    if (!mark?.length) return json({ gone: true });
    // 2. …puis on libère le créneau (mêmes champs que le bouton « Annuler » de l'espace perso).
    const { error } = await d.from("slots").update({
      status: "free", service: null, client_name: null, client_contact: null, client_email: null, message: null,
      booked_at: null, photo: null, referral_code: null, reminded_for: null, client_cancel: false,
    }).eq("id", i).eq("status", "booked");
    if (error) {
      await d.from("slots").update({ client_cancel: false }).eq("id", i);
      throw error;
    }
    // 3. Notification sur le téléphone de la gérante.
    const label = new Date(r.day + "T12:00:00Z").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" });
    try {
      await fetch(Deno.env.get("SUPABASE_URL") + "/functions/v1/push-notify", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-webhook-secret": SECRET },
        body: JSON.stringify({ push: { title: `Annulation · ${String(r.client_name ?? "").slice(0, 60)}`, body: `${label} à ${info.hour.replace(":", "h")} – le créneau est de nouveau libre.`, tag: "annulation-" + i } }),
      });
    } catch (e) { console.log("notification impossible :", String(e)); }
    console.log("annulé par la cliente :", i);
    return json({ ...info, cancelled: true });
  } catch (e) {
    console.log("erreur :", String(e));
    return json({ error: "erreur interne" }, 500);
  }
});
