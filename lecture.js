// Lecture des fichiers dans le navigateur : PDF (texte, ou OCR des pages scannées), images (OCR), Word (.docx), OpenDocument (.odt), texte.
// Bibliothèques servies par le site (vendor/) : pdf.js, Tesseract.js et son modèle français. Aucun appel extérieur.

const ici = p => new URL(p, import.meta.url).href;
let pdfjs = null, ocr = null;

// Résultat : { texte, pages? } ; pages (PDF et images) : [{ image, largeur, hauteur, boites: [{ debut, fin, x, y, l, h }] }],
// boites en pixels de l'image, debut/fin en caractères du texte rendu : de quoi poser un cadre sur chaque mot retiré.
export async function lireFichier(f, progres = () => {}) {
  const nom = f.name.toLowerCase();
  if (f.type === "application/pdf" || nom.endsWith(".pdf")) return lirePdf(f, progres);
  if (/\.(docx)$/.test(nom) || f.type.includes("wordprocessingml")) return { texte: await lireXmlZip(f, "word/document.xml", "docx") };
  if (/\.(odt)$/.test(nom) || f.type.includes("opendocument.text")) return { texte: await lireXmlZip(f, "content.xml", "odt") };
  if (f.type.startsWith("image/") || /\.(png|jpe?g|webp|bmp|gif|tiff?)$/.test(nom)) {
    if (/hei[cf]/.test(f.type) || /\.hei[cf]$/.test(nom)) throw new Erreur("Le format HEIC de l'iPhone n'est pas lu : exportez la photo en JPEG.");
    const bmp = await createImageBitmap(f);
    progres({ etape: "ocr", page: 1, pages: 1, part: 0 });
    const lu = await ocriser(bmp, p => progres({ etape: "ocr", page: 1, pages: 1, part: p }));
    return { texte: lu.texte, pages: [{ image: bmp, largeur: bmp.width, hauteur: bmp.height, boites: lu.boites }] };
  }
  if (f.type.startsWith("text/") || /\.(txt|md|csv)$/.test(nom)) return { texte: await f.text() };
  throw new Erreur("Ce type de fichier n'est pas lu. Choisissez un PDF, une image, un document Word ou un fichier texte.");
}

export class Erreur extends Error {}

// ---------------------------------------------------------------- PDF

const ECHELLE = 2; // rendu des pages : assez net pour l'écran et pour l'OCR

async function lirePdf(f, progres) {
  if (!pdfjs) {
    pdfjs = await import("./vendor/pdfjs/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = ici("./vendor/pdfjs/pdf.worker.min.mjs");
  }
  const tache = pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false, disableFontFace: true, useSystemFonts: false });
  const doc = await tache.promise;
  const pages = [], textes = [];
  let decalage = 0;
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      progres({ etape: "pdf", page: i, pages: doc.numPages });
      const page = await doc.getPage(i);
      const vue = page.getViewport({ scale: ECHELLE });
      const toile = new OffscreenCanvas(Math.ceil(vue.width), Math.ceil(vue.height));
      const ctx = toile.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, toile.width, toile.height);
      await page.render({ canvasContext: ctx, viewport: vue }).promise;
      let lu = lignesPdf(await page.getTextContent(), vue);
      if (lu.texte.replace(/\s/g, "").length < 40) {
        // page sans texte : un scan, lu par OCR sur l'image rendue
        progres({ etape: "ocr", page: i, pages: doc.numPages, part: 0 });
        lu = await ocriser(toile, p => progres({ etape: "ocr", page: i, pages: doc.numPages, part: p }));
      }
      const image = toile.transferToImageBitmap();
      pages.push({ image, largeur: image.width, hauteur: image.height, boites: lu.boites.map(b => ({ ...b, debut: b.debut + decalage, fin: b.fin + decalage })) });
      textes.push(lu.texte);
      decalage += lu.texte.length + 2;
    }
  } finally { await tache.destroy(); } // pdf.js 6 : destroy() est sur la tâche de chargement
  return { texte: textes.join("\n\n"), pages };
}

let mesure = null;
function largeurs(str, famille) {
  // Position relative de chaque caractère dans le morceau (0 à 1), d'après la largeur réelle des lettres
  mesure ??= new OffscreenCanvas(1, 1).getContext("2d");
  mesure.font = `100px ${famille}`;
  const total = mesure.measureText(str).width || 1, cum = [0];
  for (let i = 1; i <= str.length; i++) cum.push(mesure.measureText(str.slice(0, i)).width / total);
  return cum;
}

function lignesPdf(contenu, vue) {
  // Regroupe les morceaux par ligne (même ordonnée), dans l'ordre de lecture ; un écart large devient un séparateur de colonnes.
  const lignes = [];
  for (const it of contenu.items) {
    if (it.str === undefined || it.str === "") continue;
    const [x, y] = vue.convertToViewportPoint(it.transform[4], it.transform[5]);
    const hauteur = Math.hypot(it.transform[2], it.transform[3]) * vue.scale || 10 * vue.scale;
    let l = lignes.find(l => Math.abs(l.y - y) <= hauteur * 0.3);
    if (!l) { l = { y, morceaux: [] }; lignes.push(l); }
    const famille = contenu.styles?.[it.fontName]?.fontFamily || "sans-serif";
    l.morceaux.push({ x, l: (it.width || 0) * vue.scale, h: hauteur, str: it.str, cum: largeurs(it.str, famille) });
  }
  lignes.sort((a, b) => a.y - b.y);
  let texte = "";
  const boites = [];
  lignes.forEach((l, k) => {
    if (k) texte += "\n";
    l.morceaux.sort((a, b) => a.x - b.x);
    let fin = null;
    for (const m of l.morceaux) {
      if (fin !== null) {
        const ecart = m.x - fin;
        texte += ecart > m.h * 1.2 ? "    " : ecart > m.h * 0.12 && !texte.endsWith(" ") && !m.str.startsWith(" ") ? " " : "";
      }
      boites.push({ debut: texte.length, fin: texte.length + m.str.length, x: m.x, y: l.y - m.h * 0.85, l: m.l, h: m.h * 1.1, cum: m.cum });
      texte += m.str; fin = m.x + m.l;
    }
  });
  return { texte, boites };
}

// ---------------------------------------------------------------- OCR

async function ocriser(image, progres) {
  if (!ocr) {
    await chargerScript(ici("./vendor/tesseract/tesseract.min.js"));
    ocr = await self.Tesseract.createWorker("fra", 1, {
      workerPath: ici("./vendor/tesseract/worker.min.js"),
      corePath: ici("./vendor/tesseract/core/"),
      langPath: ici("./vendor/tesseract/lang/"),
      gzip: true, cacheMethod: "none", workerBlobURL: false,
      logger: m => { if (m.status === "recognizing text") enCours?.(m.progress); },
    });
  }
  enCours = progres;
  // Tesseract.js lit un fichier image, pas une toile : on lui passe un PNG fait sur place
  let entree = image;
  if (!(image instanceof Blob)) {
    const toile = image instanceof OffscreenCanvas ? image : Object.assign(new OffscreenCanvas(image.width, image.height));
    if (toile !== image) toile.getContext("2d").drawImage(image, 0, 0);
    entree = await toile.convertToBlob({ type: "image/png" });
  }
  const { data } = await ocr.recognize(entree, {}, { blocks: true, text: false });
  enCours = null;
  // Texte refait à partir des mots, pour connaître la place de chacun
  let texte = "";
  const boites = [];
  for (const bloc of data.blocks || []) {
    for (const par of bloc.paragraphs) {
      for (const ligne of par.lines) {
        ligne.words.forEach((w, i) => {
          if (i) texte += " ";
          boites.push({ debut: texte.length, fin: texte.length + w.text.length, x: w.bbox.x0, y: w.bbox.y0, l: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0 });
          texte += w.text;
        });
        texte += "\n";
      }
      texte += "\n";
    }
  }
  return { texte: texte.trimEnd(), boites }; // pas de nettoyage au milieu : les positions des mots en dépendent
}
let enCours = null;

function chargerScript(src) {
  return new Promise((ok, ko) => {
    if (document.querySelector(`script[src="${src}"]`)) return ok();
    const s = Object.assign(document.createElement("script"), { src, onload: ok, onerror: () => ko(new Erreur("La lecture des scans n'a pas pu démarrer.")) });
    document.head.append(s);
  });
}

// ---------------------------------------------------------------- Word, OpenDocument (archive ZIP lue sans bibliothèque)

async function lireXmlZip(f, chemin, type) {
  const octets = new Uint8Array(await f.arrayBuffer());
  const xml = await extraireZip(octets, chemin);
  if (!xml) throw new Erreur("Le document n'a pas pu être lu. Enregistrez-le en PDF ou copiez son texte.");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return type === "docx" ? texteDocx(doc) : texteOdt(doc);
}

function texteDocx(doc) {
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const out = [];
  for (const p of doc.getElementsByTagNameNS(W, "p")) {
    let ligne = "";
    const parcourir = n => {
      for (const c of n.childNodes) {
        if (c.namespaceURI === W && c.localName === "t") ligne += c.textContent;
        else if (c.namespaceURI === W && c.localName === "tab") ligne += "\t";
        else if (c.namespaceURI === W && (c.localName === "br" || c.localName === "cr")) ligne += "\n";
        else if (c.namespaceURI === W && c.localName === "del") continue; // suppressions du suivi des modifications
        else if (c.nodeType === 1) parcourir(c);
      }
    };
    parcourir(p);
    out.push(ligne);
  }
  return out.join("\n");
}

function texteOdt(doc) {
  const T = "urn:oasis:names:tc:opendocument:xmlns:text:1.0";
  const out = [];
  for (const p of doc.querySelectorAll("*")) {
    if (p.namespaceURI !== T || (p.localName !== "p" && p.localName !== "h")) continue;
    let ligne = "";
    const parcourir = n => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) ligne += c.textContent;
        else if (c.namespaceURI === T && c.localName === "tab") ligne += "\t";
        else if (c.namespaceURI === T && c.localName === "s") ligne += " ".repeat(+c.getAttribute("text:c") || 1);
        else if (c.namespaceURI === T && c.localName === "line-break") ligne += "\n";
        else if (c.nodeType === 1 && !(c.namespaceURI === T && c.localName === "note")) parcourir(c);
      }
    };
    parcourir(p);
    out.push(ligne);
  }
  return out.join("\n");
}

async function extraireZip(o, chemin) {
  const v = new DataView(o.buffer, o.byteOffset, o.byteLength);
  // fin du répertoire central
  let e = -1;
  for (let i = o.length - 22; i >= Math.max(0, o.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) return null;
  const n = v.getUint16(e + 10, true);
  let p = v.getUint32(e + 16, true);
  const dec = new TextDecoder();
  for (let k = 0; k < n; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) return null;
    const methode = v.getUint16(p + 10, true), taille = v.getUint32(p + 20, true);
    const lNom = v.getUint16(p + 28, true), lExtra = v.getUint16(p + 30, true), lCom = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const nom = dec.decode(o.subarray(p + 46, p + 46 + lNom));
    if (nom === chemin) {
      const debut = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const brut = o.subarray(debut, debut + taille);
      if (methode === 0) return dec.decode(brut);
      if (methode !== 8) return null;
      const flux = new Blob([brut]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Response(flux).text();
    }
    p += 46 + lNom + lExtra + lCom;
  }
  return null;
}
