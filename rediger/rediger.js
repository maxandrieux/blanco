// Onglet « Rédiger » : dossier et consignes, relecture du texte pseudonymisé, envoi au relais, réponse rétablie ici.
// Seule requête de la page : POST ../api/rediger (texte pseudonymisé + choix de consignes), après un clic explicite.
// La table de correspondance (faux nom -> vrai) ne quitte jamais la page et n'est stockée nulle part.
// Seul le code d'accès au relais est gardé dans le navigateur (localStorage), jamais le texte.

import { DOCUMENTS, LONGUEURS, TONS, DESTINATAIRES } from "./documents.js";
import { creerRelecture, ENCRE } from "./relecture.js";
import { retablirReponse } from "./retablir.js";
import { EXEMPLE } from "./exemple.js";
import { norm, detecter } from "../moteur/regles.js";

const $ = s => document.querySelector(s);
// Sur GitHub Pages, le relais est sur le VPS ; servie par le relais lui-même, la page l'appelle sur sa propre adresse.
const RELAIS = "https://vps-agent.tail190606.ts.net:8443";
const API = location.hostname.endsWith("github.io") ? new URL("/api/rediger", RELAIS) : new URL("../api/rediger", location.href);
const LIBELLE_ENCRE = { rouge: "Noms et prénoms", bleu: "Dates", vert: "Numéros et coordonnées", noir: "Adresses et villes" };

const consignes = { document: "liaison", longueur: "standard", ton: "redige", destinataire: "traitant", autres: "" };
const envoi = { texte: "", correspondance: [], consignes: null };
const redaction = { reponse: "", en: false, arret: null, controle: null, alertesReglees: new Set(), resultat: null };
let relais = { joignable: null, code: false };
let pieces = 0;

// ---------------------------------------------------------------- annonces et étapes

let minuteurAnnonce = 0;
function annoncer(msg) {
  const a = $("#annonce"); a.textContent = msg; a.hidden = false;
  clearTimeout(minuteurAnnonce); minuteurAnnonce = setTimeout(() => { a.hidden = true; }, 2200);
}
function etape(n) {
  for (let i = 1; i <= 3; i++) $(`#etape-${i}`).toggleAttribute("aria-current", false);
  $(`#etape-${n}`).setAttribute("aria-current", "step");
}
function montrerEcran(id) {
  for (const s of ["#saisie", "#relecture", "#redaction"]) $(s).hidden = s !== id;
  etape({ "#saisie": 1, "#relecture": 2, "#redaction": 3 }[id]);
  scrollTo(0, 0);
}
function erreurDans(sel, msg) { const p = $(sel); p.textContent = msg || ""; p.hidden = !msg; }

// ---------------------------------------------------------------- consignes

function radio(nom, valeur, libelle, coche) {
  const l = document.createElement("label");
  const i = Object.assign(document.createElement("input"), { type: "radio", name: nom, value: valeur, checked: coche });
  l.append(i, libelle);
  return l;
}
function segment(conteneur, liste, cle) {
  for (const [v, { libelle }] of Object.entries(liste)) {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: libelle });
    b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(consignes[cle] === v));
    b.addEventListener("click", () => {
      consignes[cle] = v;
      for (const x of conteneur.children) x.setAttribute("aria-checked", String(x === b));
    });
    conteneur.append(b);
  }
}
for (const [v, d] of Object.entries(DOCUMENTS)) $("#documents").append(radio("document", v, d.libelle, consignes.document === v));
$("#documents").addEventListener("change", e => { consignes.document = e.target.value; $("#bloc-destinataire").hidden = consignes.document !== "courrier"; });
segment($("#longueurs"), LONGUEURS, "longueur");
segment($("#tons"), TONS, "ton");
for (const [v, d] of Object.entries(DESTINATAIRES)) $("#destinataire").append(new Option(d.libelle, v));
$("#destinataire").addEventListener("change", e => { consignes.destinataire = e.target.value; });
$("#autres").addEventListener("input", e => { consignes.autres = e.target.value; });

// ---------------------------------------------------------------- dossier : coller, déposer, exemple

const texte = $("#texte"), analyser = $("#analyser");
texte.addEventListener("input", () => { analyser.disabled = !texte.value.trim(); erreurDans("#erreur", ""); });
$("#exemple").addEventListener("click", () => { texte.value = EXEMPLE; analyser.disabled = false; texte.focus(); });
$("#choisir").addEventListener("click", () => $("#fichier").click());
$("#fichier").addEventListener("change", e => { for (const f of e.target.files) ajouterFichier(f); e.target.value = ""; });
const depot = $("#depot");
for (const ev of ["dragenter", "dragover"]) document.addEventListener(ev, e => { e.preventDefault(); if (!$("#saisie").hidden) depot.classList.add("survol"); });
document.addEventListener("dragleave", e => { if (!e.relatedTarget) depot.classList.remove("survol"); });
document.addEventListener("drop", e => {
  e.preventDefault(); depot.classList.remove("survol");
  if ($("#saisie").hidden) return;
  for (const f of e.dataTransfer?.files || []) ajouterFichier(f);
});

// Un dossier = plusieurs pièces : chaque fichier lu s'ajoute à la suite du texte (jamais son nom, qui contient souvent celui du patient).
let file_ = Promise.resolve();
function ajouterFichier(f) { file_ = file_.then(() => lireUnFichier(f)); }
async function lireUnFichier(f) {
  erreurDans("#erreur", "");
  const barre = $("#progres"), etat = $("#progres-texte");
  $("#lecture").hidden = false; barre.removeAttribute("value"); etat.textContent = "Lecture du fichier";
  try {
    const { lireFichier, Erreur } = await import("../lecture.js").catch(() => ({}));
    if (!lireFichier) return erreurDans("#erreur", "La lecture des fichiers n'est pas disponible sur cette page. Collez le texte à la place.");
    let t;
    try {
      t = await lireFichier(f, p => {
        if (p.etape === "ocr") {
          etat.textContent = p.pages > 1 ? `Lecture du scan, page ${p.page} sur ${p.pages}` : "Lecture du scan";
          barre.value = ((p.page - 1) + (p.part || 0)) / p.pages;
        }
      });
    } catch (e) {
      return erreurDans("#erreur", Erreur && e instanceof Erreur ? e.message : "Le fichier n'a pas pu être lu. Copiez son texte et collez-le.");
    }
    if (t.replace(/\s/g, "").length < 20) return erreurDans("#erreur", "Aucun texte n'a été trouvé dans ce fichier. Collez le texte à la place.");
    texte.value = texte.value.trim() ? `${texte.value.trimEnd()}\n\n-----\n\n${t.trim()}` : t.trim();
    pieces++;
    analyser.disabled = false;
    $("#ajoute").hidden = false;
    $("#ajoute").textContent = pieces > 1 ? `${pieces} pièces ajoutées au dossier.` : "Pièce ajoutée au dossier.";
  } finally { $("#lecture").hidden = true; }
}

analyser.addEventListener("click", () => {
  if (texte.value.trim().length < 40) return erreurDans("#erreur", "Le dossier est trop court pour rédiger un document.");
  relecture.demarrer(texte.value);
  $("#relu").checked = false;
  majEnvoi();
  montrerEcran("#relecture");
});

// ---------------------------------------------------------------- relecture avant envoi

const relecture = creerRelecture({
  avant: $("#avant"), apres: $("#apres"), nom: $("#id-nom"), prenom: $("#id-prenom"), naissance: $("#id-naissance"),
  occurrences: $("#occurrences"), liste: $("#liste-verifier"), nb: $("#nb-verifier"), bloc: $("#bloc-verifier"),
  rien: $("#rien-verifier"), comptes: $("#comptes"), ajout: $("#ajout"), ajoutMot: $("#ajout-mot"), ajoutCat: $("#ajout-cat"),
  menu: $("#menu-mot"),
}, { surChange: majEnvoi, annoncer });

function majEnvoi(etat = relecture.etat()) {
  const relu = $("#relu");
  relu.disabled = etat.restants > 0;
  if (etat.restants) relu.checked = false;
  $("#relu-texte").textContent = etat.restants
    ? `Réglez d'abord ${etat.restants > 1 ? `les ${etat.restants} mots` : "le mot"} à vérifier`
    : "J'ai relu : aucun autre nom à retirer";
  $("#envoyer").disabled = !(relu.checked && !relu.disabled) || relais.joignable === false;
  const c = consignes.autres.trim();
  $("#sortie-consigne").hidden = !c;
  $("#sortie-consigne").textContent = c ? `Consigne : ${c}` : "";
}
$("#relu").addEventListener("change", () => majEnvoi());
$("#vers-consignes").addEventListener("click", () => montrerEcran("#saisie"));
for (const b of ["#nouveau-1", "#nouveau-2"]) $(b).addEventListener("click", nouveau);

function nouveau() {
  redaction.controle?.abort();
  relecture.vider();
  texte.value = ""; analyser.disabled = true; pieces = 0; $("#ajoute").hidden = true;
  $("#autres").value = ""; consignes.autres = "";
  envoi.texte = ""; envoi.correspondance = [];
  viderRedaction();
  montrerEcran("#saisie"); texte.focus();
}

// Le code d'accès au relais (pas une donnée du patient) : gardé dans ce navigateur pour ne pas le retaper.
const memoire = {
  lire() { try { return localStorage.getItem("rature-code") || ""; } catch { return ""; } },
  ecrire(v) { try { localStorage.setItem("rature-code", v); } catch { /* stockage indisponible : on le redemandera */ } },
};
$("#code").value = memoire.lire();

fetch(new URL("etat", API.href + "/"), { headers: memoire.lire() ? { Authorization: `Bearer ${memoire.lire()}` } : {} })
  .then(r => r.ok ? r.json() : Promise.reject())
  .then(e => { relais = { joignable: true, code: e.code }; $("#bloc-code").hidden = !e.code || e.ouvert; })
  .catch(() => { relais = { joignable: false, code: false }; })
  .finally(() => majEnvoi());

$("#envoyer").addEventListener("click", () => {
  erreurDans("#erreur-envoi", "");
  if (relais.joignable === false) return erreurDans("#erreur-envoi", "Le serveur de rédaction ne répond pas. Rechargez la page, ou réessayez plus tard.");
  const etat = relecture.etat();
  // Une consigne ne doit pas faire sortir ce que la relecture a retiré
  const fuite = fuiteConsigne(consignes.autres, etat.retires);
  if (fuite) return erreurDans("#erreur-envoi", fuite.sur
    ? `Vos consignes contiennent « ${fuite.mot} », qui ne doit pas partir. Modifiez les consignes avant l'envoi.`
    : `Dans vos consignes, « ${fuite.mot} » ressemble à un nom propre. Écrivez-le en minuscules si ce n'en est pas un, sinon retirez-le.`);
  if (relais.code && !$("#code").value.trim()) { $("#bloc-code").hidden = false; $("#code").focus(); return erreurDans("#erreur-envoi", "Saisissez le code d'accès."); }
  envoi.texte = etat.texte;
  envoi.correspondance = etat.correspondance;
  envoi.consignes = { ...consignes, autres: consignes.autres.trim() };
  lancer();
});

// ---------------------------------------------------------------- rédaction

function viderRedaction() {
  redaction.reponse = ""; redaction.en = false; redaction.arret = null; redaction.complet = false; redaction.alertesReglees = new Set(); redaction.resultat = null;
  $("#reponse").replaceChildren(); $("#final").value = ""; $("#final").readOnly = true;
  erreurDans("#erreur-redaction", ""); $("#etat-redaction").textContent = "";
  $("#liste-alertes").replaceChildren(); $("#remis").replaceChildren();
  majCopie();
}

function dessinerRecap() {
  const c = envoi.consignes, dl = $("#recap"), frag = document.createDocumentFragment();
  const lignes = [["Document", DOCUMENTS[c.document].libelle], ["Longueur", LONGUEURS[c.longueur].libelle], ["Style", TONS[c.ton].libelle]];
  if (c.document === "courrier") lignes.push(["Pour", DESTINATAIRES[c.destinataire].libelle]);
  for (const [k, v] of lignes) { const dt = document.createElement("dt"); dt.textContent = k; const dd = document.createElement("dd"); dd.textContent = v; frag.append(dt, dd); }
  dl.replaceChildren(frag);
}

async function lancer() {
  viderRedaction();
  dessinerRecap();
  montrerEcran("#redaction");
  redaction.en = true;
  $("#attente").hidden = false;
  $("#relancer").disabled = true;
  $("#etat-redaction").textContent = "Envoi du texte relu";
  const controle = redaction.controle = new AbortController();
  const code = $("#code").value.trim();
  let rep;
  try {
    rep = await fetch(API, {
      method: "POST",
      signal: controle.signal,
      headers: { "Content-Type": "application/json", ...(code ? { Authorization: `Bearer ${code}` } : {}) },
      body: JSON.stringify({ document: envoi.consignes.document, consignes: envoi.consignes, texte: envoi.texte }),
      cache: "no-store",
      credentials: "same-origin",
      referrerPolicy: "no-referrer",
    });
  } catch (e) {
    return terminer(e.name === "AbortError" ? null : "Le serveur de rédaction ne répond pas. Vérifiez la connexion et réessayez.");
  }
  if (!rep.ok) {
    let msg = "La rédaction a échoué.";
    try { msg = (await rep.json()).erreur || msg; } catch { /* corps illisible */ }
    if (rep.status === 401) {
      // retour à la relecture : le code se saisit à côté du bouton d'envoi
      relais.code = true; $("#bloc-code").hidden = false;
      montrerEcran("#relecture"); $("#code").focus();
      redaction.en = false; $("#attente").hidden = true;
      return erreurDans("#erreur-envoi", "Code d'accès refusé. Vérifiez-le et renvoyez.");
    }
    return terminer(msg);
  }
  if (code) memoire.ecrire(code);
  $("#etat-redaction").textContent = "Rédaction en cours";

  const lecteur = rep.body.getReader(), decodeur = new TextDecoder();
  let tampon = "", erreur = null, fin = null, attente = 0;
  try {
    for (;;) {
      const { value, done } = await lecteur.read();
      if (done) break;
      tampon += decodeur.decode(value, { stream: true });
      let i;
      while ((i = tampon.indexOf("\n")) >= 0) {
        const ligne = tampon.slice(0, i); tampon = tampon.slice(i + 1);
        if (!ligne.trim()) continue;
        let o; try { o = JSON.parse(ligne); } catch { continue; }
        if (o.t) redaction.reponse += o.t;
        if (o.erreur) erreur = o.erreur;
        if (o.fin) fin = o.fin;
      }
      // redessiner au plus toutes les 80 ms : la réponse peut arriver par petits morceaux
      if (performance.now() - attente > 80) { attente = performance.now(); rendre(); }
    }
  } catch (e) {
    if (e.name === "AbortError") return terminer(null);
    erreur = "La connexion a été coupée pendant la rédaction. Relancez-la.";
  }
  redaction.arret = fin?.arret;
  redaction.complet = !erreur && fin?.arret === "end_turn";
  if (!erreur && fin?.arret === "max_tokens") erreur = "Le document a été coupé : longueur maximale atteinte. Demandez une version plus courte.";
  if (!erreur && fin?.arret === "refusal") erreur = "L'IA a refusé de rédiger ce document. Reformulez les consignes ou relancez.";
  if (!erreur && !fin) erreur = "La rédaction s'est arrêtée avant la fin. Relancez-la.";
  terminer(erreur, fin);
}

function terminer(erreur, fin) {
  redaction.en = false;
  $("#attente").hidden = true;
  $("#relancer").disabled = false;
  rendre();
  $("#final").readOnly = false;
  erreurDans("#erreur-redaction", erreur);
  const mots = (redaction.resultat?.texte.match(/\S+/g) || []).length;
  $("#etat-redaction").textContent = fin
    ? `Terminé · ${mots.toLocaleString("fr-FR")} mots · ${fin.cout.toLocaleString("fr-FR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 3 })}`
    : redaction.reponse ? "Interrompu" : "";
  majCopie();
}

function rendre() {
  const r = redaction.resultat = retablirReponse(redaction.reponse, envoi.correspondance, envoi.texte);
  // gauche : la réponse telle que reçue, ce qui a été remis souligné à l'encre de sa catégorie, les doutes surlignés
  const zones = [
    ...r.remis.map(x => ({ debut: x.de[0], fin: x.de[1], classe: `r ${ENCRE[x.cat] || "noir"}`, titre: x.original })),
    ...r.alertes.filter(a => !redaction.alertesReglees.has(cleAlerte(a))).flatMap(a => a.positions.map(([debut, fin]) => ({ debut, fin, classe: "v", titre: "À vérifier" }))),
  ].sort((a, b) => a.debut - b.debut);
  const frag = document.createDocumentFragment();
  let pos = 0;
  for (const z of zones) {
    if (z.debut < pos) continue;
    frag.append(redaction.reponse.slice(pos, z.debut));
    const m = document.createElement("mark"); m.className = z.classe; m.title = z.titre;
    m.textContent = redaction.reponse.slice(z.debut, z.fin);
    frag.append(m);
    pos = z.fin;
  }
  frag.append(redaction.reponse.slice(pos));
  const rep = $("#reponse"), enBas = rep.scrollTop + rep.clientHeight >= rep.scrollHeight - 40;
  rep.replaceChildren(frag);
  // droite : le texte final, modifiable une fois la rédaction finie (pendant, il suit la réponse)
  if (redaction.en || $("#final").readOnly) {
    $("#final").value = r.texte;
    if (enBas) { rep.scrollTop = rep.scrollHeight; $("#final").scrollTop = $("#final").scrollHeight; }
  }
  dessinerRemis(r);
  if (!redaction.en) dessinerAlertes(r);
}

function dessinerRemis(r) {
  const n = { rouge: 0, bleu: 0, vert: 0, noir: 0 };
  for (const x of r.remis) n[ENCRE[x.cat] || "noir"]++;
  const frag = document.createDocumentFragment();
  for (const k of ["rouge", "bleu", "vert", "noir"]) {
    const dt = document.createElement("dt"); dt.className = `c-${k}`; dt.textContent = LIBELLE_ENCRE[k];
    const dd = document.createElement("dd"); dd.textContent = n[k];
    frag.append(dt, dd);
  }
  $("#remis").replaceChildren(frag);
}

const cleAlerte = a => `${a.type}:${norm(a.mot)}`;
const echapper = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function dessinerAlertes(r) {
  const restantes = r.alertes.filter(a => !redaction.alertesReglees.has(cleAlerte(a)));
  const frag = document.createDocumentFragment();
  for (const a of restantes) {
    const li = document.createElement("li");
    li.className = "empile";
    const mot = Object.assign(document.createElement("button"), { type: "button", className: "mot", textContent: a.mot, title: "Voir dans la réponse" });
    mot.addEventListener("click", () => montrerDansReponse(a.positions[0][0]));
    const pourquoi = document.createElement("p"); pourquoi.className = "pourquoi";
    if (a.type === "pseudonyme") {
      pourquoi.textContent = `Faux nom resté dans le texte, à la place de « ${a.original} ».`;
      const rem = Object.assign(document.createElement("button"), { type: "button", className: "petit retirer", textContent: "Remplacer" });
      rem.addEventListener("click", () => {
        const f = $("#final");
        f.value = f.value.replace(new RegExp(`(?<![\\p{L}\\p{N}])${echapper(a.mot)}(?![\\p{L}\\p{N}])`, "giu"), a.original);
        regler(a);
      });
      const gar = Object.assign(document.createElement("button"), { type: "button", className: "petit", textContent: "Garder" });
      gar.addEventListener("click", () => regler(a));
      li.append(mot, rem, gar, pourquoi);
    } else if (a.type === "etiquette" && a.original) {
      pourquoi.textContent = `Retiré avant l'envoi. Dans le dossier : « ${a.original} ».`;
      const rem = Object.assign(document.createElement("button"), { type: "button", className: "petit retirer", textContent: "Remettre" });
      rem.addEventListener("click", () => { const f = $("#final"); f.value = f.value.split(a.mot).join(a.original); regler(a); });
      const vu = Object.assign(document.createElement("button"), { type: "button", className: "petit", textContent: "Complété" });
      vu.addEventListener("click", () => regler(a));
      li.append(mot, rem, vu, pourquoi);
    } else if (a.type === "etiquette") {
      pourquoi.textContent = "Retiré avant l'envoi : écrivez-le à la main dans le texte final.";
      const vu = Object.assign(document.createElement("button"), { type: "button", className: "petit", textContent: "Complété" });
      vu.addEventListener("click", () => regler(a));
      li.append(mot, vu, pourquoi);
    } else {
      pourquoi.textContent = a.type === "ambigu"
        ? `Renvoie à plusieurs éléments du dossier : « ${a.original} ». Corrigez-le à la main dans le texte final.`
        : a.original
          ? `Peut-être une date : « ${a.original} » dans le dossier. Si c'est une mesure ou une dose, vérifiez-la dans le dossier.`
          : "Date sans jour écrite par l'IA : elle n'a pas pu être remise à coup sûr. Corrigez-la dans le texte final.";
      const vu = Object.assign(document.createElement("button"), { type: "button", className: "petit", textContent: "Vérifié" });
      vu.addEventListener("click", () => regler(a));
      li.append(mot, vu, pourquoi);
    }
    frag.append(li);
  }
  $("#liste-alertes").replaceChildren(frag);
  $("#nb-alertes").textContent = restantes.length ? `· ${restantes.length}` : "";
  $("#rien-alertes").hidden = restantes.length > 0;
  $("#bloc-alertes").classList.toggle("vide", !restantes.length);
  majCopie();
}

function regler(a) {
  redaction.alertesReglees.add(cleAlerte(a));
  // le texte final a pu être modifié à la main : on ne le recalcule pas, on redessine seulement les repères
  const final = $("#final").value;
  rendre();
  $("#final").value = final;
}

function montrerDansReponse(debut) {
  let pos = 0;
  for (const n of $("#reponse").childNodes) {
    const l = n.textContent.length;
    if (n.nodeName === "MARK" && pos === debut) {
      n.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      n.classList.remove("flash"); void n.offsetWidth; n.classList.add("flash");
      return;
    }
    pos += l;
  }
}

// Copie permise seulement pour un document terminé, sans point à vérifier ni [A COMPLETER] / [A VERIFIER] restant.
function majCopie() {
  const restantes = redaction.resultat ? redaction.resultat.alertes.filter(a => !redaction.alertesReglees.has(cleAlerte(a))).length : 0;
  const trous = ($("#final").value.match(/\[A (?:COMPLETER|VERIFIER)\b/gi) || []).length;
  const pret = !redaction.en && redaction.complet && !!$("#final").value.trim() && !restantes && !trous;
  $("#copier").disabled = !pret; $("#telecharger").disabled = !pret;
  $("#consigne-copie").textContent = redaction.en ? ""
    : !redaction.complet ? (redaction.reponse ? "Document incomplet : rédigez-le à nouveau" : "")
      : restantes ? `Réglez d'abord ${restantes > 1 ? `les ${restantes} points` : "le point"} à vérifier`
        : trous ? `Complétez ou retirez ${trous > 1 ? `les ${trous} passages` : "le passage"} [A COMPLETER] ou [A VERIFIER]`
          : "";
}

// La consigne libre part telle quelle : ni mot retiré du dossier, ni rien que le moteur prendrait pour un identifiant.
function fuiteConsigne(texte, retires) {
  if (!texte.trim()) return null;
  const n = norm(texte);
  const retire = retires.find(m => new RegExp(`(?<![A-Z0-9])${norm(m).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Z0-9])`).test(n));
  if (retire) return { mot: retire, sur: true };
  const r = detecter(texte, { noms: $("#id-nom").value.split(/[,;]/).map(x => x.trim()).filter(Boolean),
    prenoms: $("#id-prenom").value.split(/[,;]/).map(x => x.trim()).filter(Boolean) });
  if (r.spans.length) return { mot: texte.slice(r.spans[0].debut, r.spans[0].fin), sur: true };
  if (r.aVerifier.length) return { mot: r.aVerifier[0].mot, sur: false };
  return null;
}

$("#relancer").addEventListener("click", () => lancer());
$("#vers-relecture").addEventListener("click", () => { redaction.controle?.abort(); montrerEcran("#relecture"); });
$("#final").addEventListener("input", majCopie);

$("#copier").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("#final").value); annoncer("Texte copié"); }
  catch { $("#final").select(); annoncer("Texte sélectionné : copiez-le avec Ctrl+C"); }
});
$("#telecharger").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([$("#final").value], { type: "text/plain;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: "document-redige.txt" });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  annoncer("Fichier téléchargé");
});
