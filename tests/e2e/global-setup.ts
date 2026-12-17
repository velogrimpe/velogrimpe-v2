import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Marqueur lu par public_html/lib/sendmail.php : tant qu'il existe, sendMail()
// renvoie true sans rien envoyer. `public/` est monté en lecture/écriture dans
// le conteneur (cf. CLAUDE.md), le fichier posé côté hôte est donc visible de
// l'appli. Un marqueur propre à Playwright (celui de PHPUnit est géré par
// tests/api/bootstrap.php) : deux suites simultanées ne se le suppriment pas.
const FLAG = join(__dirname, '..', '..', 'public', 'tmp', 'e2e-disable-mail.flag')

export default function globalSetup() {
  mkdirSync(join(FLAG, '..'), { recursive: true })
  writeFileSync(FLAG, `posé par tests/e2e/global-setup.ts le ${new Date().toISOString()}\n`)
  // Retiré en fin de suite, y compris si des tests échouent. Après un kill -9,
  // le fichier orphelin reste : le supprimer à la main pour récupérer les mails en dev.
  return () => rmSync(FLAG, { force: true })
}
