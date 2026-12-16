// Remet les vrais noms, lieux, numéros et dates dans la réponse de l'IA, sur cet ordinateur.
//
//   retablirReponse(reponse, correspondance) -> { texte, remis, alertes, decalage }
//
// Complète retablir() du moteur pour un texte rédigé par une IA à partir d'un dossier pseudonymisé
// (style « pseudonymes », dates « decalees ») :
// - un pseudonyme réécrit dans une autre casse (« FOURNIER » pour « Fournier ») est remis aussi ;
// - toute date complète écrite par l'IA, même calculée par elle (« contrôle le 17/10/2026 »), est décalée en sens
//   inverse : toutes les dates du dossier ont reçu le même décalage ;
// - ce qui ne peut pas être remis à coup sûr devient une alerte : pseudonyme resté (casse inattendue, mot collé),
//   date sans jour (« octobre 2026 »), jour/mois sans année que le dossier ne contenait pas, étiquette « [date] »
//   que le moteur a mise faute de savoir décaler (l'information n'est jamais partie).
// La correspondance ne quitte jamais la page ; ce module ne fait aucune requête.

import { norm } from "../moteur/regles.js";

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const MOIS_ABR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const MOIS_RE = "(janvier|janv\\.|f[ée]vrier|f[ée]vr?\\.|mars|avril|avr\\.|mai|juin|juillet|juil\\.|ao[uû]t|septembre|sept\\.|octobre|oct\\.|novembre|nov\\.|d[ée]cembre|d[ée]c\\.)";
const AVANT = "(?<![\\p{L}\\p{N}])", APRES = "(?![\\p{L}\\p{N}])";
const JOUR = 864e5;
const NOMMES = new Set(["NOM", "PRENOM", "VILLE", "ADRESSE"]);
const ETIQUETTE = /^\[[^\]]*\]$/;

function moisNum(s) {
  const n = norm(s).replace(".", "");
  return ["JANV", "FEV", "MARS", "AVR", "MAI", "JUIN", "JUIL", "AOU", "SEPT", "OCT", "NOV", "DEC"].findIndex(p => n.startsWith(p)) + 1;
}

function valide(j, m, a) {
  const d = new Date(Date.UTC(a, m - 1, j));
  return d.getUTCFullYear() === a && d.getUTCMonth() === m - 1 && d.getUTCDate() === j ? d : null;
}

function annee4(s) {
  if (s.length === 4) return +s;
  const pivot = (new Date().getUTCFullYear() % 100) + 1;
  return +s <= pivot ? 2000 + +s : 1900 + +s;
}

const RE_NUM = /^(\d{1,2})([\/.\-])(\d{1,2})\2(\d{4}|\d{2})$/;
const RE_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const RE_LONG = new RegExp(`^(1er|\\d{1,2})(\\s+)${MOIS_RE}(?:(\\s+)(\\d{4}))?$`, "iu");

/** Date complète (jour, mois, année) ; « 9 novembre » sans année seulement si anneeDefaut est donnée. */
function lire(s, anneeDefaut) {
  let m;
  if ((m = RE_NUM.exec(s))) { const d = valide(+m[1], +m[3], annee4(m[4])); return d && { date: d, sansAnnee: false }; }
  if ((m = RE_ISO.exec(s))) { const d = valide(+m[3], +m[2], +m[1]); return d && { date: d, sansAnnee: false }; }
  if ((m = RE_LONG.exec(s))) {
    const mo = moisNum(m[3]), j = m[1] === "1er" ? 1 : +m[1];
    if (m[5]) { const d = valide(j, mo, +m[5]); return d && { date: d, sansAnnee: false }; }
    if (anneeDefaut == null) return null;
    const d = anneeDefaut(j, mo); return d && { date: d, sansAnnee: true };
  }
  return null;
}

/** Écrit la date d dans la même forme que le modèle (séparateur, zéros, année sur 2 chiffres, mois abrégé, « 1er »). */
function ecrire(modele, d) {
  const j = d.getUTCDate(), mo = d.getUTCMonth() + 1, a = d.getUTCFullYear(), pad = n => String(n).padStart(2, "0");
  let m;
  if ((m = RE_NUM.exec(modele))) return `${m[1].length === 2 ? pad(j) : j}${m[2]}${m[3].length === 2 ? pad(mo) : mo}${m[2]}${m[4].length === 2 ? pad(a % 100) : a}`;
  if (RE_ISO.test(modele)) return `${a}-${pad(mo)}-${pad(j)}`;
  if ((m = RE_LONG.exec(modele))) {
    let nom = m[3].endsWith(".") ? MOIS_ABR[mo - 1] : MOIS[mo - 1];
    if (m[3][0] === m[3][0].toUpperCase()) nom = nom[0].toUpperCase() + nom.slice(1);
    return `${j === 1 && m[1] === "1er" ? "1er" : j === 1 && !/^0/.test(m[1]) ? "1er" : j}${m[2]}${nom}${m[5] ? m[4] + a : ""}`;
  }
  return null;
}

function motif(k) {
  // limites de mot ; une date courte ou une année ne se lit pas collée à « / », « . », « - » ou à un chiffre
  const court = COURTE.test(k);
  const avant = court ? "(?<![\\p{L}\\p{N}\\/.\\-])" : /^[\p{L}\p{N}]/u.test(k) ? AVANT : "";
  const apres = court ? "(?![\\p{L}\\p{N}\\/]|[.\\-]\\d)" : /[\p{L}\p{N}]$/u.test(k) ? APRES : "";
  return new RegExp(`${avant}${echapper(k)}${apres}`, "gu");
}
const compter = (texte, k) => [...texte.matchAll(motif(k))].length;

const titre = s => s.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
const echapper = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function decalageDe(correspondance) {
  // Le moteur décale toutes les dates du document d'un même nombre de jours : on le relit sur les dates complètes.
  const votes = new Map();
  for (const c of correspondance) {
    if (c.cat !== "DATE" && c.cat !== "NAISSANCE") continue;
    const a = lire(c.original.trim()), b = lire(c.remplacement.trim());
    if (!a || !b) continue;
    const n = Math.round((b.date - a.date) / JOUR);
    votes.set(n, (votes.get(n) || 0) + 1);
  }
  let best = null, nb = 0;
  for (const [n, v] of votes) if (v > nb) { best = n; nb = v; }
  return best;
}

function carteDe(correspondance, envoye) {
  // pseudonyme -> { original, cat } ; l'original le plus fréquent l'emporte s'il y en a plusieurs
  const comptes = new Map();
  for (const c of correspondance) {
    const k = c.remplacement;
    if (!k || k.length < 2 || k.includes("█") || ETIQUETTE.test(k) || k === c.original) continue;
    if (!comptes.has(k)) comptes.set(k, new Map());
    const m = comptes.get(k);
    const e = m.get(c.original) || { n: 0, cat: c.cat };
    e.n++; m.set(c.original, e);
  }
  const carte = new Map();
  for (const [k, m] of comptes) {
    const [original, { cat }] = [...m].sort((a, b) => b[1].n - a[1].n)[0];
    // un même faux pour deux originaux différents (« 01/2024 » pour février et mars) : jamais remis au hasard.
    // « Constantine Berschandy » et « Berschandy » sont une même personne (même dernier mot).
    const personne = NOMMES.has(cat) ? o => norm(o).split(/\s+/).pop() : norm;
    const distincts = new Set([...m.keys()].map(personne));
    // un faux qui figure aussi tel quel dans le texte envoyé, hors remplacements, est une vraie valeur restée en clair
    const n = [...m.values()].reduce((a, e) => a + e.n, 0);
    const enClair = envoye && compter(envoye, k) > n;
    carte.set(k, { original, cat, ...(distincts.size > 1 || enClair ? { ambigu: enClair ? [...m.keys(), k] : [...m.keys()] } : {}) });
  }
  // autres casses d'un même pseudonyme de personne ou de lieu
  for (const [k, v] of [...carte]) {
    if (!NOMMES.has(v.cat)) continue;
    for (const [variante, orig] of [[k.toUpperCase(), v.original.toUpperCase()], [titre(k), titre(v.original)]])
      if (!carte.has(variante)) carte.set(variante, { original: orig, cat: v.cat, variante: true });
  }
  return carte;
}

const MAX_DATE = new RegExp(
  `${AVANT}(?:\\d{1,2}([\\/.\\-])\\d{1,2}\\1(?:\\d{4}|\\d{2})|\\d{4}-\\d{2}-\\d{2}|(?:1er|\\d{1,2})\\s+${MOIS_RE}(?:\\s+\\d{4})?)${APRES}`, "giu");
const MOIS_SEUL = new RegExp(`${AVANT}${MOIS_RE}\\s+\\d{4}${APRES}`, "giu");
const JOUR_MOIS = new RegExp(`(?<=\\b(?:le|du|au|depuis le|jusqu'au|jusqu’au)\\s)\\d{1,2}\\/\\d{1,2}(?![\\/\\d])`, "giu");
// Une date courte (« 12/8 », « 03/2024 ») peut aussi être une tension, une dose, un score : elle n'est remise d'office
// qu'après un mot de date, en début de ligne ou devant « : » (« Biologie 18/08 : ») ; ailleurs, elle devient un point
// à vérifier. Une année seule (19xx, 20xx) est remise partout.
const COURTE = /^(?:\d{1,2}\/\d{1,2}|\d{1,2}\/\d{4}|\d{4})$/;
const CONTEXTE_DATE = /(?:(?:^|\n)[\t \-–•>]*|\b(?:le|du|au|en|depuis|jusqu'au|jusqu’au|à partir du|avant le|après le|dès le|dès|depuis le|fin|début|mi|courant|vers|entre le|et le)\s+)$/i;

export function retablirReponse(reponse, correspondance, envoye = "") {
  const carte = carteDe(correspondance, envoye);
  const decalage = decalageDe(correspondance);

  // Référence pour une date sans année écrite par l'IA : la plus récente date décalée du dossier.
  const decalees = correspondance.filter(c => c.cat === "DATE" || c.cat === "NAISSANCE").map(c => lire(c.remplacement.trim())).filter(Boolean);
  const refs = decalees.filter(x => x.date.getUTCFullYear() > 1900).map(x => x.date.getTime());
  const ref = refs.length ? new Date(Math.max(...refs)) : null;
  const anneeDefaut = ref && ((j, mo) => {
    let mieux = null;
    for (const a of [ref.getUTCFullYear() - 1, ref.getUTCFullYear(), ref.getUTCFullYear() + 1]) {
      const d = valide(j, mo, a);
      if (d && (!mieux || Math.abs(d - ref) < Math.abs(mieux - ref))) mieux = d;
    }
    return mieux;
  });

  const candidats = [], douteux = [];
  for (const [k, v] of carte) {
    for (const m of reponse.matchAll(motif(k))) {
      if (v.ambigu) { douteux.push({ type: "ambigu", mot: k, debut: m.index, fin: m.index + k.length, original: v.ambigu.join(" ou ") }); continue; }
      if (COURTE.test(k) && !/^(?:19|20)\d{2}$/.test(k) && !CONTEXTE_DATE.test(reponse.slice(Math.max(0, m.index - 24), m.index))
        && !/^\s*:/.test(reponse.slice(m.index + k.length, m.index + k.length + 3))) {
        douteux.push({ type: "date", mot: k, debut: m.index, fin: m.index + k.length, original: v.original });
        continue;
      }
      candidats.push({ debut: m.index, fin: m.index + k.length, vers: v.original, cat: v.cat, pseudo: k });
    }
  }
  if (decalage != null) {
    for (const m of reponse.matchAll(MAX_DATE)) {
      const l = lire(m[0], anneeDefaut);
      if (!l) continue;
      const vers = ecrire(m[0], new Date(l.date.getTime() - decalage * JOUR));
      if (vers) candidats.push({ debut: m.index, fin: m.index + m[0].length, vers, cat: "DATE", pseudo: m[0], calculee: true });
    }
  }
  candidats.sort((a, b) => a.debut - b.debut || (b.fin - b.debut) - (a.fin - a.debut) || (a.calculee ? 1 : 0) - (b.calculee ? 1 : 0));

  const remis = [];
  let texte = "", pos = 0;
  const dansDouteux = c => douteux.some(d => c.debut < d.fin && c.fin > d.debut);
  for (const c of candidats) {
    if (c.debut < pos || dansDouteux(c)) continue;
    texte += reponse.slice(pos, c.debut);
    remis.push({ de: [c.debut, c.fin], vers: [texte.length, texte.length + c.vers.length], cat: c.cat, pseudo: c.pseudo, original: c.vers });
    texte += c.vers;
    pos = c.fin;
  }
  texte += reponse.slice(pos);

  // Ce qui reste douteux, repéré dans la réponse en dehors de ce qui a été remis
  const pris = [...remis.map(r => r.de), ...douteux.map(d => [d.debut, d.fin])];
  const libre = (a, b) => !pris.some(([x, y]) => a < y && b > x);
  const alertes = new Map();
  const alerter = (type, mot, debut, fin, original) => {
    const cle = `${type}:${norm(mot)}`;
    if (!alertes.has(cle)) alertes.set(cle, { type, mot, original, positions: [] });
    alertes.get(cle).positions.push([debut, fin]);
  };
  for (const d of douteux) alerter(d.type, d.mot, d.debut, d.fin, d.original);
  const plat = norm(reponse);
  for (const [k, v] of carte) {
    if (!NOMMES.has(v.cat) || v.variante) continue;
    const re = new RegExp(`${AVANT}${echapper(norm(k))}${APRES}`, "gu");
    for (const m of plat.matchAll(re)) {
      const a = m.index, b = a + m[0].length;
      if (libre(a, b)) alerter("pseudonyme", reponse.slice(a, b), a, b, v.original);
    }
  }
  for (const m of reponse.matchAll(MOIS_SEUL)) if (libre(m.index, m.index + m[0].length)) alerter("date", m[0], m.index, m.index + m[0].length);
  for (const m of reponse.matchAll(JOUR_MOIS)) if (libre(m.index, m.index + m[0].length)) alerter("date", m[0], m.index, m.index + m[0].length);
  // étiquettes du moteur (« [date] », « [n°] »…) : l'information n'est pas partie, rien à remettre automatiquement
  // Si le dossier n'avait qu'un original derrière cette étiquette (un seul IPP, un seul téléphone), il est proposé.
  const derriere = new Map();
  for (const c of correspondance) if (ETIQUETTE.test(c.remplacement)) {
    if (!derriere.has(c.remplacement)) derriere.set(c.remplacement, new Set());
    derriere.get(c.remplacement).add(c.original);
  }
  for (const m of reponse.matchAll(/\[(?:date|date de naissance[^\]]*|n°|tél|mail|adresse|ville|code postal|établissement|…)\]/g)) {
    const o = derriere.get(m[0]);
    alerter("etiquette", m[0], m.index, m.index + m[0].length, o?.size === 1 ? [...o][0] : undefined);
  }
  if (decalage == null) for (const m of reponse.matchAll(MAX_DATE)) if (libre(m.index, m.index + m[0].length)) alerter("date", m[0], m.index, m.index + m[0].length);

  return { texte, remis, alertes: [...alertes.values()], decalage };
}
