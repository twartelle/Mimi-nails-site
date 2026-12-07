// Relevé mensuel des opérations en PDF (maquette 2 « bandeau sombre »).
// buildPdf({ PDFLib, fontkit, fonts, logo, data }) -> Uint8Array
// data = { label: "Novembre 2026", from: "2026-11-01", to: "2026-11-30", ops: [{op_date, kind, label, client, amount, method, envelope_id}], envs: [{id, name, pct, color}], generated: "1er décembre 2026" }
export async function buildPdf({ PDFLib, fontkit, fonts, logo, data }) {
  const { PDFDocument, rgb } = PDFLib;
  const hex = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
  const C = {
    paper: hex("#FBF7F1"), band: hex("#271A15"), band2: hex("#33241E"), rose: hex("#D9A39C"), title: hex("#E8CBB6"),
    cream: hex("#F0E2D3"), soft: hex("#C9B3A2"), text: hex("#4A2C1E"), brown: hex("#6B432F"), muted: hex("#7D6253"),
    line: hex("#E2D3C4"), card: hex("#F3EBE0"), pink: hex("#EBCFCB"),
  };
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`Relevé des opérations – ${data.label} – Chez Mimi nails`);
  doc.setAuthor("Chez Mimi nails");
  doc.setCreator("chezmiminails.com");
  doc.setLanguage("fr-FR");
  const F = {
    reg: await doc.embedFont(fonts.regular, { subset: true }),
    bold: await doc.embedFont(fonts.bold, { subset: true }),
    serif: await doc.embedFont(fonts.serif, { subset: true }),
  };
  const img = logo ? await doc.embedPng(logo) : null;
  const W = 595.28, H = 841.89, M = 45;

  const eur = (n) => {
    const v = Math.round(n * 100) / 100, s = Math.abs(v).toFixed(2).split(".");
    return (v < 0 ? "−" : "") + s[0].replace(/\B(?=(\d{3})+(?!\d))/g, " ") + "," + s[1] + " €";
  };
  const dfr = (iso) => iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4);
  const MLAB = { carte: "Carte", especes: "Espèces", virement: "Virement", cheque: "Chèque", autre: "Autre" };
  const fit = (t, font, size, max) => {
    t = String(t ?? "");
    if (font.widthOfTextAtSize(t, size) <= max) return t;
    while (t.length > 1 && font.widthOfTextAtSize(t + "…", size) > max) t = t.slice(0, -1);
    return t + "…";
  };

  const rec = data.ops.filter((o) => o.kind === "recette");
  const dep = data.ops.filter((o) => o.kind === "depense");
  const recM = rec.reduce((s, o) => s + Number(o.amount), 0);
  const depM = dep.reduce((s, o) => s + Number(o.amount), 0);
  let aside = 0, inEnv = 0;
  const envRows = data.envs.map((e) => {
    const amt = Math.round(recM * Number(e.pct)) / 100;
    aside += amt;
    inEnv += dep.filter((o) => o.envelope_id === e.id).reduce((s, o) => s + Number(o.amount), 0);
    return { ...e, amt };
  });
  const rest = recM - aside - (depM - inEnv);

  const pages = [];
  const newPage = () => { const p = doc.addPage([W, H]); p.drawRectangle({ x: 0, y: 0, width: W, height: H, color: C.paper }); pages.push(p); return p; };
  const text = (p, t, x, y, size, font, color, opts = {}) => {
    let xx = x;
    if (opts.align === "right") xx = x - font.widthOfTextAtSize(t, size);
    if (opts.align === "center") xx = x - font.widthOfTextAtSize(t, size) / 2;
    p.drawText(t, { x: xx, y, size, font, color });
  };
  const label = (p, t, x, y, color, opts) => text(p, t.toUpperCase(), x, y, 7.5, F.bold, color, opts);

  // ---------- Page 1 : bandeau ----------
  let p = newPage();
  const bandH = 118;
  p.drawRectangle({ x: 0, y: H - bandH, width: W, height: bandH, color: C.band });
  p.drawCircle({ x: W - 40, y: H - 10, size: 100, color: C.band2 });
  if (img) {
    p.drawCircle({ x: M + 34, y: H - bandH / 2, size: 34, color: C.cream });
    p.drawImage(img, { x: M, y: H - bandH / 2 - 34, width: 68, height: 68 });
  }
  label(p, "Bilan du mois", M + 86, H - 46, C.rose);
  text(p, data.label, M + 86, H - 80, 30, F.serif, C.title);
  label(p, "Chiffre d’affaires", W - M, H - 46, C.soft, { align: "right" });
  text(p, eur(recM).replace(",00 €", " €"), W - M, H - 80, 28, F.serif, C.cream, { align: "right" });

  // ---------- Chiffres clés ----------
  let y = H - bandH - 22;
  const kw = (W - 2 * M - 2 * 8) / 3, kh = 64;
  [["Encaissements", String(rec.length), rec.length > 1 ? "rendez-vous payés" : "rendez-vous payé", C.card],
   ["Dépenses", eur(depM), dep.length ? `${dep.length} achat${dep.length > 1 ? "s" : ""}` : "aucune ce mois-ci", C.card],
   ["Reste pour vous", eur(rest), "après sous-comptes", C.pink]].forEach((k, i) => {
    const x = M + i * (kw + 8);
    p.drawRectangle({ x, y: y - kh, width: kw, height: kh, color: k[3] });
    label(p, k[0], x + 12, y - 17, C.text);
    text(p, k[1], x + 12, y - 40, 19, F.serif, C.brown);
    text(p, k[2], x + 12, y - 55, 8.5, F.reg, C.muted);
  });
  y -= kh + 26;

  // ---------- Sous-comptes ----------
  text(p, "Répartition dans vos sous-comptes", M, y, 14, F.serif, C.brown);
  y -= 16;
  const bw = W - 2 * M;
  p.drawRectangle({ x: M, y: y - 10, width: bw, height: 10, color: C.pink });
  let bx = M;
  if (recM > 0) envRows.forEach((e) => { const w = bw * Number(e.pct) / 100; p.drawRectangle({ x: bx, y: y - 10, width: w, height: 10, color: hex(e.color || "#6B432F") }); bx += w; });
  y -= 26;
  const leg = [...envRows.map((e) => [e.name + " (" + String(Number(e.pct)).replace(".", ",") + " %)", eur(e.amt), hex(e.color || "#6B432F")]), ["Reste pour vous", eur(rest), C.pink]];
  const colW = (bw - 30) / 2;
  leg.forEach((l, i) => {
    const x = M + (i % 2) * (colW + 30), yy = y - Math.floor(i / 2) * 16;
    p.drawRectangle({ x, y: yy - 1, width: 7, height: 7, color: l[2] });
    text(p, fit(l[0], F.reg, 9.5, colW - 80), x + 13, yy, 9.5, F.reg, C.text);
    text(p, l[1], x + colW, yy, 9.5, F.bold, C.text, { align: "right" });
  });
  y -= Math.ceil(leg.length / 2) * 16 + 18;

  // ---------- Tableau ----------
  const cols = [{ t: "Date", w: 70 }, { t: "Type", w: 52 }, { t: "Libellé", w: 168 }, { t: "Cliente", w: 88 }, { t: "Paiement", w: 62 }, { t: "Montant", w: bw - 70 - 52 - 168 - 88 - 62, right: true }];
  const head = (pg, yy) => {
    pg.drawRectangle({ x: M, y: yy - 20, width: bw, height: 20, color: C.pink });
    let x = M;
    cols.forEach((c) => { label(pg, c.t, c.right ? x + c.w - 8 : x + 8, yy - 13, C.brown, c.right ? { align: "right" } : {}); x += c.w; });
    return yy - 20;
  };
  text(p, "Opérations", M, y, 14, F.serif, C.brown);
  y = head(p, y - 10);
  const footerY = 58, rowH = 21;
  const rows = [...data.ops].sort((a, b) => (a.op_date + a.kind).localeCompare(b.op_date + b.kind));
  if (!rows.length) {
    text(p, "Aucune opération ce mois-ci.", M + 8, y - 15, 9.5, F.reg, C.muted);
    y -= rowH;
  }
  rows.forEach((o) => {
    if (y - rowH < footerY + 40) {
      p = newPage();
      label(p, "Chez Mimi nails · Relevé " + data.label + " (suite)", M, H - 50, C.muted);
      y = head(p, H - 62);
    }
    let x = M; const yy = y - 14;
    const isDep = o.kind === "depense";
    const vals = [dfr(o.op_date), isDep ? "Dépense" : "Recette", o.label || "", o.client || "—", MLAB[o.method] || o.method || "—", (isDep ? "− " : "") + eur(Number(o.amount))];
    cols.forEach((c, i) => {
      const font = i === 5 ? F.bold : F.reg, size = 9.5;
      const v = fit(vals[i], font, size, c.w - 14);
      const col = (vals[i] === "—") ? C.muted : C.text;
      text(p, v, c.right ? x + c.w - 8 : x + 8, yy, size, font, col, c.right ? { align: "right" } : {});
      x += c.w;
    });
    p.drawLine({ start: { x: M, y: y - rowH }, end: { x: W - M, y: y - rowH }, thickness: 0.6, color: C.line });
    y -= rowH;
  });
  if (y - 60 < footerY + 20) { p = newPage(); y = H - 60; }
  y -= 8;
  [["Total des recettes", eur(recM)], ["Total des dépenses", depM ? "− " + eur(depM) : eur(0)]].forEach((t, i) => {
    text(p, t[0], M + 8, y - 14 - i * 20, 10, F.bold, C.text);
    text(p, t[1], W - M - 8, y - 15 - i * 20, i ? 11 : 13, F.serif, C.brown, { align: "right" });
  });

  // ---------- Pied de page ----------
  const foot = "Chez Mimi nails · Zoé Mouchon EI · SIRET 130 861 495 00013 · 26 rue Henri Fourmanoir, 59310 Nomain · TVA non applicable, art. 293 B du CGI";
  pages.forEach((pg, i) => {
    pg.drawLine({ start: { x: M, y: 44 }, end: { x: W - M, y: 44 }, thickness: 0.6, color: C.line });
    text(pg, fit(foot, F.reg, 7, W - 2 * M - 60), M, 32, 7, F.reg, C.muted);
    text(pg, `Page ${i + 1} / ${pages.length}`, W - M, 32, 7, F.reg, C.muted, { align: "right" });
    text(pg, `Du ${dfr(data.from)} au ${dfr(data.to)} · édité automatiquement le ${data.generated}`, M, 21, 7, F.reg, C.muted);
  });
  return await doc.save();
}
