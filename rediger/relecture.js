// Relecture avant envoi : original souligné à gauche, texte qui partira à droite.
// Même logique et même vocabulaire visuel que l'onglet principal (web/app.js), réglée pour une IA :
// faux noms naturels (« pseudonymes ») et dates décalées, pour que la réponse se rétablisse sans ambiguïté.
// À remplacer par le composant commun quand la session principale l'aura extrait (docs/demandes-moteur.md).
// Le texte n'est jamais inséré comme HTML (textContent seulement).

import { detecter, remplacer, norm } from "../moteur/regles.js";

export const ENCRE = { NOM: "rouge", PRENOM: "rouge", DATE: "bleu", NAISSANCE: "bleu", NUMERO: "vert", TEL: "vert", MAIL: "vert",
  ADRESSE: "noir", VILLE: "noir", CODE_POSTAL: "noir" };
const LIBELLE_ENCRE = { rouge: "Noms et prénoms", bleu: "Dates", vert: "Numéros et coordonnées", noir: "Adresses et villes" };
const CHOIX_MENU = [["NOM", "rouge", "Nom ou prénom"], ["DATE", "bleu", "Date"], ["NUMERO", "vert", "Numéro"], ["VILLE", "noir", "Lieu"]];

function plat(s) {
  let o = "";
  for (const c of s) { const b = c.normalize("NFD")[0].toUpperCase(); o += b.length === c.length ? b : c; }
  return o;
}

export function occurrences(source, mot) {
  const p = plat(source), cible = plat(mot).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return [...p.matchAll(new RegExp(`(?<![A-Z0-9])${cible}(?![A-Z0-9])`, "g"))].map(m => [m.index, m.index + m[0].length]);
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

/**
 * el : { avant, apres, nom, prenom, naissance, occurrences, liste, nb, bloc, rien, comptes, ajout, ajoutMot, ajoutCat, menu }
 * surChange(etat) : appelé après chaque calcul ; etat.restants = mots « à vérifier » non réglés.
 */
export function creerRelecture(el, { surChange = () => {}, annoncer = () => {} } = {}) {
  const e = { source: "", saisie: null, ajouts: [], gardes: new Set(), vus: new Set(), graine: 1,
    texte: "", correspondance: [], aVerifier: [], spans: [] };

  function demarrer(t) {
    e.source = t.replace(/\r\n?/g, "\n");
    e.saisie = null; e.ajouts = []; e.gardes = new Set(); e.vus = new Set();
    e.graine = crypto.getRandomValues(new Uint32Array(1))[0]; // faux noms et décalage des dates : propres à ce document
    calculer(true);
    el.avant.scrollTop = 0; el.apres.scrollTop = 0;
  }

  function vider() {
    e.source = ""; e.texte = ""; e.correspondance = []; e.aVerifier = []; e.spans = [];
    el.avant.replaceChildren(); el.apres.replaceChildren();
    for (const c of [el.nom, el.prenom, el.naissance]) c.value = "";
  }

  function calculer(premiere) {
    const r = detecter(e.source, e.saisie || {});
    if (premiere) {
      el.nom.value = r.identite.noms.join(", ");
      el.prenom.value = r.identite.prenoms.join(", ");
      el.naissance.value = r.identite.naissance || "";
    }
    let spans = r.spans.filter(s => !e.gardes.has(norm(e.source.slice(s.debut, s.fin))));
    for (const a of e.ajouts)
      for (const [debut, fin] of occurrences(e.source, a.texte)) spans.push({ debut, fin, cat: a.cat, role: a.cat === "NOM" ? "autre" : "patient", source: "main" });
    spans = fusion(spans);
    const { texte, correspondance } = remplacer(e.source, spans, { style: "pseudonymes", dates: "decalees", graine: e.graine });
    e.texte = texte; e.correspondance = correspondance; e.spans = spans;
    const retires = new Set(spans.map(s => norm(e.source.slice(s.debut, s.fin))));
    e.aVerifier = r.aVerifier.filter(v => !retires.has(norm(v.mot)) && !e.gardes.has(norm(v.mot)));
    dessinerAvant();
    dessinerApres();
    dessinerComptes();
    dessinerVerifier();
    compterIdentite();
    surChange(etat());
  }

  function etat() {
    return {
      texte: e.texte,
      correspondance: e.correspondance,
      restants: e.aVerifier.filter(v => !e.vus.has(norm(v.mot))).length,
      // tout ce qui a été retiré, et l'identité saisie : rien de cela ne doit partir, même dans une consigne
      retires: [...new Set([...e.correspondance.map(c => c.original), ...[el.nom.value, el.prenom.value].flatMap(v => v.split(/[,;]/))]
        .map(s => s.trim()).filter(s => s.length > 2))],
    };
  }

  function dessinerAvant() {
    const zones = [...e.spans.map(s => ({ ...s, type: "e" })),
      ...e.aVerifier.flatMap(v => v.positions.map(([debut, fin]) => ({ debut, fin, type: "v", mot: v.mot })))]
      .sort((a, b) => a.debut - b.debut);
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const z of zones) {
      if (z.debut < pos) continue;
      frag.append(e.source.slice(pos, z.debut));
      const m = document.createElement("mark");
      m.textContent = e.source.slice(z.debut, z.fin);
      m.dataset.debut = z.debut;
      if (z.type === "e") { m.className = `e ${ENCRE[z.cat] || "noir"}`; m.title = "Retiré"; }
      else { m.className = "v" + (e.vus.has(norm(z.mot)) ? " vu" : ""); m.dataset.mot = z.mot; m.title = "À vérifier"; }
      frag.append(m);
      pos = z.fin;
    }
    frag.append(e.source.slice(pos));
    el.avant.replaceChildren(frag);
  }

  function dessinerApres() {
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const c of e.correspondance) {
      frag.append(e.source.slice(pos, c.debut));
      const s = document.createElement("span");
      s.className = `p ${ENCRE[c.cat] || "noir"}`;
      s.textContent = c.remplacement;
      frag.append(s);
      pos = c.fin;
    }
    frag.append(e.source.slice(pos));
    el.apres.replaceChildren(frag);
  }

  function dessinerComptes() {
    const n = { rouge: 0, bleu: 0, vert: 0, noir: 0 };
    for (const s of e.spans) n[ENCRE[s.cat] || "noir"]++;
    const frag = document.createDocumentFragment();
    for (const k of ["rouge", "bleu", "vert", "noir"]) {
      const dt = document.createElement("dt"); dt.className = `c-${k}`; dt.textContent = LIBELLE_ENCRE[k];
      const dd = document.createElement("dd"); dd.textContent = n[k];
      frag.append(dt, dd);
    }
    el.comptes.replaceChildren(frag);
  }

  function dessinerVerifier() {
    const restants = e.aVerifier.filter(v => !e.vus.has(norm(v.mot)));
    const frag = document.createDocumentFragment();
    for (const v of restants) {
      const li = document.createElement("li");
      const mot = document.createElement("button");
      mot.type = "button"; mot.className = "mot"; mot.textContent = v.mot; mot.title = "Voir dans le texte";
      mot.addEventListener("click", () => montrer(v.positions[0][0]));
      const ret = document.createElement("button");
      ret.type = "button"; ret.className = "petit retirer"; ret.textContent = "Retirer";
      ret.addEventListener("click", () => { e.ajouts.push({ texte: v.mot, cat: "NOM" }); e.vus.add(norm(v.mot)); calculer(false); });
      const gar = document.createElement("button");
      gar.type = "button"; gar.className = "petit"; gar.textContent = "Garder";
      gar.addEventListener("click", () => { e.vus.add(norm(v.mot)); e.gardes.add(norm(v.mot)); calculer(false); });
      li.append(mot, ret, gar);
      frag.append(li);
    }
    el.liste.replaceChildren(frag);
    el.nb.textContent = restants.length ? `· ${restants.length}` : "";
    el.rien.hidden = restants.length > 0;
    el.bloc.classList.toggle("vide", !restants.length);
  }

  function compterIdentite() {
    const noms = [...el.nom.value.split(/[,;]/), ...el.prenom.value.split(/[,;]/)].map(s => s.trim()).filter(Boolean);
    const p = el.occurrences;
    if (!noms.length) { p.textContent = "Aucun nom trouvé : tapez celui du patient."; p.classList.add("alerte"); return; }
    const total = noms.reduce((n, nom) => n + occurrences(e.source, nom).length, 0);
    p.textContent = total ? `Retrouvé ${total} fois dans le texte.` : "Introuvable dans le texte : vérifiez l'orthographe.";
    p.classList.toggle("alerte", !total);
  }

  function montrer(debut) {
    const m = el.avant.querySelector(`mark[data-debut="${debut}"]`);
    if (!m) return;
    m.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    m.classList.remove("flash"); void m.offsetWidth; m.classList.add("flash");
  }

  // identité saisie ou corrigée
  let minuteur = 0;
  for (const c of [el.nom, el.prenom, el.naissance]) c.addEventListener("input", () => {
    clearTimeout(minuteur);
    minuteur = setTimeout(() => {
      e.saisie = {
        noms: el.nom.value.split(/[,;]/).map(s => s.trim()).filter(Boolean),
        prenoms: el.prenom.value.split(/[,;]/).map(s => s.trim()).filter(Boolean),
        naissance: el.naissance.value.trim(),
      };
      calculer(false);
    }, 250);
  });

  // un mot retiré à la main, partout
  el.ajout.addEventListener("submit", ev => {
    ev.preventDefault();
    const mot = el.ajoutMot.value.trim();
    if (!mot) return;
    const n = occurrences(e.source, mot).length;
    if (!n) { annoncer(`« ${mot} » n'apparaît pas dans le texte`); return; }
    e.ajouts.push({ texte: mot, cat: el.ajoutCat.value });
    e.gardes.delete(norm(mot));
    el.ajoutMot.value = ""; calculer(false); annoncer(`« ${mot} » retiré ${n} fois`);
  });

  // menu sur un mot de l'original : garder, ou retirer partout
  const menu = el.menu;
  function ouvrirMenu(x, y, titre, boutons) {
    const p = document.createElement("p"); p.textContent = titre;
    menu.replaceChildren(p, ...boutons.map(([libelle, encre, action]) => {
      const b = document.createElement("button"); b.type = "button"; b.setAttribute("role", "menuitem");
      if (encre) { const i = document.createElement("i"); i.className = `encre-${encre}`; b.append(i); }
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
  document.addEventListener("keydown", ev => { if (ev.key === "Escape") fermerMenu(); });
  document.addEventListener("mousedown", ev => { if (!menu.contains(ev.target)) fermerMenu(); });
  el.avant.addEventListener("mouseup", ev => {
    const sel = getSelection();
    const choisi = sel && !sel.isCollapsed ? sel.toString().trim() : "";
    if (choisi && choisi.length <= 80) {
      ouvrirMenu(ev.clientX, ev.clientY, `Retirer « ${choisi} » partout`, CHOIX_MENU.map(([cat, encre, libelle]) =>
        [libelle, encre, () => { e.ajouts.push({ texte: choisi, cat }); sel.removeAllRanges(); calculer(false); }]));
      return;
    }
    const m = ev.target.closest("mark");
    if (!m) return;
    const mot = m.textContent;
    if (m.classList.contains("e")) {
      ouvrirMenu(ev.clientX, ev.clientY, `« ${mot} »`, [["Garder ce mot partout", null, () => {
        e.gardes.add(norm(mot)); e.ajouts = e.ajouts.filter(a => norm(a.texte) !== norm(mot)); calculer(false);
      }]]);
    } else {
      ouvrirMenu(ev.clientX, ev.clientY, `« ${mot} »`, [
        ...CHOIX_MENU.map(([cat, encre, libelle]) => [`Retirer : ${libelle.toLowerCase()}`, encre, () => { e.ajouts.push({ texte: mot, cat }); e.vus.add(norm(mot)); calculer(false); }]),
        ["Garder", null, () => { e.vus.add(norm(mot)); e.gardes.add(norm(mot)); calculer(false); }],
      ]);
    }
  });

  // défilement des deux volets lié, à la proportion
  let lie = false;
  for (const [a, b] of [[el.avant, el.apres], [el.apres, el.avant]]) a.addEventListener("scroll", () => {
    if (lie) { lie = false; return; }
    const ratio = a.scrollTop / Math.max(1, a.scrollHeight - a.clientHeight);
    lie = true; b.scrollTop = ratio * (b.scrollHeight - b.clientHeight);
  });

  return { demarrer, vider, etat };
}
