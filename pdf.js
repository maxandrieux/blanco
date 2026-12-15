// Pages caviardées : dessin des cadres sur les images des pages, et PDF fait de ces images (aucun texte caché dessous).

export function rectangles(page, spans) {
  // Pour chaque span, la part des boîtes de mots qu'il couvre, au prorata des caractères.
  const out = [];
  for (const s of spans) {
    for (const b of page.boites) {
      if (b.fin <= s.debut || b.debut >= s.fin || b.fin === b.debut) continue;
      const n = b.fin - b.debut, a = Math.max(s.debut, b.debut) - b.debut, z = Math.min(s.fin, b.fin) - b.debut;
      const fa = b.cum ? b.cum[a] : a / n, fz = b.cum ? b.cum[z] : z / n;
      // marge généreuse sur les côtés : mieux vaut couvrir un bout de lettre voisine qu'en laisser dépasser une
      const mx = b.h * 0.3, my = b.h * 0.1;
      out.push({ x: b.x + b.l * fa - mx, y: b.y - my, l: b.l * (fz - fa) + 2 * mx, h: b.h + 2 * my });
    }
  }
  return out;
}

export function dessiner(toile, page, spans) {
  toile.width = page.largeur; toile.height = page.hauteur;
  const ctx = toile.getContext("2d");
  ctx.drawImage(page.image, 0, 0);
  ctx.fillStyle = "#111114";
  for (const r of rectangles(page, spans)) ctx.fillRect(Math.floor(r.x), Math.floor(r.y), Math.ceil(r.l), Math.ceil(r.h));
}

export async function fabriquerPdf(pages, spans) {
  const enc = new TextEncoder();
  const morceaux = [], decalages = [];
  let taille = 0;
  const ecrire = x => { const o = typeof x === "string" ? enc.encode(x) : x; morceaux.push(o); taille += o.length; };
  const objet = (n, corps) => { decalages[n] = taille; ecrire(`${n} 0 obj\n`); corps(); ecrire("\nendobj\n"); };
  ecrire("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const nb = pages.length, kids = [];
  for (let i = 0; i < nb; i++) kids.push(`${3 + i * 3} 0 R`);
  objet(1, () => ecrire("<< /Type /Catalog /Pages 2 0 R >>"));
  objet(2, () => ecrire(`<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${nb} >>`));
  for (let i = 0; i < nb; i++) {
    const p = pages[i], toile = new OffscreenCanvas(p.largeur, p.hauteur);
    dessiner(toile, p, spans);
    const jpeg = new Uint8Array(await (await toile.convertToBlob({ type: "image/jpeg", quality: 0.88 })).arrayBuffer());
    const L = 595.28, H = (L * p.hauteur) / p.largeur, n = 3 + i * 3;
    const flux = `q ${L.toFixed(2)} 0 0 ${H.toFixed(2)} 0 0 cm /Im0 Do Q`;
    objet(n, () => ecrire(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${L.toFixed(2)} ${H.toFixed(2)}] /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`));
    objet(n + 1, () => { ecrire(`<< /Length ${flux.length} >>\nstream\n`); ecrire(flux); ecrire("\nendstream"); });
    objet(n + 2, () => { ecrire(`<< /Type /XObject /Subtype /Image /Width ${p.largeur} /Height ${p.hauteur} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`); ecrire(jpeg); ecrire("\nendstream"); });
  }
  const total = 3 + nb * 3, xref = taille;
  let table = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let n = 1; n < total; n++) table += `${String(decalages[n]).padStart(10, "0")} 00000 n \n`;
  ecrire(table + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(morceaux, { type: "application/pdf" });
}
