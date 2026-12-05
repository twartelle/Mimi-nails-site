// Supabase Edge Function « unsubscribe » : désinscription des e-mails de remerciement et d'offres.
// Lien signé : ?e=<e-mail>&t=<jeton HMAC>. Accepte la page du site (JSON) et le désabonnement
// « en un clic » des messageries (POST List-Unsubscribe=One-Click).
import { createClient } from "npm:@supabase/supabase-js@2";

const SECRET = Deno.env.get("WEBHOOK_SECRET") ?? "";
const CORS = {
  "Access-Control-Allow-Origin": "https://chezmiminails.com",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function adminKey(): string {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"); if (k.default) return k.default; } catch { /* rien */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
async function sign(email: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("desinscription:" + email)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 32);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  if (req.method !== "POST") return json({ error: "méthode" }, 405);
  const url = new URL(req.url);
  let e = url.searchParams.get("e") ?? "", t = url.searchParams.get("t") ?? "";
  if (!e && (req.headers.get("content-type") ?? "").includes("application/json")) {
    try { const b = await req.json(); e = String(b.e ?? ""); t = String(b.t ?? ""); } catch { /* rien */ }
  }
  const email = e.trim().toLowerCase();
  if (!SECRET || !email.includes("@") || email.length > 120 || t !== await sign(email)) return json({ error: "lien non valable" }, 400);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, adminKey(), { auth: { persistSession: false } });
  const { error } = await db.from("email_optout").upsert({ email });
  if (error) { console.log("désinscription impossible :", error.message); return json({ error: "erreur" }, 500); }
  console.log("désinscription enregistrée");
  return json({ ok: true });
});
