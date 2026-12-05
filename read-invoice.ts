// Supabase Edge Function : lit une facture (photo ou PDF) avec l'API Claude
// et renvoie date, fournisseur, objet, montant TTC et mode de paiement.
// Réservée au compte de la gérante : la fonction vérifie elle-même la connexion et le droit d'accès.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

let cors: Record<string, string> = {};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  cors = {
    "Access-Control-Allow-Origin": "https://chezmiminails.com",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
      req.headers.get("access-control-request-headers") ?? "authorization, x-client-info, apikey, content-type",
    "Access-Control-Max-Age": "86400",
  };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    return await handle(req);
  } catch (e) {
    console.log("erreur inattendue :", String(e));
    return json({ error: "erreur interne" }, 500);
  }
});

const TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const METHODS = ["carte", "especes", "virement", "cheque", "autre"];

const PROMPT = `Tu lis une facture ou un ticket de caisse français d'une prothésiste ongulaire (achat de produits, matériel, abonnement…).
Réponds UNIQUEMENT avec ce JSON, sans texte autour :
{"date":"AAAA-MM-JJ","fournisseur":"","objet":"","montant_ttc":0.00,"paiement":"carte|especes|virement|cheque|autre|inconnu","notes":""}
- "date" : date de la facture ou de l'achat.
- "fournisseur" : nom du magasin ou de l'entreprise.
- "objet" : ce qui a été acheté, en quelques mots (ex. « Vernis et limes »).
- "montant_ttc" : le TOTAL TTC payé, en euros (nombre, point décimal).
- "paiement" : le moyen de paiement s'il est écrit, sinon "inconnu".
- "notes" : tout doute de lecture. N'invente jamais un chiffre illisible : mets null.`;

async function handle(req: Request): Promise<Response> {
  const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return json({ error: "non connecté" }, 401);
  const { data: admin } = await supa.rpc("is_admin");
  if (admin !== true) return json({ error: "accès réservé" }, 403);
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return json({ error: "clé API absente" }, 500);

  const { file, type } = await req.json();
  if (typeof file !== "string" || file.length > 14_000_000 || !TYPES.includes(type)) {
    return json({ error: "fichier invalide" }, 400);
  }
  const part = type === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: type, data: file } }
    : { type: "image", source: { type: "base64", media_type: type, data: file } };

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: Deno.env.get("ANTHROPIC_MODEL") || "claude-opus-5-5",
      max_tokens: 1000,
      messages: [{ role: "user", content: [part, { type: "text", text: PROMPT }] }],
    }),
  });
  if (!r.ok) {
    console.log("Anthropic a refusé :", r.status, (await r.text()).slice(0, 300));
    return json({ error: `service de lecture : erreur ${r.status}` }, 502);
  }
  const out = await r.json();
  const text = (out.content ?? []).map((b: any) => b.text ?? "").join("");
  let p: any;
  try {
    p = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  } catch {
    console.log("réponse non JSON :", text.slice(0, 300));
    return json({ error: "réponse illisible" }, 502);
  }
  const amount = typeof p.montant_ttc === "number" ? p.montant_ttc : parseFloat(String(p.montant_ttc ?? "").replace(",", "."));
  const res = {
    date: /^\d{4}-\d{2}-\d{2}$/.test(p.date ?? "") ? p.date : null,
    supplier: String(p.fournisseur ?? "").slice(0, 80),
    object: String(p.objet ?? "").slice(0, 120),
    amount: Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) / 100 : null,
    method: METHODS.includes(p.paiement) ? p.paiement : null,
    notes: String(p.notes ?? "").slice(0, 300),
  };
  console.log("facture lue :", JSON.stringify(res));
  return json(res);
}
