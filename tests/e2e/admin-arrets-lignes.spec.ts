import { test, expect, Page } from '@playwright/test'
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Panneau admin « Arrêts et lignes » : dialogs de modification (arrêt : nom + modalités ; ligne : infos de base)
 * et import GTFS d'une ligne (bilan puis confirmation). Mêmes actions sur un arrêt en liste et sur la carte.
 *
 * Le panneau est derrière la Basic Auth de /admin : ADMIN_BASIC_AUTH=user:motdepasse. Sans elle, les tests sont
 * ignorés, sauf si ADMIN_PAGE désigne une copie de la page hors de /admin/ (ex. /tmp_arrets_lignes.php).
 */

const ROOT = resolve(__dirname, '../..')
const ADMIN_TOKEN = /['"]admin_token['"]\s*=>\s*['"]([^'"]+)['"]/.exec(readFileSync(resolve(ROOT, 'config.php'), 'utf8'))![1]
const BEARER = { Authorization: `Bearer ${ADMIN_TOKEN}` }
const GTFS_ZIP = resolve(ROOT, 'assets/gtfs_savoie.zip')
const GTFS_URL = 'https://gtfs.test/permanent/savoie.zip'

/** Charge le GTFS de test depuis une URL factice (avec CORS) : aucun accès réseau réel. */
async function mockGtfs(page: Page) {
  await page.route(GTFS_URL, (route) =>
    route.fulfill({ body: readFileSync(GTFS_ZIP), contentType: 'application/zip', headers: { 'access-control-allow-origin': '*' } }),
  )
}
async function chargerGtfs(page: Page) {
  await mockGtfs(page)
  await page.getByTestId('gtfs-url').fill(GTFS_URL)
  await page.getByTestId('gtfs-load').click()
}
const PAGE = process.env.ADMIN_PAGE ?? '/admin/arrets_lignes.php'
const auth = process.env.ADMIN_BASIC_AUTH

const mysql = (q: string) =>
  execSync(`docker exec velogrimpe /opt/lampp/bin/mysql -uroot u829510062_bdd -N -e "${q}"`).toString().trim()

test.skip(!auth && !process.env.ADMIN_PAGE, 'ADMIN_BASIC_AUTH=user:mdp requis (Basic Auth de /admin)')
if (auth) test.use({ httpCredentials: { username: auth.split(':')[0], password: auth.split(':').slice(1).join(':') } })

// En série : le test de création repère sa ligne par id, les autres créent aussi des lignes
test.describe.configure({ mode: 'serial' })

const arretsCrees: number[] = []
const lignesCreees: number[] = []
test.afterEach(async ({ request }) => {
  for (const id of lignesCreees.splice(0)) {
    await request.post('/api/delete_ligne.php', { headers: BEARER, data: { ligne_id: id, supprimer_arrets: true } })
  }
  for (const id of arretsCrees.splice(0)) mysql(`DELETE FROM arrets WHERE id = ${id}`)
})

function creerArret(nom: string): number {
  const id = Number(
    mysql(
      `INSERT INTO arrets (loc, nom, slug, bus, contrib, contrib_mail) VALUES (ST_GeomFromText('POINT(5.383 43.827)', 4326), '${nom}', 'phpunit-e2e', 1, 'phpunit', 'phpunit@example.org'); SELECT LAST_INSERT_ID();`,
    ),
  )
  arretsCrees.push(id)
  return id
}

async function creerLigne(request: any, data: Record<string, unknown> = {}): Promise<number> {
  const res = await request.post('/api/add_ligne.php', {
    data: { nom: 'PHPUnit e2e admin ligne', numero: 'E2E', couleur: '#123456', arret_ids: [], ...data },
  })
  const id = (await res.json()).ligne_id as number
  lignesCreees.push(id)
  return id
}

test('Modifier un arrêt : dialog nom + modalités, plus de bouton Renommer', async ({ page }) => {
  const id = creerArret('PHPUnit e2e admin arret')
  await page.goto(`${PAGE}?q=PHPUnit e2e admin arret`)
  await expect(page.locator('[data-rename-arret]')).toHaveCount(0)
  await page.locator(`[data-edit-arret="${id}"]`).click()
  await expect(page.locator('#dlg-arret')).toBeVisible()
  await expect(page.locator('#arret-nom')).toHaveValue('PHPUnit e2e admin arret')
  await expect(page.locator('#arret-types input[value="bus"]')).toBeChecked()

  // Aucune modalité : refus côté formulaire
  await page.locator('#arret-types input[value="bus"]').uncheck()
  await page.getByRole('button', { name: 'Valider' }).first().click()
  await expect(page.locator('#arret-error')).toContainText('modalité')

  await page.locator('#arret-types input[value="bus"]').check()
  await page.locator('#arret-types input[value="tram"]').check()
  await page.fill('#arret-nom', 'PHPUnit e2e admin arret renommé')
  await page.getByRole('button', { name: 'Valider' }).first().click()
  await page.waitForLoadState('load')
  await expect.poll(() => mysql(`SELECT CONCAT(nom, '|', bus, tram) FROM arrets WHERE id = ${id}`)).toBe('PHPUnit e2e admin arret renommé|11')
})

test('Modifier une ligne : ouvre le formulaire GTFS (GTFS chargé, ligne sélectionnée, tracé et arrêts sur la carte)', async ({ page, request }) => {
  const arret = creerArret('PHPUnit e2e admin arret ligne')
  const geometry = { type: 'MultiLineString', coordinates: [[[5.38, 43.82], [5.39, 43.83]]] }
  const id = await creerLigne(request, { geometry, arret_ids: [arret], gtfs_url: GTFS_URL })
  await mockGtfs(page)
  await page.goto(`${PAGE}?q=PHPUnit e2e admin ligne`)
  await page.locator(`[data-edit-ligne="${id}"]`).click()
  // Aucun clic sur « Charger » : le GTFS de la ligne est chargé et analysé à l'ouverture
  await expect(page.getByTestId('gtfs-formulaire')).toBeVisible()
  await expect(page.locator('#dlg-ligne')).toHaveCount(0)
  await expect(page.locator('dialog[open] h3')).toContainText('modifier')
  await expect(page.getByTestId('gtfs-champ-numero')).toHaveValue('E2E')
  await expect(page.getByTestId('gtfs-carte')).toBeVisible()
  await expect(page.getByTestId('gtfs-geometry')).toBeVisible()
})

test('Modifier une ligne sans GTFS : le formulaire s\'ouvre sur les données actuelles et enregistre', async ({ page, request }) => {
  const arret = creerArret('PHPUnit e2e admin arret sans gtfs')
  const geometry = { type: 'MultiLineString', coordinates: [[[5.38, 43.82], [5.39, 43.83]]] }
  const id = await creerLigne(request, { geometry, arret_ids: [arret] })
  await page.goto(`${PAGE}?q=PHPUnit e2e admin ligne`)
  await page.locator(`[data-edit-ligne="${id}"]`).click()
  await expect(page.getByTestId('gtfs-formulaire')).toBeVisible()
  await expect(page.locator('dialog[open] h3')).toContainText('Modifier la ligne')
  await expect(page.getByTestId('gtfs-champ-numero')).toHaveValue('E2E')
  await expect(page.getByTestId('gtfs-carte')).toBeVisible()
  await expect(page.getByTestId('gtfs-geometry')).toContainText('conservé')
  await expect(page.getByTestId('gtfs-bilan')).toHaveCount(0)
  await expect(page.getByTestId('gtfs-continuer')).toHaveCount(0)
  await expect(page.getByTestId('gtfs-diff')).toContainText('1 arrêt(s) de la ligne')
  await page.getByTestId('gtfs-champ-nom').fill('PHPUnit e2e admin ligne sans gtfs')
  await page.getByTestId('gtfs-enregistrer').click()
  await page.waitForLoadState('load')
  await expect.poll(() => mysql(`SELECT nom FROM lignes_transport WHERE id = ${id}`)).toBe('PHPUnit e2e admin ligne sans gtfs')
  expect(mysql(`SELECT COUNT(*) FROM lignes_transport WHERE id = ${id} AND geometry IS NOT NULL`)).toBe('1')
  expect(mysql(`SELECT COUNT(*) FROM arrets_lignes_transport WHERE ligne_id = ${id}`)).toBe('1')
})

/** Étape 3 du formulaire : charge le GTFS de test, choisit la 1re route et l'analyse. */
async function ouvrirFormulaire(page: Page) {
  await chargerGtfs(page)
  // L'écran complet s'affiche dès le chargement : la 1re route est analysée aussitôt
  await expect(page.getByTestId('gtfs-formulaire')).toBeVisible()
}

test('Import GTFS : formulaire, bilan puis confirmation remplace tracé et arrêts', async ({ page, request }) => {
  const id = await creerLigne(request, { nom: 'PHPUnit e2e admin gtfs' })
  await page.goto(`${PAGE}?q=PHPUnit e2e admin gtfs`)
  await page.locator(`[data-edit-ligne="${id}"]`).click()
  await chargerGtfs(page)
  // Plus d'étape de choix : l'écran complet est là dès le chargement, avec la 1re route
  await expect(page.getByTestId('gtfs-formulaire')).toBeVisible()
  await expect(page.getByTestId('gtfs-route')).toHaveValue('0')
  const premier = await page.getByTestId('gtfs-champ-ref').inputValue()
  // Changer de route dans le sélecteur ré-analyse aussitôt (exploration du GTFS)
  await page.getByTestId('gtfs-route').selectOption({ index: 2 })
  await expect.poll(() => page.getByTestId('gtfs-champ-ref').inputValue()).not.toBe(premier)
  await page.getByTestId('gtfs-route').selectOption({ index: 1 })
  await expect.poll(() => page.getByTestId('gtfs-champ-ref').inputValue()).toBe(premier)
  await expect(page.getByTestId('gtfs-formulaire')).toBeVisible()
  await expect(page.locator('dialog[open] h3')).toContainText('modifier')
  await expect(page.getByTestId('gtfs-bilan')).toContainText('Bilan')
  await expect(page.getByTestId('gtfs-geometry')).toBeVisible()
  await expect(page.getByTestId('gtfs-carte')).toBeVisible()
  // Les champs de la ligne enregistrée sont conservés, le lien du GTFS chargé est proposé
  await expect(page.getByTestId('gtfs-champ-numero')).toHaveValue('E2E')
  // Le lien du GTFS n'est plus un champ : il vient de l'URL chargée à l'étape 1
  await expect(page.getByTestId('gtfs-champ-gtfs_url')).toHaveCount(0)
  // Rien n'est écrit avant la confirmation
  expect(mysql(`SELECT COUNT(*) FROM arrets_lignes_transport WHERE ligne_id = ${id}`)).toBe('0')

  await page.getByRole('button', { name: 'Modifier la ligne' }).click()
  await page.waitForLoadState('load')
  await expect.poll(() => Number(mysql(`SELECT COUNT(*) FROM arrets_lignes_transport WHERE ligne_id = ${id}`))).toBeGreaterThan(0)
  // Le lien du GTFS est conservé sur la ligne (mise à jour ultérieure)
  expect(mysql(`SELECT gtfs_url FROM lignes_transport WHERE id = ${id}`)).toBe(GTFS_URL)
  expect(mysql(`SELECT COUNT(*) FROM lignes_transport WHERE id = ${id} AND geometry IS NOT NULL`)).toBe('1')
})

test('« + » des lignes : crée une ligne avec les champs (éditables), le tracé et les arrêts du GTFS', async ({ page }) => {
  const avant = Number(mysql('SELECT COALESCE(MAX(id), 0) FROM lignes_transport'))
  await page.goto(PAGE)
  await page.locator('[data-gtfs-ligne="new"]').click()
  await expect(page.locator('dialog[open] h3')).toContainText('ajouter une ligne')
  await ouvrirFormulaire(page)
  await expect(page.locator('dialog[open] h3')).toContainText('nouvelle ligne')
  await expect(page.getByTestId('gtfs-champ-nom')).not.toHaveValue('')
  // Création : « Importé depuis le GTFS », bilan sans compteur à 0, pas de section « absents » ni « déjà desservis »
  await expect(page.getByTestId('gtfs-geometry')).toContainText('Importé depuis le GTFS')
  await expect(page.getByTestId('gtfs-bilan')).not.toContainText(/(^|\D)0 (créé|absorbé|lié|retiré)/)
  await expect(page.getByTestId('gtfs-bilan')).toContainText('créé')
  await expect(page.getByTestId('gtfs-diff')).not.toContainText('absent(s) du GTFS')
  await expect(page.getByTestId('gtfs-diff')).not.toContainText('déjà desservi')
  // La carte a bien une taille (le CSS de maplibre ne doit pas écraser le positionnement du conteneur)
  await expect.poll(async () => (await page.locator('[data-testid="gtfs-carte"] .maplibregl-map').boundingBox())?.height ?? 0).toBeGreaterThan(200)
  // Champs importés mais éditables
  await page.getByTestId('gtfs-champ-nom').fill('PHPUnit e2e ligne éditée')
  await page.getByRole('button', { name: 'Ajouter la ligne', exact: true }).click()
  await page.waitForLoadState('load')
  await expect.poll(() => Number(mysql(`SELECT COUNT(*) FROM lignes_transport WHERE id > ${avant}`))).toBe(1)
  const id = Number(mysql(`SELECT id FROM lignes_transport WHERE id > ${avant}`))
  lignesCreees.push(id)
  expect(mysql(`SELECT nom FROM lignes_transport WHERE id = ${id}`)).toBe('PHPUnit e2e ligne éditée')
  expect(mysql(`SELECT ref IS NOT NULL AND geometry IS NOT NULL FROM lignes_transport WHERE id = ${id}`)).toBe('1')
  expect(mysql(`SELECT gtfs_url FROM lignes_transport WHERE id = ${id}`)).toBe(GTFS_URL)
  expect(Number(mysql(`SELECT COUNT(*) FROM arrets_lignes_transport WHERE ligne_id = ${id}`))).toBeGreaterThan(0)
})

test('Formulaire GTFS : lien d\'un arrêt à une falaise (carte), puis « et continuer » ouvre la route suivante', async ({ page }) => {
  const avant = Number(mysql('SELECT COALESCE(MAX(id), 0) FROM lignes_transport'))
  const arretsAvant = Number(mysql('SELECT COALESCE(MAX(id), 0) FROM arrets'))
  await page.goto(PAGE)
  await page.locator('[data-gtfs-ligne="new"]').click()
  await ouvrirFormulaire(page)
  // Position du 1er arrêt à ajouter (lue sur sa fiche), puis falaise de test posée dessus
  await page.getByTestId('gtfs-ajout-0').locator('xpath=following-sibling::button[1]').click()
  const fiche = page.getByTestId('gtfs-fiche')
  await expect(fiche).toBeVisible()
  const [lat, lng] = [await fiche.getAttribute('data-lat'), await fiche.getAttribute('data-lng')]
  const falaise = Number(
    mysql(
      `INSERT INTO falaises (falaise_nom, falaise_nomformate, falaise_latlng, falaise_cottxt, falaise_exposhort1, falaise_exposhort2, falaise_expotxt, falaise_voies, falaise_topo, falaise_matxt, falaise_gvtxt, falaise_gvnb, falaise_rq, falaise_voletcarto, falaise_leg1, falaise_txt3, falaise_leg2, falaise_txt4, falaise_leg3, falaise_public, falaise_contrib) VALUES ('PHPUnit e2e falaise carte', 'phpunit-e2e-falaise-carte', '${lat},${lng}', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 1, 'phpunit'); SELECT LAST_INSERT_ID();`,
    ),
  )
  try {
    // La page est rechargée : la falaise fait partie des données du formulaire
    await page.reload()
    await page.locator('[data-gtfs-ligne="new"]').click()
    await ouvrirFormulaire(page)
    await page.getByTestId('gtfs-ajout-0').locator('xpath=following-sibling::button[1]').click()
    await page.getByTestId('gtfs-lier-proche').first().click()
    await expect(page.getByTestId('gtfs-fiche')).toContainText('PHPUnit e2e falaise carte')
    await expect(page.getByTestId('gtfs-fiche')).toContainText('(à créer)')
    // Rien n'est écrit avant l'enregistrement
    expect(mysql(`SELECT COUNT(*) FROM acces_falaise WHERE falaise_id = ${falaise}`)).toBe('0')

    await page.getByRole('button', { name: 'Ajouter et continuer à importer' }).click()
    await expect(page.getByTestId('gtfs-message')).toContainText('Ligne créée')
    await expect(page.getByTestId('gtfs-message')).toContainText('1 lien(s) à une falaise')
    expect(mysql(`SELECT COUNT(*) FROM acces_falaise WHERE falaise_id = ${falaise} AND type = 'pied'`)).toBe('1')
    const id = Number(mysql(`SELECT id FROM lignes_transport WHERE id > ${avant}`))
    lignesCreees.push(id)
    arretsCrees.push(...mysql(`SELECT id FROM arrets WHERE id > ${arretsAvant}`).split('\n').filter(Boolean).map(Number))

    // Suite de l'import sur le même GTFS : la ligne enregistrée est repérée (✓✓), la route suivante est ouverte
    await expect(page.getByTestId('gtfs-route')).toHaveValue('1')
    await expect(page.getByTestId('gtfs-route').locator('option').nth(1)).toContainText('✓✓')
    await expect(page.locator('dialog[open] h3')).toContainText('nouvelle ligne')
    await page.getByTestId('gtfs-route').selectOption({ index: 1 })
    await expect(page.locator('dialog[open] h3')).toContainText('modifier')
    await expect(page.getByTestId('gtfs-fiche')).toHaveCount(0)
    await page.getByRole('button', { name: 'Modifier la ligne' }).click()
    await page.waitForLoadState('load')
    // Le lien n'est pas dupliqué
    expect(mysql(`SELECT COUNT(*) FROM acces_falaise WHERE falaise_id = ${falaise}`)).toBe('1')
  } finally {
    mysql(`DELETE FROM acces_falaise WHERE falaise_id = ${falaise}`)
    mysql(`DELETE FROM falaises WHERE falaise_id = ${falaise}`)
  }
})

test('mêmes actions sur un arrêt en liste et sur la carte', async ({ page }) => {
  await page.goto(PAGE)
  const sel = (r: string) => `${r} [data-edit-arret], ${r} [data-move-arret], ${r} [data-link-start]`
  const n = await page.locator(sel('#tbody-arrets tr:first-child')).count()
  await page.locator('#tbody-arrets [data-show-arret]').first().click()
  await expect(page.locator('.maplibregl-popup')).toBeVisible()
  expect(await page.locator(sel('.maplibregl-popup')).count()).toBe(n)
})
