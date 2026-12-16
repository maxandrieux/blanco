// Documents que l'onglet « Rédiger » sait demander, et consignes données au modèle.
// Partagé par la page (libellés) et par le relais (relais/relais.mjs), qui construit seul le prompt :
// la page n'envoie que des choix dans ces listes, une consigne libre courte et le texte pseudonymisé.

export const DOCUMENTS = {
  crh: { libelle: "Compte rendu d'hospitalisation", court: "compte rendu" },
  liaison: { libelle: "Lettre de liaison de sortie", court: "lettre de liaison" },
  courrier: { libelle: "Courrier à un médecin", court: "courrier" },
};

export const LONGUEURS = {
  courte: { libelle: "Courte", consigne: "Longueur : courte, une page au plus (250 à 400 mots)." },
  standard: { libelle: "Standard", consigne: "Longueur : 400 à 700 mots." },
  detaillee: { libelle: "Détaillée", consigne: "Longueur : 700 à 1200 mots, sans délayer : plus de faits, pas des phrases plus longues." },
};

export const TONS = {
  redige: { libelle: "Rédigé", consigne: "Phrases complètes mais courtes. Maladies en toutes lettres." },
  telegraphique: { libelle: "Télégraphique", consigne: "Style de notes : phrases sans verbe, abréviations courantes admises (ATCD, HTA, FA, OMI)." },
};

export const DESTINATAIRES = {
  traitant: { libelle: "Médecin traitant", consigne: "Destinataire : le médecin traitant du patient." },
  specialiste: { libelle: "Spécialiste de ville", consigne: "Destinataire : un médecin spécialiste qui suit ou va suivre le patient." },
  service: { libelle: "Autre service hospitalier", consigne: "Destinataire : l'équipe médicale d'un autre service hospitalier qui va prendre le relais." },
  patient: { libelle: "Le patient", consigne: "Destinataire : le patient lui-même. Langage simple, sans jargon ni abréviation, vouvoiement, formule d'appel « Madame, » ou « Monsieur, » selon le dossier, fin « Je vous prie d'agréer… » courte." },
};

export const LIMITE_CONSIGNE = 1500;          // caractères de la consigne libre
export const LIMITE_TEXTE = 200_000;          // caractères du dossier pseudonymisé (~50 000 tokens)

const COMMUN = `Tu rédiges des documents médicaux pour un médecin hospitalier français, à partir des pièces du dossier qu'il te donne entre les balises <dossier>.

PSEUDONYMES
Le dossier a été pseudonymisé avant de t'être envoyé : noms, prénoms, lieux, numéros, téléphones et dates sont fictifs mais cohérents entre eux. Les vrais seront remis à leur place après ta réponse, par une recherche exacte du texte. Donc :
- recopie chaque nom, prénom, lieu, numéro et date exactement comme dans le dossier : même orthographe, mêmes majuscules, même format de date (03/11/2026 reste 03/11/2026) ;
- n'abrège pas un nom en initiale, ne fais pas d'un prénom un diminutif, ne mets pas un nom au pluriel ;
- une date que tu dois calculer (date de contrôle, fin de traitement) s'écrit jj/mm/aaaa ; pas de jour de la semaine ;
- n'invente aucun nom, numéro, adresse ni date, et ne parle jamais de la pseudonymisation.

FIDÉLITÉ
- N'écris que ce que le dossier contient. Une information utile qui manque s'écrit [A COMPLETER : poids] à sa place, court, sans arrêter la rédaction.
- Ne corrige ni ne complète un résultat, une dose ou une valeur ; garde les unités du dossier.
- Deux pièces qui se contredisent : garde la plus récente et ajoute [A VERIFIER : l'écart en quelques mots].
- Un médicament, une allergie ou un antécédent cité une seule fois dans le dossier reste dans le document.

STYLE
Celui d'un médecin qui écrit vite et bien, pas celui d'un rapport.
- Phrases courtes. Une phrase de plus de 25 mots se coupe.
- Les mots du métier : « Radio de thorax : foyer basal droit », pas « la radiographie thoracique met en évidence ». « Reçoit 80 mg de furosémide IV », pas « bénéficie de ».
- Jamais : il convient de, il est à noter que, par ailleurs, en outre, dans ce contexte, dans le cadre de, afin de, permettant de, notamment, globalement, néanmoins, toutefois. Pas d'adjectif d'appréciation (important, significatif, notable, optimal, étroite).
- Chiffres en chiffres : « TA 104/62 », « 38,6°C », « sat 93% sous 2L », « à J5 ».
- Mesures et examens sous leur forme d'usage (TA, FC, ECG, CRP, IRM, FEVG).
- Chaque information une seule fois. Un problème grave prend plusieurs lignes, un problème mineur une seule. Pas de plan identique répété, pas de phrase de synthèse en fin de paragraphe.
- Le texte parle du patient, jamais des pièces : pas de « d'après le dossier », « selon le compte rendu », « non précisé ».

FORME
- Texte brut, prêt à coller dans un logiciel hospitalier : pas de Markdown (ni #, ni **, ni tableau), pas de tiret long, pas de guillemets décoratifs.
- Titres de rubrique en majuscules, seuls sur leur ligne. Listes avec un tiret simple. « --> » pour une conduite à tenir.
- Le document se termine par [Signature], sans nom inventé.
- Réponds par le document seul, sans phrase avant ni après.`;

const GABARITS = {
  crh: `DOCUMENT DEMANDÉ : compte rendu d'hospitalisation.
En-tête : service et dates d'entrée et de sortie tels qu'ils figurent dans le dossier.
Rubriques, dans cet ordre ; une rubrique sans information se supprime, sauf TRAITEMENT DE SORTIE et SUITES :
MOTIF D'HOSPITALISATION
ANTÉCÉDENTS
MODE DE VIE
TRAITEMENT À L'ENTRÉE
HISTOIRE DE LA MALADIE
EXAMEN CLINIQUE À L'ENTRÉE
EXAMENS COMPLÉMENTAIRES (résultats utiles avec leur date)
ÉVOLUTION DANS LE SERVICE (par problème, le plus grave d'abord ; chaque problème commence par son nom suivi de deux-points)
TRAITEMENT DE SORTIE (pour chaque ligne modifiée : nouveau, modifié ou arrêté, et pourquoi)
CONCLUSION (4 à 8 lignes)
SUITES (rendez-vous, examens à faire, résultats attendus, surveillance)`,

  liaison: `DOCUMENT DEMANDÉ : lettre de liaison de sortie (article R1112-1-2 du code de la santé publique), remise au patient le jour de la sortie et adressée au médecin traitant. Elle se lit en deux minutes.
Elle contient obligatoirement, dans cet ordre, en rubriques en majuscules :
- l'identification du patient, du médecin traitant, du médecin adresseur s'il y en a un et du médecin du service qui l'a pris en charge, repris du dossier ; un absent s'écrit [A COMPLETER : …] ;
- le motif de l'hospitalisation ;
- la synthèse médicale du séjour, qui précise : événements indésirables survenus pendant l'hospitalisation, micro-organismes multirésistants ou émergents identifiés, produits sanguins ou dérivés du sang administrés, dispositif médical implantable posé ; pour chacun de ces quatre points, « aucun » seulement si le dossier le dit, sinon [A COMPLETER : …] ;
- les traitements prescrits à la sortie, et les traitements arrêtés ou remplacés pendant le séjour avec le motif, et la durée du traitement s'il y en a une ;
- les résultats d'examens ou informations encore attendus ;
- les suites à donner, médicales et médico-sociales : actes prévus et à programmer, rendez-vous, recommandations, surveillance.`,

  courrier: `DOCUMENT DEMANDÉ : courrier.
Forme d'une lettre : formule d'appel (« Cher confrère, » sauf autre consigne), objet du courrier dans la première phrase, l'essentiel du dossier pour ce destinataire et rien de plus, ce qui est attendu de lui (avis, suivi, examen, surveillance), formule de fin courte (« Bien confraternellement, »), puis [Signature].`,
};

/** Vérifie une demande venue de la page ; renvoie un message d'erreur en français, ou null. */
export function verifierDemande(d) {
  if (!d || typeof d !== "object") return "Demande illisible.";
  if (!Object.hasOwn(DOCUMENTS, d.document)) return "Type de document inconnu.";
  const c = d.consignes || {};
  if (!Object.hasOwn(LONGUEURS, c.longueur)) return "Longueur inconnue.";
  if (!Object.hasOwn(TONS, c.ton)) return "Style inconnu.";
  if (d.document === "courrier" && !Object.hasOwn(DESTINATAIRES, c.destinataire)) return "Destinataire inconnu.";
  if (c.autres != null && typeof c.autres !== "string") return "Consigne illisible.";
  if ((c.autres || "").length > LIMITE_CONSIGNE) return `Consigne trop longue (${LIMITE_CONSIGNE} caractères au plus).`;
  if (typeof d.texte !== "string" || d.texte.trim().length < 40) return "Le dossier est vide ou trop court.";
  if (d.texte.length > LIMITE_TEXTE) return "Le dossier est trop long pour un seul document.";
  return null;
}

/** Prompt complet : { system, message }. Ne contient que des textes de ce fichier, la consigne libre et le dossier. */
export function construirePrompt(d) {
  const c = d.consignes;
  const lignes = [GABARITS[d.document], LONGUEURS[c.longueur].consigne, TONS[c.ton].consigne];
  if (d.document === "courrier") lignes.push(DESTINATAIRES[c.destinataire].consigne);
  const autres = (c.autres || "").trim();
  const message = `<consignes>\n${lignes.join("\n")}${autres ? `\nConsigne du médecin : ${autres}` : ""}\n</consignes>\n\n<dossier>\n${d.texte.trim()}\n</dossier>`;
  return { system: COMMUN, message };
}
