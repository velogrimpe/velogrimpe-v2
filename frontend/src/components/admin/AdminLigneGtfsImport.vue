<script setup lang="ts">
/**
 * Import GTFS depuis admin/arrets_lignes.php, en trois étapes (la ligne peut déjà exister : ouverture depuis sa
 * ligne, ou détection dans le GTFS chargé) :
 *   1. URL du zip GTFS (saisie, conservée sur la ligne pour sa mise à jour) ou réutilisation d'un lien existant ;
 *   2. dès le GTFS chargé, écran complet : sélecteur de route (changer de route ré-analyse aussitôt, pour explorer le
 *      GTFS), champs de la ligne (éditables), carte (tracé, arrêts, falaises à lier : LigneImportMap.vue) et bilan des
 *      arrêts (mêmes règles de rapprochement que ajout_ligne.php : gtfs-match.ts).
 * Rien n'est écrit avant « Ajouter / Modifier la ligne », qui envoie l'ensemble à api/add_ligne.php ; « … et continuer
 * à importer » enregistre puis ouvre la route suivante du même GTFS.
 *
 * Intégration PHP ↔ Vue : le JS de la page ouvre le dialog (`velogrimpe:gtfs-import-open`, detail.ligneId : id ou
 * null pour une création) et se recharge à la fin (`velogrimpe:gtfs-import-done`). Le catalogue d'arrêts, les lignes
 * et les falaises viennent du JSON `#page-data` (relu après un enregistrement qui continue l'import).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import LigneImportMap from "@/components/admin/LigneImportMap.vue";
import { compareGtfsStops, planItemEffect, type ArretGeo, type GtfsDiff } from "@/utils/gtfs-match";
import {
  MAX_GTFS_ZIP_BYTES,
  fetchGtfsZip,
  gtfsSourceLabel,
  gtfsSources,
  parseGtfsUrl,
  listRouteStopPairs,
  listRouteStops,
  listRoutes,
  readGtfs,
  routeLabel,
  routeModalites,
  routeToLigneFields,
  shapesToMultiLineString,
  type GtfsFeed,
  type GtfsRoute,
  type LigneFields,
  type MultiLineString,
} from "@/utils/gtfs";
import {
  buildStops,
  compterBilan,
  estInclus,
  formulaireInitial,
  libelleBilan,
  libelleTrace,
  liensFalaises,
  memeLien,
  trouverLigne,
  valeurGtfs,
  type ArretPage,
  type Champ,
  type Lien,
  type LigneEnregistree,
  type LigneForm,
  type StopEntry,
} from "@/utils/gtfs-ligne";

interface PageArret extends ArretPage {
  types: string[];
  deleted: boolean;
  nb_enfants: number;
  gtfsRefs: string[];
}
interface Ligne extends LigneEnregistree {
  geometry?: MultiLineString | null;
}
interface PageData {
  arrets: PageArret[];
  lignes: Ligne[];
  falaises: { id: number; nom: string; lat: number; lng: number }[];
}

const pageEl = document.getElementById("page-data")!;
const page = ref<PageData>(JSON.parse(pageEl.textContent!));

// GTFS déjà utilisés par les lignes existantes (« Réutiliser un GTFS »), groupés par opérateur et URL
const sources = computed(() => gtfsSources(page.value.lignes ?? []));
// Arrêts sélectionnables pour une ligne : orphelins et enfants, jamais les parents ni les supprimés
const catalog = computed<ArretGeo[]>(() =>
  page.value.arrets
    .filter((a) => !a.deleted && a.nb_enfants === 0)
    .map((a) => ({ id: a.id, nom: a.nom, lat: a.lat, lng: a.lng, types: a.types, gtfsRefs: a.gtfsRefs })),
);
const arretsById = computed(() => new Map<number, ArretPage>(page.value.arrets.map((a) => [a.id, a])));

interface Plan {
  /** null : édition sans GTFS (arrêts et tracé actuels de la ligne) */
  route: GtfsRoute | null;
  /** Champs de la route GTFS (proposés quand ils diffèrent de la saisie) */
  gtfs: LigneFields;
  diff: GtfsDiff;
  geometry: MultiLineString | null;
  types: string[];
}

const dlg = ref<HTMLDialogElement | null>(null);
const gtfsUrl = ref(""); // champ saisi
const loadedUrl = ref(""); // URL du GTFS réellement chargé : celle conservée sur la ligne
const feed = ref<GtfsFeed | null>(null);
const routes = ref<GtfsRoute[]>([]);
const routeIdx = ref("");
const preset = ref<Ligne | null>(null); // ligne d'où l'on vient (mise à jour) ; null : création / détection
const cible = ref<Ligne | null>(null); // ligne mise à jour par l'enregistrement (null : nouvelle ligne)
const cibleArretIds = ref<number[]>([]); // arrêts déjà liés à la ligne cible
const presetArretIds = ref<number[]>([]); // arrêts de la ligne d'origine (retour à l'édition sans GTFS)
const plan = ref<Plan | null>(null);
const form = ref<LigneForm | null>(null);
const added = ref<Set<number>>(new Set());
const removed = ref<Set<number>>(new Set());
const liens = ref<Lien[]>([]);
const focus = ref<{ key: string; nonce: number } | null>(null);
const importees = ref<Set<string>>(new Set()); // routes enregistrées pendant cette session
const message = ref<string | null>(null);
const error = ref<string | null>(null);
const reading = ref(false); // lecture du zip
const analysing = ref(false); // calcul du bilan
const busy = ref(false);
const dirty = ref(false); // une ligne a été enregistrée : la page est rechargée à la fermeture

const libelle = (l: { numero: string | null; nom: string }) => `${l.numero ? l.numero + " — " : ""}${l.nom}`;
const working = computed(() => busy.value || reading.value || analysing.value);
const etape3 = computed(() => !!plan.value && !!form.value);
const sansGtfs = computed(() => !!plan.value && plan.value.route === null);
const verbe = computed(() => (cible.value ? "Modifier" : "Ajouter"));
const lignesTriees = computed(() => [...page.value.lignes].sort((a, b) => libelle(a).localeCompare(libelle(b), "fr")));

// Routes déjà enregistrées (même GTFS, même référence ou numéro) : repérées dans la liste
const existantes = computed(() => routes.value.map((r) => trouverLigne(page.value.lignes, loadedUrl.value, r) !== null));
const libelleRoute = (r: GtfsRoute, i: number) => `${importees.value.has(r.id) ? "✓✓ " : existantes.value[i] ? "✓ " : ""}${routeLabel(r)}`;

const stops = computed<StopEntry[]>(() => (plan.value ? buildStops(plan.value.diff, plan.value.types, arretsById.value) : []));
const mapStops = computed(() => stops.value.map((s) => ({ ...s, included: estInclus(s, added.value, removed.value) })));
const served = computed(() => stops.value.filter((s) => s.kind === "served"));
const nouveaux = computed(() => stops.value.filter((s) => s.kind === "link" || s.kind === "new"));
const retires = computed(() => stops.value.filter((s) => s.kind === "removed"));
// Géométrie montrée : celle du GTFS, à défaut le tracé actuel de la ligne (conservé)
const geometrieCarte = computed(() => plan.value?.geometry ?? cible.value?.geometry ?? null);
const falaisesCarte = computed(() => page.value.falaises);

// Bilan de ce qui sera fait (selon les cases cochées) : « 81 créés (+ 71 absorbés), … », compteurs à 0 masqués
const bilanTexte = computed(() => (plan.value ? libelleBilan(compterBilan(plan.value.diff, added.value, removed.value, (id) => arretsById.value.get(id)?.parent_id ?? null)) : ""));

const nbFalaises = (s: StopEntry) => s.falaiseIds.length + liens.value.filter((l) => l.key === s.key).length;

// Laisse le navigateur afficher le spinner avant un calcul synchrone lourd
const repaint = async () => {
  await nextTick();
  await new Promise<void>((r) => setTimeout(r, 30));
};

function resetPlan() {
  plan.value = null;
  form.value = null;
  liens.value = [];
  error.value = null;
}

function reset() {
  feed.value = null;
  routes.value = [];
  routeIdx.value = "";
  resetPlan();
  cible.value = null;
  preset.value = null;
  presetArretIds.value = [];
  importees.value = new Set();
  message.value = null;
  busy.value = false;
  reading.value = false;
  analysing.value = false;
  loadedUrl.value = "";
  dirty.value = false;
}

/** Édition d'une ligne sans GTFS : champs, arrêts et tracé actuels ; seuls les champs et les liens aux falaises évoluent. */
function ouvrirSansGtfs() {
  const l = preset.value;
  if (!l) return;
  const lies = new Set(presetArretIds.value);
  const gtfs: LigneFields = { nom: "", numero: null, operateur: null, operateur_url: null, horaire_url: null, ref: "", couleur: null };
  plan.value = {
    route: null,
    gtfs,
    diff: {
      served: catalog.value
        .filter((a) => lies.has(a.id))
        .map((arret) => ({ arret, by: "id" as const, stop: { id: "", nom: arret.nom, lat: arret.lat, lng: arret.lng, parentId: null } })),
      added: [],
      removed: [],
    },
    geometry: null,
    types: [],
  };
  cible.value = l;
  cibleArretIds.value = presetArretIds.value;
  form.value = formulaireInitial(gtfs, l, l.gtfs_url ?? "");
  added.value = new Set();
  removed.value = new Set();
  liens.value = [];
}

async function fetchLigne(id: number): Promise<{ ligne: Ligne; arretIds: number[] }> {
  const r = await fetch(`/api/fetch_ligne.php?ligne_id=${id}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const data = await r.json();
  return { ligne: data.ligne, arretIds: data.arret_ids };
}

async function open(ligneId: number | null) {
  reset();
  gtfsUrl.value = "";
  dlg.value?.showModal();
  if (ligneId === null) return;
  try {
    const { ligne, arretIds } = await fetchLigne(ligneId);
    preset.value = ligne;
    presetArretIds.value = arretIds;
    // Ne remplace pas une URL déjà saisie (ni un GTFS déjà en cours de chargement) pendant la lecture de la ligne
    if (gtfsUrl.value || feed.value || reading.value || plan.value) return;
    if (ligne.gtfs_url) {
      gtfsUrl.value = ligne.gtfs_url;
      // GTFS connu : chargé et analysé aussitôt (route de la ligne présélectionnée)
      await charger();
    } else ouvrirSansGtfs();
  } catch (e) {
    error.value = `Ligne illisible : ${e instanceof Error ? e.message : e}`;
  }
}
const onOpen = (e: Event) => open((e as CustomEvent<{ ligneId: number | null }>).detail.ligneId);
onMounted(() => document.addEventListener("velogrimpe:gtfs-import-open", onOpen));
onBeforeUnmount(() => document.removeEventListener("velogrimpe:gtfs-import-open", onOpen));

function close() {
  dlg.value?.close();
  // Des lignes ont été enregistrées : la page (listes, carte) est rechargée
  if (dirty.value) document.dispatchEvent(new CustomEvent("velogrimpe:gtfs-import-done"));
  reset();
}
// Échap ne ferme pas le formulaire en cours de saisie
const onCancel = () => !etape3.value && !busy.value && close();

/** Route à ouvrir d'abord : celle de la ligne d'où l'on vient (même référence, sinon même numéro unique), sinon la première. */
function routeInitiale(): number {
  const p = preset.value;
  if (!p) return 0;
  const liee = routes.value.findIndex((r) => trouverLigne(page.value.lignes, loadedUrl.value, r)?.id === p.id);
  if (liee >= 0) return liee;
  const memeNumero = routes.value.flatMap((r, i) => (p.numero && r.numero === p.numero ? [i] : []));
  return memeNumero.length === 1 ? memeNumero[0] : 0;
}

async function charger() {
  const url = gtfsUrl.value.trim();
  feed.value = null;
  routes.value = [];
  routeIdx.value = "";
  resetPlan();
  message.value = null;
  loadedUrl.value = "";
  if (!parseGtfsUrl(url)) {
    error.value = "Saisissez l'URL (http ou https) du fichier GTFS.";
    ouvrirSansGtfs();
    return;
  }
  reading.value = true;
  try {
    const bytes = await fetchGtfsZip(url);
    await repaint();
    feed.value = readGtfs(bytes);
    routes.value = listRoutes(feed.value);
    loadedUrl.value = url;
  } catch (err) {
    feed.value = null;
    error.value = `GTFS non chargé : ${err instanceof Error ? err.message : err}`;
    ouvrirSansGtfs();
    return;
  } finally {
    reading.value = false;
  }
  if (!routes.value.length) {
    feed.value = null;
    error.value = "Aucune ligne (routes.txt) dans ce GTFS.";
    ouvrirSansGtfs();
    return;
  }
  // Route du même numéro que la ligne si elle est unique, sinon la première : l'écran complet s'affiche dès le chargement
  routeIdx.value = String(routeInitiale());
  await analyser();
}

/** Sélecteur de route : changer de route ré-analyse aussitôt (le formulaire en cours est remplacé). */
function choisirRoute(e: Event) {
  routeIdx.value = (e.target as HTMLSelectElement).value;
  message.value = null;
  if (routeIdx.value === "") resetPlan();
  else analyser();
}

/** Retour à la saisie de l'URL (autre GTFS). */
function changerGtfs() {
  feed.value = null;
  routes.value = [];
  routeIdx.value = "";
  resetPlan();
  message.value = null;
  loadedUrl.value = "";
}

/** Plan d'import de la route pour la ligne `pour` (undefined : ligne d'origine ou détectée ; null : nouvelle). */
async function analyser(pour?: Ligne | null) {
  const route = routes.value[Number(routeIdx.value)];
  if (!feed.value || !route || working.value) return;
  analysing.value = true;
  error.value = null;
  await repaint();
  try {
    const gtfsStops = listRouteStops(feed.value, route);
    if (!gtfsStops.length) {
      resetPlan();
      error.value = "Aucun arrêt trouvé pour cette ligne dans le GTFS (stops.txt / stop_times.txt).";
      return;
    }
    let ciblee: Ligne | null = pour !== undefined ? pour : (preset.value ?? trouverLigne(page.value.lignes, loadedUrl.value, route));
    let arretIds: number[] = [];
    if (ciblee) {
      // Géométrie et arrêts liés de la ligne ne sont pas dans la page : lus à la demande
      const { ligne, arretIds: ids } = await fetchLigne(ciblee.id);
      ciblee = ligne;
      arretIds = ids;
    }
    const types = routeModalites(route);
    const linked = new Set(arretIds);
    const diff = compareGtfsStops(
      gtfsStops,
      catalog.value.filter((a) => linked.has(a.id)),
      catalog.value,
      { stopTypes: types, consecutive: listRouteStopPairs(feed.value, route) },
    );
    const gtfs = routeToLigneFields(feed.value, route);
    plan.value = { route, gtfs, diff, geometry: shapesToMultiLineString(feed.value.shapesText, route.shapeIds), types };
    cible.value = ciblee;
    cibleArretIds.value = arretIds;
    form.value = formulaireInitial(gtfs, ciblee, loadedUrl.value);
    added.value = new Set(diff.added.map((_, i) => i));
    removed.value = new Set(diff.removed.map((_, i) => i));
    liens.value = [];
  } catch (err) {
    resetPlan();
    error.value = `Analyse impossible : ${err instanceof Error ? err.message : err}`;
  } finally {
    analysing.value = false;
  }
}

const changerCible = (e: Event) => {
  const id = Number((e.target as HTMLSelectElement).value);
  analyser(page.value.lignes.find((l) => l.id === id) ?? null);
};

const toggleSet = (set: Set<number>, i: number) => {
  const next = new Set(set);
  if (!next.delete(i)) next.add(i);
  return next;
};
function toggleStop(s: StopEntry) {
  if (s.kind === "served") return;
  // un arrêt qui quitte la ligne perd ses liens à créer
  if (estInclus(s, added.value, removed.value)) liens.value = liens.value.filter((l) => l.key !== s.key);
  if (s.kind === "removed") removed.value = toggleSet(removed.value, s.index!);
  else added.value = toggleSet(added.value, s.index!);
}
const toggleKey = (key: string) => {
  const s = stops.value.find((x) => x.key === key);
  if (s) toggleStop(s);
};
const lier = (key: string, falaiseId: number) => {
  if (!liens.value.some((l) => memeLien(l, { key, falaiseId }))) liens.value = [...liens.value, { key, falaiseId }];
};
const delier = (key: string, falaiseId: number) => (liens.value = liens.value.filter((l) => !memeLien(l, { key, falaiseId })));

/** Relit les données de la page (arrêts, lignes) : l'import précédent a créé des arrêts et des lignes. */
async function rafraichir() {
  try {
    const r = await fetch(location.pathname + location.search);
    if (!r.ok) return;
    const doc = new DOMParser().parseFromString(await r.text(), "text/html");
    const json = doc.getElementById("page-data")?.textContent;
    if (json) page.value = JSON.parse(json);
  } catch {
    /* données conservées : seul le rapprochement avec les arrêts tout juste créés en pâtit */
  }
}

/** Applique les sélections au jeu d'arrêts de la ligne et envoie le tout à api/add_ligne.php. */
async function confirmer(continuer: boolean) {
  const p = plan.value;
  const f = form.value;
  if (!p || !f || busy.value) return;
  const url = f.gtfs_url.trim();
  if (url && !parseGtfsUrl(url)) {
    error.value = "L'URL du fichier GTFS doit commencer par http:// ou https://.";
    return;
  }
  const { diff, types } = p;
  const ids = new Set(cibleArretIds.value);
  const refs: Record<string, unknown>[] = [];
  const nouveauxArrets: Record<string, unknown>[] = [];
  // index (dans diff.added) d'un arrêt à créer → position dans `nouveaux_arrets`
  const positionNouveau = new Map<number, number>();
  // Sans GTFS : aucune référence à écrire, les arrêts de la ligne restent tels quels
  (p.route ? diff.served : []).forEach((s) =>
    refs.push({ arret_id: s.arret.id, stop_id: s.stop.id, nom: s.stop.nom, ...(s.by === "id" ? { lat: s.stop.lat, lng: s.stop.lng } : {}) }),
  );
  diff.added.forEach((a, i) => {
    if (!added.value.has(i)) return;
    const e = planItemEffect(a.item, types);
    if (e.kind === "link") {
      ids.add(e.arretId);
      refs.push({ arret_id: e.arretId, stop_id: e.stopId, nom: e.nom, ...(e.pos ?? {}) });
    } else {
      positionNouveau.set(i, nouveauxArrets.length);
      nouveauxArrets.push({ nom: e.nom, lat: e.lat, lng: e.lng, types: e.types, stop_id: e.key.slice("gtfs:".length), ...e.extra });
    }
  });
  diff.removed.forEach((a, i) => removed.value.has(i) && ids.delete(a.id));

  busy.value = true;
  error.value = null;
  try {
    const res = await fetch("/api/add_ligne.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ligne_id: cible.value?.id ?? null,
        ...f,
        gtfs_url: url,
        // Sans shapes.txt dans le GTFS, le tracé actuel est conservé
        geometry: p.geometry ?? cible.value?.geometry ?? null,
        arret_ids: [...ids],
        nouveaux_arrets: nouveauxArrets,
        gtfs_refs: refs,
        liens_falaises: liensFalaises(liens.value, stops.value, added.value, removed.value, positionNouveau),
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.success) throw new Error(body.error || `HTTP ${res.status}`);
    dirty.value = true;
    if (!continuer) {
      busy.value = false;
      close();
      return;
    }
    // Suite de l'import sur le même GTFS : une fois la page relue (arrêts et lignes tout juste créés), route suivante
    message.value =
      `${cible.value ? "Ligne modifiée" : "Ligne créée"} : ${f.nom.trim()} — ${body.arrets_crees?.length ?? 0} arrêt(s) créé(s)` +
      (body.liens_crees ? `, ${body.liens_crees} lien(s) à une falaise` : "") +
      ".";
    importees.value = new Set(importees.value).add(p.route!.id);
    preset.value = null;
    await rafraichir();
    busy.value = false;
    const suivante = Number(routeIdx.value) + 1;
    if (routes.value[suivante]) {
      routeIdx.value = String(suivante);
      await analyser();
    } else {
      routeIdx.value = "";
      resetPlan();
    }
  } catch (err) {
    error.value = `Enregistrement impossible : ${err instanceof Error ? err.message : err}`;
    busy.value = false;
  }
}

const setChamp = (champ: Champ, valeur: string) => form.value && (form.value[champ] = valeur);
const CHAMPS_FORM: { key: Champ; label: string; span: string; type?: string; placeholder?: string }[] = [
  { key: "nom", label: "Nom officiel", span: "col-span-6" },
  { key: "numero", label: "Numéro", span: "col-span-6 sm:col-span-2", placeholder: "ex : S01" },
  { key: "couleur", label: "Couleur (CSS)", span: "col-span-6 sm:col-span-2", placeholder: "#123456, gold…" },
  { key: "ref", label: "Référence officielle", span: "col-span-6 sm:col-span-2" },
  { key: "operateur", label: "Opérateur", span: "col-span-6 sm:col-span-3" },
  { key: "operateur_url", label: "Site de l'opérateur", span: "col-span-6 sm:col-span-3", type: "url" },
  { key: "horaire_url", label: "Horaires (URL)", span: "col-span-6", type: "url" },
];
</script>

<template>
  <dialog ref="dlg" class="modal" @cancel.prevent="onCancel">
    <div class="modal-box flex flex-col gap-3" :class="feed || sansGtfs ? 'w-11/12 max-w-7xl' : 'w-11/12 max-w-3xl'">
      <h3 class="font-bold text-lg">
        {{ sansGtfs ? "Modifier la ligne" : "Import GTFS" }} :
        <template v-if="sansGtfs && cible">{{ libelle(cible) }} #{{ cible.id }}</template>
        <template v-else-if="etape3">{{ cible ? `modifier ${libelle(cible)}` : "nouvelle ligne" }}</template>
        <template v-else>{{ preset ? libelle(preset) : "ajouter une ligne" }}</template>
      </h3>

      <!-- URL du GTFS -->
      <form v-if="!feed" class="form-control gap-1" @submit.prevent="charger">
        <label for="gtfs-url" class="text-sm font-bold">URL du fichier GTFS (.zip)</label>
        <!-- Grille : le champ, le sélecteur « OU » et le bouton partagent les mêmes colonnes -->
        <div class="grid items-center gap-x-2 gap-y-2" :class="sources.length ? 'grid-cols-[auto_1fr_auto]' : 'grid-cols-[1fr_auto]'">
          <!-- « OU » cerclé, au milieu, relié par une accolade aux deux champs -->
          <span v-if="sources.length" class="relative row-span-2 self-stretch w-6" aria-hidden="true">
            <span class="absolute top-4 bottom-4 left-3 -right-2 rounded-l-md border border-r-0 border-base-content/40"></span>
            <span class="absolute left-0 top-1/2 -translate-y-1/2 grid size-6 place-items-center rounded-full border border-base-content/40 bg-base-100 text-[0.6rem] font-bold uppercase text-base-content/50">ou</span>
          </span>
          <input
            id="gtfs-url"
            v-model="gtfsUrl"
            type="url"
            class="input input-sm input-primary w-full"
            placeholder="https://www.data.gouv.fr/api/1/datasets/r/…"
            autocomplete="off"
            :disabled="working"
            data-testid="gtfs-url"
          />
          <button type="submit" class="btn btn-sm btn-primary" :disabled="working || !gtfsUrl.trim()" data-testid="gtfs-load">
            <span v-if="reading" class="loading loading-spinner loading-xs" data-testid="gtfs-reading"></span>
            {{ reading ? "Chargement…" : "Charger" }}
          </button>
          <template v-if="sources.length">
            <select
              class="select select-sm select-bordered w-full col-start-2"
              aria-label="Réutiliser un GTFS"
              :disabled="working"
              data-testid="gtfs-reuse"
              @change="
                (e) => {
                  gtfsUrl = (e.target as HTMLSelectElement).value;
                  (e.target as HTMLSelectElement).value = '';
                }
              "
            >
              <option value="" disabled selected>Réutiliser un GTFS…</option>
              <option v-for="s in sources" :key="s.cle" :value="s.url" :title="s.url">{{ gtfsSourceLabel(s) }}</option>
            </select>
          </template>
        </div>
        <p class="text-xs opacity-70">
          Utilisez de préférence un <b>lien permanent</b> plutôt que l'adresse d'un fichier daté : il pointe toujours vers la
          dernière version, et il est conservé sur la ligne pour permettre sa mise à jour. Pour un jeu de données de
          transport.data.gouv.fr, c'est le lien permanent data.gouv.fr de la ressource
          (<code>https://www.data.gouv.fr/api/1/datasets/r/…</code>), qui autorise la lecture depuis le navigateur. Fichier de
          {{ MAX_GTFS_ZIP_BYTES / 1024 / 1024 }} Mo maximum.
        </p>
      </form>

      <div v-if="message" class="alert alert-success text-sm" role="status" data-testid="gtfs-message">
        {{ message }}<template v-if="feed && !plan"> Choisissez la ligne suivante du GTFS.</template>
      </div>
      <div v-if="error" class="alert alert-error text-sm" role="alert">{{ error }}</div>

      <!-- GTFS chargé : rappel de l'URL, puis choix de la route (et de la ligne enregistrée) -->
      <template v-if="feed">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <b>GTFS :</b>
          <code class="max-w-xl truncate text-xs" :title="loadedUrl">{{ loadedUrl }}</code>
          <button type="button" class="btn btn-xs" :disabled="working" data-testid="gtfs-changer" @click="changerGtfs">Changer de GTFS</button>
        </div>
        <div class="flex flex-wrap items-end gap-x-4 gap-y-2">
          <label class="flex flex-col grow min-w-64">
            <b class="text-sm">Ligne du GTFS</b>
            <select :value="routeIdx" class="select select-sm select-primary w-full" :disabled="working" data-testid="gtfs-route" @change="choisirRoute">
              <option value="">Choisir une ligne…</option>
              <option v-for="(r, i) in routes" :key="r.id" :value="String(i)">{{ libelleRoute(r, i) }}</option>
            </select>
          </label>
          <label v-if="plan && form" class="flex items-center gap-2 whitespace-nowrap">
            <b class="text-sm">Ligne enregistrée :</b>
            <select class="select select-sm select-bordered max-w-64" :value="cible?.id ?? ''" :disabled="working" data-testid="gtfs-cible" @change="changerCible">
              <option value="">Nouvelle ligne</option>
              <option v-for="l in lignesTriees" :key="l.id" :value="l.id">{{ libelle(l) }} #{{ l.id }}</option>
            </select>
          </label>
          <span v-if="analysing" class="loading loading-spinner loading-sm text-primary" data-testid="gtfs-analyse"></span>
        </div>
        <p class="text-xs opacity-70">
          ✓ : ligne déjà enregistrée (elle sera modifiée) ; ✓✓ : enregistrée pendant cet import. Changer de ligne remplace le formulaire en cours.
        </p>
      </template>
      <p v-else-if="!etape3" class="text-sm opacity-70">
        Une fois le GTFS chargé, ses lignes s'explorent une à une : champs, tracé et arrêts s'affichent sur une carte, où vous pouvez aussi lier
        les arrêts aux falaises avant d'enregistrer.
      </p>

      <!-- Formulaire + carte -->
      <template v-if="plan && form">
        <div class="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div class="flex flex-col gap-4" data-testid="gtfs-formulaire">
            <div class="grid grid-cols-6 gap-x-3 gap-y-2">
              <label v-for="c in CHAMPS_FORM" :key="c.key" :class="c.span">
                <span class="text-sm font-bold">{{ c.label }}</span>
                <input
                  :value="form[c.key]"
                  :type="c.type ?? 'text'"
                  class="input input-sm input-primary w-full"
                  :placeholder="c.placeholder"
                  :disabled="busy"
                  autocomplete="off"
                  :data-testid="`gtfs-champ-${c.key}`"
                  @input="setChamp(c.key, ($event.target as HTMLInputElement).value)"
                />
                <span v-if="valeurGtfs(plan.gtfs, c.key).trim() && valeurGtfs(plan.gtfs, c.key).trim() !== form[c.key].trim()" class="text-xs opacity-70">
                  GTFS : <code class="break-all">{{ valeurGtfs(plan.gtfs, c.key) }}</code>
                  <button type="button" class="link link-primary ml-1" @click="setChamp(c.key, valeurGtfs(plan.gtfs, c.key))">utiliser</button>
                </span>
              </label>
            </div>

            <p class="text-sm" data-testid="gtfs-geometry">
              <b>Tracé :</b>
              {{ sansGtfs ? "tracé actuel conservé (affiché sur la carte)." : libelleTrace(!cible, plan.geometry ? plan.geometry.coordinates.length : null) }}
            </p>

            <div class="flex flex-col gap-3 text-sm" data-testid="gtfs-diff">
              <p v-if="!sansGtfs" class="rounded-md bg-base-200 p-2" data-testid="gtfs-bilan">
                <b>Bilan :</b> {{ bilanTexte }}.
              </p>
              <details v-if="served.length" :open="sansGtfs">
                <summary class="cursor-pointer font-bold">{{ served.length }} {{ sansGtfs ? "arrêt(s) de la ligne" : "arrêt(s) déjà desservi(s)" }}</summary>
                <ul class="mt-1 ml-2 max-h-40 overflow-y-auto">
                  <li v-for="s in served" :key="s.key">
                    <button type="button" class="link link-hover text-left" @click="focus = { key: s.key, nonce: Date.now() }">{{ s.nom }}</button>
                    <span v-if="nbFalaises(s)" class="badge badge-sm badge-outline ml-1 border-violet-600 text-violet-700" title="Falaises liées">{{ nbFalaises(s) }} ⛰</span>
                    <span class="opacity-50"> #{{ s.arretId }}</span>
                  </li>
                </ul>
              </details>
              <section v-if="nouveaux.length">
                <h4 class="font-bold text-success">
                  {{ nouveaux.length }} arrêt(s) {{ cible ? "à ajouter" : "importé(s) du GTFS" }}
                </h4>
                <ul class="max-h-56 overflow-y-auto">
                  <li v-for="s in nouveaux" :key="s.key">
                    <label class="flex items-center gap-2 py-0.5 cursor-pointer">
                      <input type="checkbox" class="checkbox checkbox-xs checkbox-primary" :checked="added.has(s.index!)" :data-testid="`gtfs-ajout-${s.index}`" @change="toggleStop(s)" />
                      <button type="button" class="link link-hover text-left" title="Voir sur la carte" @click.prevent="focus = { key: s.key, nonce: Date.now() }">{{ s.nom }}</button>
                      <span v-if="s.badge" class="badge badge-xs" :class="s.badge.className" :title="s.badge.title">{{ s.badge.label }}</span>
                      <span v-if="nbFalaises(s)" class="badge badge-sm badge-outline border-violet-600 text-violet-700" title="Falaises liées">{{ nbFalaises(s) }} ⛰</span>
                    </label>
                  </li>
                </ul>
              </section>
              <section v-if="retires.length" class="rounded-md bg-warning/20 p-2">
                <h4 class="font-bold text-warning-content">{{ retires.length }} arrêt(s) absent(s) du GTFS</h4>
                <p class="opacity-70">Probablement plus desservis : cochés, ils sont retirés de la ligne (l'arrêt lui-même n'est pas supprimé).</p>
                <ul class="max-h-40 overflow-y-auto">
                  <li v-for="s in retires" :key="s.key">
                    <label class="flex items-center gap-2 py-0.5 cursor-pointer">
                      <input type="checkbox" class="checkbox checkbox-xs checkbox-warning" :checked="removed.has(s.index!)" @change="toggleStop(s)" />
                      <button type="button" class="link link-hover text-left" @click.prevent="focus = { key: s.key, nonce: Date.now() }">{{ s.nom }}</button>
                      <span class="opacity-60">#{{ s.arretId }}</span>
                      <span v-if="nbFalaises(s)" class="badge badge-sm badge-outline border-violet-600 text-violet-700" title="Falaises liées">{{ nbFalaises(s) }} ⛰</span>
                    </label>
                  </li>
                </ul>
              </section>
              <i class="text-xs opacity-70">
                Rien n'est enregistré avant « {{ verbe }} la ligne ».<template v-if="sansGtfs"> Pour mettre à jour le tracé et les arrêts, chargez un GTFS ci-dessus : le formulaire en cours est alors remplacé.</template><template v-else-if="cible"> Les arrêts retirés ne sont pas supprimés, seulement déliés de la ligne.</template>
              </i>
            </div>
          </div>

          <div class="lg:sticky lg:top-0 lg:self-start">
            <!-- nouvelle carte (et nouvelle vue) pour chaque ligne analysée -->
            <LigneImportMap
              :key="`${plan.route?.id ?? 'actuel'}:${cible?.id ?? 'new'}`"
              :geometry="geometrieCarte"
              :couleur="form.couleur"
              :stops="mapStops"
              :falaises="falaisesCarte"
              :liens="liens"
              :focus="focus"
              @toggle="toggleKey"
              @link="lier"
              @unlink="delier"
            />
          </div>
        </div>
      </template>

      <div class="modal-action mt-0 flex-wrap">
        <button type="button" class="btn btn-sm" :disabled="busy" data-testid="gtfs-fermer" @click="close">Fermer</button>
        <template v-if="plan && form">
          <button v-if="!sansGtfs" type="button" class="btn btn-sm btn-outline btn-primary" :disabled="busy || !form.nom.trim()" data-testid="gtfs-continuer" @click="confirmer(true)">
            {{ verbe }} et continuer à importer
          </button>
          <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !form.nom.trim()" data-testid="gtfs-enregistrer" @click="confirmer(false)">
            <span v-if="busy" class="loading loading-spinner loading-xs"></span>
            {{ verbe }} la ligne
          </button>
        </template>
      </div>
    </div>
  </dialog>
</template>
