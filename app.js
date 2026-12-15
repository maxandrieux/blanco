// Page : coller ou déposer, relire, copier. Tout reste dans le navigateur : aucune requête réseau, rien en stockage local.
// Le texte du document n'est jamais inséré comme HTML (textContent seulement).
import { detecter, remplacer, retablir, norm } from "./moteur/regles.js";
import { lireFichier as lire, Erreur } from "./lecture.js";
import { dessiner, fabriquerPdf } from "./pdf.js";

const $ = s => document.querySelector(s);
const ENCRE = { NOM: "rouge", PRENOM: "rouge", DATE: "bleu", NAISSANCE: "bleu", NUMERO: "vert", TEL: "vert", MAIL: "vert",
  ADRESSE: "noir", VILLE: "noir", CODE_POSTAL: "noir" };
const LIBELLE_ENCRE = { rouge: "Noms et prénoms", bleu: "Dates", vert: "Numéros et coordonnées", noir: "Adresses et villes" };
const CHOIX_MENU = [["NOM", "rouge", "Nom ou prénom"], ["DATE", "bleu", "Date"], ["NUMERO", "vert", "Numéro"], ["VILLE", "noir", "Lieu"]];

const etat = {
  source: "",
  saisie: null,          // identité tapée ou corrigée par l'utilisateur ; null = celle trouvée par le moteur
  ajouts: [],            // { texte, cat } retirés à la main, partout
  gardes: new Set(),     // formes normalisées gardées à la main
  vus: new Set(),        // mots « à vérifier » réglés
  options: { style: "etiquettes", dates: "relatives", garderSoignants: false, garderVilles: false, ages90: false },
  graine: 1,
  correspondance: [],
  resultat: "",
  aVerifier: [],
};

// ---------------------------------------------------------------- accueil

const texte = $("#texte"), analyser = $("#analyser"), erreur = $("#erreur");
texte.addEventListener("input", () => { analyser.disabled = !texte.value.trim(); erreur.hidden = true; });
analyser.addEventListener("click", () => demarrer(texte.value));
$("#choisir").addEventListener("click", () => $("#fichier").click());
$("#fichier").addEventListener("change", e => { const f = e.target.files[0]; if (f) lireFichier(f); e.target.value = ""; });
$("#exemple").addEventListener("click", () => { texte.value = EXEMPLE; analyser.disabled = false; texte.focus(); });

const depot = $("#depot");
for (const ev of ["dragenter", "dragover"]) document.addEventListener(ev, e => { e.preventDefault(); depot.classList.add("survol"); });
document.addEventListener("dragleave", e => { if (!e.relatedTarget) depot.classList.remove("survol"); });
document.addEventListener("drop", e => {
  e.preventDefault(); depot.classList.remove("survol");
  const f = e.dataTransfer?.files?.[0];
  if (f && !$("#accueil").hidden) lireFichier(f);
});

function montrerErreur(msg) { erreur.textContent = msg; erreur.hidden = false; }

async function lireFichier(f) {
  erreur.hidden = true;
  const barre = $("#progres"), etat_ = $("#progres-texte");
  $("#lecture").hidden = false; barre.removeAttribute("value"); etat_.textContent = `Lecture de « ${f.name} »`;
  try {
    const lu = await lire(f, p => {
      if (p.etape === "ocr") {
        etat_.textContent = p.pages > 1 ? `Lecture du scan, page ${p.page} sur ${p.pages}` : "Lecture du scan";
        barre.value = ((p.page - 1) + (p.part || 0)) / p.pages;
      } else if (p.etape === "pdf") {
        etat_.textContent = `Lecture du PDF, page ${p.page} sur ${p.pages}`;
        barre.value = (p.page - 1) / p.pages;
      }
    });
    const t = lu.texte;
    if (t.replace(/\s/g, "").length < 20) return montrerErreur("Aucun texte n'a été trouvé dans ce fichier. Collez le texte à la place.");
    texte.value = t; analyser.disabled = false; demarrer(t, lu.pages);
  } catch (e) {
    montrerErreur(e instanceof Erreur ? e.message : "Le fichier n'a pas pu être lu. Copiez son texte et collez-le.");
  } finally { $("#lecture").hidden = true; }
}

// ---------------------------------------------------------------- relecture

function demarrer(t, pages = null) {
  etat.source = pages ? t : t.replace(/\r\n?/g, "\n"); // avec des pages, le texte garde ses positions
  etat.pages = pages;
  choisirVue(pages ? "pdf" : "texte");
  $("#vue").hidden = !pages;
  etat.saisie = null; etat.ajouts = []; etat.gardes = new Set(); etat.vus = new Set();
  etat.graine = crypto.getRandomValues(new Uint32Array(1))[0]; // faux noms et décalage des dates : propres à ce document
  $("#accueil").hidden = true; $("#relecture").hidden = false;
  etape(2);
  calculer(true);
  $("#avant").scrollTop = 0; $("#apres").scrollTop = 0;
}

$("#ajout").addEventListener("submit", e => {
  e.preventDefault();
  const champ = $("#ajout-mot"), mot = champ.value.trim();
  if (!mot) return;
  const n = occurrences(etat.source, mot).length;
  if (!n) { annoncer(`« ${mot} » n'apparaît pas dans le texte`); return; }
  etat.ajouts.push({ texte: mot, cat: $("#ajout-cat").value });
  etat.gardes.delete(norm(mot));
  champ.value = ""; calculer(false); annoncer(`« ${mot} » retiré ${n} fois`);
});

$("#nouveau").addEventListener("click", () => {
  etat.source = ""; etat.resultat = ""; etat.pages = null; $("#pages").replaceChildren(); texte.value = ""; analyser.disabled = true;
  $("#avant").replaceChildren(); $("#apres").replaceChildren();
  $("#relecture").hidden = true; $("#accueil").hidden = false; etape(1); texte.focus();
});

function etape(n) {
  for (let i = 1; i <= 3; i++) $(`#etape-${i}`).toggleAttribute("aria-current", i === n);
  if (n) $(`#etape-${n}`).setAttribute("aria-current", "step");
}

const champs = { nom: $("#id-nom"), prenom: $("#id-prenom"), naissance: $("#id-naissance") };
let minuteur = 0;
for (const c of Object.values(champs)) c.addEventListener("input", () => {
  clearTimeout(minuteur);
  minuteur = setTimeout(() => {
    etat.saisie = {
      noms: champs.nom.value.split(/[,;]/).map(s => s.trim()).filter(Boolean),
      prenoms: champs.prenom.value.split(/[,;]/).map(s => s.trim()).filter(Boolean),
      naissance: champs.naissance.value.trim(),
    };
    calculer(false);
  }, 250);
});

for (const b of document.querySelectorAll("button[data-option]")) b.addEventListener("click", () => {
  etat.options[b.dataset.option] = b.dataset.valeur;
  for (const x of document.querySelectorAll(`button[data-option="${b.dataset.option}"]`)) x.setAttribute("aria-checked", String(x === b));
  calculer(false);
});
for (const c of document.querySelectorAll("input[data-option]")) c.addEventListener("change", () => {
  etat.options[c.dataset.option] = c.checked;
  calculer(false);
});

function plat(s) {
  let o = "";
  for (const c of s) { const b = c.normalize("NFD")[0].toUpperCase(); o += b.length === c.length ? b : c; }
  return o;
}

function occurrences(source, mot) {
  const p = plat(source), cible = plat(mot).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return [...p.matchAll(new RegExp(`(?<![A-Z0-9])${cible}(?![A-Z0-9])`, "g"))].map(m => [m.index, m.index + m[0].length]);
}

function calculer(premiere) {
  const saisie = etat.saisie || {};
  const r = detecter(etat.source, saisie);
  if (premiere) {
    champs.nom.value = r.identite.noms.join(", ");
    champs.prenom.value = r.identite.prenoms.join(", ");
    champs.naissance.value = r.identite.naissance || "";
  }
  let spans = r.spans.filter(s => !etat.gardes.has(norm(etat.source.slice(s.debut, s.fin))));
  for (const a of etat.ajouts)
    for (const [debut, fin] of occurrences(etat.source, a.texte)) spans.push({ debut, fin, cat: a.cat, role: a.cat === "NOM" ? "autre" : "patient", source: "main" });
  spans = fusion(spans);
  if (etat.options.garderSoignants) spans = spans.filter(s => s.role !== "soignant");
  if (etat.options.garderVilles) spans = spans.filter(s => s.cat !== "VILLE" && s.cat !== "CODE_POSTAL");
  const { texte: sortie, correspondance } = remplacer(etat.source, spans, { ...etat.options, graine: etat.graine });
  etat.resultat = sortie; etat.correspondance = correspondance; etat.spans = spans;
  if (etat.pages && etat.vue === "pdf") dessinerPages();
  $("#ouvrir-retablir").hidden = etat.options.style === "barres";
  const retires = new Set(spans.map(s => norm(etat.source.slice(s.debut, s.fin))));
  etat.aVerifier = r.aVerifier.filter(v => !retires.has(norm(v.mot)) && !etat.gardes.has(norm(v.mot)));
  dessinerAvant(spans, etat.aVerifier);
  dessinerApres(correspondance);
  dessinerComptes(spans);
  dessinerVerifier();
  compterIdentite(spans);
}

function fusion(spans) {
  const tri = [...spans].sort((a, b) => a.debut - b.debut || (b.fin - b.debut) - (a.fin - a.debut));
  const out = [];
  for (const s of tri) {
    const p = out[out.length - 1];
    if (p && s.debut < p.fin) { if (s.fin > p.fin) p.fin = s.fin; continue; }
    out.push({ ...s });
  }
  return out;
}

function dessinerAvant(spans, aVerif) {
  const zones = [...spans.map(s => ({ ...s, type: "e" })),
    ...aVerif.flatMap(v => v.positions.map(([debut, fin]) => ({ debut, fin, type: "v", mot: v.mot })))]
    .sort((a, b) => a.debut - b.debut);
  const frag = document.createDocumentFragment();
  let pos = 0;
  for (const z of zones) {
    if (z.debut < pos) continue;
    frag.append(etat.source.slice(pos, z.debut));
    const m = document.createElement("mark");
    m.textContent = etat.source.slice(z.debut, z.fin);
    m.dataset.debut = z.debut; m.dataset.fin = z.fin;
    if (z.type === "e") { m.className = `e ${ENCRE[z.cat] || "noir"}`; m.title = "Retiré"; }
    else { m.className = "v" + (etat.vus.has(norm(z.mot)) ? " vu" : ""); m.dataset.mot = z.mot; m.title = "À vérifier"; }
    frag.append(m);
    pos = z.fin;
  }
  frag.append(etat.source.slice(pos));
  $("#avant").replaceChildren(frag);
}

function dessinerApres(corr) {
  const frag = document.createDocumentFragment();
  let pos = 0;
  for (const c of corr) {
    frag.append(etat.source.slice(pos, c.debut));
    const s = document.createElement("span");
    s.className = `t ${ENCRE[c.cat] || "noir"}`;
    s.textContent = c.remplacement;
    frag.append(s);
    pos = c.fin;
  }
  frag.append(etat.source.slice(pos));
  $("#apres").replaceChildren(frag);
}

function dessinerComptes(spans) {
  const n = { rouge: 0, bleu: 0, vert: 0, noir: 0 };
  for (const s of spans) n[ENCRE[s.cat] || "noir"]++;
  const frag = document.createDocumentFragment();
  for (const k of ["rouge", "bleu", "vert", "noir"]) {
    const dt = document.createElement("dt"); dt.className = `c-${k}`; dt.textContent = LIBELLE_ENCRE[k];
    const dd = document.createElement("dd"); dd.textContent = n[k];
    frag.append(dt, dd);
  }
  $("#comptes").replaceChildren(frag);
}

function dessinerVerifier() {
  const restants = etat.aVerifier.filter(v => !etat.vus.has(norm(v.mot)));
  const ul = $("#liste-verifier"), frag = document.createDocumentFragment();
  for (const v of restants) {
    const li = document.createElement("li");
    const mot = document.createElement("button");
    mot.type = "button"; mot.className = "mot"; mot.textContent = v.mot; mot.title = "Voir dans le texte";
    mot.addEventListener("click", () => montrer(v.positions[0]));
    const ret = document.createElement("button");
    ret.type = "button"; ret.className = "petit retirer"; ret.textContent = "Retirer";
    ret.addEventListener("click", () => { etat.ajouts.push({ texte: v.mot, cat: "NOM" }); etat.vus.add(norm(v.mot)); calculer(false); });
    const gar = document.createElement("button");
    gar.type = "button"; gar.className = "petit"; gar.textContent = "Garder";
    gar.addEventListener("click", () => { etat.vus.add(norm(v.mot)); etat.gardes.add(norm(v.mot)); calculer(false); });
    li.append(mot, ret, gar);
    frag.append(li);
  }
  ul.replaceChildren(frag);
  $("#nb-verifier").textContent = restants.length ? `· ${restants.length}` : "";
  $("#rien-verifier").hidden = restants.length > 0;
  $("#bloc-verifier").classList.toggle("vide", !restants.length);
  const relu = $("#relu");
  relu.disabled = restants.length > 0;
  $("#relu-texte").textContent = restants.length
    ? `Réglez d'abord ${restants.length > 1 ? `les ${restants.length} mots` : "le mot"} à vérifier`
    : "J'ai relu : aucun autre nom à retirer";
  if (restants.length) relu.checked = false;
  majExport();
}

function compterIdentite(spans) {
  const noms = [...(champs.nom.value.split(/[,;]/)), ...(champs.prenom.value.split(/[,;]/))].map(s => s.trim()).filter(Boolean);
  const p = $("#occurrences");
  if (!noms.length) { p.textContent = "Aucun nom trouvé : tapez celui du patient."; p.classList.add("alerte"); return; }
  const total = noms.reduce((n, nom) => n + occurrences(etat.source, nom).length, 0);
  p.textContent = total ? `Retrouvé ${total} fois dans le texte.` : "Introuvable dans le texte : vérifiez l'orthographe.";
  p.classList.toggle("alerte", !total);
}

function montrer([debut]) {
  const m = $(`#avant mark[data-debut="${debut}"]`);
  if (!m) return;
  m.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  m.classList.remove("flash"); void m.offsetWidth; m.classList.add("flash");
}

// ---------------------------------------------------------------- export

$("#relu").addEventListener("change", majExport);
function majExport() {
  const ok = $("#relu").checked && !$("#relu").disabled;
  $("#copier").disabled = !ok; $("#telecharger").disabled = !ok;
}
$("#copier").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(etat.resultat); annoncer("Texte copié"); etape(3); }
  catch {
    const sel = getSelection(); const r = document.createRange(); r.selectNodeContents($("#apres"));
    sel.removeAllRanges(); sel.addRange(r); annoncer("Texte sélectionné : copiez-le avec Ctrl+C");
  }
});
$("#telecharger").addEventListener("click", async () => {
  let blob, nom;
  if (etat.pages && etat.vue === "pdf") {
    annoncer("Préparation du PDF");
    blob = await fabriquerPdf(etat.pages, etat.spans); nom = "document-caviarde.pdf";
  } else {
    blob = new Blob([etat.resultat], { type: "text/plain;charset=utf-8" }); nom = "texte-relu.txt";
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: nom });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  annoncer("Fichier téléchargé"); etape(3);
});

// ---------------------------------------------------------------- vue PDF : pages avec les cadres posés

for (const b of document.querySelectorAll("#vue button")) b.addEventListener("click", () => choisirVue(b.dataset.vue));
function choisirVue(v) {
  etat.vue = v;
  for (const b of document.querySelectorAll("#vue button")) b.setAttribute("aria-checked", String(b.dataset.vue === v));
  $("#apres").hidden = v === "pdf"; $("#pages").hidden = v !== "pdf";
  $("#telecharger").textContent = v === "pdf" ? "Télécharger le PDF" : "Télécharger le texte";
  if (v === "pdf" && etat.spans) dessinerPages();
}
function dessinerPages() {
  const conteneur = $("#pages");
  const toiles = [...conteneur.querySelectorAll("canvas")];
  etat.pages.forEach((p, i) => {
    let t = toiles[i];
    if (!t) { t = document.createElement("canvas"); t.setAttribute("aria-label", `Page ${i + 1}`); t.setAttribute("role", "img"); conteneur.append(t); }
    dessiner(t, p, etat.spans);
  });
  toiles.slice(etat.pages.length).forEach(t => t.remove());
}

// ---------------------------------------------------------------- rétablir les noms dans une réponse

const dlg = $("#retablir");
$("#ouvrir-retablir").addEventListener("click", () => { $("#retablir-entree").value = ""; majRetablir(); dlg.showModal(); $("#retablir-entree").focus(); });
$("#retablir-entree").addEventListener("input", majRetablir);
dlg.addEventListener("close", () => { $("#retablir-entree").value = ""; $("#retablir-sortie").replaceChildren(); });
function majRetablir() {
  const entree = $("#retablir-entree").value;
  const { texte: t, remplacements } = retablir(entree, etat.correspondance);
  $("#retablir-sortie").textContent = t;
  $("#retablir-sortie").hidden = !entree.trim();
  $("#retablir-compte").textContent = entree.trim() ? `${remplacements} remplacement${remplacements > 1 ? "s" : ""}` : "";
  $("#retablir-copier").disabled = !entree.trim();
}
$("#retablir-copier").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("#retablir-sortie").textContent); annoncer("Texte rétabli copié"); }
  catch { const r = document.createRange(); r.selectNodeContents($("#retablir-sortie")); getSelection().removeAllRanges(); getSelection().addRange(r); annoncer("Texte sélectionné : Ctrl+C pour copier"); }
});

let minuteurAnnonce = 0;
function annoncer(msg) {
  const a = $("#annonce"); a.textContent = msg; a.hidden = false;
  clearTimeout(minuteurAnnonce); minuteurAnnonce = setTimeout(() => { a.hidden = true; }, 2200);
}

// ---------------------------------------------------------------- menu sur un mot (garder, retirer partout)

const menu = $("#menu-mot");
function ouvrirMenu(x, y, titre, boutons) {
  const p = document.createElement("p"); p.textContent = titre;
  menu.replaceChildren(p, ...boutons.map(([libelle, encre, action]) => {
    const b = document.createElement("button"); b.type = "button"; b.setAttribute("role", "menuitem");
    if (encre) { const i = document.createElement("i"); i.style.color = `var(--${encre})`; b.append(i); }
    b.append(libelle);
    b.addEventListener("click", () => { fermerMenu(); action(); });
    return b;
  }));
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, innerWidth - r.width - 12)}px`;
  menu.style.top = `${Math.min(y + 12, innerHeight - r.height - 12)}px`;
  menu.querySelector("button")?.focus();
}
function fermerMenu() { menu.hidden = true; }
document.addEventListener("keydown", e => { if (e.key === "Escape") fermerMenu(); });
document.addEventListener("mousedown", e => { if (!menu.contains(e.target)) fermerMenu(); });

$("#avant").addEventListener("mouseup", e => {
  const sel = getSelection();
  const choisi = sel && !sel.isCollapsed ? sel.toString().trim() : "";
  if (choisi && choisi.length <= 80) {
    ouvrirMenu(e.clientX, e.clientY, `Retirer « ${choisi} » partout`, CHOIX_MENU.map(([cat, encre, libelle]) =>
      [libelle, encre, () => { etat.ajouts.push({ texte: choisi, cat }); sel.removeAllRanges(); calculer(false); }]));
    return;
  }
  const m = e.target.closest("mark");
  if (!m) return;
  const mot = m.textContent;
  if (m.classList.contains("e")) {
    ouvrirMenu(e.clientX, e.clientY, `« ${mot} »`, [["Garder ce mot partout", null, () => {
      etat.gardes.add(norm(mot)); etat.ajouts = etat.ajouts.filter(a => norm(a.texte) !== norm(mot)); calculer(false);
    }]]);
  } else {
    ouvrirMenu(e.clientX, e.clientY, `« ${mot} »`, [
      ...CHOIX_MENU.map(([cat, encre, libelle]) => [`Retirer : ${libelle.toLowerCase()}`, encre, () => { etat.ajouts.push({ texte: mot, cat }); etat.vus.add(norm(mot)); calculer(false); }]),
      ["Garder", null, () => { etat.vus.add(norm(mot)); etat.gardes.add(norm(mot)); calculer(false); }],
    ]);
  }
});

// Défilement des deux volets lié, à la proportion
let lie = false;
for (const [a, b] of [["#avant", "#apres"], ["#apres", "#avant"]]) $(a).addEventListener("scroll", () => {
  if (lie) { lie = false; return; }
  const A = $(a), B = $(b);
  const ratio = A.scrollTop / Math.max(1, A.scrollHeight - A.clientHeight);
  lie = true; B.scrollTop = ratio * (B.scrollHeight - B.clientHeight);
});

const EXEMPLE = `CENTRE HOSPITALIER DE VILLEMONT — Service de pneumologie
Dr Claire MARCHETTI, Dr Yann LE GOFF
Tél. secrétariat : 04 72 11 22 33

Compte rendu d'hospitalisation (document fictif)
Patient : DURAND Paul    Né le 12/04/1951    IPP : 4012345678

Cher confrère,

Monsieur Paul DURAND, 75 ans, a été hospitalisé dans le service du 03/11/2026 au 09/11/2026 pour une exacerbation de BPCO.
Il vit seul au 14 rue des Tanneurs, 69100 Villeurbanne. Sa fille Julie est joignable au 06 12 34 56 78.

Antécédents : BPCO stade 3 suivie par le Dr Lefèvre, tabagisme sevré en 2015, HTA.

Évolution : M. Durand a bien répondu à la corticothérapie. Sortie le 9 novembre, contrôle avec le Dr Lefèvre le 23/11.
Une infirmière, Mme Marchal, passera à domicile.

Bien confraternellement,
Dr Claire MARCHETTI`;

// Hors ligne : tous les fichiers du site gardés sur l'ordinateur (sw.js). Aucun document n'y passe.
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
