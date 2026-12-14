import { createApp, h, ref } from 'vue'
import ArretsLies from '@/components/ajout/ArretsLies.vue'
import GtfsComparaison from '@/components/ajout/GtfsComparaison.vue'
import {
  compareGtfsStops,
  describePlanItem,
  planItemEffect,
  planGtfsStops,
  type GtfsDiff,
  type PlanItem,
} from '@/utils/gtfs-match'
import {
  fetchGtfsZip,
  gtfsSourceLabel,
  gtfsSources,
  type LigneGtfsSource,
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
  type GtfsStop,
  type Modalite,
  type GtfsRoute,
  type MultiLineString,
} from '@/utils/gtfs'
import type { ArretGeo } from '@/utils/gtfs-match'

interface ArretItem {
  id: number
  nom: string
  [key: string]: unknown
}

// Pont posé par le script carte inline de ajout_ligne.php : il détient la
// géométrie (#ligne_geometry) et les arrêts liés (#ligne_arret_ids).
declare global {
  interface Window {
    ligneArrets?: ArretItem[]
    ligneSetArretLinked?: (id: number, linked: boolean) => void
    ligneFocusArret?: (id: number) => void
    ligneRemoveNouvelArret?: (key: string) => void
    ligneShowGtfsStops?: (items: { stop: GtfsStop; label: string; item: PlanItem }[], onAdd: (item: { item: PlanItem }) => void) => void
    ligneFitStops?: (stops: GtfsStop[]) => void
    ligneClearGtfsStops?: () => void
    ligneAddNouvelArret?: (
      key: string, nom: string, lat: number, lng: number, types: Modalite[], extra?: Record<string, string | number>,
    ) => void
    ligneRecordGtfsRef?: (arretId: number, stopId: string, nom: string, pos?: { lat: number; lng: number }) => void
    ligneGtfsStops?: GtfsStop[]
  }
}

const FIELDS = {
  nom: 'ligne_nom',
  numero: 'ligne_numero',
  operateur: 'ligne_operateur',
  operateur_url: 'ligne_operateur_url',
  horaire_url: 'ligne_horaire_url',
  gtfs_url: 'ligne_gtfs_url',
  ref: 'ligne_ref',
  couleur: 'ligne_couleur',
} as const
type FieldKey = keyof typeof FIELDS

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null
const input = (id: string) => el<HTMLInputElement>(id)!

function setField(key: FieldKey, value: string | null) {
  const e = input(FIELDS[key])
  e.value = value ?? ''
  e.dispatchEvent(new Event('input', { bubbles: true }))
}

function setGeometry(geometry: MultiLineString | null) {
  document.dispatchEvent(new CustomEvent('velogrimpe:ligne-geometry-set', { detail: { geometry } }))
}

function showError(id: string, message: string | null) {
  const box = el(id)
  if (!box) return
  box.textContent = message ?? ''
  box.classList.toggle('hidden', !message)
}

/**
 * Répercute un arrêt du plan d'import sur le formulaire : arrêt existant lié (avec sa ref GTFS ; repositionné
 * à l'envoi s'il est déjà suivi sous cette ref), ou nouvel arrêt (regroupé, le cas échéant).
 */
function applyPlanItem(it: PlanItem, types: Modalite[]) {
  const e = planItemEffect(it, types)
  if (e.kind === 'link') {
    window.ligneSetArretLinked?.(e.arretId, true)
    window.ligneRecordGtfsRef?.(e.arretId, e.stopId, e.nom, e.pos)
  } else {
    window.ligneAddNouvelArret?.(e.key, e.nom, e.lat, e.lng, e.types as Modalite[], e.extra)
  }
}

/** Arrêts de la ligne GTFS choisie et contexte de rapprochement (arrêts liés, catalogue, trajets). */
function planFor(feed: GtfsFeed, route: GtfsRoute, stops: GtfsStop[]) {
  const catalog = (window.ligneArrets ?? []) as unknown as ArretGeo[]
  const linkedIds = new Set(
    input('ligne_arret_ids').value.split(',').map((s) => parseInt(s, 10)).filter((n) => !isNaN(n)),
  )
  return {
    types: routeModalites(route),
    linked: catalog.filter((a) => linkedIds.has(a.id)),
    catalog,
    consecutive: listRouteStopPairs(feed, route),
    stops,
  }
}

document.addEventListener('DOMContentLoaded', () => {
  // --- Arrêts liés (liste Vue branchée sur les événements du script carte) ---
  const mountEl = el('vue-arrets-lies')
  if (mountEl) {
    const linkedIds = ref<number[]>([])
    const nouveaux = ref<Array<{ key: string; nom: string }>>([])
    document.addEventListener('velogrimpe:ligne-arrets-changed', (e) => {
      const detail = (e as CustomEvent<{ ids?: number[]; nouveaux?: Array<{ key: string; nom: string }> }>).detail
      linkedIds.value = (detail?.ids ?? []).map(Number)
      nouveaux.value = detail?.nouveaux ?? []
    })
    createApp({
      setup: () => () =>
        h(ArretsLies, {
          arrets: window.ligneArrets ?? [],
          linkedIds: linkedIds.value,
          nouveaux: nouveaux.value,
          onLink: (id: number) => window.ligneSetArretLinked?.(id, true),
          onUnlink: (id: number) => window.ligneSetArretLinked?.(id, false),
          onUnlinkNouveau: (key: string) => window.ligneRemoveNouvelArret?.(key),
          onCenter: (id: number) => window.ligneFocusArret?.(id),
        }),
    }).mount(mountEl)
  }

  // --- Import GTFS : URL du zip → liste des lignes → choix → champs + géométrie ---
  let feed: GtfsFeed | null = null
  let routes: GtfsRoute[] = []
  const routesSelect = el<HTMLSelectElement>('gtfs-routes')!
  const loadBtn = el<HTMLButtonElement>('gtfs-load')!
  const loadGtfs = async () => {
    const url = input('gtfs-url').value.trim()
    showError('gtfs-error', null)
    window.ligneClearGtfsStops?.()
    el('gtfs-choose')!.classList.add('hidden')
    setStopsButtons(false)
    feed = null
    if (!parseGtfsUrl(url)) {
      showError('gtfs-error', "Saisissez l'URL (http ou https) du fichier GTFS.")
      return
    }
    loadBtn.disabled = true
    loadBtn.textContent = 'Chargement…'
    try {
      feed = readGtfs(await fetchGtfsZip(url))
      routes = listRoutes(feed)
    } catch (err) {
      feed = null
      showError('gtfs-error', `GTFS non chargé : ${err instanceof Error ? err.message : err}`)
      return
    } finally {
      loadBtn.disabled = false
      loadBtn.textContent = 'Charger'
    }
    // Le lien est conservé sur la ligne (champ « Fichier GTFS (URL) »), pour la mise à jour
    setField('gtfs_url', url)
    routesSelect.innerHTML = '<option value="">Choisir une ligne…</option>'
    routes.forEach((r, i) => {
      const o = document.createElement('option')
      o.value = String(i)
      o.textContent = routeLabel(r)
      routesSelect.appendChild(o)
    })
    el('gtfs-choose')!.classList.remove('hidden')
  }
  // « Réutiliser un GTFS » : URL des lignes existantes, groupées par opérateur et URL
  const reuse = el<HTMLSelectElement>('gtfs-reuse')
  if (reuse) {
    const lignes = JSON.parse(el('gtfs-lignes')?.textContent || '[]') as LigneGtfsSource[]
    for (const s of gtfsSources(lignes)) {
      const o = document.createElement('option')
      o.value = s.url
      o.title = s.url
      o.textContent = gtfsSourceLabel(s)
      reuse.appendChild(o)
    }
    reuse.addEventListener('change', () => {
      input('gtfs-url').value = reuse.value
      reuse.value = ''
    })
  }
  loadBtn.addEventListener('click', loadGtfs)
  input('gtfs-url').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      loadGtfs()
    }
  })
  // « Montrer / Importer les arrêts » (au-dessus de la carte) : actifs une fois une ligne GTFS choisie
  const stopsButtons = ['gtfs-show-stops', 'gtfs-import-stops'].map((id) => el<HTMLButtonElement>(id)!)
  const setStopsButtons = (enabled: boolean) => stopsButtons.forEach((b) => (b.disabled = !enabled))
  routesSelect.addEventListener('change', () => {
    window.ligneClearGtfsStops?.()
    setStopsButtons(routesSelect.value !== '')
    closeDiff()
  })

  // --- Mise à jour : comparaison GTFS ↔ arrêts liés (mode édition) ---
  const compareBtn = el<HTMLButtonElement>('gtfs-compare')
  const diffMount = el('vue-gtfs-diff')
  const diff = ref<GtfsDiff | null>(null)
  const diffKey = ref(0) // nouvelle clé à chaque comparaison : l'état des cases repart de zéro
  const closeDiff = () => (diff.value = null)
  let diffTypes: Modalite[] = ['bus']
  if (compareBtn && diffMount) {
    routesSelect.addEventListener('change', () => (compareBtn.disabled = routesSelect.value === ''))
    compareBtn.addEventListener('click', () => {
      const route = routes[Number(routesSelect.value)]
      if (!feed || !route) return
      const stops = listRouteStops(feed, route)
      if (!stops.length) {
        showError('gtfs-error', 'Aucun arrêt trouvé pour cette ligne dans le GTFS (stops.txt / stop_times.txt).')
        return
      }
      showError('gtfs-error', null)
      const ctx = planFor(feed, route, stops)
      diffTypes = ctx.types
      diffKey.value++
      diff.value = compareGtfsStops(stops, ctx.linked, ctx.catalog, { stopTypes: ctx.types, consecutive: ctx.consecutive })
    })
    createApp({
      setup: () => () =>
        diff.value
          ? h(GtfsComparaison, {
              key: diffKey.value,
              diff: diff.value,
              onClose: closeDiff,
              onApply: (sel: { added: number[]; removed: number[] }) => {
                const d = diff.value!
                d.served.forEach((s) =>
                  window.ligneRecordGtfsRef?.(s.arret.id, s.stop.id, s.stop.nom, s.by === 'id' ? { lat: s.stop.lat, lng: s.stop.lng } : undefined),
                )
                sel.added.forEach((i) => applyPlanItem(d.added[i].item, diffTypes))
                sel.removed.forEach((i) => window.ligneSetArretLinked?.(d.removed[i].id, false))
                closeDiff()
              },
            })
          : null,
    }).mount(diffMount)
  }

  // Arrêts de la ligne GTFS choisie : suggestions sur la carte, ou ajout direct à la ligne
  const stopsAction = (action: 'show' | 'import') => () => {
    const route = routes[Number(routesSelect.value)]
    if (!feed || !route || routesSelect.value === '') return
    const stops = listRouteStops(feed, route)
    if (!stops.length) {
      showError('gtfs-error', 'Aucun arrêt trouvé pour cette ligne dans le GTFS (stops.txt / stop_times.txt).')
      return
    }
    showError('gtfs-error', null)
    const ctx = planFor(feed, route, stops)
    const { items } = planGtfsStops(stops, { linked: ctx.linked, catalog: ctx.catalog, stopTypes: ctx.types, consecutive: ctx.consecutive })
    if (action === 'show') {
      window.ligneShowGtfsStops?.(
        items.map((item) => ({ stop: item.stop, label: describePlanItem(item), item })),
        ({ item }) => applyPlanItem(item, ctx.types),
      )
    } else {
      window.ligneClearGtfsStops?.()
      window.ligneGtfsStops = stops
      items.forEach((item) => applyPlanItem(item, ctx.types))
      window.ligneFitStops?.(stops)
    }
  }
  el('gtfs-show-stops')!.addEventListener('click', stopsAction('show'))
  el('gtfs-import-stops')!.addEventListener('click', stopsAction('import'))

  el('gtfs-import')!.addEventListener('click', () => {
    const route = routes[Number(routesSelect.value)]
    if (!feed || !route || routesSelect.value === '') return
    const fields = routeToLigneFields(feed, route)
    for (const key of Object.keys(FIELDS) as FieldKey[]) {
      if (key in fields) setField(key, fields[key as keyof typeof fields])
    }
    const geometry = shapesToMultiLineString(feed.shapesText, route.shapeIds)
    if (geometry) {
      showError('gtfs-error', null)
      setGeometry(geometry)
    } else {
      showError('gtfs-error', 'Cette ligne n\'a pas de tracé (shapes.txt) dans le GTFS : tracez-la à la main.')
    }
  })

  // --- Prefill en mode édition ---
  const ligneId = input('ligne_id').value
  if (ligneId) {
    fetch(`/api/fetch_ligne.php?ligne_id=${ligneId}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`fetch_ligne ${r.status}`))))
      .then((data) => {
        for (const key of Object.keys(FIELDS) as FieldKey[]) setField(key, data.ligne[key] ?? '')
        input('gtfs-url').value = data.ligne.gtfs_url ?? ''
        if (data.ligne.geometry) setGeometry(data.ligne.geometry)
        const apply = () => (data.arret_ids as number[]).forEach((id) => window.ligneSetArretLinked?.(id, true))
        if (window.ligneSetArretLinked) apply()
        else window.addEventListener('load', apply)
      })
      .catch((e) => console.error('[velogrimpe] prefill ligne failed:', e))
  }
  if (new URLSearchParams(window.location.search).has('saved')) el('saved-alert')?.classList.remove('hidden')

  // --- Soumission ---
  const form = el<HTMLFormElement>('form')!
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (!input(FIELDS.nom).value.trim()) {
      input(FIELDS.nom).reportValidity()
      return
    }
    const payload: Record<string, unknown> = {
      ligne_id: ligneId ? Number(ligneId) : null,
      geometry: input('ligne_geometry').value ? JSON.parse(input('ligne_geometry').value) : null,
      nouveaux_arrets: input('ligne_nouveaux_arrets').value
        ? JSON.parse(input('ligne_nouveaux_arrets').value)
        : [],
      arret_ids: input('ligne_arret_ids')
        .value.split(',')
        .map((s) => parseInt(s, 10))
        .filter((n) => !isNaN(n)),
    }
    payload.gtfs_refs = input('ligne_gtfs_refs').value ? JSON.parse(input('ligne_gtfs_refs').value) : []
    for (const key of Object.keys(FIELDS) as FieldKey[]) payload[key] = input(FIELDS[key]).value
    const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]')
    if (btn) btn.disabled = true
    try {
      const res = await fetch('/api/add_ligne.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.success) throw new Error(body.error || `HTTP ${res.status}`)
      const params = new URLSearchParams({ ligne_id: String(body.ligne_id), saved: '1' })
      window.location.href = `/ajout/ajout_ligne.php?${params}`
    } catch (err) {
      alert('Erreur : ' + (err instanceof Error ? err.message : err))
      if (btn) btn.disabled = false
    }
  })
})
