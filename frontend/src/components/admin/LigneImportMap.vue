<script setup lang="ts">
/**
 * Carte de l'import GTFS (admin) : aperçu du tracé et des arrêts de la ligne, falaises alentour, et liens
 * arrêt ↔ falaise (créés seulement à l'enregistrement de la ligne). MapLibre est fourni par le bundle de la
 * page (`window.maplibregl`, cf. apps/map-maplibre.ts). L'arrêt ou la falaise cliqué s'affiche dans une
 * fiche Vue posée sur la carte.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { GeoJSONSource, Map as MlMap, MapMouseEvent } from "maplibre-gl";
import type { MultiLineString } from "@/utils/gtfs";
import { distanceMeters } from "@/utils/gtfs-match";
import {
  falaisesProches,
  formatDistance,
  type Lien,
  type PointNomme,
  type StopEntry,
  type StopKind,
} from "@/utils/gtfs-ligne";

export type MapStop = StopEntry & { included: boolean };

const props = defineProps<{
  geometry: MultiLineString | null;
  /** Couleur CSS de la ligne (champ du formulaire) */
  couleur: string;
  stops: MapStop[];
  falaises: PointNomme[];
  liens: Lien[];
  /** « Voir sur la carte » depuis le bilan : { key, nonce } */
  focus: { key: string; nonce: number } | null;
}>();
const emit = defineEmits<{
  toggle: [key: string];
  link: [key: string, falaiseId: number];
  unlink: [key: string, falaiseId: number];
}>();

const COULEUR_STOP: Record<StopKind, string> = { served: "#16a34a", link: "#2563eb", new: "#f59e0b", removed: "#dc2626" };
const LEGENDE: { kind: StopKind; label: string }[] = [
  { kind: "served", label: "Déjà desservi" },
  { kind: "link", label: "Arrêt existant à lier" },
  { kind: "new", label: "Arrêt à créer" },
  { kind: "removed", label: "Absent du GTFS" },
];
const COULEUR_LIEN = "#7c3aed";
const TRACE_DEFAUT = "#2563eb";
const BASEMAP = {
  url: "https://a.tile.thunderforest.com/landscape/{z}/{x}/{y}.png?apikey=e6b144cfc47a48fd928dad578eb026a6",
  attribution: '<a href="http://www.thunderforest.com/landscape/" target="_blank">Thunderforest</a>, <a href="http://osm.org/copyright" target="_blank">OSM contributors</a>',
};

const container = ref<HTMLDivElement | null>(null);
let map: MlMap | null = null;
let ready = false;

const selection = ref<{ kind: "stop"; key: string } | { kind: "falaise"; id: number } | null>(null);
// Sélection en deux temps : choisir la falaise d'un arrêt, ou l'arrêt d'une falaise
const picking = ref<{ kind: "falaise-pour-arret"; key: string } | { kind: "arret-pour-falaise"; falaiseId: number } | null>(null);

const stopsByKey = computed(() => new Map(props.stops.map((s) => [s.key, s])));
const falaisesById = computed(() => new Map(props.falaises.map((f) => [f.id, f])));
const nomFalaise = (id: number) => falaisesById.value.get(id)?.nom ?? `#${id}`;

const lineColor = computed(() => (props.couleur && CSS.supports("color", props.couleur) ? props.couleur : TRACE_DEFAUT));

// ───────── Données des sources ─────────

type Feat = { type: "Feature"; geometry: unknown; properties: Record<string, unknown> };
const collection = (features: Feat[]) => ({ type: "FeatureCollection" as const, features });
const point = (lng: number, lat: number) => ({ type: "Point", coordinates: [lng, lat] });

const traceData = () => collection(props.geometry ? [{ type: "Feature", geometry: props.geometry, properties: {} }] : []);
const stopsData = () =>
  collection(
    props.stops.map((s) => ({
      type: "Feature",
      geometry: point(s.lng, s.lat),
      properties: {
        key: s.key,
        nom: s.nom,
        kind: s.kind,
        included: s.included,
        lie: s.included && (s.falaiseIds.length > 0 || props.liens.some((l) => l.key === s.key)),
      },
    })),
  );
const falaisesData = () =>
  collection(props.falaises.map((f) => ({ type: "Feature", geometry: point(f.lng, f.lat), properties: { id: f.id, nom: f.nom } })));
// Traits arrêt → falaise : à créer (pointillés) et déjà existants (continus)
const liensData = () => {
  const features: Feat[] = [];
  for (const s of props.stops) {
    if (!s.included) continue;
    const trait = (id: number, nouveau: boolean) => {
      const f = falaisesById.value.get(id);
      if (f)
        features.push({
          type: "Feature",
          geometry: { type: "LineString", coordinates: [[s.lng, s.lat], [f.lng, f.lat]] },
          properties: { nouveau },
        });
    };
    s.falaiseIds.forEach((id) => trait(id, false));
    props.liens.filter((l) => l.key === s.key).forEach((l) => trait(l.falaiseId, true));
  }
  return collection(features);
};

const setData = (id: string, data: unknown) => (map?.getSource(id) as GeoJSONSource | undefined)?.setData(data as never);
watch(() => props.geometry, () => ready && setData("li-trace", traceData()));
watch(() => [props.stops, props.liens], () => {
  if (!ready) return;
  setData("li-stops", stopsData());
  setData("li-liens", liensData());
});
watch(() => props.falaises, () => {
  if (!ready) return;
  setData("li-falaises", falaisesData());
  setData("li-liens", liensData());
});
watch(lineColor, (c) => ready && map?.setPaintProperty("li-trace-ligne", "line-color", c));

// ───────── Carte ─────────

function bounds(): [[number, number], [number, number]] | null {
  const pts: number[][] = [...(props.geometry?.coordinates.flat() ?? []), ...props.stops.map((s) => [s.lng, s.lat])];
  if (!pts.length) return null;
  const lngs = pts.map((p) => p[0]!);
  const lats = pts.map((p) => p[1]!);
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
}

// Fond : lignes et gares de train (PMTiles, comme carte.php), sous l'aperçu de la ligne importée
const TRAIN_WIDTH = ["interpolate", ["linear"], ["zoom"], 6, 0.5, 8, 2, 14, 4];
const TRAIN_HALO_WIDTH = ["interpolate", ["linear"], ["zoom"], 8, 3, 14, 7];
const ROUND = { "line-cap": "round", "line-join": "round" } as const;
function setupTrains(m: MlMap) {
  m.addSource("li-ter", { type: "vector", url: "pmtiles:///public/trains/ter.pmtiles" });
  m.addLayer({ id: "li-ter-halo", type: "line", source: "li-ter", "source-layer": "ter", minzoom: 8, layout: ROUND, paint: { "line-color": "#ffffff", "line-width": TRAIN_HALO_WIDTH as never, "line-opacity": 0.9 } });
  m.addLayer({ id: "li-ter", type: "line", source: "li-ter", "source-layer": "ter", layout: ROUND, paint: { "line-color": "#000", "line-width": TRAIN_WIDTH as never } });

  m.addSource("li-tgv", { type: "vector", url: "pmtiles:///public/trains/tgv.pmtiles" });
  const ligne = ["==", ["geometry-type"], "LineString"];
  m.addLayer({ id: "li-tgv-halo", type: "line", source: "li-tgv", "source-layer": "tgv", minzoom: 8, filter: ligne as never, layout: ROUND, paint: { "line-color": "#ffffff", "line-width": TRAIN_HALO_WIDTH as never, "line-opacity": 0.9 } });
  m.addLayer({ id: "li-tgv-ligne", type: "line", source: "li-tgv", "source-layer": "tgv", filter: ligne as never, layout: ROUND, paint: { "line-color": "#c00", "line-width": TRAIN_WIDTH as never } });
  m.addLayer({ id: "li-tgv-pt", type: "circle", source: "li-tgv", "source-layer": "tgv", filter: ["==", ["geometry-type"], "Point"] as never, paint: { "circle-radius": 3, "circle-color": "#c00", "circle-stroke-color": "#fff", "circle-stroke-width": 1 } });

  m.addSource("li-gares-src", { type: "vector", url: "pmtiles:///public/trains/gares.pmtiles" });
  m.addLayer({
    id: "li-gares",
    type: "circle",
    source: "li-gares-src",
    "source-layer": "gares",
    minzoom: 9,
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 2, 12, 4],
      "circle-color": "#000",
      "circle-stroke-color": "#fff",
      "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 9, 0.3, 12, 1],
    },
  });
}

function setupLayers(m: MlMap) {
  setupTrains(m);
  m.addSource("li-trace", { type: "geojson", data: traceData() as never });
  m.addLayer({ id: "li-trace-halo", type: "line", source: "li-trace", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 8, "line-opacity": 0.9 } });
  m.addLayer({ id: "li-trace-ligne", type: "line", source: "li-trace", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": lineColor.value, "line-width": 4 } });

  m.addSource("li-liens", { type: "geojson", data: liensData() as never });
  m.addLayer({ id: "li-liens-existants", type: "line", source: "li-liens", filter: ["!", ["get", "nouveau"]], paint: { "line-color": COULEUR_LIEN, "line-width": 2 } });
  m.addLayer({ id: "li-liens-nouveaux", type: "line", source: "li-liens", filter: ["get", "nouveau"], paint: { "line-color": COULEUR_LIEN, "line-width": 2, "line-dasharray": [2, 2] } });

  m.addSource("li-stops", { type: "geojson", data: stopsData() as never });
  m.addLayer({
    id: "li-stops",
    type: "circle",
    source: "li-stops",
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 3, 12, 6, 15, 8],
      "circle-color": [
        "case",
        ["!", ["get", "included"]],
        "#9ca3af",
        ["match", ["get", "kind"], "served", COULEUR_STOP.served, "link", COULEUR_STOP.link, "new", COULEUR_STOP.new, COULEUR_STOP.removed],
      ],
      "circle-opacity": ["case", ["get", "included"], 1, 0.6],
      "circle-stroke-color": ["case", ["get", "lie"], COULEUR_LIEN, "#ffffff"],
      "circle-stroke-width": ["case", ["get", "lie"], 3, 1.5],
    },
  });

  m.addSource("li-falaises", { type: "geojson", data: falaisesData() as never });
  m.addLayer({ id: "li-falaises", type: "symbol", source: "li-falaises", layout: { "icon-image": "FalaisePin", "icon-anchor": "bottom", "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.08, 8, 0.18, 14, 0.3], "icon-allow-overlap": true } });
}

function onClick(e: MapMouseEvent) {
  const feats = map!.queryRenderedFeatures(e.point, { layers: ["li-stops", "li-falaises"] });
  const stop = feats.find((f) => f.source === "li-stops");
  const falaise = feats.find((f) => f.source === "li-falaises");
  const stopKey = stop ? String(stop.properties.key) : null;
  const falaiseId = falaise ? Number(falaise.properties.id) : null;
  const p = picking.value;
  if (p?.kind === "falaise-pour-arret") {
    if (falaiseId !== null) {
      emit("link", p.key, falaiseId);
      picking.value = null;
      selection.value = { kind: "stop", key: p.key };
    }
    return;
  }
  if (p?.kind === "arret-pour-falaise") {
    const s = stopKey ? stopsByKey.value.get(stopKey) : undefined;
    if (s?.included) {
      emit("link", s.key, p.falaiseId);
      picking.value = null;
      selection.value = { kind: "stop", key: s.key };
    }
    return;
  }
  if (stopKey) selection.value = { kind: "stop", key: stopKey };
  else if (falaiseId !== null) selection.value = { kind: "falaise", id: falaiseId };
  else selection.value = null;
}

onMounted(() => {
  const ml = window.maplibregl;
  map = new ml.Map({
    container: container.value!,
    style: {
      version: 8,
      sources: { basemap: { type: "raster", tiles: [BASEMAP.url], tileSize: 256, maxzoom: 19, attribution: BASEMAP.attribution } },
      layers: [{ id: "basemap", type: "raster", source: "basemap" }],
    },
    center: [5.42, 45.39],
    zoom: 6,
    dragRotate: false,
    pitchWithRotate: false,
    ...(bounds() ? { bounds: bounds()!, fitBoundsOptions: { padding: 50, maxZoom: 15 } } : {}),
  });
  map.addControl(new ml.NavigationControl({ showCompass: false }), "top-left");
  map.addControl(new ml.FullscreenControl({ container: container.value!.parentElement! }), "top-left");
  map.addControl(new ml.ScaleControl({ maxWidth: 125, unit: "metric" }), "bottom-left");
  map.on("load", async () => {
    const img = await map!.loadImage("/images/map/icone_falaise_carte.png");
    if (!map!.hasImage("FalaisePin")) map!.addImage("FalaisePin", img.data);
    setupLayers(map!);
    ready = true;
    // Nom au survol
    const hover = new ml.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: "vg-hover-popup" });
    for (const layer of ["li-stops", "li-falaises", "li-gares", "li-tgv-pt"]) {
      // Les gares ne sont pas cliquables : nom au survol seulement, sans curseur « main »
      const cliquable = layer === "li-stops" || layer === "li-falaises";
      map!.on("mousemove", layer, (e) => {
        if (cliquable) map!.getCanvas().style.cursor = "pointer";
        const f = e.features?.[0];
        if (f) hover.setLngLat(e.lngLat).setText(String(f.properties.nom ?? f.properties.name ?? "")).addTo(map!);
      });
      map!.on("mouseleave", layer, () => {
        if (cliquable) map!.getCanvas().style.cursor = picking.value ? "crosshair" : "";
        hover.remove();
      });
    }
  });
  map.on("click", onClick);
  document.addEventListener("keydown", onKey, true);
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKey, true);
  map?.remove();
  map = null;
  ready = false;
});

// Échap annule la sélection en deux temps (sans fermer le dialog)
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape" && picking.value) {
    e.stopPropagation();
    e.preventDefault();
    picking.value = null;
  }
}
watch(picking, (p) => {
  if (map) map.getCanvas().style.cursor = p ? "crosshair" : "";
});

watch(
  () => props.focus,
  (f) => {
    const s = f && stopsByKey.value.get(f.key);
    if (!s || !map) return;
    map.flyTo({ center: [s.lng, s.lat], zoom: Math.max(map.getZoom(), 15), duration: 800 });
    selection.value = { kind: "stop", key: s.key };
  },
);

// ───────── Fiche de la sélection ─────────

const stopSel = computed(() => (selection.value?.kind === "stop" ? stopsByKey.value.get(selection.value.key) : undefined));
const falaiseSel = computed(() => (selection.value?.kind === "falaise" ? falaisesById.value.get(selection.value.id) : undefined));
const liensDeStop = computed(() => (stopSel.value ? props.liens.filter((l) => l.key === stopSel.value!.key) : []));
const liensDeFalaise = computed(() => (falaiseSel.value ? props.liens.filter((l) => l.falaiseId === falaiseSel.value!.id) : []));
const proches = computed(() => {
  const s = stopSel.value;
  if (!s) return [];
  const deja = new Set([...s.falaiseIds, ...liensDeStop.value.map((l) => l.falaiseId)]);
  return falaisesProches(props.falaises.filter((f) => !deja.has(f.id)), s, distanceMeters);
});
const libelleToggle = (s: MapStop) =>
  s.kind === "removed" ? (s.included ? "Retirer de la ligne" : "Garder sur la ligne") : s.included ? "Ne pas ajouter à la ligne" : "Ajouter à la ligne";

const bannerText = computed(() => {
  const p = picking.value;
  if (p?.kind === "falaise-pour-arret") return `Avec quelle falaise lier « ${stopsByKey.value.get(p.key)?.nom} » ? Cliquez dessus sur la carte.`;
  if (p?.kind === "arret-pour-falaise") return `Avec quel arrêt de la ligne lier « ${nomFalaise(p.falaiseId)} » ? Cliquez dessus sur la carte.`;
  return null;
});
</script>

<template>
  <div class="flex flex-col gap-1" data-testid="gtfs-carte">
    <ul class="flex flex-wrap gap-x-3 gap-y-1 text-xs">
      <li v-for="l in LEGENDE" :key="l.kind" class="flex items-center gap-1">
        <span class="inline-block size-2.5 rounded-full border border-white shadow" :style="{ background: COULEUR_STOP[l.kind] }"></span>
        {{ l.label }}
      </li>
      <li class="flex items-center gap-1">
        <span class="inline-block size-2.5 rounded-full border-2" :style="{ borderColor: COULEUR_LIEN }"></span>
        Lié à une falaise
      </li>
      <li class="flex items-center gap-1">
        <span class="inline-block h-0.5 w-4" style="background: #000"></span>
        Train (TER)
      </li>
      <li class="flex items-center gap-1">
        <span class="inline-block h-0.5 w-4" style="background: #c00"></span>
        TGV
      </li>
    </ul>
    <div class="relative h-[60dvh] min-h-80 w-full overflow-hidden rounded-box border border-base-300">
      <!-- style en ligne : le CSS de maplibre (.maplibregl-map { position: relative }) l'emporte sur les classes Tailwind -->
      <div ref="container" style="position: absolute; inset: 0"></div>

      <!-- Sélection en deux temps -->
      <div v-if="bannerText" class="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-14">
        <div class="pointer-events-auto flex max-w-xl flex-wrap items-center gap-x-3 gap-y-1 rounded-box border border-gray-400 bg-white px-3 py-2 text-sm text-black shadow-md">
          <span>{{ bannerText }}</span>
          <button type="button" class="btn btn-xs" @click="picking = null">Annuler</button>
        </div>
      </div>

      <!-- Fiche de l'arrêt ou de la falaise cliqué -->
      <div v-if="(stopSel || falaiseSel) && !bannerText" class="absolute right-2 top-2 z-10 flex max-h-[85%] w-64 flex-col gap-1.5 overflow-y-auto rounded-box border border-gray-400 bg-white p-3 text-sm text-black shadow-md" data-testid="gtfs-fiche" :data-lat="stopSel?.lat" :data-lng="stopSel?.lng">
        <button type="button" class="absolute right-2 top-1 text-gray-500 hover:text-black" aria-label="Fermer" @click="selection = null">×</button>
        <template v-if="stopSel">
          <div class="pr-4 font-bold leading-tight">{{ stopSel.nom }}</div>
          <div class="text-xs opacity-70">{{ stopSel.detail }}</div>
          <button
            v-if="stopSel.kind !== 'served'"
            type="button"
            class="btn btn-xs"
            :class="stopSel.included ? 'btn-outline btn-error' : 'btn-primary'"
            data-testid="gtfs-fiche-toggle"
            @click="emit('toggle', stopSel.key)"
          >
            {{ libelleToggle(stopSel) }}
          </button>
          <template v-if="stopSel.included">
            <div class="mt-1 text-xs font-bold">Falaises liées</div>
            <div v-if="!stopSel.falaiseIds.length && !liensDeStop.length" class="text-xs opacity-60">Aucune</div>
            <ul class="text-xs">
              <li v-for="id in stopSel.falaiseIds" :key="'e' + id">{{ nomFalaise(id) }} <span class="opacity-50">(déjà liée)</span></li>
              <li v-for="l in liensDeStop" :key="'n' + l.falaiseId" class="flex gap-1">
                <span>{{ nomFalaise(l.falaiseId) }} <span :style="{ color: COULEUR_LIEN }">(à créer)</span></span>
                <button type="button" class="link link-error" @click="emit('unlink', stopSel.key, l.falaiseId)">retirer</button>
              </li>
            </ul>
            <button
              v-for="p in proches"
              :key="p.falaise.id"
              type="button"
              class="btn btn-xs btn-outline justify-start"
              data-testid="gtfs-lier-proche"
              @click="emit('link', stopSel.key, p.falaise.id)"
            >
              + {{ p.falaise.nom }} ({{ formatDistance(p.metres) }})
            </button>
            <button type="button" class="btn btn-xs btn-ghost justify-start" @click="(picking = { kind: 'falaise-pour-arret', key: stopSel.key }), (selection = null)">
              Choisir une falaise sur la carte…
            </button>
          </template>
          <div v-else class="text-xs opacity-60">Hors de la ligne : pas de lien à une falaise.</div>
        </template>
        <template v-else-if="falaiseSel">
          <div class="pr-4 font-bold leading-tight">{{ falaiseSel.nom }}</div>
          <div class="text-xs opacity-70">Falaise #{{ falaiseSel.id }}</div>
          <ul v-if="liensDeFalaise.length" class="text-xs">
            <li v-for="l in liensDeFalaise" :key="l.key" class="flex gap-1">
              <span>{{ stopsByKey.get(l.key)?.nom }} <span :style="{ color: COULEUR_LIEN }">(à créer)</span></span>
              <button type="button" class="link link-error" @click="emit('unlink', l.key, falaiseSel.id)">retirer</button>
            </li>
          </ul>
          <button type="button" class="btn btn-xs btn-primary" @click="(picking = { kind: 'arret-pour-falaise', falaiseId: falaiseSel.id }), (selection = null)">
            Lier à un arrêt de la ligne…
          </button>
        </template>
      </div>
    </div>
    <p class="text-xs opacity-70">
      Cliquez un arrêt pour l'ajouter, le retirer ou le lier à une falaise. Les liens (en violet) ne sont créés qu'à l'enregistrement de la ligne.
    </p>
  </div>
</template>
