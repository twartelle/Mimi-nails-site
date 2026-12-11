// Reçu client (note de prestation) en PDF A5, créé côté serveur à l'encaissement.
// Mentions : date d'émission, nom et adresse de l'entreprise, SIRET, nom de la cliente,
// date et lieu de la prestation, détail ligne par ligne avec les prix, total payé, moyen de paiement,
// « TVA non applicable, art. 293 B du CGI ».
import { PDFDocument, rgb } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";

const SITE = "https://chezmiminails.com";
export const SALON = {
  name: "Chez Mimi nails",
  owner: "Zoé Mouchon EI · Prothésiste ongulaire",
  address: "26 rue Henri Fourmanoir, 59310 Nomain",
  contact: "06 52 78 90 16 · chezmiminails@gmail.com",
  siret: "SIRET 130 861 495 00013",
};

export type Line = { label: string; amount: number };
export type ReceiptData = {
  no: string;              // R2026-0004
  issued: string;          // date d'émission AAAA-MM-JJ
  client: string;          // nom de la cliente (vide : non affiché)
  day: string;             // date de la prestation AAAA-MM-JJ
  hour: string;            // HH:MM
  service: string;         // texte de la réservation, ex. « Gel / Remplissage gel (40€) + nail art (prix sur devis) »
  total: number;           // montant encaissé
  method: string;          // carte, especes, virement…
};

const METHODS: Record<string, string> = {
  carte: "carte bancaire", cb: "carte bancaire", especes: "espèces", espece: "espèces", "espèces": "espèces",
  virement: "virement", cheque: "chèque", "chèque": "chèque", lydia: "Lydia", paypal: "PayPal", wero: "Wero",
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// « Gel / Remplissage gel (40€) + french / chrome (5€) + nail art (prix sur devis) » -> lignes avec prix.
// La différence avec le montant encaissé devient le prix du nail art (sur devis), ou une remise (fidélité, parrainage).
export function receiptLines(service: string, total: number): Line[] {
  const parts = String(service || "Prestation").split(/\s+\+\s+/).map((p) => p.trim()).filter(Boolean);
  const lines: (Line & { quote?: boolean })[] = parts.map((p) => {
    const m = p.match(/\((\d+(?:[.,]\d+)?)\s*€\)/);
    const quote = /devis/i.test(p);
    const label = cap(p.replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim());
    return { label, amount: m ? Number(m[1].replace(",", ".")) : 0, quote: quote || !m };
  });
  const known = lines.reduce((s, l) => s + l.amount, 0);
  const diff = Math.round((total - known) * 100) / 100;
  const quoted = lines.filter((l) => l.quote);
  if (diff > 0) {
    if (quoted.length) quoted[quoted.length - 1].amount += diff;
    else lines.push({ label: "Supplément", amount: diff });
  } else if (diff < 0) {
    lines.push({ label: "Remise (fidélité / parrainage)", amount: diff });
  }
  // une ligne sur devis restée à 0 € : on la garde, sans prix séparé
  return lines.map(({ label, amount }) => ({ label, amount }));
}

const frDate = (iso: string, withDay = false) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString("fr-FR", {
    ...(withDay ? { weekday: "long" } : {}), day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris",
  });
const eur = (n: number) => (n < 0 ? "−" : "") + Math.abs(n).toFixed(2).replace(".", ",") + " €";
// caractères absents de certaines polices
const clean = (s: string) => String(s ?? "").replace(/[  ]/g, " ").replace(/[‘’]/g, "'");

let fontCache: Uint8Array[] | null = null;
async function assets() {
  if (fontCache) return fontCache;
  const get = async (p: string) => new Uint8Array(await (await fetch(SITE + p)).arrayBuffer());
  fontCache = await Promise.all([
    get("/fonts/Figtree-Regular.ttf"), get("/fonts/Figtree-Bold.ttf"), get("/fonts/Fraunces-SemiBold.ttf"), get("/logo-rond.png"),
  ]);
  return fontCache;
}

export async function receiptPdf(r: ReceiptData): Promise<Uint8Array> {
  const [regB, boldB, serifB, logoB] = await assets();
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(`Reçu ${r.no} – ${SALON.name}`); pdf.setAuthor(SALON.name); pdf.setLanguage("fr-FR");
  const reg = await pdf.embedFont(regB, { subset: true });
  const bold = await pdf.embedFont(boldB, { subset: true });
  const serif = await pdf.embedFont(serifB, { subset: true });
  const logo = await pdf.embedPng(logoB);
  const W = 419.53, H = 595.28;              // A5 en points
  const page = pdf.addPage([W, H]);
  const L = 38, R = W - 38;
  const brown = rgb(107 / 255, 67 / 255, 47 / 255), text = rgb(90 / 255, 58 / 255, 42 / 255), muted = rgb(125 / 255, 98 / 255, 83 / 255);
  const line = rgb(217 / 255, 199 / 255, 182 / 255), band = rgb(243 / 255, 235 / 255, 224 / 255);
  const T = (s: string, x: number, y: number, size: number, font = reg, color = text, align: "l" | "r" | "c" = "l") => {
    s = clean(s);
    const w = font.widthOfTextAtSize(s, size);
    page.drawText(s, { x: align === "r" ? x - w : align === "c" ? x - w / 2 : x, y, size, font, color });
  };
  // en-tête
  let y = H - 40;
  page.drawImage(logo, { x: L, y: y - 34, width: 40, height: 40 });
  T(SALON.name, L + 50, y - 12, 17, serif, brown);
  T("Prothésiste ongulaire", L + 50, y - 27, 9.5, reg, muted);
  T("REÇU", R, y - 8, 14, bold, brown, "r");
  T(`N° ${r.no}`, R, y - 23, 9.5, reg, text, "r");
  T(`Émis le ${frDate(r.issued)}`, R, y - 36, 9.5, reg, text, "r");
  y -= 62;
  for (const s of [`${SALON.owner}`, SALON.address, `${SALON.contact} · ${SALON.siret}`]) { T(s, L, y, 9, reg, muted); y -= 12.5; }
  y -= 6;
  page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 0.8, color: line });
  y -= 18;
  // cliente, date et lieu
  const rows: [string, string][] = [];
  if (r.client) rows.push(["Cliente :", r.client]);
  rows.push(["Prestation :", `${frDate(r.day, true)} à ${r.hour.slice(0, 5).replace(":", "h")}`]);
  rows.push(["Lieu :", `au salon, ${SALON.address}`]);
  for (const [k, v] of rows) { T(k, L, y, 10, reg, muted); T(v, L + 66, y, 10, k === "Cliente :" ? bold : reg, text); y -= 15; }
  y -= 8;
  // détail
  page.drawRectangle({ x: L, y: y - 6, width: R - L, height: 20, color: band });
  T("Détail", L + 8, y, 10, bold, text); T("Prix", R - 8, y, 10, bold, text, "r");
  y -= 22;
  const lines = receiptLines(r.service, r.total);
  for (const l of lines) {
    // coupe les libellés trop longs
    const words = clean(l.label).split(" "); const out: string[] = []; let cur = "";
    for (const w of words) { const t = cur ? cur + " " + w : w; if (reg.widthOfTextAtSize(t, 10) > R - L - 90) { out.push(cur); cur = w; } else cur = t; }
    if (cur) out.push(cur);
    out.forEach((s, i) => T(s, L + 8, y - i * 13, 10, reg, text));
    T(l.amount ? eur(l.amount) : "inclus", R - 8, y, 10, reg, l.amount < 0 ? brown : text, "r");
    y -= 13 * out.length + 6;
    page.drawLine({ start: { x: L, y: y + 2 }, end: { x: R, y: y + 2 }, thickness: 0.5, color: line });
    y -= 10;
  }
  y -= 4;
  T("Total payé", L + 8, y, 13, bold, text); T(eur(r.total), R - 8, y, 13, bold, text, "r");
  y -= 18;
  T(`Réglé par ${METHODS[String(r.method || "").toLowerCase()] ?? (r.method || "—")}, le ${frDate(r.issued)}.`, L + 8, y, 9.5, reg, muted);
  y -= 15;
  T("TVA non applicable, art. 293 B du CGI.", L + 8, y, 9, reg, muted);
  // pied
  page.drawLine({ start: { x: L, y: 62 }, end: { x: R, y: 62 }, thickness: 0.8, color: line });
  T("Merci pour votre confiance !", W / 2, 44, 12, serif, brown, "c");
  T("chezmiminails.com · Exemplaire cliente – double conservé par le salon", W / 2, 30, 8.5, reg, muted, "c");
  return await pdf.save();
}
