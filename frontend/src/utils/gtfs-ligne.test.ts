import { describe, expect, test } from 'bun:test'
import {
  buildStops,
  compterBilan,
  estInclus,
  falaisesProches,
  formatDistance,
  formulaireInitial,
  libelleBilan,
  libelleTrace,
  liensFalaises,
  memeLien,
  trouverLigne,
  valeurGtfs,
  type ArretPage,
  type LigneEnregistree,
} from './gtfs-ligne'
import { compareGtfsStops, type ArretGeo } from './gtfs-match'
import type { GtfsStop, LigneFields } from './gtfs'

const ligne = (o: Partial<LigneEnregistree> & { id: number }): LigneEnregistree => ({
  nom: 'L', numero: null, operateur: null, operateur_url: null, horaire_url: null, gtfs_url: 'https://g/zip', ref: null, couleur: null, ...o,
})

describe('trouverLigne', () => {
  const route = { id: 'R1', numero: 'A1' }
  test('même GTFS et même référence', () => {
    const l = ligne({ id: 1, ref: 'R1' })
    expect(trouverLigne([ligne({ id: 2, ref: 'R2' }), l], ' https://g/zip ', route)).toBe(l)
  })
  test('à défaut, même numéro si un seul', () => {
    const l = ligne({ id: 1, numero: 'A1' })
    expect(trouverLigne([l], 'https://g/zip', route)).toBe(l)
    expect(trouverLigne([l, ligne({ id: 2, numero: 'A1' })], 'https://g/zip', route)).toBeNull()
  })
  test('la référence prime sur le numéro ; ambiguë : null', () => {
    const parRef = ligne({ id: 1, ref: 'R1', numero: 'X' })
    expect(trouverLigne([parRef, ligne({ id: 2, numero: 'A1' })], 'https://g/zip', route)).toBe(parRef)
    expect(trouverLigne([parRef, ligne({ id: 3, ref: 'R1' })], 'https://g/zip', route)).toBeNull()
  })
  test('autre GTFS, URL vide ou route sans numéro : null', () => {
    const l = ligne({ id: 1, ref: 'R1', numero: 'A1' })
    expect(trouverLigne([l], 'https://autre/zip', route)).toBeNull()
    expect(trouverLigne([l], '', route)).toBeNull()
    expect(trouverLigne([ligne({ id: 1, numero: 'A1' })], 'https://g/zip', { id: 'Z', numero: null })).toBeNull()
  })
})

describe('formulaireInitial', () => {
  const gtfs: LigneFields = { nom: 'Nom GTFS', numero: 'A1', operateur: 'Op', operateur_url: null, horaire_url: null, ref: 'R1', couleur: '#fff' }
  test('nouvelle ligne : valeurs du GTFS et URL chargée', () => {
    expect(formulaireInitial(gtfs, null, 'https://g/zip')).toEqual({
      nom: 'Nom GTFS', numero: 'A1', couleur: '#fff', ref: 'R1', operateur: 'Op', operateur_url: '', horaire_url: '', gtfs_url: 'https://g/zip',
    })
  })
  test('ligne enregistrée : ses valeurs, complétées par le GTFS pour les vides', () => {
    const f = formulaireInitial(gtfs, ligne({ id: 1, nom: 'Mon nom', couleur: '  ' }), 'https://g/zip')
    expect(f.nom).toBe('Mon nom')
    expect(f.couleur).toBe('#fff')
  })
  test('valeurGtfs : pas de valeur pour l’URL', () => {
    expect(valeurGtfs(gtfs, 'nom')).toBe('Nom GTFS')
    expect(valeurGtfs(gtfs, 'operateur_url')).toBe('')
    expect(valeurGtfs(gtfs, 'gtfs_url')).toBe('')
  })
})

describe('arrêts de la ligne', () => {
  const stop = (id: string, nom: string, lng: number): GtfsStop => ({ id, nom, lat: 45, lng, parentId: null })
  const arret = (id: number, nom: string, lng: number, gtfsRefs: string[] = []): ArretGeo => ({ id, nom, lat: 45, lng, types: ['bus'], gtfsRefs })
  // « Servi » est déjà sur la ligne (ref GTFS connue), « Lointain » n'est plus dans le GTFS, « Nouveau » n'existe pas
  const servi = arret(1, 'Servi', 5.0, ['S'])
  const lointain = arret(2, 'Lointain', 6.0)
  const diff = compareGtfsStops([stop('S', 'Servi', 5.0), stop('N', 'Nouveau', 5.5)], [servi, lointain], [servi, lointain], { stopTypes: ['bus'] })
  const page = (a: ArretGeo, extra: Partial<ArretPage> = {}): ArretPage => ({ id: a.id, nom: a.nom, lat: a.lat, lng: a.lng, parent_id: null, falaise_ids: [], ...extra })
  const byId = new Map<number, ArretPage>([
    [1, page(servi, { parent_id: 10 })],
    [10, page(arret(10, 'Parent', 5.0), { falaise_ids: [7] })],
    [2, page(lointain, { falaise_ids: [8] })],
  ])
  const stops = buildStops(diff, ['bus'], byId)

  test('servi, nouveau et absent, avec les falaises du parent', () => {
    expect(stops.map((s) => [s.key, s.kind, s.nom])).toEqual([['s0', 'served', 'Servi'], ['a0', 'new', 'Nouveau'], ['r0', 'removed', 'Lointain']])
    expect(stops[0]!.falaiseIds).toEqual([7])
    expect(stops[1]!.arretId).toBeNull()
    expect(stops[1]!.badge?.label).toBe('Nouveau')
    expect(stops[2]!.falaiseIds).toEqual([8])
  })

  test('estInclus : cases cochées', () => {
    const [s, n, r] = stops as [typeof stops[0], typeof stops[0], typeof stops[0]]
    expect(estInclus(s, new Set(), new Set())).toBe(true)
    expect(estInclus(n, new Set(), new Set())).toBe(false)
    expect(estInclus(n, new Set([0]), new Set())).toBe(true)
    expect(estInclus(r, new Set(), new Set())).toBe(true) // absent du GTFS mais pas coché : conservé
    expect(estInclus(r, new Set(), new Set([0]))).toBe(false)
  })

  test('liensFalaises : arrêt existant, arrêt à créer, arrêts hors ligne ignorés', () => {
    const liens = [
      { key: 's0', falaiseId: 1 },
      { key: 'a0', falaiseId: 2 },
      { key: 'r0', falaiseId: 3 },
    ]
    const positions = new Map([[0, 4]])
    expect(liensFalaises(liens, stops, new Set([0]), new Set(), positions)).toEqual([
      { falaise_id: 1, arret_id: 1 },
      { falaise_id: 2, nouvel_arret: 4 },
      { falaise_id: 3, arret_id: 2 },
    ])
    // « Nouveau » non ajouté et « Lointain » retiré : leurs liens ne partent pas
    expect(liensFalaises(liens, stops, new Set(), new Set([0]), positions)).toEqual([{ falaise_id: 1, arret_id: 1 }])
    expect(liensFalaises([{ key: 'zzz', falaiseId: 1 }], stops, new Set(), new Set(), positions)).toEqual([])
    expect(liensFalaises(liens.slice(1, 2), stops, new Set([0]), new Set(), new Map())).toEqual([])
  })
})

describe('falaises proches', () => {
  const d = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.hypot(a.lat - b.lat, a.lng - b.lng) * 1000
  const f = (id: number, lng: number) => ({ id, nom: `F${id}`, lat: 0, lng })
  test('triées par distance, bornées', () => {
    const r = falaisesProches([f(1, 5), f(2, 1), f(3, 3), f(4, 2), f(5, 50)], { lat: 0, lng: 0 }, d, 3, 10_000)
    expect(r.map((x) => x.falaise.id)).toEqual([2, 4, 3])
  })
  test('formatDistance et memeLien', () => {
    expect(formatDistance(420.4)).toBe('420 m')
    expect(formatDistance(5040)).toBe('5.0 km')
    expect(memeLien({ key: 'a', falaiseId: 1 }, { key: 'a', falaiseId: 1 })).toBe(true)
    expect(memeLien({ key: 'a', falaiseId: 1 }, { key: 'b', falaiseId: 1 })).toBe(false)
  })
})

describe('libellés', () => {
  test('bilan : regroupe créés / absorbés et masque les compteurs à 0', () => {
    expect(libelleBilan({ crees: 81, absorbes: 71, lies: 0, retires: 0 })).toBe('81 créés (+ 71 absorbés)')
    expect(libelleBilan({ crees: 1, absorbes: 1, lies: 0, retires: 0 })).toBe('1 créé (+ 1 absorbé)')
    expect(libelleBilan({ crees: 0, absorbes: 71, lies: 0, retires: 0 })).toBe('71 absorbés')
    expect(libelleBilan({ crees: 3, absorbes: 0, lies: 2, retires: 1 })).toBe('3 créés, 2 liés à un arrêt existant, 1 retiré de la ligne')
    expect(libelleBilan({ crees: 0, absorbes: 0, lies: 0, retires: 0 })).toBe("aucun changement d'arrêt")
  })
  test('compterBilan : créés = orphelins + parents, absorbés = enfants créés − parents créés', () => {
    const create = (groupe: string | null) => ({ arret: null, item: { action: 'create', groupe, arret: null } })
    const group = (cible: number) => ({ arret: null, item: { action: 'group', groupe: null, arret: { id: cible } } })
    const diff = {
      added: [
        { arret: { id: 1 }, item: { action: 'adopt', groupe: null, arret: { id: 1 } } }, // 0 : lié
        create(null), // 1 : orphelin
        create('G'), // 2-4 : groupe de 3 → 1 parent, 3 enfants
        create('G'),
        create('G'),
        create('H'), // 5 : groupe d'un seul membre → orphelin
        group(10), // 6-7 : rangés sous l'orphelin 10 → 1 parent créé, 2 enfants
        group(10),
        group(20), // 8 : rangé sous un enfant (parent déjà là) → 1 enfant, pas de parent
        create(null), // 9 : décoché
      ],
    } as never
    const parentDe = (id: number) => (id === 20 ? 5 : null)
    expect(compterBilan(diff, new Set([0, 1, 2, 3, 4, 5, 6, 7, 8]), new Set([7, 8]), parentDe)).toEqual({ crees: 2 + 2, absorbes: 6 - 2, lies: 1, retires: 2 })
    // Un groupe dont on ne coche qu'un membre ne crée pas de parent
    expect(compterBilan(diff, new Set([2]), new Set(), parentDe)).toEqual({ crees: 1, absorbes: 0, lies: 0, retires: 0 })
  })
  test('tracé : création ou mise à jour', () => {
    expect(libelleTrace(true, 5)).toBe('Importé depuis le GTFS (5 segments).')
    expect(libelleTrace(true, 1)).toBe('Importé depuis le GTFS (1 segment).')
    expect(libelleTrace(false, 5)).toBe('Remplacé par celui du GTFS (5 segments).')
    expect(libelleTrace(true, null)).toContain('créée sans tracé')
    expect(libelleTrace(false, null)).toContain('tracé actuel est conservé')
  })
})
