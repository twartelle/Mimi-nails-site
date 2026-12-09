// Image « Créneaux libres cette semaine » (story Instagram 1080 × 1920), en SVG.
// Utilisé par la fonction story-hebdo, puis converti en PNG.

export type Ligne = { jour: string; heures: string };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function storySvg(sousTitre: string, lignes: Ligne[], logo: string): string {
  const c = lignes.length > 4; // plus de 4 jours : version compacte
  const W = 1080, X0 = 75, X1 = 1005;
  let y = c ? 107 : 155;
  const parts: string[] = [];
  // Fond et cercles décoratifs
  parts.push(`<rect width="1080" height="1920" fill="#271A15"/>`,
    `<circle cx="80" cy="107" r="400" fill="#3E2C24"/>`,
    `<circle cx="1040" cy="387" r="200" fill="none" stroke="#8A6553" stroke-width="8"/>`,
    `<circle cx="27" cy="1360" r="160" fill="none" stroke="#5B3E3C" stroke-width="6.7"/>`,
    `<circle cx="1027" cy="1787" r="293" fill="#33241E"/>`);
  // Logo rond
  const L = c ? 160 : 208;
  parts.push(`<clipPath id="lc"><circle cx="${W / 2}" cy="${y + L / 2}" r="${L / 2}"/></clipPath>`,
    `<image href="${logo}" x="${(W - L) / 2}" y="${y}" width="${L}" height="${L}" clip-path="url(#lc)"/>`);
  y += L + (c ? 37 : 59);
  // Pastille (dates)
  const pill = esc(sousTitre.toUpperCase());
  const pw = Math.round(pill.length * 21.5 + 80), ph = 62;
  parts.push(`<rect x="${(W - pw) / 2}" y="${y}" width="${pw}" height="${ph}" rx="31" fill="#D9A39C"/>`,
    `<text x="${W / 2}" y="${y + 42}" text-anchor="middle" font-family="Figtree" font-weight="700" font-size="30" letter-spacing="4.9" fill="#271A15">${pill}</text>`);
  y += ph + 21;
  // Titre
  const T = c ? 91 : 112;
  parts.push(`<text text-anchor="middle" font-family="Fraunces" font-weight="600" font-size="${T}" letter-spacing="${-T * 0.015}" fill="#E8CBB6">` +
    `<tspan x="${W / 2}" y="${y + T * 0.8}">Créneaux libres</tspan><tspan x="${W / 2}" y="${y + T * 1.8}">cette semaine</tspan></text>`);
  y += T * 2 + (c ? 37 : 59);
  // Lignes jour / horaires
  const RH = c ? 96 : 131, gap = c ? 16 : 21, fj = c ? 45 : 51, fh = 40;
  for (const l of lignes) {
    parts.push(`<rect x="${X0}" y="${y}" width="${X1 - X0}" height="${RH}" rx="37" fill="#33241E" stroke="#5B3E3C" stroke-width="2.7"/>`,
      `<text x="${X0 + (c ? 37 : 43)}" y="${y + RH / 2 + fj * 0.33}" font-family="Fraunces" font-weight="600" font-size="${fj}" fill="#E8CBB6">${esc(l.jour)}</text>`,
      `<text x="${X1 - (c ? 37 : 43)}" y="${y + RH / 2 + fh * 0.35}" text-anchor="end" font-family="Figtree" font-weight="700" font-size="${fh}" fill="#F0E2D3">${esc(l.heures)}</text>`);
    y += RH + gap;
  }
  y += (c ? 37 : 59) - gap;
  // Pied
  parts.push(`<text text-anchor="middle" font-family="Figtree" font-size="39" fill="#C9B3A2">` +
    `<tspan x="${W / 2}" y="${y + 38}">Réservez en ligne en 2 minutes</tspan>` +
    `<tspan x="${W / 2}" y="${y + 94}" font-weight="700" fill="#F0E2D3">chezmiminails.com</tspan></text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">${parts.join("")}</svg>`;
}
