# Tests E2E - Velogrimpe

Tests end-to-end avec Playwright.

## Prérequis

- Le serveur PHP doit tourner sur `http://localhost:4000`
- Le conteneur Docker `velogrimpe` démarré, avec la base seedée (cf. CLAUDE.md)
- Les tests lisent les données réelles de la base locale (falaises, gares, villes) :
  une base vide les fait échouer

## Commandes

```bash
# Lancer tous les tests
bun run test

# Lancer avec interface visuelle (recommandé pour le debug)
bun run test:ui

# Lancer en mode headed (voir le navigateur)
bun run test:headed

# Lancer en mode debug (pas à pas)
bun run test:debug

# Voir le rapport HTML après les tests
bun run test:report

# Balayage anti-email seul (sans relancer d'abord toute la suite)
bun run test --project=no-email --no-deps
```

`no-email.spec.ts` parcourt tout le site (~3500 pages et endpoints, ~20 s) :
il tourne dans son propre projet Playwright, après les autres tests, pour ne
pas les ralentir. Seules les adresses de contact sont autorisées
(`contact@velogrimpe.fr`, `contact_mail` de `config.php`, contact du
rassemblement) ; la liste est en tête du fichier.

## Mail désactivé pendant la suite

Plusieurs parcours testés ici (`add_ligne.php`, `add_arret.php`,
`add_velo.php`…) notifient l'admin par mail via `lib/sendmail.php` (Mailgun).
`global-setup.ts` pose `public/tmp/e2e-disable-mail.flag` au début de la suite
et le retire à la fin (même si des tests échouent) ; tant qu'il existe,
`sendMail()` renvoie `true` sans rien envoyer. C'est le même mécanisme que
PHPUnit (`public/tmp/phpunit-disable-mail.flag`, cf. `tests/api/README.md`),
avec un marqueur par suite. Après un `kill -9`, un marqueur orphelin coupe les
mails en dev local : le supprimer à la main.

## Structure des tests

```
tests/e2e/
├── navigation.spec.ts    # Tests de navigation entre pages
├── carte.spec.ts         # Tests de la carte Leaflet
├── carte-arrets.spec.ts  # Arrêts multimodaux + traits piétons (Leaflet et MapLibre)
├── falaise.spec.ts       # Tests des pages falaise
├── tableau.spec.ts       # Tableau des falaises par ville (données + rendu Vue)
├── sortie.spec.ts        # Page sortie (ni jetons ni email de l'organisateur)
├── no-email.spec.ts      # Aucune adresse mail publiée hors adresses de contact
├── admin-token.spec.ts   # Le jeton admin ne s'affiche qu'à qui le fournit
├── ajout-falaise.spec.ts # Tests du formulaire d'ajout
├── ajout-bus-falaises.spec.ts # Falaises liées d'un arrêt de bus (liste + carte)
├── ajout-velo.spec.ts    # Formulaire d'ajout d'accès (arrêt de départ, modes vélo/pied)
├── ajout-ligne.spec.ts   # Formulaire admin de ligne BTT (import GTFS, tracé à la main, CRUD)
├── carte-groupes.spec.ts # Arrêts regroupés sous un parent (enfants, enveloppe, seuils de zoom)
├── voir-ligne.spec.ts    # Bouton « voir la ligne » (cartes globales + page falaise) ; série, ligne partagée
└── autocomplete.spec.ts  # Tests des champs autocomplete
```

## Écrire un nouveau test

```typescript
import { test, expect } from "@playwright/test";

test.describe("Ma fonctionnalité", () => {
  test("fait quelque chose", async ({ page }) => {
    await page.goto("/ma-page.php");
    await expect(page.locator("#element")).toBeVisible();
  });
});
```

## Patterns utiles

### Attendre qu'un composant Vue soit monté

```typescript
await page.waitForSelector("#vue-mount-point");
```

### Tester une carte Leaflet

```typescript
// Attendre que Leaflet soit chargé
await page.waitForSelector(".leaflet-container");

// Cliquer sur un marker
await page.locator(".leaflet-marker-icon").first().click();

// Vérifier un popup
await expect(page.locator(".leaflet-popup")).toBeVisible();
```

### Mocker la géolocalisation

```typescript
test("avec position mockée", async ({ context, page }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 45.76, longitude: 4.83 });
  await page.goto("/carte.php");
});
```

### Tester un formulaire

```typescript
await page.fill("#input-name", "valeur");
await page.selectOption("#select-id", "option-value");
await page.click('button[type="submit"]');
```

## Configuration

Voir `playwright.config.ts` à la racine du projet pour :

- Changer le baseURL
- Ajouter d'autres navigateurs (Firefox, Safari)
- Configurer les retries et le parallélisme

## Panneau admin « Arrêts et lignes »

`admin-arrets-lignes.spec.ts` : dialogs de modification (arrêt, ligne) et import GTFS. La page est derrière la Basic Auth de
`/admin` : `ADMIN_BASIC_AUTH=user:motdepasse` (ignoré sinon). Pour jouer les tests sans le mot de passe, copier la page hors de
`/admin/` (ex. `cp public_html/admin/arrets_lignes.php public_html/tmp_arrets_lignes.php`, à supprimer ensuite) et lancer avec
`ADMIN_PAGE=/tmp_arrets_lignes.php`.
