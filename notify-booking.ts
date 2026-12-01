// Supabase Edge Function : envoie deux e-mails quand un créneau passe à « réservé ».
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const USER = Deno.env.get("GMAIL_USER")!;
const PASS = Deno.env.get("GMAIL_APP_PASSWORD")!;
const SECRET = Deno.env.get("WEBHOOK_SECRET");
const OWNER = Deno.env.get("OWNER_EMAIL") ?? USER;
const one = (v: unknown) => String(v ?? "").replace(/[\r\n]+/g, " ").slice(0, 500);

Deno.serve(async (req) => {
  const got = (req.headers.get("x-webhook-secret") ?? "").trim();
  if (!SECRET || got !== SECRET.trim()) {
    console.log(`secret refusé : reçu ${got.length} caractères, attendu ${(SECRET ?? "").trim().length}`);
    return new Response("forbidden", { status: 403 });
  }
  const { record, old_record } = await req.json();
  if (!record || record.status !== "booked" || old_record?.status === "booked") return new Response("ignored");

  const day = new Date(record.day + "T12:00:00").toLocaleDateString("fr-FR", {
    weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris",
  });
  const hour = String(record.hour).slice(0, 5);
  const from = `Chez Mimi nails <${USER}>`;
  const email = one(record.client_email);

  const client = new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: USER, password: PASS } },
  });
  try {
    await client.send({
      from, to: OWNER,
      subject: `Nouveau rendez-vous : ${day} à ${hour}`,
      content: [
        `Nouvelle réservation sur le site.`, ``,
        `Créneau : ${day} à ${hour}`,
        `Prestation : ${one(record.service)}`,
        `Prénom : ${one(record.client_name)}`,
        `Téléphone : ${one(record.client_contact)}`,
        `E-mail : ${email}`,
        record.message ? `Message : ${one(record.message)}` : "",
        ``, `À gérer dans votre espace : /admin.html`,
      ].join("\n"),
    });
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      await client.send({
        from, to: email, replyTo: USER,
        subject: "Votre rendez-vous chez Mimi nails",
        content: [
          `Bonjour ${one(record.client_name)},`, ``,
          `Votre demande est bien enregistrée :`,
          `${day} à ${hour} – ${one(record.service)}`, ``,
          `Mimi vous recontacte pour confirmer.`,
          `Adresse : rue Henri Fourmanoir, 59310 Nomain`,
          `Pour modifier ou annuler : répondez à cet e-mail ou appelez le 06 52 78 90 16.`, ``,
          `À bientôt,`, `Chez Mimi nails`,
        ].join("\n"),
      });
    }
  } finally {
    await client.close();
  }
  return new Response("ok");
});
