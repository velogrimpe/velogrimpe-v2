<?php

require_once __DIR__ . '/ApiTestCase.php';

/**
 * Import GTFS d'une ligne avec liens arrêt ↔ falaise (api/add_ligne.php, `liens_falaises`) :
 *  - { falaise_id, arret_id } : arrêt existant de la ligne ; { falaise_id, nouvel_arret } : arrêt créé par l'envoi
 *  - l'accès à pied est posé sur la racine de l'arrêt (le parent s'il est regroupé), sans doublon
 *  - tout est dans la transaction de la ligne : un lien refusé annule tout
 */
final class AddLigneFalaisesTest extends ApiTestCase
{
  private function post(array $override): array
  {
    $res = $this->httpPostJson('/api/add_ligne.php', array_merge(['ligne_id' => null, 'nom' => 'PHPUnit - Ligne falaises', 'arret_ids' => []], $override));
    if ($res['status'] === 200) {
      $this->cleanupOnTearDown("DELETE FROM lignes_transport WHERE id = " . (int) $res['body']['ligne_id']);
      $ids = array_merge($res['body']['arrets_crees'] ?? [], $res['body']['parents'] ?? []);
      if ($ids) {
        $in = implode(',', array_map('intval', $ids));
        // exécutés en ordre inverse : accès, refs, enfants détachés, puis arrêts
        $this->cleanupOnTearDown("DELETE FROM arrets WHERE id IN ($in)");
        $this->cleanupOnTearDown("UPDATE arrets SET parent_id = NULL WHERE id IN ($in) OR parent_id IN ($in)");
        $this->cleanupOnTearDown("DELETE FROM references_externes WHERE arret_id IN ($in)");
        $this->cleanupOnTearDown("DELETE FROM acces_falaise WHERE arret_id IN ($in)");
      }
    }
    return $res;
  }

  private function nouvel(string $nom, float $lng, array $extra = []): array
  {
    return array_merge(['nom' => $nom, 'lat' => 45.7600, 'lng' => $lng, 'types' => ['bus'], 'stop_id' => 'S_' . $nom], $extra);
  }

  /** @return string[] ids des falaises liées (accès à pied) à un arrêt */
  private function falaisesDe(int $arretId): array
  {
    return array_column(self::dbQuery("SELECT falaise_id FROM acces_falaise WHERE arret_id = $arretId AND type = 'pied' ORDER BY falaise_id"), 'falaise_id');
  }

  public function testLieUnArretExistantEtUnArretCreeAUneFalaise(): void
  {
    $f1 = $this->createFixtureFalaise('PHPUnit Falaise L1');
    $f2 = $this->createFixtureFalaise('PHPUnit Falaise L2');
    $existant = $this->createFixtureArret('PHPUnit Lien existant', 45.76, 4.86, ['bus']);
    $this->cleanupOnTearDown("DELETE FROM acces_falaise WHERE arret_id = $existant");
    $res = $this->post([
      'arret_ids' => [$existant],
      'nouveaux_arrets' => [$this->nouvel('PHPUnit Lien créé', 4.8610)],
      'liens_falaises' => [
        ['falaise_id' => $f1, 'arret_id' => $existant],
        ['falaise_id' => $f2, 'arret_id' => $existant],
        ['falaise_id' => $f1, 'nouvel_arret' => 0],
      ],
    ]);
    $this->assertSame(200, $res['status'], $res['raw']);
    $this->assertSame(3, $res['body']['liens_crees']);
    $this->assertEqualsCanonicalizing([(string) $f1, (string) $f2], $this->falaisesDe($existant));
    [$cree] = $res['body']['arrets_crees'];
    $this->assertSame([(string) $f1], $this->falaisesDe($cree));
    $this->assertSame('1', self::dbQueryOne("SELECT public FROM acces_falaise WHERE arret_id = $existant AND falaise_id = $f1")['public']);
    $this->assertNotNull(self::dbQueryOne("SELECT 1 FROM edit_logs WHERE collection = 'acces_falaise' AND record_id = $existant LIMIT 1"), 'lien journalisé');

    // un accès existant n'est pas dupliqué
    $encore = $this->post(['arret_ids' => [$existant], 'liens_falaises' => [['falaise_id' => $f1, 'arret_id' => $existant]]]);
    $this->assertSame(200, $encore['status'], $encore['raw']);
    $this->assertSame(0, $encore['body']['liens_crees']);
    $this->assertCount(2, $this->falaisesDe($existant));
  }

  public function testUnArretRegroupePorteSonAccesSurLeParent(): void
  {
    $f = $this->createFixtureFalaise('PHPUnit Falaise parent');
    $res = $this->post([
      'nouveaux_arrets' => [
        $this->nouvel('PHPUnit Quai 1', 4.8610, ['groupe' => 'G']),
        $this->nouvel('PHPUnit Quai 2', 4.8612, ['groupe' => 'G']),
      ],
      'liens_falaises' => [['falaise_id' => $f, 'nouvel_arret' => 0], ['falaise_id' => $f, 'nouvel_arret' => 1]],
    ]);
    $this->assertSame(200, $res['status'], $res['raw']);
    [$q1, $q2] = $res['body']['arrets_crees'];
    [$parent] = $res['body']['parents'];
    $this->assertSame(1, $res['body']['liens_crees'], 'deux quais, même falaise : un seul accès');
    $this->assertSame([(string) $f], $this->falaisesDe((int) $parent));
    $this->assertSame([], $this->falaisesDe($q1));
    $this->assertSame([], $this->falaisesDe($q2));
  }

  public function testLienInvalideOuRefuseAnnuleTout(): void
  {
    $f = $this->createFixtureFalaise('PHPUnit Falaise refus');
    $existant = $this->createFixtureArret('PHPUnit Lien refus', 45.76, 4.86, ['bus']);
    $hors = $this->createFixtureArret('PHPUnit Lien hors ligne', 45.76, 4.87, ['bus']);
    $nouveau = $this->nouvel('PHPUnit Lien annulé', 4.8610);
    $avant = (int) self::dbQueryOne("SELECT COUNT(*) AS n FROM arrets")['n'];

    $cas = [
      'falaise inconnue' => [404, [['falaise_id' => 999999999, 'arret_id' => $existant]]],
      'arrêt hors ligne' => [400, [['falaise_id' => $f, 'arret_id' => $hors]]],
      'index inconnu' => [400, [['falaise_id' => $f, 'nouvel_arret' => 5]]],
      'ni arrêt ni index' => [400, [['falaise_id' => $f]]],
      'les deux' => [400, [['falaise_id' => $f, 'arret_id' => $existant, 'nouvel_arret' => 0]]],
    ];
    foreach ($cas as $nom => [$code, $liens]) {
      $res = $this->post(['arret_ids' => [$existant], 'nouveaux_arrets' => [$nouveau], 'liens_falaises' => $liens]);
      $this->assertSame($code, $res['status'], "$nom : " . $res['raw']);
    }
    $this->assertSame($avant, (int) self::dbQueryOne("SELECT COUNT(*) AS n FROM arrets")['n'], 'aucun arrêt créé');
    $this->assertSame([], $this->falaisesDe($existant));
    $this->assertSame('0', self::dbQueryOne("SELECT COUNT(*) AS n FROM lignes_transport WHERE nom = 'PHPUnit - Ligne falaises'")['n']);
  }
}
