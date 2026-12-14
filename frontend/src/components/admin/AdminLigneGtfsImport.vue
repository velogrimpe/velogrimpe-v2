<script setup lang="ts">
/**
 * Import GTFS depuis admin/arrets_lignes.php : URL du zip GTFS (téléchargé directement par le navigateur, lien
 * permanent recommandé, conservé sur la ligne pour sa mise à jour) → choix de la route → géométrie (shapes.txt) + plan
 * d'import des arrêts (mêmes règles que ajout_ligne.php : gtfs-match.ts), présenté en bilan (créés / regroupés /
 * liés / retirés) ; rien n'est écrit avant « Confirmer l'import », qui envoie l'ensemble à api/add_ligne.php.
 *  - mise à jour d'une ligne existante : remplace la géométrie et les arrêts liés, ses infos de base sont conservées ;
 *  - création (`ligneId` null, bouton « + » des lignes) : les infos de base viennent de la route GTFS choisie.
 *
 * Intégration PHP ↔ Vue : le JS de la page ouvre le dialog (`velogrimpe:gtfs-import-open`, detail.ligneId : id ou
 * null pour une création) et se recharge à la fin (`velogrimpe:gtfs-import-done`). Le catalogue d'arrêts vient du
 * JSON `#page-data`.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import GtfsComparaison from "@/components/ajout/GtfsComparaison.vue";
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
  type MultiLineString,
} from "@/utils/gtfs";

interface PageArret {
  id: number;
  nom: string;
  lat: number;
  lng: number;
  types: string[];
  deleted: boolean;
  nb_enfants: number;
  gtfsRefs: string[];
}
interface Ligne {
  id: number;
  nom: string;
  numero: string | null;
  operateur: string | null;
  operateur_url: string | null;
  horaire_url: string | null;
  gtfs_url: string | null;
  ref: string | null;
  couleur: string | null;
  geometry: MultiLineString | null;
}

const page = JSON.parse(document.getElementById("page-data")!.textContent!) as { arrets: PageArret[]; lignes: Ligne[]; token: string };
// GTFS déjà utilisés par les lignes existantes (« Réutiliser un GTFS »), groupés par opérateur et URL
const sources = gtfsSources(page.lignes ?? []);
// Arrêts sélectionnables pour une ligne : orphelins et enfants, jamais les parents ni les supprimés
const catalog: ArretGeo[] = page.arrets
  .filter((a) => !a.deleted && a.nb_enfants === 0)
  .map((a) => ({ id: a.id, nom: a.nom, lat: a.lat, lng: a.lng, types: a.types, gtfsRefs: a.gtfsRefs }));

const dlg = ref<HTMLDialogElement | null>(null);
const ligne = ref<Ligne | null>(null); // null : création
const creation = ref(false);
const nouvelleLigne = ref<Omit<Ligne, "id" | "geometry"> | null>(null); // infos de base de la route GTFS (création)
const arretIds = ref<number[]>([]);
const feed = ref<GtfsFeed | null>(null);
const routes = ref<GtfsRoute[]>([]);
const routeIdx = ref("");
const error = ref<string | null>(null);
const diff = ref<GtfsDiff | null>(null);
const diffKey = ref(0); // nouvelle clé à chaque analyse : l'état des cases repart de zéro
const geometry = ref<MultiLineString | null>(null);
const types = ref<string[]>(["bus"]);
const busy = ref(false);
const reading = ref(false); // lecture du zip
const analysing = ref(false); // calcul du bilan
const gtfsUrl = ref(""); // champ saisi
const loadedUrl = ref(""); // URL du GTFS réellement chargé : celle conservée sur la ligne

const libelle = (l: { numero: string | null; nom: string }) => `${l.numero ? l.numero + " — " : ""}${l.nom}`;
const titre = computed(() => (creation.value ? "nouvelle ligne" : ligne.value ? libelle(ligne.value) : ""));
const ready = computed(() => creation.value || !!ligne.value); // ligne chargée (mise à jour) ou création
const working = computed(() => busy.value || reading.value || analysing.value);

// Laisse le navigateur afficher le spinner avant un calcul synchrone lourd
const repaint = async () => {
  await nextTick();
  await new Promise<void>((r) => setTimeout(r, 30));
};

function reset() {
  feed.value = null;
  routes.value = [];
  routeIdx.value = "";
  error.value = null;
  diff.value = null;
  geometry.value = null;
  nouvelleLigne.value = null;
  busy.value = false;
  reading.value = false;
  analysing.value = false;
  loadedUrl.value = "";
}

async function open(ligneId: number | null) {
  reset();
  gtfsUrl.value = "";
  ligne.value = null;
  arretIds.value = [];
  creation.value = ligneId === null;
  dlg.value?.showModal();
  if (ligneId === null) return;
  try {
    const r = await fetch(`/api/fetch_ligne.php?ligne_id=${ligneId}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    ligne.value = data.ligne;
    arretIds.value = data.arret_ids;
    gtfsUrl.value = data.ligne.gtfs_url ?? "";
  } catch (e) {
    error.value = `Ligne illisible : ${e instanceof Error ? e.message : e}`;
  }
}
const onOpen = (e: Event) => open((e as CustomEvent<{ ligneId: number | null }>).detail.ligneId);
onMounted(() => document.addEventListener("velogrimpe:gtfs-import-open", onOpen));
onBeforeUnmount(() => document.removeEventListener("velogrimpe:gtfs-import-open", onOpen));

function close() {
  dlg.value?.close();
  reset();
}

async function charger() {
  const url = gtfsUrl.value.trim();
  feed.value = null;
  routes.value = [];
  routeIdx.value = "";
  diff.value = null;
  error.value = null;
  loadedUrl.value = "";
  if (!parseGtfsUrl(url)) {
    error.value = "Saisissez l'URL (http ou https) du fichier GTFS.";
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
    return;
  } finally {
    reading.value = false;
  }
  // Route du même numéro que la ligne, si elle est unique
  const memeNumero = routes.value.flatMap((r, i) => (ligne.value?.numero && r.numero === ligne.value.numero ? [i] : []));
  if (memeNumero.length === 1) routeIdx.value = String(memeNumero[0]);
}

async function analyser() {
  const route = routes.value[Number(routeIdx.value)];
  if (!feed.value || !route || !ready.value || working.value) return;
  analysing.value = true;
  diff.value = null;
  error.value = null;
  await repaint();
  try {
    const stops = listRouteStops(feed.value, route);
    if (!stops.length) {
      error.value = "Aucun arrêt trouvé pour cette ligne dans le GTFS (stops.txt / stop_times.txt).";
      return;
    }
    types.value = routeModalites(route);
    geometry.value = shapesToMultiLineString(feed.value.shapesText, route.shapeIds);
    const { nom, numero, operateur, operateur_url, horaire_url, ref, couleur } = routeToLigneFields(feed.value, route);
    nouvelleLigne.value = { nom, numero, operateur, operateur_url, horaire_url, gtfs_url: null, ref, couleur };
    const linkedIds = new Set(arretIds.value);
    diffKey.value++;
    diff.value = compareGtfsStops(
      stops,
      catalog.filter((a) => linkedIds.has(a.id)),
      catalog,
      { stopTypes: types.value, consecutive: listRouteStopPairs(feed.value, route) },
    );
  } catch (err) {
    error.value = `Analyse impossible : ${err instanceof Error ? err.message : err}`;
  } finally {
    analysing.value = false;
  }
}

/** Applique la sélection au jeu d'arrêts de la ligne et envoie le tout à api/add_ligne.php (édition). */
async function confirmer(sel: { added: number[]; removed: number[] }) {
  const d = diff.value;
  // Création : infos de base de la route GTFS ; mise à jour : celles de la ligne, conservées
  const l = creation.value ? nouvelleLigne.value : ligne.value;
  if (!d || !l || busy.value) return;
  const ids = new Set(arretIds.value);
  const refs: Record<string, unknown>[] = [];
  const nouveaux: Record<string, unknown>[] = [];
  d.served.forEach((s) =>
    refs.push({ arret_id: s.arret.id, stop_id: s.stop.id, nom: s.stop.nom, ...(s.by === "id" ? { lat: s.stop.lat, lng: s.stop.lng } : {}) }),
  );
  sel.added.forEach((i) => {
    const e = planItemEffect(d.added[i]!.item, types.value);
    if (e.kind === "link") {
      ids.add(e.arretId);
      refs.push({ arret_id: e.arretId, stop_id: e.stopId, nom: e.nom, ...(e.pos ?? {}) });
    } else {
      nouveaux.push({ nom: e.nom, lat: e.lat, lng: e.lng, types: e.types, stop_id: e.key.slice("gtfs:".length), ...e.extra });
    }
  });
  sel.removed.forEach((i) => ids.delete(d.removed[i]!.id));

  busy.value = true;
  try {
    const res = await fetch("/api/add_ligne.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ligne_id: ligne.value?.id ?? null,
        nom: l.nom,
        numero: l.numero ?? "",
        operateur: l.operateur ?? "",
        operateur_url: l.operateur_url ?? "",
        horaire_url: l.horaire_url ?? "",
        // Lien du GTFS chargé, conservé pour les mises à jour
        gtfs_url: loadedUrl.value || (l.gtfs_url ?? ""),
        ref: l.ref ?? "",
        couleur: l.couleur ?? "",
        // Sans shapes.txt dans le GTFS, le tracé actuel est conservé
        geometry: geometry.value ?? ligne.value?.geometry ?? null,
        arret_ids: [...ids],
        nouveaux_arrets: nouveaux,
        gtfs_refs: refs,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.success) throw new Error(body.error || `HTTP ${res.status}`);
    document.dispatchEvent(new CustomEvent("velogrimpe:gtfs-import-done"));
  } catch (err) {
    error.value = `Import impossible : ${err instanceof Error ? err.message : err}`;
    busy.value = false;
  }
}
</script>

<template>
  <dialog ref="dlg" class="modal" @cancel.prevent="close">
    <div class="modal-box w-11/12 max-w-3xl flex flex-col gap-3">
      <h3 class="font-bold text-lg">Import GTFS<span v-if="titre"> : {{ titre }}</span></h3>
      <p v-if="creation" class="text-sm opacity-70">
        La ligne est créée à partir de la route GTFS choisie : nom, numéro, couleur, référence, opérateur, site et horaires,
        tracé et arrêts.
      </p>

      <form class="form-control gap-1" @submit.prevent="charger">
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
            :disabled="!ready || working"
            data-testid="gtfs-url"
          />
          <button type="submit" class="btn btn-sm btn-primary" :disabled="!ready || working || !gtfsUrl.trim()" data-testid="gtfs-load">
            <span v-if="reading" class="loading loading-spinner loading-xs" data-testid="gtfs-reading"></span>
            {{ reading ? "Chargement…" : "Charger" }}
          </button>
          <template v-if="sources.length">
            <select
              class="select select-sm select-bordered w-full col-start-2"
              aria-label="Réutiliser un GTFS"
              :disabled="!ready || working"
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

      <div v-if="error" class="alert alert-error text-sm" role="alert">{{ error }}</div>

      <div v-if="routes.length" class="flex gap-2 items-end">
        <label class="form-control grow">
          <b class="text-sm">Ligne du GTFS</b>
          <select v-model="routeIdx" class="select select-sm select-primary w-full" data-testid="gtfs-route">
            <option value="">Choisir une ligne…</option>
            <option v-for="(r, i) in routes" :key="r.id" :value="String(i)">{{ routeLabel(r) }}</option>
          </select>
        </label>
        <button
          type="button"
          class="btn btn-sm btn-primary"
          :disabled="routeIdx === '' || working"
          data-testid="gtfs-analyser"
          @click="analyser"
        >
          <span v-if="analysing" class="loading loading-spinner loading-xs"></span>
          {{ analysing ? "Analyse…" : "Analyser" }}
        </button>
      </div>

      <template v-if="diff">
        <p v-if="creation && nouvelleLigne" class="text-sm" data-testid="gtfs-nouvelle-ligne">
          <b>Ligne créée :</b> {{ libelle(nouvelleLigne) }}<template v-if="nouvelleLigne.operateur"> ({{ nouvelleLigne.operateur }})</template>.
        </p>
        <p class="text-sm" data-testid="gtfs-geometry">
          <b>Tracé :</b>
          <template v-if="geometry">remplacé par celui du GTFS ({{ geometry.coordinates.length }} segment(s)).</template>
          <template v-else>pas de shapes.txt pour cette ligne dans le GTFS : le tracé actuel est conservé.</template>
        </p>
        <GtfsComparaison
          :key="diffKey"
          :diff="diff"
          :apply-label="creation ? 'Créer la ligne' : 'Confirmer l\'import'"
          note="Rien n'est enregistré avant la confirmation. Les arrêts retirés ne sont pas supprimés, seulement déliés de la ligne."
          remove-by-default
          :busy="busy"
          @apply="confirmer"
          @close="close"
        />
      </template>

      <div class="modal-action mt-0">
        <button type="button" class="btn btn-sm" :disabled="busy" @click="close">Fermer</button>
      </div>
    </div>
  </dialog>
</template>
