# Changelog

Tous les changements notables de ce projet sont documentés dans ce fichier.

Le format s'appuie sur [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/).

## 2026-12-18

### Changed

- **Admin « Arrêts et lignes »** : sans `gtfs_url`, « Modifier » ouvre quand même le formulaire, sur les champs, le tracé et les arrêts actuels de la ligne (édition des champs, liens aux falaises ; pas de bilan ni de « et continuer ») ; on peut charger un GTFS depuis ce formulaire.
- **Admin « Arrêts et lignes »** : « Modifier » d'une ligne ouvre le formulaire GTFS (le bouton « Import GTFS » séparé est supprimé) ; le GTFS de la ligne (`gtfs_url`) est chargé et analysé à l'ouverture, avec la route de la ligne présélectionnée (même référence, sinon même numéro). Le dialog de modification des infos de base est supprimé (`api/update_ligne.php` reste disponible).

## 2026-12-17

### Changed

- **Admin « Arrêts et lignes » : formulaire d'import GTFS enrichi** (`AdminLigneGtfsImport.vue`, « + » des lignes et « Import GTFS » d'une ligne). Plus d'étape de choix : dès le GTFS chargé, un écran complet affiche (avec un sélecteur de route qui ré-analyse à chaque changement, pour explorer le GTFS ; ✓ = ligne déjà enregistrée, ✓✓ = enregistrée pendant la session) les champs de la ligne importés mais éditables, une carte MapLibre (`LigneImportMap.vue`) avec le tracé, les arrêts et les falaises, le bilan des arrêts, et permet de **lier des falaises aux arrêts** (falaises proches ou clic sur la carte). Boutons « Ajouter / Modifier la ligne » et « … et continuer à importer » (enregistre puis ouvre la route suivante du même GTFS). Textes adaptés à la création (« Importé depuis le GTFS ») et bilan regroupé (« 81 créés (+ 71 absorbés) » (créés = orphelins + parents, absorbés = enfants créés − parents créés), compteurs à 0 masqués). La carte montre aussi, en fond, les lignes TER / TGV et les gares (PMTiles, nom des gares au survol). Le champ « Fichier GTFS (URL) » n'existe plus dans ce formulaire : le lien conservé sur la ligne est l'URL chargée à l'étape 1. Logique pure dans `frontend/src/utils/gtfs-ligne.ts`.
- `api/add_ligne.php` : nouveau paramètre `liens_falaises[]` (accès à pied créés dans la transaction, sur l'arrêt racine si regroupé) ; la réponse contient `liens_crees`. `admin/arrets_lignes.php` expose `falaise_ids` par arrêt. Tests : `AddLigneFalaisesTest`, `gtfs-ligne.test.ts`, e2e `admin-arrets-lignes.spec.ts`.
- **Tests e2e (Playwright) : plus aucun mail envoyé.** `tests/e2e/global-setup.ts` pose `public/tmp/e2e-disable-mail.flag` le temps de la suite ; `sendMail()` l'accepte en plus du marqueur PHPUnit. Avant, seul PHPUnit coupait l'envoi, et les parcours e2e (ex. création de ligne) notifiaient réellement l'admin.

## 2026-12-16

### Added

- **Open data** : nouvel export `itineraires-pied.geojson` (`/open-data/itineraires-pied.geojson`), les tracés (LineString) des accès à pied (`acces_falaise.type = 'pied'`) qui ont un fichier GPX, avec distance, dénivelés et arrêt de départ (`arret_depart`). Fichier distinct de `itineraires-velo.geojson`, inchangé. Ajouté aussi à `complet.geojson` (`vg_type` = `itineraire_pied`) et au bilan du cron (`itineraires_pied`). Fichier servi par `download.php` (slug `itineraires-pied`) et réécriture `.htaccess` ; lien dans `infos.php` et `public_html/README.md`.

## 2026-12-12

### Changed

- **Import GTFS par URL** (admin `arrets_lignes.php` et `ajout/ajout_ligne.php`) : on saisit l'URL du zip GTFS au lieu de le téléverser. Le formulaire recommande un **lien permanent** (pour transport.data.gouv.fr : `https://www.data.gouv.fr/api/1/datasets/r/<uuid>`) et conserve l'URL chargée dans `lignes_transport.gtfs_url` (préremplie à la réouverture), afin de permettre une mise à jour. Le zip est téléchargé directement par le navigateur (`fetchGtfsZip`, `frontend/src/utils/gtfs.ts`, 200 Mo max) : pas de proxy serveur, le serveur d'origine doit donc autoriser le CORS (ce que ne fait pas `transport.data.gouv.fr/resources/<id>/download`, qui redirige sans en-tête CORS). Un sélecteur « Réutiliser un GTFS » propose les URL déjà utilisées par des lignes, groupées par opérateur et URL (`Opérateur (n° lignes) - url`, `gtfsSources` dans `utils/gtfs.ts`).

## 2026-11-23

### Added

- **Admin accès falaises** : bouton corbeille par ligne (`/admin/acces.php`) pour supprimer définitivement un accès, après confirmation (qui prévient de la suppression du GPX) ; bouton de téléchargement du GPX ; bouton d'envoi d'un GPX de remplacement (ou d'ajout) via `api/replace_acces_gpx.php` (même validation que les formulaires, ancienne trace archivée dans `gpx-historique/`, journalisé) ; la trace GPX associée (`public/gpx/`) est supprimée aussi (`gpx-historique/` conservé). `api/delete_acces.php` (Bearer admin, `{ acces_id }`), journalisé dans `edit_logs` (`acces_falaise`, `delete`).
- **Lignes** : champ `gtfs_url` (lien vers le fichier GTFS de la ligne, `sql_migrations/5_lignes_gtfs_url.sql` à jouer en prod), saisissable dans `ajout/ajout_ligne.php` et l'admin ; validé http(s) par `api/add_ligne.php` et `api/update_ligne.php`. Non affiché publiquement.

## 2026-11-19

### Added

- Admin arrêts : suppression d'un arrêt parent possible, y compris avec des accès liés. Confirmation avec avertissement (enfants supprimés, accès falaise effacés définitivement) ; `api/delete_arret.php` accepte `cascade: true` (409 sinon), logique dans `arret_supprimer()` (`lib/arrets_parents_lib.php`).
- **Métro** : nouvelle modalité d'arrêt (`arrets.metro`, `sql_migrations/4_arrets_metro.sql` à jouer en prod), icône `metro` (pinhead.ink) dans le sprite, priorité d'icône ter > tgv > métro > tram > téléphérique > bus. Prise en charge dans les formulaires (ajout d'arrêt, import de ligne), l'admin arrêts/lignes, la carte et les API (`add_arret`, `update_arret`, `add_ligne`, `fetch_arrets?types=metro`). Import GTFS : `route_type` 1 et 400-499 → métro (tram : 0, 5, 900-999).
- Import GTFS (admin et `ajout_ligne.php`) : la nature de la ligne est affichée entre crochets devant son libellé dans le select (`[Métro] M1 — …`).
- Mail à `admin_mail` à la création d'une ligne (`api/add_ligne.php`, donc formulaire `ajout_ligne.php` et import GTFS du panneau d'admin) ; pas d'envoi pour une édition. Un échec d'envoi n'annule pas l'enregistrement.
- Journalisation `edit_logs` des actions d'admin jusque-là silencieuses : lignes (`add_ligne`, `update_ligne`, `delete_ligne`), arrêts (`delete_arret`, fusion / détachement / défusion — journalisés dans `lib/arrets_parents_lib.php`, donc aussi quand `add_ligne` regroupe des arrêts), exclusions de villes (`exclude_falaise`, `exclude_train`, `exclude_vgf`), suppression de sortie (admin et organisateur), `batch-geocode` (une entrée par falaise réellement modifiée), newsletters et pages (création, modification, suppression ; contenu résumé par empreinte), envois de newsletter, téléversements d'images et de fichiers (collection `fichiers`).
- `admin/edit_logs.php` : libellés des nouvelles collections.
- `tests/api/EditLogsAdminTest.php`, tests de journalisation et d'authentification de `add_ligne` dans `LigneTransportTest`.

### Changed

- `ajout_arret.php` : arrêts existants en simple point coloré (plus petit, halo réduit) à tout zoom ; falaises non liées en point vert, icône falaise seulement pour les liées ; propositions Overpass plus petites.
- Couleurs d'arrêt par type : tram orange, téléphérique violet (bus reste doré) ; sur `ajout_arret.php`, les arrêts existants sont tous en noir.
- `carte.php` : les popups MapLibre passent au-dessus des marqueurs de gares.
- Fusion manuelle d'arrêts (admin) : deux arrêts de modes différents peuvent être regroupés, le parent porte les deux modalités (OU). `merge_arrets.php` ne refuse plus les « modes sans famille commune » et `update_arret.php` ne vérifie plus la famille des frères. Le rapprochement automatique de l'import GTFS reste intra-mode.
- `api/add_ligne.php` et le formulaire `ajout_ligne.php` restent publics, sans jeton admin (ni `?admin=` ni Bearer) ; le bouton « Supprimer » du formulaire est retiré (suppression via l'admin). Les entrées `edit_logs` de `add_ligne` ont pour auteur « Contributeur ».
- Collection `edit_logs` `falaise` normalisée en `falaises` (`accept_falaise`, `backfill_altitudes`) ; migration `sql_migrations/3_edit_logs_falaises.sql` à rejouer en prod pour les anciens logs.
- `exclude_falaise`, `exclude_train`, `exclude_vgf` : réponses JSON (`{success: true}` / `{error}`) avec codes HTTP (401, 405, 400, 409, 500) au lieu de texte brut ; `admin/tableau_trains.php` adapté.

### Fixed

- `delete_comment.php` : l'e-mail de l'auteur était enregistré `0` dans `edit_logs` (type `i` dans `bind_param`) et les valeurs supprimées n'étaient pas conservées ; passe par `logChanges`.
- `logChanges()` : les gardes d'erreur testaient `$stmt` au lieu du retour de `bind_param` / `execute`, donc ne se déclenchaient jamais. Elle réutilise désormais la connexion de la requête (ou celle passée en `$db`) : le log fait partie de la transaction de l'appelant.

## 2026-11-19

### Added (admin)

- Tableau de bord : liens « Statistiques » et « Kanban », compteurs Contributeurs et Inscrits à la newsletter (Falaises hors topo et Arrêts actifs retirés), tableau des 50 derniers changements distincts de falaises / accès et top 50 des contributeurs (8 lignes visibles, défilement) (zone de prédilection, falaises, accès vélo) ; `contact@velogrimpe.fr` est exclu des derniers changements mais pas des contributeurs (`lib/admin_dashboard.php`).
- Liste des falaises : filtre « Fermeture » (fermées / ouvertes) et badge « Fermée ».
- Icône `mountain` dans le sprite.

### Changed (admin)

- Liste des accès : colonne et filtre « GPX : Avec / Sans GPX ».
- Liste des falaises : la colonne Cotations disparaît ; le bouton des détails prend l'icône montagne.

## 2026-11-18

### Added (admin)

- Volet latéral de navigation sur toutes les pages `/admin/` (Données, Communication, Autres outils) ; en mobile il est intégré au tiroir du site, dont la navigation est repliée sous « Navigation du site ».
- Listes de données : `admin/falaises.php` (filtres « à vérifier » / « hors topo » / « détails renseignés », bouton d'ajout et de modification des détails), `acces.php` (vélo et à pied, filtre « à vérifier »), `trains.php`, `villes.php` ; recherche, filtres à choix unique « Tous / option » synchronisés dans l'URL, liens vers la falaise liée, le formulaire d'ajout et de modification.
- `admin/actions.php` : les actions d'admin (affectation des zones, MàJ Cartotrain), sorties de l'ancien `/admin/`.
- `tests/api/AdminPagesTest.php` ; `ApiTestCase::httpGetAdmin()` (Basic Auth dev).

### Changed (admin)

- Admin arrêts et lignes : les filtres (types d'arrêt ; statut Tous / Liés / Non liés / Supprimés) passent en boutons à choix unique « Tous / option », comme les listes de données. Le défaut reste de masquer TER/TGV (option « Hors trains »).
- `/admin/` devient un tableau de bord de compteurs cliquables ; les boutons et sélecteurs de l'ancienne page sont remplacés par les listes.
- Barre d'outils (`.vg-toolbar`) et tooltips des boutons extraits d'`arrets_lignes` vers `css/admin-ui.css` et `js/admin-ui.js`, partagés avec les nouvelles listes.

## 2026-11-14

### Changed (admin arrêts / lignes, ajout de ligne)

- `ajout_ligne.php` : les boutons Tracé / Arrêts portent un libellé court (Tracer, Modifier, Effacer, Voir, Importer).
- Admin arrêts : « Défusionner » devient une icône (`unmerge`, nouveau symbole du sprite) dans la liste et la popup carte ; « Déplacer » utilise l'icône `map-pin`.
- Liste admin des arrêts : les enfants sont des lignes compactes sous celle du parent, affichées au clic sur la ligne du parent (la ligne du parent ne bouge pas) ; un enfant dont le parent est filtré reste listé seul.

### Changed (arrêts regroupés sur la carte)

- `carte.php` : les enfants, leurs noms et l'enveloppe n'apparaissent qu'à partir du zoom MapLibre 14 (13 auparavant) ; avant, seul le parent est montré et nommé. Chaque enfant porte son propre nom, avec la gestion des collisions de MapLibre. Admin : le parent est représenté plus gros, les enfants plus petits avec un halo très fin.

### Added

- **Carte** (`carte.php`) : option `?sync=true` qui synchronise la vue de la carte dans le hash de l'URL (`#zoom/lat/lng`, option `hash` de MapLibre) : la vue est relue au chargement et mise à jour à chaque déplacement. Sans l'option, comportement inchangé.
- **Admin** : bouton de suppression d'une ligne (`admin/arrets_lignes.php`). Un dialogue propose de supprimer la ligne seule, ou aussi ses arrêts sans falaise (`api/delete_ligne.php`, paramètre `supprimer_arrets` : suppression **définitive** des arrêts de la ligne sans accès falaise ni trajet train — ni eux ni leur parent — et sans autre ligne, avec leurs références GTFS et exclusions de villes ; un parent laissé sans enfant disparaît aussi).

## 2026-11-13

### Added (arrêts parents / enfants — `docs/plan-arrets-parents.md`)

- **Fusion non destructive** : `sql_migrations/2_arrets_parents.sql` ajoute `arrets.parent_id` et `arrets.position_manuelle`. Fusionner deux arrêts (`api/merge_arrets.php`) les regroupe sous un parent à la position du barycentre (ou rattache un arrêt à un parent existant, ou aplatit deux parents) au lieu d'en supprimer un. Seuls des arrêts de même mode (TER et TGV ensemble) peuvent être fusionnés ; accès aux falaises et trajets train passent au parent, lignes et références GTFS restent sur les enfants. Nouveaux endpoints `api/detach_arret.php` et `api/unmerge_arret.php` ; `api/move_arret.php` fixe la position à la main (`position_manuelle`) ou la rend automatique (`auto`).
- **Import GTFS** : chaque arrêt GTFS (quai, sens) devient un arrêt avec sa référence ; la politique de rapprochement (50 m, ou 100 m avec le même nom ; identité si l'arrêt n'a pas de référence, regroupement sinon ; stations GTFS et même nom à 200 m regroupés ; jamais deux arrêts consécutifs d'un trajet) est unifiée dans `gtfs-match.ts` pour « Importer », « Montrer » et la comparaison de mise à jour. La réimport met à jour la position d'un arrêt déjà suivi (jamais le nom, jamais une position manuelle).
- **Admin** (`admin/arrets_lignes.php`) : règles de fusion, détacher, défusionner, « Position auto », enveloppe des arrêts regroupés sur la carte. **Carte** (`carte.php`) : parent seul à bas zoom, enfants et enveloppe à fort zoom.

### Changed

- Les enfants sont invisibles des formulaires, de l'éditeur de falaise, des cibles d'accès et de trajets et de l'open data ; les lignes des enfants remontent sur le parent (carte, fiche falaise, tableau, open data, `fetch_lignes.php?arret_id=`). Un parent ne se lie pas directement à une ligne.
- `api/merge_arrets.php` ne supprime plus l'arrêt « source » : réponse `{ success, parent_id, acces_deplaces }`.
- `fetch_lignes.php` expose `parent_id` sur les arrêts d'une ligne. Le catalogue du formulaire de ligne n'inclut plus les arrêts supprimés ni les parents, et porte les références GTFS de chaque arrêt.

## 2026-11-09

### Changed (Lot 11 — migrations SQL réunies en une seule)

- Les sept migrations du développement (`1_arrets_multimodaux` à `7_drop_anciennes_tables_bus`) sont remplacées par **`sql_migrations/1_unification_arrets.sql`**, qui amène directement le schéma de production (`0_base_schema.sql`) au schéma actuel. Les tables intermédiaires (`acces_pieton_falaise`) ne sont jamais créées en production. Vérifié sur l'export de prod : schéma et données identiques à ceux obtenus en rejouant les sept migrations l'une après l'autre.
- `backfill_gares_geocode.php` se lance désormais **après** la migration (il géocode les arrêts sans code INSEE). CLAUDE.md et le README décrivent le re-seed suivi de la migration.

### Removed (Lot 9 — nettoyage des anciennes entités bus)

- **Plus aucune lecture ni écriture de `bus_lignes` / `bus_liaisons`** dans le code (les tables et leurs données restent en base, pas de `DROP`). Retirés : les arcs jaunes de liaison entre arrêts sur la fiche falaise (le tracé des lignes `lignes_transport` reste), les sections « Lignes » et « Liaisons » du formulaire d'arrêt et du dialogue « Ajouter cet arrêt » de l'éditeur (`AjoutBus.vue`), `api/delete_bus_liaison.php`, et les champs `lignes` / `liaisons` de `add_arret.php`, `fetch_arrets.php` et `fetch_arret.php`.
- **Open data** : les anciennes `lignes` / `liaisons` (tables `bus_*`) disparaissent de `arrets.geojson` et des `arrets_bus` des falaises. `lignes` y est désormais alimentée par `lignes_transport` (id, nom, numéro, opérateur, horaires, couleur, sans géométrie). Nouvel export `lignes.geojson` (tracés + `arret_ids`), repris dans `complet.geojson` (`vg_type` = `ligne`).

### Changed (Lot 9 — migration des lecteurs de `gares` vers `arrets`)

- `falaise.php`, `ajout_sortie.php`, `edit_sortie.php`, `admin/tableau_trains.php`, `admin/oblyk.php`, l'export open data et `backfill_gares_geocode.php` (qui renseigne désormais `code_insee` / `commune` / `cp` des arrêts) lisent `arrets` (`ter = 1 OR tgv = 1`, non supprimés) : plus aucun code ne lit la table `gares`. Mêmes 2965 gares, mêmes identifiants (`gare_id` = `arrets.id`).
- **Open data** : la propriété `gare.departement` des itinéraires vélo (`falaises.geojson`, `itineraires-velo.geojson`) disparaît (le nom du département n'existe que dans l'ancienne table `gares`). `code_uic` vient désormais de la référence externe SNCF de l'arrêt, `commune` de `arrets.commune`.

### Added (tableau)

- Une falaise qui a un accès sans vélo (arrêt de bus, tram…) mais aucun train depuis la ville affichée vers cet arrêt reçoit une ligne « Également accessible sans vélo via les TC, plus de détails sur la fiche falaise » (desktop et mobile). Jusqu'ici elle était marquée « accessible à pied » sans rien montrer (ex. Dentelles de Montmirail, La Goulandière, Buoux depuis Lyon).

### Removed (migration 7)

- Étape 4 de la migration unique (`sql_migrations/1_unification_arrets.sql`) : suppression de `bus_liaisons`, `bus_arrets_falaise`, `bus_lignes`, `bus_arrets`, `acces_pieton_falaise` et `gares`. Irréversible, à jouer après sauvegarde ; contenu des lignes et liaisons de la base de dev archivé dans `docs/archive-bus-lignes-liaisons.md`.

## 2026-11-08

### Changed

- **Fusion des tables `velo` et `acces_pieton_falaise` en `acces_falaise`** (Lot 8quater, étape 3 de `sql_migrations/1_unification_arrets.sql`) : une ligne par accès arrêt → falaise, avec un `type` (`velo` ou `pied`), `km` / `dplus` / `dmoins` facultatifs y compris à pied, et le contributeur séparé en `contrib` / `contrib_mail`. Les `velo_id` sont conservés (`acces_id`, ils composent le nom des fichiers GPX). Les six itinéraires « à pied uniquement » redeviennent des accès `pied` publics. Clés étrangères vers `arrets` et `falaises` sans cascade.
- « Faisable à pied » n'est plus une case à cocher ni une colonne : un accès `pied`, ou de 5 km ou moins, l'est d'office. Sur les données de dev, 22 itinéraires deviennent « à pied possible » et 1 ne l'est plus.
- `api/add_velo.php` accepte `type` (`velo` | `pied`) en plus de `mode`. Une variante déjà présente entre le même arrêt et la même falaise est refusée.
- `api/add_arret.php` met à jour les falaises liées par différence au lieu de tout supprimer puis recréer : un accès à pied garde sa description, ses km et son dénivelé.

### Added

- **Un accès à pied peut porter une description, une distance, des dénivelés (D+ / D-) et une trace GPX**, comme un itinéraire vélo (même nommage `{acces_id}_{arrêt}_{falaise}_.gpx`).
  - Formulaire d'ajout d'accès, mode « à pied » : champs facultatifs, GPX facultatif et carte de vérification. `?mode=pied&arret_id=&falaise_id=` ouvre le formulaire sur un accès précis ; si l'accès existe déjà, seuls les champs encore vides sont complétés, jamais d'écrasement.
  - Autres points de création, mêmes détails : formulaire de falaise (par arrêt lié : description, km, D+, D-, GPX), formulaire d'arrêt (par falaise liée, sans GPX : JSON), clic « Lier cet arrêt » de l'éditeur de la fiche falaise (JSON, ou multipart avec GPX) ; `api/add_falaise.php`, `api/add_arret.php` (`falaises_acces`), `api/link_arret_falaise.php` les acceptent.
  - Fiche falaise : bloc de l'accès à pied en deux parties (« De l'arrêt à la falaise » : distance, dénivelés, description, trace ; « Arrêt » : lignes) et trace dessinée sur la carte. Cartes globales : la trace est dessinée quand l'accès en a une. Tableau : distance et dénivelés sous la mention d'accès à pied.

### Added (accès : formulaires et fiche falaise)

- **Formulaire d'ajout de falaise** : nouvelle section « Accès à la falaise » qui réunit, dans cet ordre, « Ajouter un accès à vélo » (nouveau : mini-formulaire arrêt de départ, distance, D+, D-, trace GPS obligatoires, variante et description facultatives, créé avec la falaise, `acces_velo[...]` dans `api/add_falaise.php`), « Cette falaise est accessible sans vélo » (ex « accessible à pied depuis un arrêt de transport en commun ») et le champ « Accès en bus ». Création uniquement : en modification, seul « Accès en bus » reste.
- **Formulaire d'édition d'un accès** (`ajout/edit_velo.php`, `api/edit_velo.php`) : il modifie aussi les accès sans vélo (liste des accès mixte vélo / sans vélo ; indicateurs facultatifs, pas d'Openrunner, GPX ajoutable ; mêmes règles admin / suggestion que pour un itinéraire validé). `api/fetch_velos.php` accepte `types=velo|pied|all` et expose `type` et les types de l'arrêt.
- Fiche falaise et cartes globales : l'infobulle d'une trace d'accès à pied affiche la **durée de marche** (norme DIN 33466 : 4 km/h, +300 m/h, −500 m/h) quand km, D+ et D- sont renseignés, sinon la distance, avec une petite icône de pas.
- Fiche falaise : bouton « Ajouter un accès en bus / à pied » dans le menu d'édition.

### Added (variantes, GPX partout, détails depuis l'éditeur)

- **Variante pour un accès sans vélo** : comme pour un itinéraire à vélo, un même arrêt peut avoir plusieurs accès sans vélo vers une falaise (un par variante, nom du GPX compris). Le champ « Nom de la variante » du formulaire d'ajout d'accès est commun aux deux modes et placé sous la ligne arrêt / falaise : l'avertissement « existe déjà » tient compte de la variante saisie et disparaît dès qu'elle diffère (`api/verify_velo_dup.php?variante=`).
- **Trace GPX dans le formulaire d'arrêt** (`api/add_arret.php`) : envoi en multipart (`payload` JSON + `acces_gpx_<falaise_id>`) quand une trace est jointe, JSON sinon. Tous les formulaires d'accès partagent les mêmes contrôles de GPX (`velo_lire_gpx_upload` : taille, XML, racine `<gpx>`, marqueurs retirés), toujours avant toute écriture ; les endpoints JSON répondent 400 avec le message.
- **Éditeur de la fiche falaise** : « Lier cet arrêt à la falaise » déplie d'abord le détail de l'accès (description, distance, dénivelés, trace GPS) et le bouton devient « Envoyer » ; le dialogue « Ajouter cet arrêt » (import OSM) propose les mêmes champs, avec la trace GPX.
- **Formulaire de falaise** : la carte est commune à l'accès à vélo et à l'accès sans vélo (départ de l'accès à vélo, aperçu de sa trace GPX, arrêts sans vélo) ; « Infos supplémentaires » remonte entre « Exposition » et « Marche d'approche ».

- **Éditeur de la fiche falaise, popup d'un arrêt** (refonte) : il liste les accès déjà décrits (vélo / sans vélo, variante, chiffres, « à valider ») et propose TOUJOURS d'en ajouter un autre, via deux mini-formulaires repliables : « + Ajouter un accès sans vélo » et « + Ajouter un accès à vélo » (nom de variante, description, km, D+, D-, trace GPX ; à vélo, km, D+, D- et GPX obligatoires, publié « à valider »). Un seul formulaire ouvert à la fois. Le bouton « Délier » est remplacé par une corbeille à côté de chaque accès sans vélo (jamais à côté d'un itinéraire à vélo), avec confirmation : `action=unlink` accepte `acces_id` pour ne supprimer que cet accès (404 s'il n'est pas un accès sans vélo de ce couple). `api/link_arret_falaise.php` accepte `type=velo|pied` et `variante` (clé présente, même vide : cette variante exactement ; 409 si l'itinéraire à vélo existe déjà) ; `api/fetch_arrets.php` et `api/fetch_arret.php` exposent les accès existants (`acces`, sans contributeur).
- **Éditeur de détails d'une falaise** : la carte affiche aussi la trace GPX des accès sans vélo, **en pointillé** (les itinéraires à vélo restent en trait plein).
- **Nom de variante dans tous les mini-formulaires d'accès** : formulaire de falaise (par arrêt lié), formulaire d'arrêt (par falaise liée, qui indique maintenant les accès déjà décrits de l'arrêt édité), dialogue « Ajouter cet arrêt ». Sans variante, l'accès sans vélo existant du couple est complété ; avec un nom, un accès supplémentaire est créé.

### Fixed

- Éditeur de la fiche falaise : un lien « Détailler l'accès à pied » s'affichait comme un rectangle vide dans le popup d'un arrêt déjà relié (remplacé par la refonte ci-dessus).
- Lier un arrêt déjà relié à la falaise par un accès sans vélo migré (variante nommée, ex. Hostiaz) créait un second accès sans variante : la liaison complète désormais l'accès existant.
- Éditeur de falaise : le rafraîchissement des arrêts détruisait le popup ouvert (et la saisie en cours) après le recadrage automatique de la carte.

### Changed (formulaire d'ajout d'accès)

- L'avertissement « existe déjà » ne concerne plus que le type d'accès choisi (un accès à vélo n'empêche pas d'ajouter un accès sans vélo), son texte suit le mode, et il est aussi calculé quand l'arrêt et la falaise sont préremplis. `api/verify_velo_dup.php` prend `type`.
- La carte de vérification dessine l'arrêt avec l'icône de son type (bus, tram… au lieu de l'icône de gare).

### Changed (cartes et fiche falaise)

- Une falaise est « du topo » dès qu'un accès, vélo ou à pied, est décrit : cartes globales (MapLibre et Leaflet) et avertissement « Falaise non reliée au réseau » de la fiche falaise, qui n'apparaît plus que sans aucun accès. Bouton : « Proposer un accès vélo / à pied ».
- Icône des falaises hors topo à 70 % d'opacité.
- Carte Leaflet : le trait droit arrêt → falaise des accès à pied est retiré (déjà le cas sur MapLibre).

### Removed

- Case « Itinéraire conçu pour le vélo, mais faisable à pied ? » du formulaire d'ajout d'accès.

### Changed (open data)

- `itineraires-velo.geojson` et le bilan de `export_open_data.php` : la clé `velo_id` devient `acces_id` (même valeur). Changement visible pour d'éventuels consommateurs externes.

### Fixed

- `admin/index.php` : tri des itinéraires à valider par une colonne `g.gare_nom` qui n'existait plus.
- Tests de `falaise.php` (`FalaisePageDataTest`, `AddVeloTest`) en échec depuis la réduction des champs de `$itineraires` : réécrits sur des sources qui existent.

## 2026-10-12

### Security

- `ajout/confirmation_falaise.php` et `ajout/confirmation_bus.php` publiaient le vrai `admin_token` à n'importe quel visiteur : le paramètre `admin` y était lu comme un entier (`?admin=1`) et la page réécrit alors le jeton dans ses liens de mode admin. Ces deux pages, comme `ajout/edit_details_falaise.php`, comparent désormais `admin` au jeton par `hash_equals`, et les liens du parcours (`api/add_falaise.php`, `edit_details_falaise.php`, `frontend/src/apps/ajout-bus.ts`) transmettent le jeton au lieu de `1`, comme le faisaient déjà les parcours vélo et train. **Le jeton de production a pu être relevé : il faut le faire tourner.** Tests : `tests/e2e/admin-token.spec.ts`.
- `sortie.php` envoyait la ligne complète de la sortie à l'app Vue (`data-sortie`), dont l'email de l'organisateur et les jetons `edit_token` / `delete_token` : n'importe qui pouvait modifier ou supprimer n'importe quelle sortie. La requête suit maintenant le type `Sortie` (`frontend/src/types/sortie.ts`). Tests : `tests/e2e/sortie.spec.ts`.
- Emails des contributeurs (`falaise_contrib`, `velo_contrib`, format `'Nom','email'`) publiés par des `SELECT *` envoyés tels quels au navigateur : `falaise.php` (fiche et itinéraires), `tableau.php`, `carte.php`, `carte_maplibre.php` et `api/fetch_falaise.php`. Chaque requête liste désormais ses colonnes, limitées à celles que lisent la page, ses scripts et ses apps Vue. Au passage, `tableau.php` pèse 50 à 64 % de moins.
- Le parcours d'ajout de falaise ne transporte plus le nom et l'email du contributeur dans l'URL (`confirmation_falaise.php` → `edit_details_falaise.php`), où ils finissaient dans les logs d'accès et l'historique : l'éditeur de détails les relit dans le `localStorage` (`contrib-storage.js`), déjà renseigné par le formulaire. Idem pour `confirmation_bus.php`.

### Added

- `tests/e2e/no-email.spec.ts` : aucune adresse mail publiée hors adresses de contact, vérifié sur tout le site (sitemap + crawl des liens, ~3 450 pages), les endpoints JSON publics de chaque falaise et les exports open-data. Il tourne dans un projet Playwright dédié (`no-email`), après les autres tests, qu'il ralentissait au point de leur faire dépasser leurs délais.
- `sql/contrib_1_ajout_colonnes.sql` et `sql/contrib_2_migration_donnees.sql` : colonnes `contrib` / `contrib_mail` sur `falaises`, `velo` et `train`, et découpe des anciennes chaînes `*_contrib`. Le code ne les utilise pas encore.
- Tests : `tests/e2e/tableau.spec.ts` (données et rendu Vue), préremplissage du formulaire d'édition de falaise (`ajout-falaise.spec.ts`), carte de la fiche falaise (`falaise.spec.ts`).

### Fixed

- `tableau.php` : l'indication « Aussi accessible à pied » disparaissait quand une variante plus rapide remplaçait une variante accessible à pied (même gare d'arrivée).
- `carte.php`, `carte_maplibre.php` : aucun marqueur après le passage à des colonnes explicites, faute de `falaise_id` / `gare_id`, qui relient itinéraires, falaises et gares.

## 2026-09-17

### Added

- Éditeur riche des articles et des newsletters : le bouton image propose désormais « Téléverser une image… » (sélecteur de fichier, même traitement serveur que le copier-coller) à côté de l'insertion par URL, jusque-là seule possibilité.
- Éditeur riche : nouveau bouton « pièce jointe » (trombone) qui téléverse un fichier (PDF, tableur, archive…) et insère un lien vers lui — sur la sélection courante si elle n'est pas vide, sinon un lien libellé par le nom d'origine du fichier. Routes `api/private/pages/upload-file.php` et `api/private/newsletter/upload-file.php`, fichiers stockés dans `fichiers_pages/<slug>/` et `fichiers_news/<slug>/`. Contrairement aux images, le fichier n'est pas réencodé : `lib/admin_file_upload.php` s'appuie donc sur une allowlist d'extensions (sans `svg` ni `html`), un refus des contenus reconnus comme HTML/SVG, un nom de fichier entièrement reconstruit (les doubles extensions du type `rapport.php.pdf` ne survivent pas) et un plafond de 20 Mo. Tests : `tests/uploads.http`.
- Formulaire d'arrêt de bus (`ajout/ajout_bus.php`) : les falaises liées à l'arrêt s'affichent maintenant en liste sous la carte, chacune avec un « × » pour la délier, et un bouton « + Lier une falaise » ouvre un autocomplete de recherche ; un ajout par ce biais recadre la carte sur l'arrêt et l'ensemble des falaises liées (zoom maximum 16). Lier une falaise ne suppose donc plus de retrouver son marqueur sur la carte (ni qu'elle en ait un). Les deux voies restent synchronisées : le script carte de la page reste seul détenteur de l'état (champ caché `#arret_falaise_ids`, ce qui part au POST) et prévient le composant Vue `FalaisesLiees.vue` par l'événement `velogrimpe:bus-falaises-changed` ; côté API, rien ne change. Tests : `tests/e2e/ajout-bus-falaises.spec.ts`.

### Changed

- Suppression de l'entrée Vite `carte-search` et de `frontend/src/apps/carte-search.ts`, morts depuis que la recherche de falaise/gare a rejoint le contrôle de filtres de la carte : aucune page ne rendait plus le point de montage `#vue-search` ni ne chargeait `dist/carte-search.js`. Le composant `SearchAutocomplete.vue`, lui, reste utilisé (monté par `CarteMapFilters.vue`).

- `lib/admin_image_upload.php` et `lib/admin_file_upload.php` partagent `lib/admin_upload.php` (jeton admin, méthode, nettoyage du slug). Les codes et messages d'erreur de l'upload d'image sont inchangés, à une exception près : un échec de téléversement autre que « pas de fichier » (typiquement le dépassement de `upload_max_filesize`) renvoie maintenant un message dédié au lieu de « No image uploaded », qui envoyait chercher au mauvais endroit.

### Fixed

- Tests e2e : la suite repasse au vert (15 tests en échec). Trois causes, toutes côté tests : le sprite d'icônes inliné par le footer rend `#map` ambigu (un `<symbol id="map">` s'ajoute au conteneur de carte) ; les champs autocomplete protégés de l'autofill sont `readonly` tant qu'ils n'ont pas le focus, donc un `fill()` direct échoue ; et la recherche de la carte n'est plus un bloc `#vue-search` autonome mais vit dans le contrôle de filtres, repliée derrière un bouton. Au passage, des tests qui passaient sans rien vérifier (exposition, filtre insensible aux accents, caractères spéciaux, sélecteur de ville) assertent maintenant un comportement réel.
- Fiche falaise : le lien « Trace GPS » d'un itinéraire ne s'affichait jamais, sur aucune falaise. L'existence du fichier était testée par `file_exists()` sur l'URL `/public/gpx/…`, donc sur un chemin absolu système qui n'existe pas. Le nom vient maintenant de `velo_gpx_rel()` et l'existence de `vg_data_exists()`.
- `api/private/crons/export_open_data.php` : la réponse liste les itinéraires écartés de `itineraires-velo.geojson` (`itineraires_velo_sans_gpx_details` : `velo_id`, falaise, GPX attendu, raison) au lieu du seul compteur, qui obligeait à re-croiser les exports à la main. Le nom du GPX y est aussi reconstruit par `velo_gpx_rel()`, plus par concaténation locale.

## 2026-09-08

### Added

- Commandes de mise en place de la base de dev, documentées dans `CLAUDE.md` et le `README.md` : création de la base et de son utilisateur (`db_init.sql`), puis re-seed depuis un export de la prod (`db_backup.sql`) et vérification. La base du conteneur étant éphémère, ces deux commandes la remontent de zéro.

### Changed

- `db_init.sql` ne crée plus que la base principale et son utilisateur. La base `sncf` et l'utilisateur `u829510062_sncf` en ont été retirés : aucun code PHP ne les référence plus (cf. D011).
- Commande `docker run` documentée (`CLAUDE.md`, `README.md`) mise à jour pour la v2 : sources des binds relatives à la racine du repo (le préfixe `velo-grimpe/` n'existe plus), ajout du montage du dossier de données `public/` — **en lecture/écriture**, puisqu'il reçoit les images de falaises et GPX téléversés — et du montage du `.htpasswd.dev`, qui remplace le `docker cp` manuel.
- `README.md` : `config.php` d'exemple aligné sur `config.sample.php` (clés `sncf_db_*` retirées, `base_url` ajoutée), et création du dossier `public/` ajoutée aux pré-requis.

### Fixed

- Commande `docker run` du `README.md` : le nom de l'image (`tomsik68/xampp:8`) manquait en fin de commande, qui était donc incopiable telle quelle.
- Sélecteur admin d'arrêt existant sur `/ajout/ajout_bus.php` : le lien de navigation utilisait une variable `$token` inexistante, donc le rechargement perdait le mode admin. Il pointe désormais vers `$config['admin_token']`, reflète l'arrêt courant (`selected`) et affiche le nombre d'arrêts en base.

## 2026-08-30

### Fixed

- Erreur en production à la lecture des fichiers PMTiles (`bdd/trains/*.pmtiles`) : « Server returned no content-length header… Check that your storage backend supports HTTP Byte Serving ». Sans MIME connu, Apache servait les `.pmtiles` en `text/plain`, la compression gzip (règle DEFLATE + CDN Hostinger) s'appliquait et supprimait le `Content-Length` tout en ignorant les requêtes `Range`. Le `.htaccess` force désormais `application/octet-stream` et désactive la compression (`no-gzip`) pour `*.pmtiles`, avec un cache d'un jour.

## 2026-08-28

### Added

- Utilitaire toast vanilla `public_html/js/components/utils/toast.js` (`showToast(message, type, duration)`, classes Daisy UI identiques au `ToastContainer.vue`) pour les pages non montées en Vue.

### Changed

- Import Overpass des arrêts de bus (éditeur de falaise et `ajout/ajout_bus.php`) : en cas d'échec, une notification toast d'erreur remplace l'`alert()`. `overpassFetch()` lève désormais une `OverpassError` portant le statut HTTP ; `overpassErrorMessage()` donne un message dédié pour le 429 (« Service Overpass surchargé, ré-essayez dans 1 minute. ») et le 504 (timeout).
- Éditeur de falaise et `ajout/ajout_bus.php` : le bouton d'import Overpass est désactivé et affiche un spinner pendant l'appel Overpass (évite les doubles requêtes).

## 2026-08-26

### Added

- Dev local : procédure d'accès à `/admin/` sans toucher au `.htaccess` (fichier `.htpasswd.dev` versionné, monté ou copié au chemin absolu attendu dans le conteneur), documentée dans `public_html/README.md`.
- **Page d'édition d'un itinéraire vélo** (`ajout/edit_velo.php`) : sélection en cascade Falaise (autocomplete) → Gare de départ (select) → Variante (select), chaque sélecteur ne se dégrisant qu'une fois le précédent renseigné, avec options déduites des itinéraires réellement en base (gares desservant la falaise, variantes du couple gare + falaise) et sélection automatique quand une seule option existe. Presets par l'URL (`?falaise_id=&gare_id=&velo_id=`) vérifiés contre la base — un preset incohérent est ignoré au niveau où il devient faux — et URL synchronisée avec la sélection courante. Une fois la variante choisie : champs longueur / D+ / D- pré-remplis, bouton de téléchargement du GPX existant, upload optionnel d'une nouvelle trace, et carte de vérification (gare, falaise, trace existante en bleu pointillé, nouvelle trace en vert).
- `api/edit_velo.php` (POST multipart) : met à jour `velo_km`, `velo_dplus`, `velo_dmoins` et `date_modification`, remplace le fichier GPX si fourni (mêmes contrôles qu'à l'ajout : plafond 10 Mo, `LIBXML_NONET`, racine `<gpx>`, retrait des `<wpt>`, validation des slugs du nom de fichier — validé **avant** l'UPDATE, un GPX invalide ne modifie rien), journalise en `edit_logs` (type `update`, anciennes/nouvelles valeurs), notifie par mail hors admin et redirige vers `confirmation_velo.php?type=update`. Formulaire de contribution public, comme l'ajout (D005). Les champs qui composent le nom du fichier GPX ne sont pas éditables (D008).
- `api/fetch_velos.php?falaise_id=` (GET, JSON) : itinéraires d'une falaise avec leur gare et l'URL du GPX s'il existe sur le disque.
- **Workflow de validation des itinéraires vélo** (D010) : `api/edit_velo.php` distingue trois cas. Admin (token dans l'URL depuis le panneau d'admin) : tout est appliqué (km, D+, D-, description, lien Openrunner, GPX) et l'itinéraire passe en `velo_public = 1` ; le mail de notification part vers `admin_mail` (vers `contact_mail` hors admin, comme pour les falaises et les bus — `add_velo.php` aligné sur ce schéma, il n'envoyait rien en mode admin). Contributeur sur un itinéraire non validé : modifications appliquées, mail aux admins avec **lien de validation** et lien d'édition admin. Contributeur sur un itinéraire **validé** : rien n'est écrit — la description proposée et le GPX (ré-sérialisé depuis le DOM nettoyé, jamais le fichier reçu) sont envoyés aux admins en pièce jointe, une ligne `edit_logs` de type `suggestion` est tracée, les champs km / D+ / D- sont désactivés côté formulaire et ignorés côté API, et la page de confirmation (`type=suggestion`) explique que la modification n'est pas immédiate.
- `api/private/accept_velo.php?admin=&velo_id=` : validation d'un itinéraire (`velo_public = 1`), même principe qu'`accept_falaise.php`, 401 / 403 / 404 (D006). Le mail d'ajout (`add_velo.php`) porte désormais aussi ce lien.
- Page d'édition : champ **description** (tout le monde), champ **Openrunner** (admin uniquement, ignoré côté API sinon), section admin « ⚠️ Itinéraires à valider » en haut de page (select des `velo_public = 2`, ouvre l'itinéraire pré-sélectionné), mention « — à valider » dans la liste des variantes.
- Archivage de l'ancienne trace dans `bdd/gpx-historique/` (`velo_archiver_gpx()`) avant tout remplacement de GPX, comme `bdd/barres-historique/` pour les GeoJSON.
- Panneau d'admin : bouton « 🚲 Itinéraire vélo à vérifier / modifier » (avec le nombre en attente) vers `edit_velo.php?admin=`.
- `confirmation_velo.php` : messages pour `type=update` et `type=suggestion`, bouton « Modifier à nouveau cet itinéraire ».
- Tests : `tests/edit_velo.http` (trois modes), `tests/accept_velo.http`, `tests/fetch_velos.http`. Icône `download` ajoutée au sprite.
- Mails en dev : `sendMail()` préfixe le sujet par `[DEV]` quand `base_url` pointe sur `localhost` (même convention de détection que `newsletter_renderer.php` et `fetch_mail_template.php`), pour distinguer les envois de test en boîte de réception.

### Fixed

- Page d'édition : la carte était créée dans une section masquée, d'où des tuiles partiellement chargées et une trace GPX mal cadrée à l'affichage (Leaflet mesurait un conteneur de taille nulle). `velo-form-map.js` observe désormais la taille du conteneur (`ResizeObserver`) et appelle `invalidateSize()` + recadrage dès qu'il devient visible.

### Security

- `.htaccess` : `X-Content-Type-Options: nosniff` ajouté sur les `.gpx` (en plus du `Content-Disposition: attachment` déjà en place). Les GPX étant des XML fournis par les contributeurs et servis sur l'origine du site, cela empêche un navigateur de les rendre comme document (XSS stocké via `xml-stylesheet` / XHTML embarqué). Sans effet sur les `fetch()` de la carte.

### Changed

- **Factorisation ajout / édition** (D009) : `lib/velo_lib.php` porte la lecture des indicateurs, la vérification des champs obligatoires, la validation des slugs, le chargement / nettoyage du GPX téléversé et la construction du chemin GPX ; `api/add_velo.php` l'utilise (comportement inchangé). La carte de vérification inline de `ajout_velo.php` devient le module partagé `js/components/map/velo-form-map.js` (événements `velogrimpe:velo-form:gare|falaise|gpx-url`, anciennement `velogrimpe:ajout-velo:*`), et les types/helpers des deux apps Vue sont regroupés dans `frontend/src/utils/velo-form.ts`.

## 2026-08-25

### Fixed

- **Carte MapLibre** (`carte_maplibre.php`) : les popups des falaises hors topo ne se fermaient pas automatiquement. MapLibre n'a pas d'équivalent à l'`autoClose` de Leaflet, et le `closeOnClick` interne (branché sur l'event `click` de la carte) était court-circuité par le `stopPropagation()` des handlers de clic sur les markers — les popups s'empilaient donc à chaque clic. Ajout d'un `openPopup()`/`closePopup()` centralisé qui ne garde qu'un popup ouvert à la fois (falaises hors topo, gares hors topo PMTiles, résultats de recherche), avec toggle sur re-clic du même marker comme `bindPopup`, et fermeture depuis `teardown()`.
- **Carte MapLibre** : style des popups aligné sur celui de Leaflet (`carte.php`) — coins arrondis à 12px sur les quatre angles, padding `13px 24px 13px 20px`, ombre portée, bouton de fermeture en 24×24, `maxWidth` à 300px. `focusAfterOpen` désactivé sur les popups hors topo : MapLibre focusait le bouton « Renseigner la falaise » et faisait apparaître un focus ring daisyUI absent de la version Leaflet.

## 2026-07-29

### Security

- **Correction de la faille ayant permis la compromission du serveur** (webshell déposé dans `bdd/images_falaises/` puis remplacement de trois pages par du spam SEO — rapport complet : `docs/incident-2026-07-29-compromission.md`). `uploadImage()` dans `api/add_falaise.php` construisait le nom du fichier de destination avec l'extension lue dans le nom envoyé par le client, sur un endpoint POST non authentifié écrivant dans un dossier servi par le serveur web : un fichier nommé `shell.php` était déposé tel quel, puis exécuté par simple appel HTTP.
  - L'extension est désormais **déduite du type réel de l'image** via `getimagesize()` (JPEG, PNG ou WebP uniquement) ; le nom envoyé par le client n'intervient plus. Ajout d'un contrôle `is_uploaded_file()` et d'un plafond de 10 Mo.
  - `falaise_nomformate`, qui compose l'autre moitié du nom de fichier, est validé contre `^[a-z0-9-]{1,255}$` — la forme produite par `formatNomFalaise()` côté formulaire. C'est une validation et non un reformatage, car `falaise.php` reconstruit le chemin des images depuis la valeur stockée en base : les deux doivent rester identiques. Sans effet sur les données existantes (les 278 valeurs en base respectent déjà ce motif).
- Nouveau `public_html/bdd/.htaccess` : refus de servir toute extension exécutable dans les dossiers de données (`images_falaises/`, `gpx/`, `barres/`…), `php_flag engine off` en renfort (encadré par `<IfModule>` pour ne pas provoquer d'erreur 500 en PHP-FPM), et `Options -Indexes`. Seconde barrière indépendante de la validation d'upload.
- **Durcissement du formulaire d'ajout d'itinéraire vélo** (`api/add_velo.php`), qui présentait le même défaut de conception : le nom du fichier GPX écrit sur disque était composé de `velo_depart`, `velo_arrivee` et `velo_varianteformate`, des `$_POST` bruts sans même un `trim()`, permettant une traversée de répertoire. L'extension `.gpx` étant codée en dur, il n'y avait pas d'exécution de code possible, mais l'écrasement de traces existantes l'était.
  - Les trois champs sont validés contre `^[a-z0-9-]{0,255}$`. Sans effet sur les données existantes (les 337 itinéraires en base et les 464 fichiers GPX respectent déjà ce motif). L'authentification n'a **pas** été ajoutée : c'est un formulaire de contribution public.
  - Plafond de 10 Mo sur le fichier téléversé (plus grosse trace actuelle : 553 Ko), `loadXML()` avec `LIBXML_NONET` et contrôle de sa valeur de retour — un XML malformé produisait un warning PHP au lieu d'un message clair. Garde sur `insert_id` avant écriture du fichier.
- `api/private/falaises.php` exige désormais `Authorization: Bearer <admin_token>` : **401** sans en-tête (avec `WWW-Authenticate`), **403** sur token invalide, comparaison par `hash_equals()`. L'endpoint répondait jusqu'ici 200 à toute requête anonyme, alors que son commentaire d'en-tête annonçait un contrôle du token. Le préflight `OPTIONS` reste ouvert pour ne pas casser le CORS.
- Cas de régression ajoutés dans `tests/add_falaise.http` et `tests/add_velo.http` : dépôt d'un `.php` déguisé en image, slugs avec traversée de répertoire ou accents, XML malformé, et vérifications d'après-déploiement (shell non exécutable, images et GPX toujours servis). L'ensemble a été vérifié de bout en bout dans le conteneur de développement, contribution légitime incluse.

- Les fichiers de test `.http` ne contiennent plus de valeurs de tokens : elles sont référencées via un fichier d'environnement non versionné.

## 2026-07-13

### Added

- Mise à niveau de la carte MapLibre (`carte_maplibre.php`) sur les évolutions déjà en place sur la carte Leaflet (`carte.php`), en vue de son passage en production :
  - **Filtre par altitude** (#114) : lecture des bornes `filters.altitude.min/max` émises par le composant Vue partagé, helper `altitudeMatches()` (altitude inconnue exclue dès qu'une borne est définie) et prise en compte dans `applyVueFilters`. Le champ `falaise_altitude` est désormais sélectionné en base et sérialisé vers le JS ; le tri et l'affichage de l'altitude (bundles Vue partagés) fonctionnent donc à l'identique.
  - **Données structurées JSON-LD** (`vg_jsonld` via `lib/schema.php`) et **lien RSS** vers `/feed/nouveautes.xml`, alignés sur `carte.php`. Les URL du JSON-LD (WebPage + fil d'Ariane) pointent vers `/carte_maplibre.php` (URL actuelle de la page).

### Fixed

- Carte MapLibre : gares manquantes — la requête ne restreignait plus l'affichage aux gares reliées à un itinéraire vélo public (`WHERE g.deleted = 0` seul), comme sur la carte Leaflet. Les deux cartes affichent désormais le même jeu de gares.
- Carte MapLibre : le filtre par cotation exclut désormais les falaises sans cotation min/max renseignée (garde `!!falaise_cotmin && !!falaise_cotmax`), évitant de les inclure à tort quand un filtre de cotation est actif.

## 2026-07-10

### Added

- Redimensionnement des images dans l'éditeur de texte riche des newsletters et des pages (`SectionTextEditor`) : poignées de glissement aux quatre coins de l'image sélectionnée (ou au survol) pour ajuster sa taille, avec ratio verrouillé. Seule la largeur est persistée, en attribut HTML `width` (pixels) ; la hauteur reste automatique, garantissant un affichage responsive. La largeur choisie est respectée sur les pages publiques et dans les emails (`newsletter_renderer.php` conserve l'attribut `width` et force `height="auto"`). S'appuie sur le node view de resize intégré à TipTap v3 (extension `ResizableImage`, `frontend/src/components/newsletter/resizable-image.ts`).
- Alignement dans l'éditeur de texte riche (`SectionTextEditor`), via un nouveau groupe de boutons dans la barre d'outils :
  - **Texte** (paragraphes et titres) : gauche, centré, droite, justifié — sérialisé en `style="text-align: …"` (respecté par le CSS `prose` des pages publiques et par les clients mail ; les titres conservent leur couleur dans l'email). Extension `TextAlign` maison (`frontend/src/components/newsletter/text-align.ts`).
  - **Images** : gauche, centré, droite (le bouton « justifié » est désactivé quand une image est sélectionnée). L'alignement est stocké en attribut `data-align` (robuste au nettoyage des styles côté email) + `style` margin pour les pages publiques ; dans l'éditeur il pilote le `justify-content` du node view de resize. Le renderer email centre/aligne à droite via une table, aligne à gauche en image inline (défaut historique : centré).

### Fixed

- `vite_css()` (`lib/vite.php`) : le CSS des composants importés statiquement par une entrée (ex. les styles de `SectionTextEditor`, éclatés dans un chunk séparé par Vite) n'était jamais chargé en production, faute de remonter la chaîne d'imports du manifest. La résolution récurse désormais dans les `imports` (hors `dynamicImports`, injectés au runtime par Vite), avec dédoublonnage. Corrige au passage l'absence des styles de l'éditeur sur les pages admin (couleurs des titres, arrondi et contour des images, poignées de redimensionnement).

## 2026-06-19

### Added

- Éditeur de texte riche des newsletters et des pages (`SectionTextEditor`) : nouveau format de bloc « Légende d'image » (bouton dédié dans la barre d'outils, à côté de P/H2/H3). Le texte est centré, en italique, légèrement grisé et collé sans marge ni padding en haut à l'élément précédent (typiquement une image). Rendu cohérent en preview, sur les pages publiques (`.prose .vg-caption`) et dans les emails (conversion en styles inline via `newsletter_renderer.php`). Extension TipTap `caption` produisant `<p class="vg-caption">`.

## 2026-06-18

### Added

- Indicateur de direction du soleil sur la carte de la page falaise (`falaise.php`) : une icône soleil + flèche (avec halo blanc) se déplace le long de la bordure de la carte selon la position calculée du soleil (azimut) pour la date et l'heure choisies ; la flèche pointe vers la falaise et la hauteur du soleil dans le ciel est affichée sur l'icône. Panneau de contrôle rétractable en haut à droite (rétracté par défaut) : sélecteur de date + curseur d'heure, frise jour/nuit et heures de lever/coucher. Quand le soleil passe sous l'horizon, l'icône bascule en lune sur fond bleu nuit (à la même position que le soleil). Calcul côté client via `suncalc` (heure locale du navigateur) ; composant Vue `SunIndicator.vue` monté via l'entrée Vite `falaise-sun`.
- Altitude des falaises : à l'ajout/édition d'une falaise (`api/add_falaise.php`), l'altitude du point `lat,lng` est récupérée automatiquement via l'API altimétrie de la Géoplateforme IGN (`data.geopf.fr`, sans clé) et stockée en mètres dans la nouvelle colonne `falaises.falaise_altitude`. L'appel est robuste : tout échec (réseau, timeout, point hors couverture) laisse l'altitude vide sans bloquer l'enregistrement. En édition, l'altitude n'est recalculée que si les coordonnées changent ou si elle est absente. Helper : `lib/altitude_lib.php`.
- Affichage de l'altitude et des coordonnées dans un item « localisation » du bandeau de stats de la page falaise (`falaise.php`).
- Endpoint admin `api/private/backfill_altitudes.php` (token requis) : renseigne `falaise_altitude` pour les falaises qui n'en ont pas encore (paramètre optionnel `limit`), avec un journal (`edit_logs`) par falaise modifiée. Test : `tests/backfill_altitudes.http`.
- Filtre par altitude (intervalle libre min/max en mètres) sur la page carte (`carte.php`) et la page tableau (`tableau.php`). Le filtre Exposition et le filtre Altitude sont regroupés dans un même menu « Expo 🔅 / Alti 🏔️ » à deux sous-rubriques. Les falaises sans altitude connue sont exclues dès qu'une borne est définie. État synchronisé dans l'URL (`altmin`, `altmax`). Store partagé `stores/filters.ts` (helper `matchesAltitude`).
- Page tableau : affichage de l'altitude (icône + valeur en m) sous la zone/département de chaque falaise, et tri par altitude dans le menu « Tri ».

## 2026-06-17

### Added

- Formulaire d'ajout d'itinéraire vélo (`ajout/ajout_velo.php`) : carte de prévisualisation affichant en temps réel le marqueur de la gare de départ, le marqueur de la falaise d'arrivée et la trace GPX uploadée, pour vérifier leur cohérence avant l'envoi (2026-06-17).
- Export open data `itineraires-velo.geojson` : les tracés complets des itinéraires vélo, reconstruits à partir des fichiers GPX (`bdd/gpx/`) et agrégés en un unique GeoJSON de `LineString`/`MultiLineString`. Chaque tracé porte ses métadonnées (falaise, gare de départ, distance, dénivelés, description, lien GPX). Généré par le cron `export_open_data.php`, accessible via `/open-data/itineraires-velo.geojson` et listé sur la page « À propos » (#opendata).
- Export open data `gares.geojson` : les gares (points, hors gares supprimées) avec commune, département, codes UIC/OSM et flag TGV. Accessible via `/open-data/gares.geojson` et listé sur la page « À propos ».
- Export open data `complet.geojson` : fusion des collections (falaises, itinéraires vélo, gares, détails) en un seul GeoJSON. Chaque entité porte une propriété `vg_type` (`falaise` / `itineraire_velo` / `gare` / `detail`) pour pouvoir les re-filtrer. Accessible via `/open-data/complet.geojson` et listé sur la page « À propos ».

### Changed

- Upload GPX (`api/add_velo.php`) : les fichiers GPX uploadés sont désormais nettoyés de leurs waypoints `<wpt>` (marqueurs de début/fin, points isolés) avant stockage ; la trace (`<trk>`/`<trkseg>`/`<trkpt>`) et les routes (`<rte>`) sont conservées intégralement (2026-06-17).
- `export_open_data.php` : nouveau parseur GPX → géométrie GeoJSON robuste (tracés `<trk>` et routes `<rte>`, namespaces GPX 1/0 et 1/1, élévation incluse uniquement si tous les points en ont une pour éviter de mélanger positions 2D et 3D).
