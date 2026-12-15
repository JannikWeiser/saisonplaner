// Einrichtung für andere (worker/setup): Vorlagen ohne persönliche Werte, erzeugte Konfiguration erfüllt
// dieselben Sicherheitsregeln wie access.test.js, ungültige Eingaben werden abgelehnt. Nur erfundene Daten.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

(async () => {
  const W = path.join(__dirname, '../worker');
  const C = await import(path.join(W, 'setup/config.mjs'));
  const tMain = fs.readFileSync(path.join(W, C.TEMPLATE_MAIN), 'utf8');
  const tShare = fs.readFileSync(path.join(W, C.TEMPLATE_SHARE), 'utf8');

  // Vorlagen: nur Platzhalter, keine echten Werte
  for (const [name, t] of [['main', tMain], ['teilen', tShare]]) {
    const body = t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    assert.ok(!/@/.test(body.replace(/"\$schema"[^\n]*/, '')), `Vorlage ${name}: keine E-Mail-Adressen`);
    assert.ok(!/cloudflareaccess\.com|workers\.dev|[0-9a-f]{32,}|[0-9a-f]{8}-[0-9a-f]{4}-/.test(body), `Vorlage ${name}: keine Access-/Datenbank-/Adresswerte`);
    assert.ok(!/"routes"|"send_email"|BACKUP_/.test(body), `Vorlage ${name}: keine eigene Domain und kein Mailversand`);
    assert.match(body, /"database_id": "__D1_ID__"/);
    assert.match(body, /"preview_urls": false/);
  }
  assert.ok(!/DEV_BYPASS_ACCESS/.test(tMain.slice(0, tMain.indexOf('"env"'))), 'Vorlage: Testmodus nur in env.local');

  // Die echte Konfiguration wird nicht veröffentlicht
  const ign = fs.readFileSync(path.join(__dirname, '../.gitignore'), 'utf8').split('\n').map((l) => l.trim());
  for (const p of ['data/', 'worker/wrangler.jsonc', 'worker/wrangler.teilen.jsonc', 'worker/.dev.vars']) assert.ok(ign.includes(p), '.gitignore fehlt: ' + p);

  // Erzeugte Konfiguration
  const AUD = 'ab'.repeat(32), D1 = '12345678-1234-1234-1234-123456789abc';
  const ok = { email: 'Person@Example.org', teamDomain: 'beispielteam', aud: AUD, d1Id: D1, subdomain: 'beispiel.workers.dev' };
  const r = C.renderConfigs(tMain, tShare, ok);
  const top = r.main.slice(0, r.main.indexOf('"env"'));
  // gleiche Prüfungen wie access.test.js für die Live-Konfiguration
  assert.ok(!/DEV_BYPASS_ACCESS/.test(top));
  assert.match(top, /"ACCESS_AUD": "[0-9a-f]{64}"/);
  assert.match(top, /"ALLOWED_EMAILS": "[^",]+@[^",]+"/);
  assert.match(top, /"preview_urls": false/);
  assert.ok(!/send_email|MAIL/.test(r.share.replace(/\/\/.*$/gm, '')), 'Teilen-Worker ohne Mailversand');
  const j = JSON.parse(r.main.replace(/^\/\/.*$/gm, '')), s = JSON.parse(r.share.replace(/^\/\/.*$/gm, ''));
  assert.deepStrictEqual(j.vars, { ACCESS_TEAM_DOMAIN: 'https://beispielteam.cloudflareaccess.com', ACCESS_AUD: AUD, ALLOWED_EMAILS: 'person@example.org', SHARE_ORIGIN: 'https://saisonplaner-teilen.beispiel.workers.dev' });
  assert.strictEqual(j.d1_databases[0].database_id, D1);
  assert.strictEqual(s.d1_databases[0].database_id, D1);
  assert.strictEqual(j.env.local.vars.DEV_BYPASS_ACCESS, '1');
  assert.strictEqual(j.env.local.d1_databases[0].database_id, 'local-db');
  assert.ok(!j.send_email && !j.routes, 'ohne Sicherung kein Mailversand, keine eigene Domain');
  assert.deepStrictEqual(r.hosts, { main: 'saisonplaner.beispiel.workers.dev', share: 'saisonplaner-teilen.beispiel.workers.dev' });

  // mit Sicherung per Mail
  const b = JSON.parse(C.renderConfigs(tMain, tShare, { ...ok, backup: { from: 'planer@beispiel.org', to: 'person@example.org' } }).main.replace(/^\/\/.*$/gm, ''));
  assert.strictEqual(b.vars.BACKUP_FROM, 'planer@beispiel.org');
  assert.deepStrictEqual(b.send_email, [{ name: 'MAIL', destination_address: 'person@example.org' }]);

  // ungültige Eingaben: nichts wird erzeugt
  const bad = {
    'zwei E-Mails': { email: 'a@example.org,b@example.org' },
    'keine E-Mail': { email: '' },
    'AUD zu kurz': { aud: 'abc' },
    'AUD leer': { aud: '' },
    'fremde Team-Domain': { teamDomain: 'https://evil.example.com' },
    'Team leer': { teamDomain: '' },
    'D1 kaputt': { d1Id: 'x"}' },
    'Subdomain mit Anführungszeichen': { subdomain: 'a"b' },
    'Sicherung ohne Absender': { backup: { from: '', to: 'person@example.org' } },
  };
  for (const [name, over] of Object.entries(bad)) assert.throws(() => C.renderConfigs(tMain, tShare, { ...ok, ...over }), undefined, 'muss abgelehnt werden: ' + name);

  // Normalisierung
  assert.strictEqual(C.normTeamDomain('https://Team.cloudflareaccess.com/'), 'https://team.cloudflareaccess.com');
  assert.strictEqual(C.normSubdomain('https://saisonplaner.beispiel.workers.dev/x'), 'beispiel');
  assert.strictEqual(C.normSubdomain('beispiel'), 'beispiel');

  // Deploy-Button: Konfiguration im Hauptordner und Prüfung vor dem Veröffentlichen
  const rootText = fs.readFileSync(path.join(__dirname, '../wrangler.jsonc'), 'utf8');
  const root = C.parseTemplate(rootText);
  assert.strictEqual(root.name, 'saisonplaner');
  assert.strictEqual(root.main, 'worker/src/index.js');
  assert.strictEqual(root.assets.directory, 'public');
  assert.strictEqual(root.assets.run_worker_first, true, 'jede Anfrage zuerst durch die Zugangsprüfung');
  assert.strictEqual(root.preview_urls, false);
  assert.ok(!root.d1_databases[0].database_id, 'Button: Datenbank-ID legt Cloudflare an');
  assert.ok(!root.env && !root.routes && !root.send_email && !('DEV_BYPASS_ACCESS' in root.vars), 'Button: kein Testmodus, keine Domain, kein Mailversand');
  if (process.env.SAISONPLANER_BUTTON_BUILD !== '1') {
    // im Haupt-Repo: keine persönlichen Werte, und ohne Werte wird nichts veröffentlicht
    assert.deepStrictEqual(root.vars, { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', ALLOWED_EMAILS: '', SHARE_ORIGIN: '' }, 'wrangler.jsonc im Hauptordner muss leer sein');
    const dep = spawnSync(process.execPath, [path.join(__dirname, '../scripts/button-deploy.mjs')], { encoding: 'utf8', env: { ...process.env, BUTTON_DRY_RUN: '1' } });
    assert.strictEqual(dep.status, 1, 'ohne Access-Werte: Abbruch');
    assert.match(dep.stderr, /nichts veröffentlicht|Noch nicht veröffentlicht/);
  }
  assert.ok(C.checkLiveConfig(rootText.replace(/"ACCESS_TEAM_DOMAIN": "[^"]*"/, '"ACCESS_TEAM_DOMAIN": ""')).length >= 1, 'leere Werte: Fehler');
  const filled = (o = {}) => rootText.replace(/"vars": \{[\s\S]*?\n  \}/, '"vars": ' + JSON.stringify({ ACCESS_TEAM_DOMAIN: 'https://beispielteam.cloudflareaccess.com', ACCESS_AUD: AUD, ALLOWED_EMAILS: 'person@example.org', SHARE_ORIGIN: '', ...o }));
  assert.deepStrictEqual(C.checkLiveConfig(filled()), [], 'vollständige Werte: in Ordnung');
  for (const [name, o] of Object.entries({ 'zwei E-Mails': { ALLOWED_EMAILS: 'a@example.org,b@example.org' }, 'AUD kurz': { ACCESS_AUD: 'abc' }, 'fremde Team-Domain': { ACCESS_TEAM_DOMAIN: 'https://evil.example.com' }, 'Testmodus': { DEV_BYPASS_ACCESS: '1' }, 'Teilen mit Pfad': { SHARE_ORIGIN: 'https://x.example.org/a' } })) {
    assert.ok(C.checkLiveConfig(filled(o)).length, 'muss abgelehnt werden: ' + name);
  }
  assert.ok(C.checkLiveConfig(filled().replace('"preview_urls": false', '"preview_urls": true')).length, 'Vorschau-Adressen abgelehnt');
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));
  assert.strictEqual(pkg.scripts.deploy, 'node scripts/button-deploy.mjs');
  assert.match(fs.readFileSync(path.join(__dirname, '../scripts/button-deploy.mjs'), 'utf8'), /tests', 'run\.js'/, 'Button-Deploy führt alle Tests aus');
  const ign2 = fs.readFileSync(path.join(__dirname, '../.gitignore'), 'utf8');
  assert.match(ign2, /^\*\.local\.\*$/m, 'Build-Konfiguration nicht veröffentlichen');

  // Setup-Skript: Syntax
  for (const f of [path.join(W, 'setup/setup.mjs'), path.join(__dirname, '../scripts/button-deploy.mjs')]) {
    const chk = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    assert.strictEqual(chk.status, 0, chk.stderr);
  }
  console.log('setup ok');
})().catch((e) => { console.error(e); process.exit(1); });
