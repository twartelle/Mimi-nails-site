// Supabase Edge Function « push-notify » : notification sur le téléphone de la gérante.
// - Appelée par le déclencheur de la table slots : nouvelle demande (libre -> en attente).
// - Appelée depuis l'espace perso (utilisatrice connectée) : notification de test.
// - Chaque notification est aussi gardée 7 jours dans la table notifications (cloche de l'espace perso).
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const PUBLIC_KEY = "BEC8vmTQim06SmqWaLfczKyCpnEupMiq_zynnx7iLDu9EFSvHvDimwXp1lcAKF8xw04Au-ft-rhKr3kiDlfrFXE";
const ESPACE = "https://chezmiminails.com/espace-2ny389nhapcgkal4t79r";
const SECRET = Deno.env.get("WEBHOOK_SECRET");
const CORS = {
  "Access-Control-Allow-Origin": "https://chezmiminails.com",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function adminKey(): string {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"); if (k.default) return k.default; } catch { /* rien */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
const db = () => createClient(Deno.env.get("SUPABASE_URL")!, adminKey(), { auth: { persistSession: false } });
const one = (v: unknown) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 120);

async function pushAll(payload: Record<string, unknown>) {
  const d = db();
  // Copie dans le centre de notifications de l'espace perso (effacée au bout de 7 jours).
  const { error: le } = await d.from("notifications").insert({ title: String(payload.title ?? ""), body: String(payload.body ?? ""), tag: String(payload.tag ?? "info") });
  if (le) console.log("historique impossible :", le.message);
  const { data: key } = await d.rpc("vapid_private");
  if (!key) throw new Error("clé de notification introuvable");
  webpush.setVapidDetails("mailto:chezmiminails@gmail.com", PUBLIC_KEY, key);
  const { data: subs, error } = await d.from("push_subscriptions").select("*");
  if (error) throw error;
  let sent = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 86400, urgency: "high" });
      sent++;
    } catch (e: any) {
      console.log("envoi impossible :", e?.statusCode, String(e?.body ?? e).slice(0, 200));
      if (e?.statusCode === 404 || e?.statusCode === 410) await d.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
    }
  }
  return { sent, total: subs?.length ?? 0 };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  try {
    // 1. Déclencheur de la base (secret partagé).
    const got = (req.headers.get("x-webhook-secret") ?? "").trim();
    if (got && SECRET && got === SECRET.trim()) {
      const body = await req.json();
      // Notification envoyée par une autre fonction (rappel URSSAF, annulation par une cliente…).
      if (body.push?.title) {
        return json(await pushAll({ title: one(body.push.title), body: String(body.push.body ?? "").slice(0, 300), url: ESPACE, tag: one(body.push.tag || "info") }));
      }
      const { record: r, old_record: o } = body;
      if (o?.status !== "free" || r?.status !== "pending") return json({ ignored: true });
      const day = new Date(r.day + "T12:00:00Z").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" });
      const hour = String(r.hour).slice(0, 5).replace(":", "h");
      const res = await pushAll({
        title: `Nouvelle demande · ${one(r.client_name)}`,
        body: `${day} à ${hour}\n${one(r.service)}`,
        url: ESPACE, tag: "demande-" + r.id,
      });
      console.log("notification demande :", JSON.stringify(res));
      return json(res);
    }
    // 2. Test depuis l'espace perso (utilisatrice connectée).
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db().auth.getUser(token);
    if (!u?.user) return json({ error: "non autorisé" }, 401);
    const { data: adm } = await db().from("admin_users").select("user_id").eq("user_id", u.user.id).maybeSingle();
    if (!adm) return json({ error: "accès réservé" }, 403);
    const res = await pushAll({ title: "Chez Mimi nails", body: "Les notifications fonctionnent sur ce téléphone ✓", url: ESPACE, tag: "test" });
    return json(res);
  } catch (e) {
    console.log("erreur :", String(e));
    return json({ error: "erreur interne" }, 500);
  }
});
