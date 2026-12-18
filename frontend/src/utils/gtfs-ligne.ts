/**
 * Aides pures du formulaire d'import GTFS de l'admin (AdminLigneGtfsImport.vue) : ligne déjà enregistrée,
 * valeurs du formulaire, arrêts affichés sur la carte, liens arrêt ↔ falaise.
 */
import type { LigneFields } from "@/utils/gtfs";
import { describePlanItem, planItemBadge, planItemEffect, type GtfsDiff, type PlanBadge } from "@/utils/gtfs-match";

const trim = (s: string | null | undefined) => s?.trim() ?? "";

export interface LigneEnregistree {
  id: number;
  nom: string;
  numero: string | null;
  operateur: string | null;
  operateur_url: string | null;
  horaire_url: string | null;
  gtfs_url: string | null;
  ref: string | null;
  couleur: string | null;
}

/**
 * Ligne enregistrée correspondant à une route du GTFS chargé : même URL de GTFS et même référence (`route_id`),
 * à défaut même numéro si un seul. Null si absente ou ambiguë.
 */
export function trouverLigne<L extends LigneEnregistree>(
  lignes: L[],
  gtfsUrl: string,
  route: { id: string; numero: string | null },
): L | null {
  const url = trim(gtfsUrl);
  if (!url) return null;
  const memeGtfs = lignes.filter((l) => trim(l.gtfs_url) === url);
  const parRef = memeGtfs.filter((l) => l.ref && l.ref === route.id);
  if (parRef.length > 0) return parRef.length === 1 ? parRef[0]! : null;
  const parNumero = route.numero ? memeGtfs.filter((l) => l.numero === route.numero) : [];
  return parNumero.length === 1 ? parNumero[0]! : null;
}

// ───────── Champs de la ligne ─────────

export const CHAMPS = ["nom", "numero", "couleur", "ref", "operateur", "operateur_url", "horaire_url", "gtfs_url"] as const;
export type Champ = (typeof CHAMPS)[number];
export type LigneForm = Record<Champ, string>;

/**
 * Valeurs initiales : celles de la ligne enregistrée (`cible`), complétées par le GTFS pour les champs vides ;
 * sans ligne enregistrée, celles du GTFS. L'URL est celle du GTFS chargé (conservée sur la ligne pour sa mise à jour).
 */
export function formulaireInitial(gtfs: LigneFields, cible: LigneEnregistree | null, gtfsUrl: string): LigneForm {
  const pick = (saved: string | null | undefined, fromGtfs: string | null) => (trim(saved) ? saved! : (fromGtfs ?? ""));
  return {
    nom: pick(cible?.nom, gtfs.nom),
    numero: pick(cible?.numero, gtfs.numero),
    couleur: pick(cible?.couleur, gtfs.couleur),
    ref: pick(cible?.ref, gtfs.ref),
    operateur: pick(cible?.operateur, gtfs.operateur),
    operateur_url: pick(cible?.operateur_url, gtfs.operateur_url),
    horaire_url: pick(cible?.horaire_url, gtfs.horaire_url),
    gtfs_url: gtfsUrl,
  };
}

/** Valeur du GTFS pour un champ du formulaire (vide pour l'URL du GTFS, qui est celle du chargement). */
export const valeurGtfs = (gtfs: LigneFields, champ: Champ): string => (champ === "gtfs_url" ? "" : (gtfs[champ] ?? ""));

// ───────── Arrêts de la ligne ─────────

export type StopKind = "served" | "link" | "new" | "removed";

export interface StopEntry {
  /** Clé stable : `s<i>` (déjà desservi), `a<i>` (à ajouter), `r<i>` (absent du GTFS) */
  key: string;
  kind: StopKind;
  /** Index dans `diff.added` (link / new) ou `diff.removed` (removed) ; null si déjà desservi */
  index: number | null;
  nom: string;
  lat: number;
  lng: number;
  /** Arrêt existant concerné (null pour un arrêt à créer) */
  arretId: number | null;
  detail: string;
  /** Statut d'un arrêt à ajouter (rapprochement avec un arrêt existant, regroupement…) */
  badge: PlanBadge | null;
  /** Falaises déjà liées (ids), à l'arrêt ou à son parent s'il est regroupé */
  falaiseIds: number[];
}

/** Arrêt de la page admin (catalogue) : position et falaises déjà liées. */
export interface ArretPage {
  id: number;
  nom: string;
  lat: number;
  lng: number;
  parent_id: number | null;
  falaise_ids: number[];
}

/** Arrêts du plan d'import, avec leur position et leurs falaises déjà liées. */
export function buildStops(diff: GtfsDiff, types: string[], arretsById: Map<number, ArretPage>): StopEntry[] {
  const falaisesDe = (id: number | null) => {
    const a = id === null ? undefined : arretsById.get(id);
    const racine = a && a.parent_id !== null ? arretsById.get(a.parent_id) : a;
    return racine?.falaise_ids ?? [];
  };
  const place = (id: number, fallback: { lat: number; lng: number }) => {
    const a = arretsById.get(id);
    return a ? { lat: a.lat, lng: a.lng } : { lat: fallback.lat, lng: fallback.lng };
  };
  const out: StopEntry[] = [];
  diff.served.forEach((s, i) =>
    out.push({
      key: `s${i}`,
      kind: "served",
      index: null,
      nom: s.arret.nom,
      ...place(s.arret.id, s.arret),
      arretId: s.arret.id,
      detail: s.stop.id ? `Déjà desservi (GTFS : ${s.stop.nom})` : "Arrêt de la ligne",
      badge: null,
      falaiseIds: falaisesDe(s.arret.id),
    }),
  );
  diff.added.forEach((a, i) => {
    const e = planItemEffect(a.item, types);
    out.push({
      key: `a${i}`,
      kind: e.kind === "link" ? "link" : "new",
      index: i,
      nom: e.nom,
      ...(e.kind === "link" ? place(e.arretId, a.stop) : { lat: e.lat, lng: e.lng }),
      arretId: e.kind === "link" ? e.arretId : null,
      detail: describePlanItem(a.item),
      badge: planItemBadge(a.item),
      falaiseIds: falaisesDe(e.kind === "link" ? e.arretId : null),
    });
  });
  diff.removed.forEach((a, i) =>
    out.push({
      key: `r${i}`,
      kind: "removed",
      index: i,
      nom: a.nom,
      ...place(a.id, a),
      arretId: a.id,
      detail: "Absent du GTFS",
      badge: null,
      falaiseIds: falaisesDe(a.id),
    }),
  );
  return out;
}

/** Un arrêt fait-il partie de la ligne une fois l'import appliqué ? `added` / `removed` : index cochés. */
export function estInclus(s: StopEntry, added: ReadonlySet<number>, removed: ReadonlySet<number>): boolean {
  if (s.kind === "served") return true;
  if (s.kind === "removed") return !removed.has(s.index!);
  return added.has(s.index!);
}

// ───────── Liens arrêt ↔ falaise (créés avec la ligne) ─────────

export interface Lien {
  key: string;
  falaiseId: number;
}
export const memeLien = (a: Lien, b: Lien) => a.key === b.key && a.falaiseId === b.falaiseId;

export interface PointNomme {
  id: number;
  nom: string;
  lat: number;
  lng: number;
}

/** Falaises les plus proches d'un point (à vol d'oiseau), pour proposer un lien en un clic. */
export function falaisesProches(
  falaises: PointNomme[],
  p: { lat: number; lng: number },
  distance: (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => number,
  max = 3,
  maxMetres = 10_000,
): { falaise: PointNomme; metres: number }[] {
  return falaises
    .map((falaise) => ({ falaise, metres: distance(falaise, p) }))
    .filter((x) => x.metres <= maxMetres)
    .sort((a, b) => a.metres - b.metres)
    .slice(0, max);
}

export const formatDistance = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);

/**
 * Liens à envoyer à `api/add_ligne.php` : seulement les arrêts qui sont (ou deviennent) sur la ligne.
 * `positionNouveau` : index (dans `diff.added`) d'un arrêt à créer → position dans `nouveaux_arrets`.
 */
export function liensFalaises(
  liens: Lien[],
  stops: StopEntry[],
  added: ReadonlySet<number>,
  removed: ReadonlySet<number>,
  positionNouveau: Map<number, number>,
): { falaise_id: number; arret_id?: number; nouvel_arret?: number }[] {
  return liens.flatMap<{ falaise_id: number; arret_id?: number; nouvel_arret?: number }>((l) => {
    const s = stops.find((x) => x.key === l.key);
    if (!s || !estInclus(s, added, removed)) return [];
    if (s.arretId !== null) return [{ falaise_id: l.falaiseId, arret_id: s.arretId }];
    const n = positionNouveau.get(s.index!);
    return n === undefined ? [] : [{ falaise_id: l.falaiseId, nouvel_arret: n }];
  });
}

// ───────── Libellés ─────────

export interface CompteBilan {
  /** Arrêts créés au niveau « visible » : orphelins + parents créés */
  crees: number;
  /** Arrêts créés puis rangés sous un parent : enfants créés − parents créés */
  absorbes: number;
  lies: number;
  retires: number;
}

/**
 * Arrêts créés (orphelins + parents), absorbés (enfants créés − parents créés), liés à un arrêt
 * existant et retirés, selon les cases cochées. Un parent est créé par groupe d'au moins deux
 * nouveaux arrêts, et par arrêt existant orphelin sous lequel on en range un nouveau (`parentDe` :
 * parent d'un arrêt existant, null s'il est orphelin) — comme `importerGtfs` côté API.
 */
export function compterBilan(diff: GtfsDiff, added: Set<number>, removed: Set<number>, parentDe: (arretId: number) => number | null): CompteBilan {
  let orphelins = 0;
  let enfants = 0;
  let parents = 0;
  let lies = 0;
  const groupes = new Map<string, number>();
  const cibles = new Set<number>(); // arrêts orphelins qui deviennent enfants d'un nouveau parent
  diff.added.forEach((a, i) => {
    if (!added.has(i)) return;
    if (a.arret) lies++;
    else if (a.item.action === "group" && a.item.arret) {
      enfants++;
      if (parentDe(a.item.arret.id) === null) cibles.add(a.item.arret.id);
    } else if (a.item.groupe)
      groupes.set(a.item.groupe, (groupes.get(a.item.groupe) ?? 0) + 1);
    else orphelins++;
  });
  for (const n of groupes.values()) {
    if (n >= 2) {
      parents++;
      enfants += n;
    } else orphelins++;
  }
  parents += cibles.size;
  return {
    crees: orphelins + parents,
    absorbes: enfants - parents,
    lies,
    retires: removed.size,
  };
}

const pl = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;

/** « 81 créés (+ 71 absorbés), 2 liés à un arrêt existant » : les compteurs à 0 sont masqués. */
export function libelleBilan(b: CompteBilan): string {
  const parts: string[] = [];
  if (b.crees && b.absorbes) parts.push(`${pl(b.crees, "créé", "créés")} (+ ${pl(b.absorbes, "absorbé", "absorbés")})`);
  else if (b.crees) parts.push(pl(b.crees, "créé", "créés"));
  else if (b.absorbes) parts.push(pl(b.absorbes, "absorbé", "absorbés"));
  if (b.lies) parts.push(`${pl(b.lies, "lié", "liés")} à un arrêt existant`);
  if (b.retires) parts.push(`${pl(b.retires, "retiré", "retirés")} de la ligne`);
  return parts.length ? parts.join(", ") : "aucun changement d'arrêt";
}

/** Phrase sur le tracé ; `segments` : nombre de segments du GTFS (null : pas de shapes.txt). */
export function libelleTrace(creation: boolean, segments: number | null): string {
  if (segments === null) {
    return `Pas de shapes.txt pour cette ligne dans le GTFS : ${creation ? "la ligne est créée sans tracé" : "le tracé actuel est conservé"}.`;
  }
  const n = `${segments} segment${segments > 1 ? "s" : ""}`;
  return creation ? `Importé depuis le GTFS (${n}).` : `Remplacé par celui du GTFS (${n}).`;
}
