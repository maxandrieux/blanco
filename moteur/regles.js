// Moteur de règles : repère les identifiants d'un document médical français, sans réseau ni dépendance.
// Utilisable dans la page (module ES) et dans Node (évaluation sur PARHAF : outils/eval_regles_js.mjs).
//
//   detecter(texte, identite?) -> { spans, identite, aVerifier }
//   remplacer(texte, spans, options?) -> { texte, correspondance }
//
// identite : { noms: [..], prenoms: [..], naissance: "jj/mm/aaaa" } saisie par l'utilisateur (facultative).
// Un span : { debut, fin, cat, role } ; cat dans CATS ; role : "patient", "soignant", "proche", "autre".

export const CATS = {
  NOM: "Nom", PRENOM: "Prénom", DATE: "Date", NAISSANCE: "Date de naissance", NUMERO: "Numéro",
  TEL: "Téléphone", MAIL: "Mail", ADRESSE: "Adresse", VILLE: "Ville", CODE_POSTAL: "Code postal", ETABLISSEMENT: "Établissement",
};

const MAJ = "A-ZÀ-ÖØ-Ý";
const LET = "A-Za-zÀ-ÖØ-öø-ÿ";
const MOT_CAP = `[${MAJ}][${LET}'’]*(?:-[${MAJ}${LET}][${LET}'’]*)*`;
const MOIS_ABR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const MOIS_RE = "(janvier|janv\\.|f[ée]vrier|f[ée]vr?\\.|mars|avril|avr\\.|mai|juin|juillet|juil\\.|ao[uû]t|septembre|sept\\.|octobre|oct\\.|novembre|nov\\.|d[ée]cembre|d[ée]c\\.)";
const PARTICULES = new Set(["de", "du", "des", "la", "le", "da", "di", "van", "von", "der", "el", "ben", "bin", "d'", "dos", "del"]);

// Mots à majuscule qui ne sont jamais des noms de personne dans un compte rendu.
const STOP = new Set(`MME MADAME MLLE MADEMOISELLE MONSIEUR M MR NEE NE NOM NOMS PRENOM PRENOMS DATE NAISSANCE LE LA LES DE DU
DES D L ET EPOUSE EP USAGE SEXE PATIENT PATIENTE DR DOCTEUR PR PROFESSEUR ENFANT BEBE CHU CH CHR HCL APHP AP HP IPP NIP NDA INS NIR
AGE ANS SERVICE COMPTE RENDU CONSULTATION HOSPITALISATION OPERATOIRE EXAMEN IMAGERIE BIOLOGIE SCANNER IRM TEP TDM ECG ETT ETO
EEG EMG RX TAP ORL ATCD ANTECEDENTS TRAITEMENT CONCLUSION MOTIF HISTOIRE MALADIE EVOLUTION SORTIE ENTREE AU TOTAL DIAGNOSTIC
CHER CHERE CONFRERE CONSOEUR AMI AMIE COLLEGUE MEDECIN TRAITANT INTERNE CHEF CLINIQUE UNITE HOPITAL CENTRE GROUPE HOSPITALIER
URGENCES REANIMATION CARDIOLOGIE PNEUMOLOGIE NEUROLOGIE ONCOLOGIE HEMATOLOGIE GERIATRIE PEDIATRIE CHIRURGIE MEDECINE INTERNE
RADIOLOGIE ANATOMOPATHOLOGIE PATHOLOGIE GYNECOLOGIE OBSTETRIQUE UROLOGIE DERMATOLOGIE PSYCHIATRIE NEPHROLOGIE ENDOCRINOLOGIE
RHUMATOLOGIE OPHTALMOLOGIE GASTROENTEROLOGIE HEPATOLOGIE INFECTIOLOGIE SOINS PALLIATIFS SSR USIC USC SAU SMUR SAMU RCP CR CRH
HTA AVC AIT IDM SCA BPCO FA OAP EP TVP IRC IRA DT DNID DID VIH VHB VHC TB BK OMS ASA HAS CIM CCAM PMSI GHM FINESS RPPS ADELI
OK NA NC RAS PO IV IM SC SNG PICC PAC CHIMIOTHERAPIE RADIOTHERAPIE TEL TELEPHONE FAX MAIL EMAIL ADRESSE PAGE COPIE DESTINATAIRE
SIGNATURE SECRETARIAT RENDEZ VOUS RDV IDENTITE NATIONALE SANTE MATRICULE LIEU NIA REF REFERENCE DOSSIER SEJOUR VENUE EPISODE
LUNDI MARDI MERCREDI JEUDI VENDREDI SAMEDI DIMANCHE JANVIER FEVRIER MARS AVRIL MAI JUIN JUILLET AOUT SEPTEMBRE OCTOBRE NOVEMBRE
DECEMBRE FRANCE`.split(/\s+/));

export function norm(s) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/’/g, "'");
}

function ratio(a, b) {
  // Ressemblance façon difflib (2 × caractères communs en séquence / longueur totale), par plus longue sous-suite commune.
  const n = a.length, m = b.length;
  if (!n || !m) return 0;
  const d = Array.from({ length: n + 1 }, () => new Int16Array(m + 1));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++)
    d[i][j] = a[i - 1] === b[j - 1] ? d[i - 1][j - 1] + 1 : Math.max(d[i - 1][j], d[i][j - 1]);
  return (2 * d[n][m]) / (n + m);
}

function dateValide(j, m, a) {
  j = +j; m = +m; a = +a;
  if (a < 100) a += a <= (new Date().getFullYear() % 100) + 1 ? 2000 : 1900;
  if (m < 1 || m > 12 || j < 1 || j > 31 || a < 1900 || a > 2100) return null;
  const d = new Date(Date.UTC(a, m - 1, j));
  return d.getUTCMonth() === m - 1 ? d : null;
}

function moisNum(s) {
  const n = norm(s).toLowerCase().replace(".", "");
  return MOIS.findIndex(x => norm(x).toLowerCase().startsWith(n.slice(0, 3))) + 1;
}

// ---------------------------------------------------------------- identité du patient

const CIVILITE = "(?:Mme|Madame|Mlle|Mademoiselle|M\\.|Mr\\.?|Monsieur|Patiente?|Enfant|Bébé|Nourrisson)";

function motsNom(fragment, max = 4) {
  // Suite de mots à majuscule (et particules), arrêtée au premier mot courant.
  const out = [];
  const re = new RegExp(`(${MOT_CAP}|${[...PARTICULES].join("|")})`, "gy");
  let pos = 0;
  while (out.length < max) {
    const esp = /^[ \t]+/.exec(fragment.slice(pos));
    if (out.length && !esp) break;
    if (esp) pos += esp[0].length;
    re.lastIndex = pos;
    const m = re.exec(fragment);
    if (!m) break;
    const w = m[1];
    if (PARTICULES.has(w.toLowerCase()) && !/^[A-Z]/.test(w) && !out.length) break;
    if (!PARTICULES.has(w.toLowerCase()) && STOP.has(norm(w))) break;
    out.push({ mot: w, debut: m.index, fin: m.index + w.length });
    pos = m.index + w.length;
  }
  while (out.length && PARTICULES.has(out[out.length - 1].mot.toLowerCase())) out.pop();
  return out;
}

const ROLES_TIERS = /(infirmi[èe]re?|IDE|IBODE|IADE|aide[- ]soignante?|kin[ée]sith[ée]rapeute|kin[ée]|assistante?\s+sociale?|psychologue|di[ée]t[ée]ticienne?|secr[ée]taire|sage[- ]femme|interne|externe|docteur|m[ée]decin|chirurgien(?:ne)?|fils|fille|[ée]pouse|mari|femme|conjointe?|compagne?|m[èe]re|p[èe]re|fr[èe]re|s(?:œ|oe)ur|voisine?|amie?|tutrice|tuteur|curatrice?|aidante?|ambulancier|pharmacien(?:ne)?)\s*,?\s*$/i;

function decouper(mots) {
  // [« Marie », « DUPONT »] : le mot tout en majuscules est le nom ; sinon le dernier mot (et ses particules).
  const tous = mots.filter(w => !PARTICULES.has(w.toLowerCase()) || /^[A-Z]{2,}$/.test(w));
  if (!tous.length) return { noms: [], prenoms: [] };
  if (tous.length === 1) return { noms: [tous[0]], prenoms: [] };
  const iMaj = tous.findIndex(w => w.length > 1 && w === w.toUpperCase() && /[A-Z]/.test(norm(w)));
  const iNom = iMaj >= 0 ? (iMaj === 0 && tous.length > 1 && tous.slice(1).every(w => w !== w.toUpperCase()) ? 0 : iMaj) : tous.length - 1;
  if (iNom === 0) return { noms: [tous[0]], prenoms: tous.slice(1) };
  return { noms: tous.slice(iNom), prenoms: tous.slice(0, iNom) };
}

export function trouverIdentite(texte) {
  const noms = new Set(), prenoms = new Set(), autres = [];
  let naissance = null, fiable = false;
  // 1. champs d'en-tête : « Nom : », « Prénom(s) : », « Patient : DURAND Paul »
  const champ = new RegExp(`(?:^|\\n|\\s{2,})[ \\t]*(nom(?:\\s+(?:de\\s+naissance|d'usage|usuel|marital|patronymique))?|pr[ée]noms?(?:\\s*\\(s\\))?(?:\\s+de\\s+naissance)?|patiente?|identit[ée])\\s*[.:：]+\\s*([^\\n]{1,80})`, "gi");
  for (const m of texte.matchAll(champ)) {
    const mots = motsNom(m[2]).map(w => w.mot);
    if (!mots.length) continue;
    fiable = true;
    if (/^pr/i.test(m[1])) mots.forEach(w => prenoms.add(w));
    else if (/^nom/i.test(m[1])) mots.forEach(w => noms.add(w));
    else { const d = decouper(mots); d.noms.forEach(w => noms.add(w)); d.prenoms.forEach(w => prenoms.add(w)); }
  }
  // 2. civilités : « Madame Marie DUPONT », « M. Dupont », « Monsieur Riyan Ortiz de la rosa, 48 ans »
  const candidats = new Map();
  const civ = new RegExp(`\\b${CIVILITE}\\s+(?=([^\\n]{1,80}))`, "g"); // capture dans une anticipation : les civilités suivantes de la ligne restent visibles
  for (const m of texte.matchAll(civ)) {
    const mots = motsNom(m[1]);
    if (!mots.length) continue;
    const suite = m[1].slice(mots[mots.length - 1].fin);
    const minus = /^((?:\s+[a-zà-öø-ÿ][a-zà-öø-ÿ'\-]+){1,3})(?=\s*,\s*\d{1,3}\s*ans)/.exec(suite);
    const d = decouper(mots.map(w => w.mot));
    if (minus) d.noms.push(...minus[1].trim().split(/\s+/));
    if (!d.noms.length) continue;
    const avant = texte.slice(Math.max(0, m.index - 40), m.index);
    const tiers = ROLES_TIERS.test(avant);
    const cle = norm(d.noms[d.noms.length - 1]);
    const c = candidats.get(cle) || { noms: new Set(), prenoms: new Set(), n: 0, tiers: 0, premier: m.index };
    d.noms.forEach(w => c.noms.add(w)); d.prenoms.forEach(w => c.prenoms.add(w));
    c.n++; if (tiers) c.tiers++;
    candidats.set(cle, c);
  }
  const ressemble = (a, b) => { const x = norm(a), y = norm(b); return x === y || (x.length >= 5 && y.length >= 5 && ratio(x, y) >= 0.86); };
  let patient = null;
  if (fiable && noms.size) {
    for (const [, c] of candidats) if ([...c.noms].some(n => [...noms].some(h => ressemble(n, h)))) { patient = c; break; }
  } else {
    const possibles = [...candidats.values()].filter(c => c.tiers < c.n).sort((a, b) => b.n - a.n || a.premier - b.premier);
    patient = possibles[0] || null;
  }
  if (patient) { patient.noms.forEach(w => noms.add(w)); patient.prenoms.forEach(w => prenoms.add(w)); }
  for (const [, c] of candidats) if (c !== patient) autres.push(...c.noms, ...c.prenoms);
  // 3. nom de naissance : « née MARTIN », seulement près du nom du patient
  for (const m of texte.matchAll(new RegExp(`\\bn[ée]e\\s+(?!le\\b|à\\b|a\\b|en\\b)(${MOT_CAP})`, "g"))) {
    const avant = norm(texte.slice(Math.max(0, m.index - 60), m.index));
    if (!STOP.has(norm(m[1])) && [...noms].some(n => avant.includes(norm(n)))) noms.add(m[1]);
  }
  const ddn = /(?:n[ée]e?\s*(?:\(e\))?\s*le|date\s+de\s+naissance|d\.?d\.?n\.?)\s*[:：]?\s*(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/i.exec(texte);
  if (ddn) naissance = `${ddn[1].padStart(2, "0")}/${ddn[2].padStart(2, "0")}/${ddn[3]}`;
  const unique = arr => { const vus = new Set(); return arr.filter(w => { const k = norm(w); if (vus.has(k) || w.length < 2 || STOP.has(k)) return false; vus.add(k); return true; }); };
  const n = unique([...noms]);
  const nn = new Set(n.map(norm));
  return { noms: n, prenoms: unique([...prenoms]).filter(p => !nn.has(norm(p))),
           naissance, autres: unique(autres).filter(w => !nn.has(norm(w))) };
}

function plat(texte) {
  // Même longueur que le texte : chaque caractère remplacé par sa lettre de base en majuscule (« é » -> « E »).
  let o = "";
  for (const c of texte) { const b = c.normalize("NFD")[0].toUpperCase(); o += b.length === c.length ? b : c; }
  return o;
}

function expressionsIdentite(texte, identite, ajouter) {
  // Nom ou prénom complet (« Le coz », « De Vitry d'Avaucourt », « B. ») cherché tel quel, accents et casse ignorés.
  const p = plat(texte);
  for (const [liste, cat] of [[identite.noms, "NOM"], [identite.prenoms, "PRENOM"]]) {
    for (const e of liste || []) {
      const cible = plat(String(e).trim());
      if (cible.replace(/[^A-Z]/g, "").length < 1) continue;
      const motif = cible.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[\s\-]+/g, "[\\s\\-]+");
      const re = new RegExp(`(?<![A-Z0-9])${motif}(?![A-Z0-9])`, "g");
      for (const m of p.matchAll(re)) ajouter(m.index, m.index + m[0].length, cat, "patient", "identite");
    }
  }
}

function jetonsIdentite(identite, saisi) {
  const j = new Map(); // forme normalisée -> catégorie
  const ajouter = (s, cat) => {
    for (const p of String(s || "").split(/[\s\-]+/)) {
      const n = norm(p).replace(/[^A-Z']/g, "");
      if (n.length >= 2 && !PARTICULES.has(p.toLowerCase()) && (saisi || !STOP.has(n))) j.set(n, cat);
    }
  };
  (identite.noms || []).forEach(n => ajouter(n, "NOM"));
  (identite.prenoms || []).forEach(n => ajouter(n, "PRENOM"));
  return j;
}

// ---------------------------------------------------------------- détection

export function detecter(texte, saisie = {}) {
  const trouvee = trouverIdentite(texte);
  const identite = {
    noms: saisie.noms?.length ? saisie.noms : trouvee.noms,
    prenoms: saisie.prenoms?.length ? saisie.prenoms : trouvee.prenoms,
    naissance: saisie.naissance || trouvee.naissance,
  };
  const spans = [];
  const ajouter = (debut, fin, cat, role = "patient", source = "regle", cle) => {
    if (fin > debut) spans.push({ debut, fin, cat, role, source, ...(cle ? { cle } : {}) });
  };
  const saisi = !!(saisie.noms?.length || saisie.prenoms?.length);

  // 1. numéros et coordonnées (avant les dates : un NIR contient des chiffres de date)
  for (const m of texte.matchAll(/[\w.+\-]+@[\w\-]+(?:\.[\w\-]+)+/g)) ajouter(m.index, m.index + m[0].length, "MAIL", "autre");
  for (const m of texte.matchAll(/\bhttps?:\/\/\S+|\bwww\.\S+/g)) ajouter(m.index, m.index + m[0].length, "MAIL", "autre");
  for (const m of texte.matchAll(/(?:(?:\+|00)33\s?(?:\(0\))?\s?|\b0)[1-9](?:[\s.\-]?\d{2}){4}\b/g))
    ajouter(m.index, m.index + m[0].length, "TEL", "autre");
  // NIR : 13 chiffres (+ clé), avec ou sans espaces ; la clé est vérifiée quand elle est là
  for (const m of texte.matchAll(/\b([12378])\s?(\d{2})\s?(\d{2}|2[AB])\s?(\d{2}|2[AB])\s?(\d{3})\s?(\d{3})(?:\s?(\d{2}))?\b/g)) {
    const corps = (m[1] + m[2] + m[3] + m[4] + m[5] + m[6]).replace("2A", "19").replace("2B", "18");
    const cleOk = !m[7] || 97 - (Number(BigInt(corps) % 97n)) === +m[7];
    if (cleOk || m[0].replace(/\s/g, "").length >= 13) ajouter(m.index, m.index + m[0].length, "NUMERO");
  }
  const libelles = /\b(IPP|NIP|NDA|N[°º]\s*(?:de\s+)?(?:dossier|s[ée]jour|patient|venue|examen|demande|pr[ée]l[èe]vement|SS|INS|ordonnance)|Num[ée]ro\s+(?:de\s+)?(?:dossier|s[ée]jour|patient|venue|examen|demande)|Matricule\s+INS|INS(?:-?NIR)?|NIR|NIA|RPPS|ADELI|FINESS|R[ée]f(?:[ée]rence)?\.?|[ÉE]pisode|Dossier|Venue|S[ée]jour)\s*(?:n[°º])?\s*[:：]?\s*([A-Z]{0,3}[\-\s]?\d(?:[\d\-\/]|[ .](?=\d)){3,22}\d|\d{4,})/g;
  for (const m of texte.matchAll(libelles)) {
    const i = m.index + m[0].lastIndexOf(m[2]);
    ajouter(i, i + m[2].trimEnd().length, "NUMERO");
  }
  for (const m of texte.matchAll(/(?<![\d,.\-\/])\d{8,}(?![\d,.]|\s*(?:mg|g\b|ml|mL|UI|U\b|\/mm|\/µ|G\/L|copies))/g))
    ajouter(m.index, m.index + m[0].length, "NUMERO");
  // adresses : numéro + type de voie + suite de la ligne
  for (const m of texte.matchAll(/\b\d{1,4}\s*(?:bis|ter)?\s*,?\s*(?:rue|avenue|av\.|boulevard|bd|chemin|all[ée]e|place|impasse|route|cours|quai|square|r[ée]sidence|lotissement|mont[ée]e|hameau|lieu-dit|voie|passage|cit[ée])\b[^\n,]{0,60}/gi))
    ajouter(m.index, m.index + m[0].trimEnd().length, "ADRESSE");
  for (const m of texte.matchAll(new RegExp(`\\b((?:F-)?\\d{5})\\s+(?!UI\\b|U\\b|mg\\b|ml\\b|G\\/L)([${MAJ}][${LET}'’\\- ]{1,40}?)(?=\\s{2,}|\\n|$|,|\\.|\\))`, "g"))) {
    ajouter(m.index, m.index + m[1].length, "CODE_POSTAL");
    const j = m.index + m[0].indexOf(m[2], m[1].length);
    ajouter(j, j + m[2].trimEnd().length, "VILLE");
  }
  for (const m of texte.matchAll(new RegExp(`\\b(?:domicili[ée]e?\\s+[àa]|habite\\s+(?:[àa]|sur)|vit\\s+[àa]|r[ée]side\\s+[àa]|originaire\\s+d[e']|n[ée]e?\\s+(?:le\\s+[^\\n]{4,20}?\\s+)?[àa])\\s+(${MOT_CAP}(?:[\\s\\-](?:sur|sous|en|lès|les|de|du|la|le|${MOT_CAP}))*)`, "g"))) {
    if (STOP.has(norm(m[1]))) continue;
    const i = m.index + m[0].lastIndexOf(m[1]);
    ajouter(i, i + m[1].length, "VILLE");
  }

  // 2. dates
  const naissance = identite.naissance ? identite.naissance.replace(/\D/g, "") : "";
  const dateCat = (j, mo, a) => {
    if (!naissance || !a) return "DATE";
    const k = `${String(j).padStart(2, "0")}${String(mo).padStart(2, "0")}${a}`;
    return naissance.endsWith(String(a)) && naissance.startsWith(k.slice(0, 4)) ? "NAISSANCE" : "DATE";
  };
  for (const m of texte.matchAll(/(?<![\d\/.\-])(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?![\d\/\-]|[.,]\d)/g))
    if (dateValide(m[1], m[2], m[3])) ajouter(m.index, m.index + m[0].length, dateCat(m[1], m[2], m[3]), "patient");
  for (const m of texte.matchAll(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g))
    if (dateValide(m[3], m[2], m[1])) ajouter(m.index, m.index + m[0].length, "DATE");
  for (const m of texte.matchAll(new RegExp(`\\b(1er|\\d{1,2})\\s+${MOIS_RE}(?:\\s+(\\d{4}))?(?![\\w])`, "gi")))
    ajouter(m.index, m.index + m[0].length, m[3] ? dateCat(m[1] === "1er" ? 1 : m[1], moisNum(m[2]), m[3]) : "DATE");
  for (const m of texte.matchAll(new RegExp(`\\b${MOIS_RE}\\s+(\\d{4})\\b`, "gi"))) ajouter(m.index, m.index + m[0].length, "DATE");
  // une fraction suivie d'une unité, ou collée au nom d'un médicament en capitales, est une dose (« LIPTRUZET 10/10 », « 20/10 mg »)
  const estDose = (debut, fin) => /^\s*(?:mg|µg|mcg|g\b|UI|U\b|ml|mL|mmol|%|cp|gél|sachet)/i.test(texte.slice(fin, fin + 10))
    || /[A-ZÀ-Ý]{4,}[®™]?\s*$/.test(texte.slice(Math.max(0, debut - 20), debut))
    || /\b(?:dose|dosage|posologie|dosé\w*)\s*(?:à|de|:)?\s*$/i.test(texte.slice(Math.max(0, debut - 20), debut));
  // jj/mm sans année : seulement dans un contexte de date (le, du, au, depuis…) ou jj et mm sur deux chiffres
  for (const m of texte.matchAll(/(?<![\d\/.,\-])(\d{1,2})\/(\d{1,2})(?![\d\/]|\s*(?:mmHg|cmH2O|min|j\b|sem|h\b|jours?))/g)) {
    const avant = texte.slice(Math.max(0, m.index - 12), m.index);
    const contexte = /\b(le|du|au|depuis|jusqu'au|dès le|avant le|après le|J\d+|depuis le|entre le|et le)\s*$/i.test(avant);
    if ((contexte || (m[1].length === 2 && m[2].length === 2)) && +m[1] >= 1 && +m[1] <= 31 && +m[2] >= 1 && +m[2] <= 12
        && !estDose(m.index, m.index + m[0].length))
      ajouter(m.index, m.index + m[0].length, "DATE");
  }
  for (const m of texte.matchAll(/(?<![\d\/])(\d{1,2})\/(\d{4})(?![\d\/])/g))
    if (+m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1900 && +m[2] <= 2099 && !estDose(m.index, m.index + m[0].length)) ajouter(m.index, m.index + m[0].length, "DATE");
  for (const m of texte.matchAll(/\b(?:en|depuis|dès|année|ann[ée]es?|vers|avant|après|fin|début|mi-|été|hiver|printemps|automne|de|à|né[e]? en|\()\s*((?:19|20)\d{2})(?!\d|\s*(?:mg|g\b|ml|UI|€|patients|cas))/gi)) {
    const i = m.index + m[0].lastIndexOf(m[1]);
    ajouter(i, i + 4, "DATE");
  }

  // plages et dates partielles : « du 05 au 17 mars », « les 6 et 7 juin », « du 08-09 au 11-09-25 », « en mai », années seules
  for (const m of texte.matchAll(new RegExp(`(?<![\\d\\/.,])(\\d{1,2})(?=\\s+(?:au|et|-)\\s+\\d{1,2}(?:er)?\\s*(?:${MOIS_RE}|[\\/.\\-]\\d{1,2}))`, "gi")))
    if (+m[1] >= 1 && +m[1] <= 31) ajouter(m.index, m.index + m[1].length, "DATE");
  for (const m of texte.matchAll(/(?<![\d\/.,\-])(\d{1,2})-(\d{1,2})(?![\d\-\/]|[.,]\d|\s*(?:mg|ml|ans?|jours?|h\b|min))/g)) {
    const avant = texte.slice(Math.max(0, m.index - 12), m.index);
    if (/\b(le|du|au|depuis|jusqu'au)\s*$/i.test(avant) && +m[1] >= 1 && +m[1] <= 31 && +m[2] >= 1 && +m[2] <= 12 && !estDose(m.index, m.index + m[0].length))
      ajouter(m.index, m.index + m[0].length, "DATE");
  }
  for (const m of texte.matchAll(new RegExp(`\\b(?:en|fin|d[ée]but|mi-|courant|depuis|d[ée]s|jusqu'en|avant|apr[èe]s|mois\\s+de|d')\\s*(${MOIS_RE})(?![a-zà-ÿA-ZÀ-Ý])(?!\\s+\\d)`, "gi"))) {
    const i = m.index + m[0].lastIndexOf(m[1]);
    ajouter(i, i + m[1].length, "DATE");
  }
  for (const m of texte.matchAll(/(?<![\d,.\-\/€])\b(19[5-9]\d|20[0-3]\d)\b(?![,.]\d|\s*(?:mg|µg|g\b|kg|ml|mL|UI|U\b|€|%|\/|cp|cas|patients|cellules|mm|cm|kcal|mmol|copies|ng|pg))/g))
    ajouter(m.index, m.index + 4, "DATE");

  // établissements : « CHU de Lyon », « Clinique Saint-Joseph », « HÔPITAL FICTIF DE BELLECOMBE » ; le type reste, le nom part
  const TYPE_ETAB = "(?:H[ÔO]PITAL(?:\\s+PRIV[ÉE])?|H[ôo]pital(?:\\s+priv[ée])?|CENTRE\\s+HOSPITALIER(?:\\s+(?:UNIVERSITAIRE|R[ÉE]GIONAL))?|Centre\\s+hospitalier(?:\\s+(?:universitaire|r[ée]gional))?|CHRU|CHU|CHR|CHS|CH|GHU|GH|GROUPE\\s+HOSPITALIER|Groupe\\s+hospitalier|POLYCLINIQUE|Polyclinique|CLINIQUE|Clinique|EHPAD|Ehpad|R[ée]sidence|Institut|INSTITUT|Centre\\s+de\\s+lutte\\s+contre\\s+le\\s+cancer)";
  for (const m of texte.matchAll(new RegExp(`\\b${TYPE_ETAB}\\s+((?:(?:de|du|des|de\\s+la|d'|DE|DU|DES|DE\\s+LA|D')\\s*)?(?:${MOT_CAP})(?:[\\s\\-](?:(?:de|du|des|la|le|les|sur|sous|en|DE|DU|DES|LA|LE|LES|SUR|SOUS|EN)\\s+)?${MOT_CAP}){0,4})`, "g"))) {
    const nom = m[1].replace(/^(?:de|du|des|de\s+la|d'|DE|DU|DES|DE\s+LA|D')\s*/, "");
    if (nom.split(/[\s\-]+/).every(w => STOP.has(norm(w)) || PARTICULES.has(w.toLowerCase()))) continue;
    const i = m.index + m[0].lastIndexOf(nom);
    ajouter(i, i + nom.length, "ETABLISSEMENT", "autre");
  }

  // 3. soignants : « Dr X », « Pr Y », « Docteur Z » ; leurs noms sont ensuite cherchés partout
  const soignants = new Map(); // mot normalisé -> clé du soignant (son nom de famille)
  for (const m of texte.matchAll(new RegExp(`\\b(?:Dr|Drs|Docteur|Doctoresse|Pr|Professeur|Interne|IDE|Mme le Dr|Madame le Docteur)\\.?\\s+((?:[${MAJ}]\\.\\s?(?:-?[${MAJ}]\\.\\s?)?)?(?:${MOT_CAP})(?:[ \\-](?:${MOT_CAP}|de|du|la|le|van|von))*)`, "g"))) {
    const mots = [...m[1].matchAll(new RegExp(MOT_CAP, "g"))].filter(w => w[0].length >= 2 && !(STOP.has(norm(w[0])) && !PARTICULES.has(w[0].toLowerCase())));
    if (!mots.length) continue;
    const cle = norm(mots[mots.length - 1][0]);
    const i = m.index + m[0].indexOf(m[1]);
    const phrase = m[1].replace(/(?:[ \-](?:de|du|la|le|van|von))+$/, ""); // « Dr Lefèvre le 23/11 » : « le » n'est pas du nom
    ajouter(i, i + phrase.length, "NOM", "soignant", "regle", cle);
    for (const w of mots) if (!PARTICULES.has(w[0].toLowerCase())) soignants.set(norm(w[0]), cle);
  }
  // proches : « sa fille Julie », « son épouse Mme X », « son fils Paul DURAND »
  for (const m of texte.matchAll(new RegExp(`\\b(?:[Ss]on|[Ss]a|[Ss]es|[Ll]eur)\\s+(?:fils|fille|épouse|epouse|mari|femme|conjointe?|compagne?|père|pere|mère|mere|frère|frere|sœur|soeur|neveu|nièce|niece|tante|oncle|petite?-(?:fille|fils)|belle-(?:fille|sœur|mère)|beau-(?:fils|frère|père)|ami(?:e)?|voisine?|tuteur|tutrice|curatrice?|aidante?)\\s*(?:\\(|,)?\\s*((?:${CIVILITE}\\s+)?(?:${MOT_CAP})(?:\\s+${MOT_CAP})?)`, "g"))) {
    for (const w of m[1].matchAll(new RegExp(MOT_CAP, "g"))) {
      if (STOP.has(norm(w[0])) || new RegExp(`^${CIVILITE}$`).test(w[0])) continue;
      const i = m.index + m[0].indexOf(m[1]) + w.index;
      ajouter(i, i + w[0].length, "PRENOM", "proche", "regle", norm(w[0]));
    }
  }

  // personnes autres que le patient désignées par une civilité (« une infirmière, Mme Marchal »)
  expressionsIdentite(texte, { noms: trouvee.autres || [], prenoms: [] }, (d, f) => ajouter(d, f, "NOM", "autre", "regle", norm(texte.slice(d, f))));

  // 4. identité du patient, retrouvée partout (variantes d'accent, d'OCR, de casse)
  expressionsIdentite(texte, identite, ajouter);
  const jetons = jetonsIdentite(identite, saisi);
  const minuscules = new Set([...texte.matchAll(/(?<![\w])[a-zà-öø-ÿ][a-zà-öø-ÿ'\-]+/g)].map(m => m[0]));
  for (const m of texte.matchAll(new RegExp(`[${LET}][${LET}'’]*`, "g"))) {
    const w = m[0], n = norm(w).replace(/[^A-Z']/g, "");
    if (n.length < 2) continue;
    let cat = jetons.get(n) || (soignants.has(n) ? "NOM" : undefined);
    let role = jetons.has(n) ? "patient" : "soignant";
    const cleSoignant = !jetons.has(n) ? soignants.get(n) : undefined;
    if (!cat && n.length >= 5 && /^[A-ZÀ-Ý]/.test(w))
      for (const [j, c] of jetons) if (j.length >= 5 && ratio(n, j) >= 0.86) { cat = c; role = "patient"; break; }
    if (!cat) continue;
    const capitale = /^[A-ZÀ-Ý]/.test(w);
    if (!capitale && minuscules.has(w) && !saisi) continue; // mot courant (« rose ») sans identité saisie
    if (!capitale && minuscules.has(w) && saisi && w.length < 4) continue;
    ajouter(m.index, m.index + w.length, cat, role, capitale ? "identite" : "identite-minuscule", cleSoignant);
  }

  // 5. personnes non repérées autrement : « DURAND Pierre », « Pierre DURAND »
  for (const m of texte.matchAll(new RegExp(`\\b([${MAJ}]{2,}(?:-[${MAJ}]{2,})?)\\s+([${MAJ}][a-zà-öø-ÿ]+(?:-[${MAJ}][a-zà-öø-ÿ]+)?)\\b|\\b([${MAJ}][a-zà-öø-ÿ]+(?:-[${MAJ}][a-zà-öø-ÿ]+)?)\\s+([${MAJ}]{2,}(?:-[${MAJ}]{2,})?)\\b`, "g"))) {
    const nom = m[1] || m[4], prenom = m[2] || m[3];
    if (STOP.has(norm(nom)) || STOP.has(norm(prenom)) || minuscules.has(prenom.toLowerCase())) continue;
    const iN = m.index + m[0].indexOf(nom), iP = m.index + m[0].indexOf(prenom);
    ajouter(iN, iN + nom.length, "NOM", "autre");
    ajouter(iP, iP + prenom.length, "PRENOM", "autre");
  }

  const fusion = fusionner(spans, texte);
  return { spans: fusion, identite, aVerifier: aVerifier(texte, fusion, minuscules) };
}

function fusionner(spans, texte) {
  // Spans triés, chevauchements résolus (le plus long l'emporte) ; « Claire » + « MARCHETTI » d'un même soignant ne font qu'un.
  const ordre = ["NAISSANCE", "NUMERO", "MAIL", "TEL", "ADRESSE", "ETABLISSEMENT", "NOM", "PRENOM", "CODE_POSTAL", "VILLE", "DATE"];
  const tri = [...spans].sort((a, b) => a.debut - b.debut || (b.fin - b.debut) - (a.fin - a.debut) || ordre.indexOf(a.cat) - ordre.indexOf(b.cat));
  const out = [];
  for (const s of tri) {
    const p = out[out.length - 1];
    if (p && s.debut < p.fin) {
      if (s.fin > p.fin) p.fin = s.fin;
      continue;
    }
    if (p && p.role === "soignant" && s.role === "soignant" && p.cle && p.cle === s.cle && /^[\s\-]*$/.test(texte.slice(p.fin, s.debut))) {
      p.fin = s.fin;
      continue;
    }
    out.push({ ...s });
  }
  return out;
}

function aVerifier(texte, spans, minuscules) {
  // Mots qui ressemblent à un nom propre sans avoir été retirés : à montrer à l'utilisateur, jamais retirés d'office.
  const libre = i => !spans.some(s => s.debut <= i && i < s.fin);
  const out = new Map();
  for (const m of texte.matchAll(new RegExp(`${MOT_CAP}`, "g"))) {
    const w = m[0];
    if (w.length < 3 || !libre(m.index) || STOP.has(norm(w)) || minuscules.has(w.toLowerCase())) continue;
    const avant = texte.slice(Math.max(0, m.index - 3), m.index);
    const debutPhrase = /(^|[.!?:\n•·\-]\s*|\n\s*)$/.test(avant) || m.index === 0;
    const toutMaj = w === w.toUpperCase() && /[A-Z]{3,}/.test(norm(w));
    if (debutPhrase && !toutMaj) continue;
    if (toutMaj && w.length <= 4) continue; // sigles
    const n = norm(w);
    if (!out.has(n)) out.set(n, { mot: w, positions: [] });
    out.get(n).positions.push([m.index, m.index + w.length]);
  }
  return [...out.values()];
}

// ---------------------------------------------------------------- remplacement

// Faux noms courants, seulement pour les personnes (aucun n'est choisi s'il apparaît déjà dans le texte)
const FAUX_PRENOMS = "Camille Claude Dominique Alix Sacha Morgan Lou Eden Charlie Andréa Noa Ange Loïs Yaël Swann Maé".split(" "); // prénoms mixtes : jamais « Monsieur Manon »
const FAUX_NOMS = "Fournier Girard Bonnet Lambert Fontaine Rousseau Muller Lefebvre Faure Mercier Guérin Boyer Garnier Chevalier Legrand Gauthier Perrin Morin Roussel Gautier Masson Marchand Duval Dumont Lemaire Meyer Dufour Meunier Blanchard Giraud Joly Rivière Brunet Gaillard Barbier Roche Renard Schmitt Leroux Vidal Caron Picard Fabre Aubert Lemoine Renaud Dumas Lacroix Bourgeois Leclerc Payet Rolland Leclercq Lecomte Dupuy Guillot Berger Carpentier Dupuis Moulin Deschamps Huet Vasseur Boucher Fleury Royer Klein Jacquet Poirier Marty Aubry Guyot Carré Renault Charpentier Ménard Maillard Baron Bertin Bailly Schneider".split(" ");

function hasard(graine) {
  let a = graine >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function casse(modele, s) {
  // Reprend la casse du mot remplacé : « DURAND » -> « FOURNIER », « Durand » -> « Fournier », « durand » -> « fournier »
  if (modele.length > 1 && modele === modele.toUpperCase()) return s.toUpperCase();
  if (modele === modele.toLowerCase()) return s.toLowerCase();
  return s;
}

export function remplacer(texte, spans, options = {}) {
  const style = options.style || "etiquettes";        // "etiquettes" | "pseudonymes" | "barres"
  const mode = options.dates || "relatives";           // "relatives" | "decalees" | "masquees"
  const alea = hasard(options.graine ?? 12345);
  const tirer = arr => arr[Math.floor(alea() * arr.length)];
  const present = new Set([...texte.matchAll(/[A-Za-zÀ-ÖØ-öø-ÿ'’\-]+/g)].map(m => norm(m[0])));
  const faux = new Map(); // clé -> faux nom, cohérent dans tout le document
  const fauxNom = (cle, liste) => {
    if (!faux.has(cle)) {
      let f, essais = 0;
      do { f = tirer(liste); essais++; } while ((present.has(norm(f)) || [...faux.values()].includes(f)) && essais < 50);
      faux.set(cle, f);
    }
    return faux.get(cle);
  };
  const lettres = new Map(), personnes = new Map();
  const lettre = (cle, carte) => {
    if (!carte.has(cle)) { const i = carte.size; carte.set(cle, String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : "")); }
    return carte.get(cle);
  };
  // J0 : première date complète du document ; décalage : de 30 à 400 jours en arrière, le même pour tout le document
  // Sans date complète, l'année de référence est l'année en cours : un « 13/08 » ou un « mai » se décale quand même.
  const dateDe = i => lireDateSpan(texte, spans, i, anneeCourante);
  const anneeCourante = new Date().getUTCFullYear();
  const completes = spans.map((s, i) => s.cat === "DATE" ? dateDe(i) : null).filter(d => d && d.complete);
  const partielles = spans.map((s, i) => s.cat === "DATE" ? dateDe(i) : null).filter(d => d && d.date && d.precision === "jour");
  const base = completes.length ? completes : partielles;
  const j0 = base.length ? new Date(Math.min(...base.map(d => d.date.getTime()))) : null;
  const anneeRef = completes.length ? j0.getUTCFullYear() : anneeCourante;
  // Décalage de 30 à 400 jours en arrière, le même pour tout le document, choisi pour qu'aucune date décalée ne
  // ressemble à une date restée en clair dans le texte (sinon on ne saurait plus laquelle remettre).
  const enClair = texte.replace(/\d{1,2}[\/.\-]\d{1,2}(?:[\/.\-]\d{2,4})?/g, m => m); // texte d'origine, tel quel
  const horsSpans = spans.reduceRight((t, sp) => t.slice(0, sp.debut) + " ".repeat(sp.fin - sp.debut) + t.slice(sp.fin), enClair);
  let decalage = -(30 + Math.floor(alea() * 370));
  for (let essai = 0; essai < 40 && mode === "decalees"; essai++) {
    const collision = spans.some((sp, i) => {
      if (sp.cat !== "DATE" && sp.cat !== "NAISSANCE") return false;
      const d = dateDe(i); if (!d?.date) return false;
      const f = ecrireDate(texte.slice(sp.debut, sp.fin), new Date(d.date.getTime() + decalage * 864e5), d);
      return f.length >= 4 && /\d/.test(f) && horsSpans.includes(f);
    });
    if (!collision) break;
    decalage -= 1 + Math.floor(alea() * 7);
  }
  const naiss = spans.find(s => s.cat === "NAISSANCE");
  const ddn = naiss ? lireDate(texte.slice(naiss.debut, naiss.fin)) : null;

  let out = "", pos = 0;
  const correspondance = [];
  for (const s of spans) {
    const orig = texte.slice(s.debut, s.fin);
    let r;
    if (style === "barres") r = orig.replace(/\S/g, "█");
    else switch (s.cat) {
      case "NOM": case "PRENOM": {
        const cle = s.role === "patient" ? `p:${norm(orig)}` : `${s.role}:${s.cle || norm(orig)}`;
        if (style === "pseudonymes") {
          if (s.role === "soignant") r = casse(orig.split(/\s+/).pop(), fauxNom(cle, FAUX_NOMS));
          else r = casse(orig, fauxNom(cle, s.cat === "PRENOM" ? FAUX_PRENOMS : FAUX_NOMS));
        } else if (s.role === "patient") r = s.cat === "NOM" ? "[NOM]" : "[PRÉNOM]";
        else if (s.role === "soignant") r = lettre(s.cle || norm(orig), lettres); // « Dr DUPONT » devient « Dr A »
        else r = `[personne ${lettre(s.cle || norm(orig), personnes)}]`;
        break;
      }
      case "NAISSANCE":
        if (mode === "decalees" && ddn?.complete) r = ecrireDate(orig, new Date(ddn.date.getTime() + decalage * 864e5));
        else r = ddn && ddn.complete && j0 ? `[date de naissance, ${age(ddn.date, j0)} ans à J0]` : "[date de naissance]";
        break;
      case "DATE": {
        const d = lireDateSpan(texte, spans, spans.indexOf(s), anneeRef);
        if (mode === "decalees" && d?.jourSeul) {
          // « du 10 au 18/06 » : si le décalage fait changer de mois entre les deux bornes, le jour seul prend son mois
          const a = new Date(d.date.getTime() + decalage * 864e5), b = new Date(d.borne.getTime() + decalage * 864e5);
          const jj = String(a.getUTCDate()).padStart(orig.trim().length, "0");
          r = a.getUTCMonth() === b.getUTCMonth() ? jj : `${String(a.getUTCDate()).padStart(2, "0")}/${String(a.getUTCMonth() + 1).padStart(2, "0")}`;
        } else if (mode === "decalees" && d?.date) r = ecrireDate(orig, new Date(d.date.getTime() + decalage * 864e5), d);
        else if (mode === "relatives" && d && j0 && d.date) {
          const n = Math.round((d.date - j0) / 864e5);
          r = d.precision === "mois" ? `M${signe(Math.round(n / 30.44))}` : d.precision === "annee" ? `A${signe(d.date.getUTCFullYear() - anneeRef)}` : `J${signe(n)}`;
        } else r = "[date]";
        break;
      }
      // numéros et coordonnées : toujours une étiquette, jamais une fausse valeur (elle pourrait appartenir à quelqu'un)
      case "NUMERO": r = "[n°]"; break;
      case "TEL": r = "[tél]"; break;
      case "MAIL": r = "[mail]"; break;
      case "ADRESSE": r = "[adresse]"; break;
      case "VILLE": r = "[ville]"; break;
      case "CODE_POSTAL": r = "[code postal]"; break;
      case "ETABLISSEMENT": r = "[établissement]"; break;
      default: r = "[…]";
    }
    out += texte.slice(pos, s.debut) + r;
    correspondance.push({ ...s, original: orig, remplacement: r });
    pos = s.fin;
  }
  out += texte.slice(pos);
  if (options.ages90) out = out.replace(/\b(9\d|1[0-2]\d)(\s?)ans\b/g, "90$2ans ou plus");
  return { texte: out, correspondance, decalage: mode === "decalees" ? decalage : 0 };
}

function lireDateSpan(texte, spans, i, anneeRef) {
  // Comme lireDate, et le jour seul d'une plage (« du 10 au 18/06/2025 ») prend le mois et l'année de la borne suivante
  const s = spans[i], orig = texte.slice(s.debut, s.fin);
  const d = lireDate(orig, anneeRef);
  if (d || !/^\d{1,2}$/.test(orig.trim())) return d;
  const suivant = spans[i + 1];
  if (!suivant || suivant.cat !== "DATE" || suivant.debut - s.fin > 12) return null;
  const borne = lireDate(texte.slice(suivant.debut, suivant.fin), anneeRef);
  if (!borne?.date) return null;
  let date = new Date(Date.UTC(borne.date.getUTCFullYear(), borne.date.getUTCMonth(), +orig));
  if (date > borne.date) date = new Date(Date.UTC(borne.date.getUTCFullYear(), borne.date.getUTCMonth() - 1, +orig));
  return { date, complete: false, precision: "jour", jourSeul: true, borne: borne.date };
}

function ecrireDate(orig, d, lu = null) {
  if (lu?.jourSeul) return String(d.getUTCDate()).padStart(orig.trim().length, "0");
  // Même écriture que l'original (« 03/11/2026 », « 3 nov. 2026 », « 11/2026 », « 2026 »…), date décalée
  const j = d.getUTCDate(), mo = d.getUTCMonth() + 1, a = d.getUTCFullYear(), pad = n => String(n).padStart(2, "0");
  let m;
  if ((m = /^(\d{1,2})([\/.\-])(\d{1,2})\2(\d{2,4})$/.exec(orig.trim()))) return `${m[1].length === 2 ? pad(j) : j}${m[2]}${m[3].length === 2 ? pad(mo) : mo}${m[2]}${m[4].length === 2 ? pad(a % 100) : a}`;
  if ((m = /^\d{4}-\d{2}-\d{2}$/.exec(orig.trim()))) return `${a}-${pad(mo)}-${pad(j)}`;
  if ((m = /^(\d{1,2})([\/.\-])(\d{1,2})$/.exec(orig.trim()))) return `${m[1].length === 2 ? pad(j) : j}${m[2]}${m[3].length === 2 ? pad(mo) : mo}`;
  if ((m = /^(\d{1,2})\/(\d{4})$/.exec(orig.trim()))) return `${pad(mo)}/${a}`;
  if (/^\d{4}$/.test(orig.trim())) return String(a);
  if ((m = new RegExp(`^(1er|\\d{1,2})\\s+${MOIS_RE}(?:\\s+(\\d{4}))?$`, "i").exec(orig.trim()))) {
    const nomMois = m[2].endsWith(".") ? MOIS_ABR[mo - 1] : MOIS[mo - 1];
    return `${j === 1 ? "1er" : j} ${nomMois}${m[3] ? " " + a : ""}`;
  }
  if ((m = new RegExp(`^${MOIS_RE}\\s+(\\d{4})$`, "i").exec(orig.trim()))) return `${MOIS[mo - 1]} ${a}`;
  if ((m = new RegExp(`^${MOIS_RE}$`, "i").exec(orig.trim()))) return MOIS[mo - 1];
  return "[date]";
}

/** Remet les vrais noms et dates dans un texte produit à partir du résultat (réponse d'une IA), sur cet ordinateur. */
export function retablir(reponse, correspondance) {
  const carte = new Map(), soignants = new Set();
  for (const c of correspondance) {
    if (c.remplacement.includes("█") || /^\[(n°|tél|mail|adresse|ville|code postal|date|…)\]$/.test(c.remplacement)) continue;
    const k = c.remplacement;
    if (c.role === "soignant") soignants.add(k);
    if (!carte.has(k)) carte.set(k, new Map());
    carte.get(k).set(c.original, (carte.get(k).get(c.original) || 0) + 1);
  }
  const paires = [...carte].map(([k, v]) => [k, [...v].sort((a, b) => b[1] - a[1])[0][0]]).sort((a, b) => b[0].length - a[0].length);
  let n = 0, out = reponse;
  for (const [k, v] of paires) {
    const motif = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const bord = /^\w/.test(k) ? "(?<![\\wÀ-ÿ])" : "";
    const fin = /\w$/.test(k) ? "(?![\\wÀ-ÿ])" : "";
    // une lettre seule (« A » pour un soignant) n'est remise qu'après « Dr », « Pr » ou « Docteur »
    const re = soignants.has(k) && /^[A-Z]\d*$/.test(k) ? new RegExp(`(?<=\\b(?:Dr|Pr|Docteur|Professeur)\\.?\\s)${motif}${fin}`, "g") : new RegExp(bord + motif + fin, "g");
    out = out.replace(re, () => { n++; return v; });
  }
  return { texte: out, remplacements: n };
}

function signe(n) { return n === 0 ? "0" : (n > 0 ? "+" : "") + n; }

function age(ddn, ref) {
  let a = ref.getUTCFullYear() - ddn.getUTCFullYear();
  if (ref.getUTCMonth() < ddn.getUTCMonth() || (ref.getUTCMonth() === ddn.getUTCMonth() && ref.getUTCDate() < ddn.getUTCDate())) a--;
  return a;
}

function lireDate(s, anneeRef) {
  let m = /(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/.exec(s);
  if (m) { const d = dateValide(m[1], m[2], m[3]); return d && { date: d, complete: true, precision: "jour" }; }
  m = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) { const d = dateValide(m[3], m[2], m[1]); return d && { date: d, complete: true, precision: "jour" }; }
  m = new RegExp(`(1er|\\d{1,2})\\s+${MOIS_RE}(?:\\s+(\\d{4}))?`, "i").exec(s);
  if (m) {
    const a = m[3] || anneeRef; if (!a) return null;
    const d = dateValide(m[1] === "1er" ? 1 : m[1], moisNum(m[2]), a);
    return d && { date: d, complete: !!m[3], precision: "jour" };
  }
  m = new RegExp(`${MOIS_RE}\\s+(\\d{4})`, "i").exec(s);
  if (m) { const d = dateValide(1, moisNum(m[1]), m[2]); return d && { date: d, complete: false, precision: "mois" }; }
  m = new RegExp(`^${MOIS_RE}$`, "i").exec(s.trim());
  if (m && anneeRef) { const d = dateValide(1, moisNum(m[1]), anneeRef); return d && { date: d, complete: false, precision: "mois" }; }
  m = /^(\d{1,2})\/(\d{4})$/.exec(s.trim());
  if (m) { const d = dateValide(1, m[1], m[2]); return d && { date: d, complete: false, precision: "mois" }; }
  m = /^(\d{1,2})\/(\d{1,2})$/.exec(s.trim());
  if (m && anneeRef) { const d = dateValide(m[1], m[2], anneeRef); return d && { date: d, complete: false, precision: "jour" }; }
  m = /^((?:19|20)\d{2})$/.exec(s.trim());
  if (m) return { date: new Date(Date.UTC(+m[1], 0, 1)), complete: false, precision: "annee" };
  return null;
}
