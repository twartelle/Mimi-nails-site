// Supabase Edge Function « book » : demande de rendez-vous depuis le site, protégée contre les robots.
// Vérifie le jeton Cloudflare Turnstile, puis appelle book_slot avec la clé serveur
// (book_slot n'est plus appelable directement depuis le site).
// « Verify JWT » désactivé : la fonction est publique, la protection vient de Turnstile.
import { createClient } from "npm:@supabase/supabase-js@2";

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
let secret = "";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  try {
    const b = await req.json();
    const d = db();
    if (!secret) { const { data } = await d.rpc("turnstile_secret"); secret = data ?? ""; }
    if (!secret) { console.log("clé Turnstile absente"); return json({ error: "configuration" }, 500); }
    if (typeof b.token !== "string" || !b.token) return json({ error: "robot" }, 403);
    const form = new FormData();
    form.append("secret", secret);
    form.append("response", b.token);
    const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (ip) form.append("remoteip", ip);
    const v = await (await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form })).json();
    if (!v.success) { console.log("Turnstile refusé :", JSON.stringify(v["error-codes"] ?? [])); return json({ error: "robot" }, 403); }
    const s = (x: unknown, n: number) => (typeof x === "string" ? x.slice(0, n) : null);
    // Données invalides : réponse distincte de « créneau pris », pour afficher le bon message.
    const len = (x: unknown) => (typeof x === "string" ? x.trim().length : 0);
    if (len(b.p_name) < 1 || len(b.p_name) > 80 || len(b.p_contact) < 3 || len(b.p_contact) > 120
        || len(b.p_email) < 5 || len(b.p_email) > 120 || !/^[^\s@]+@[^\s@]+$/.test(String(b.p_email).trim())
        || (typeof b.p_message === "string" && b.p_message.length > 500)) {
      return json({ error: "donnees" }, 400);
    }
    // Photo d'inspiration : envoyée avec la demande, et enregistrée seulement après la vérification anti-robot.
    let photo = s(b.p_photo, 200);
    if (typeof b.photo === "string" && b.photo) {
      photo = null;
      try {
        const bin = atob(b.photo.slice(0, 7_000_000));
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        if (bytes.length <= 5_000_000 && bytes[0] === 0xff && bytes[1] === 0xd8) {
          const path = `inspi/${crypto.randomUUID()}.jpg`;
          const up = await d.storage.from("inspirations").upload(path, bytes, { contentType: "image/jpeg", upsert: false });
          if (up.error) console.log("photo non enregistrée :", up.error.message); else photo = path;
        }
      } catch (e) { console.log("photo illisible :", String(e)); }
    }
    const { data, error } = await d.rpc("book_slot", {
      p_day: s(b.p_day, 10), p_hour: s(b.p_hour, 8), p_service: s(b.p_service, 200), p_nail_art: b.p_nail_art === true,
      p_name: s(b.p_name, 200), p_contact: s(b.p_contact, 200), p_email: s(b.p_email, 200), p_message: s(b.p_message, 2000),
      p_patch: b.p_patch === true, p_french: b.p_french === true, p_photo: photo, p_referral: s(b.p_referral, 40),
    });
    if (error) { console.log("book_slot :", error.message); return json({ error: "reservation" }, 400); }
    // Demande refusée : la photo déjà enregistrée ne sert à rien, on la supprime.
    if (data !== true && photo && photo !== b.p_photo) await d.storage.from("inspirations").remove([photo]);
    return json({ data, photo: !!photo });
  } catch (e) {
    console.log("erreur :", String(e));
    return json({ error: "erreur interne" }, 500);
  }
});
