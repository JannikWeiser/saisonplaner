#!/usr/bin/env node
/*
 * Veröffentlichen über den „Deploy to Cloudflare“-Button (Cloudflare Workers Builds führt "npm run deploy" im Hauptordner aus).
 * Reihenfolge: Access-Werte in wrangler.jsonc prüfen → Datenbank finden/anlegen → alle Tests → Tabellen → Planer → (optional) Teilen-Seite.
 * Fehlt etwas oder schlägt ein Test fehl, wird NICHTS veröffentlicht.
 * Wer mit "npm run setup" installiert hat, veröffentlicht weiter mit: cd worker && npm run deploy
 * Probelauf ohne Cloudflare: BUTTON_DRY_RUN=1 npm run deploy
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkLiveConfig, parseTemplate, renderShareConfig, TEMPLATE_SHARE, SHARE_NAME } from '../worker/setup/config.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const W = path.join(ROOT, 'worker');
const DRY = process.env.BUTTON_DRY_RUN === '1';
const BUILD_MAIN = path.join(ROOT, 'wrangler.build.local.jsonc');
const BUILD_SHARE = path.join(W, 'wrangler.teilen.build.local.jsonc');

const say = (s = '') => console.log(s);
const fail = (s) => { console.error('\n✗ ' + s + '\n'); process.exit(1); };
const win = process.platform === 'win32';

function run(cmd, args, { capture = false, cwd = ROOT } = {}) {
  const r = spawnSync(cmd, args, { cwd, env: process.env, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', shell: win });
  return r;
}
function wrangler(args, opts) {
  const bin = path.join(W, 'node_modules', '.bin', win ? 'wrangler.cmd' : 'wrangler');
  return run(bin, args, opts);
}

// 1. Access-Werte
const cfgText = fs.readFileSync(path.join(ROOT, 'wrangler.jsonc'), 'utf8');
const errs = checkLiveConfig(cfgText);
if (errs.length) {
  fail('Noch nicht veröffentlicht – die Zugangsdaten fehlen. Das ist beim ersten Mal normal.\n\n'
    + errs.map((e) => '  • ' + e).join('\n') + '\n\n'
    + '  So geht es weiter (INSTALL.md, Weg A, Schritt 3–4):\n'
    + '  1. In Cloudflare Zero Trust eine Access-Anwendung für saisonplaner.<subdomain>.workers.dev anlegen (nur deine E-Mail).\n'
    + '  2. In deiner GitHub-Kopie die Datei wrangler.jsonc öffnen, die drei Werte eintragen und speichern (Commit).\n'
    + '  3. Cloudflare baut dann von selbst neu und veröffentlicht den Planer.\n\n'
    + '  (Eigene Installation per "npm run setup"? Dann veröffentlichen mit: cd worker && npm run deploy)');
}
const cfg = parseTemplate(cfgText);
const shareOrigin = cfg.vars.SHARE_ORIGIN || '';
say('✓ Access-Werte vorhanden');

// 2. Wrangler
if (!fs.existsSync(path.join(W, 'node_modules', '.bin', 'wrangler'))) {
  if (run(win ? 'npm.cmd' : 'npm', ['--prefix', 'worker', 'ci']).status !== 0) fail('Installation von wrangler fehlgeschlagen.');
}

// 3. Datenbank
const dbName = cfg.d1_databases[0].database_name;
let dbId = cfg.d1_databases[0].database_id || '';
if (!dbId && DRY) dbId = '00000000-0000-4000-8000-000000000000';
const findDb = () => {
  const r = wrangler(['d1', 'list', '--json'], { capture: true });
  try { return (JSON.parse(r.stdout).find((d) => d.name === dbName) || {}).uuid || ''; } catch { return ''; }
};
if (!dbId) dbId = findDb();
if (!dbId) {
  say(`Lege Datenbank „${dbName}“ an …`);
  if (wrangler(['d1', 'create', dbName]).status !== 0) fail('Datenbank konnte nicht angelegt werden.');
  dbId = findDb() || fail('Datenbank nach dem Anlegen nicht gefunden.');
}
say(`✓ Datenbank ${dbName}`);

// 4. Build-Konfiguration (mit Datenbank-ID) – nur im Build, steht in .gitignore
const build = { ...cfg, d1_databases: [{ ...cfg.d1_databases[0], database_id: dbId }] };
fs.writeFileSync(BUILD_MAIN, '// Erzeugt von scripts/button-deploy.mjs – nicht bearbeiten\n' + JSON.stringify(build, null, 2) + '\n');
const shareText = renderShareConfig(fs.readFileSync(path.join(W, TEMPLATE_SHARE), 'utf8'), dbId);
fs.writeFileSync(BUILD_SHARE, shareText);

// Die Tests prüfen worker/wrangler*.jsonc. In der GitHub-Kopie gibt es sie nicht: dann prüfen sie genau das, was jetzt veröffentlicht wird.
if (!fs.existsSync(path.join(W, 'wrangler.jsonc'))) fs.writeFileSync(path.join(W, 'wrangler.jsonc'), cfgText);
if (!fs.existsSync(path.join(W, 'wrangler.teilen.jsonc'))) fs.writeFileSync(path.join(W, 'wrangler.teilen.jsonc'), shareText);

// 5. Tests
process.env.SAISONPLANER_BUTTON_BUILD = '1'; // tests/setup.test.js: hier ist wrangler.jsonc absichtlich ausgefüllt
if (run(process.execPath, [path.join(ROOT, 'tests', 'run.js')]).status !== 0) fail('Tests fehlgeschlagen – nichts veröffentlicht.');

// 6. Tabellen, Planer, Teilen-Seite
const rel = path.relative(ROOT, BUILD_MAIN);
if (DRY) {
  say('(Probelauf: Tabellen werden nicht angelegt)');
  if (wrangler(['deploy', '--dry-run', '-c', rel]).status !== 0) fail('Probelauf Planer fehlgeschlagen.');
  if (shareOrigin && wrangler(['deploy', '--dry-run', '-c', path.relative(ROOT, BUILD_SHARE)]).status !== 0) fail('Probelauf Teilen-Seite fehlgeschlagen.');
  say('\n✓ Probelauf in Ordnung.');
  process.exit(0);
}
if (wrangler(['d1', 'migrations', 'apply', 'DB', '--remote', '-c', rel]).status !== 0) fail('Tabellen konnten nicht angelegt werden – nichts veröffentlicht.');
if (wrangler(['deploy', '-c', rel]).status !== 0) fail('Veröffentlichen des Planers fehlgeschlagen.');
say('✓ Planer veröffentlicht');
if (shareOrigin) {
  if (!new URL(shareOrigin).hostname.startsWith(SHARE_NAME + '.')) say(`Hinweis: SHARE_ORIGIN sollte mit https://${SHARE_NAME}. beginnen.`);
  if (wrangler(['deploy', '-c', path.relative(ROOT, BUILD_SHARE)]).status !== 0) fail('Planer ist online, aber die Teilen-Seite konnte nicht veröffentlicht werden. SHARE_ORIGIN leeren oder INSTALL.md, „Teilen-Seite nachrüsten“.');
  say('✓ Teilen-Seite veröffentlicht');
} else say('Teilen-Seite nicht eingerichtet (SHARE_ORIGIN leer). Nachrüsten: INSTALL.md, „Teilen-Seite nachrüsten“.');
