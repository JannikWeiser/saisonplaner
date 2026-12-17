// Clon mit mehreren Personen (MULTI_USER): Jede Person sieht und ändert nur ihre eigenen Daten.
// Prüft worker/src/store.mjs gegen eine echte SQLite-Datenbank (gleiches SQL wie D1) und core.handle über zwei Personen.
// Dazu: Google im Clon abgeschaltet, Clon-Konfiguration kann den eigenen Planer nie überschreiben. Nur erfundene Daten.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const core = require('../core.js');

// --- D1-Nachbau über SQLite (prepare/bind/first/all/run/batch) ---
function fakeD1() {
  const sq = new DatabaseSync(':memory:');
  sq.exec(fs.readFileSync(path.join(__dirname, '../worker/migrations/0001_init.sql'), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => sq.prepare(sql).get(...args) || null,
    all: async () => ({ results: sq.prepare(sql).all(...args) }),
    run: async () => { sq.prepare(sql).run(...args); return {}; },
    _exec: () => sq.prepare(sql).run(...args),
  });
  return {
    sq,
    prepare: (sql) => stmt(sql),
    batch: async (list) => { sq.exec('BEGIN'); try { for (const s of list) s._exec(); sq.exec('COMMIT'); } catch (e) { sq.exec('ROLLBACK'); throw e; } return []; },
  };
}

(async () => {
  const { d1Store, tenantOf } = await import(path.join(__dirname, '../worker/src/store.mjs'));
  const C = await import(path.join(__dirname, '../worker/setup/config.mjs'));
  const DB = fakeD1();

  // Bereich: Hash der E-Mail, unabhängig von Groß-/Kleinschreibung, gleich wie im Clon-Skript (Daten löschen)
  const A = await tenantOf('anna@example.org'), B = await tenantOf('ben@example.org');
  assert.match(A, /^t_[0-9a-f]{32}$/);
  assert.strictEqual(A, await tenantOf(' Anna@Example.org '));
  assert.notStrictEqual(A, B);
  assert.strictEqual(A, 't_' + crypto.createHash('sha256').update('anna@example.org').digest('hex').slice(0, 32));
  assert.match(fs.readFileSync(path.join(__dirname, '../worker/setup/clone.mjs'), 'utf8'), /createHash\('sha256'\)\.update\(String\(email\)\.trim\(\)\.toLowerCase\(\)\)\.digest\('hex'\)\.slice\(0, 32\)/, 'Clon-Skript rechnet den Bereich gleich');
  await assert.rejects(() => tenantOf(''), /Keine E-Mail/);
  assert.throws(() => d1Store(DB, "x' OR 1=1 --"), /Ungültiger Bereich/);
  assert.throws(() => d1Store(DB, 't_123'), /Ungültiger Bereich/);

  const sa = d1Store(DB, A), sb = d1Store(DB, B), solo = d1Store(DB);
  const ev = (id, name, rate) => ({ id, name, start: '2027-05-01', end: '2027-05-02', dayRate: rate, notes: 'Notiz ' + name });
  await sa.putEvent(ev('e1', 'ANNA-EVENT', 98761));
  await sb.putEvent(ev('e1', 'BEN-EVENT', 87651)); // gleiche ID in anderem Bereich: kein Konflikt
  await sb.putEvent(ev('e2', 'BEN-ZWEI', 76541));
  await sa.putBlocker({ id: 'b1', from: '2027-06-01', to: '2027-06-02', reason: 'ANNA-URLAUB' });
  await sa.putSettings({ ...core.normalizeSettings({}), myName: 'Anna Beispiel' });
  await sb.putSettings({ ...core.normalizeSettings({}), myName: 'Ben Beispiel' });
  await sa.putKv('backupKey', { key: 'A-KEY' });
  await sa.putGoogle({ refreshToken: 'A-TOKEN' });

  let da = await d1Store(DB, A).load(), dbb = await d1Store(DB, B).load();
  assert.deepStrictEqual(da.events.map((e) => e.name), ['ANNA-EVENT']);
  assert.deepStrictEqual(dbb.events.map((e) => e.name).sort(), ['BEN-EVENT', 'BEN-ZWEI']);
  assert.strictEqual(da.blockers.length, 1); assert.strictEqual(dbb.blockers.length, 0);
  assert.strictEqual(da.settings.myName, 'Anna Beispiel'); assert.strictEqual(dbb.settings.myName, 'Ben Beispiel');
  assert.deepStrictEqual(await sb.getKv('backupKey'), null, 'fremder Schlüssel unsichtbar');
  assert.deepStrictEqual(await sb.getGoogle(), {}, 'fremde Google-Daten unsichtbar');
  assert.strictEqual(JSON.stringify(dbb).includes('ANNA') || JSON.stringify(dbb).includes('98761'), false, 'nichts von Anna bei Ben');

  // Löschen und Ersetzen bleiben im eigenen Bereich
  await sa.delEvent('e2'); // gehört Ben
  assert.strictEqual((await d1Store(DB, B).load()).events.length, 2, 'fremdes Event nicht löschbar');
  await sb.replaceAll({ settings: core.normalizeSettings({}), events: [ev('e9', 'BEN-IMPORT', 1)], blockers: [] });
  da = await d1Store(DB, A).load(); dbb = await d1Store(DB, B).load();
  assert.deepStrictEqual(da.events.map((e) => e.name), ['ANNA-EVENT'], 'Import von Ben lässt Annas Daten unberührt');
  assert.strictEqual(da.blockers.length, 1);
  assert.deepStrictEqual(dbb.events.map((e) => e.name), ['BEN-IMPORT']);

  // Zähler (Sperre nach Fehlversuchen) je Bereich
  assert.strictEqual(await sa.incrKv('fail:x'), 1); assert.strictEqual(await sa.incrKv('fail:x'), 2);
  assert.strictEqual(await sb.incrKv('fail:x'), 1, 'Zähler getrennt');

  // Einzelnutzer (eigener Planer, ohne Bereich): sieht keine Bereichsdaten, Import löscht keine
  assert.strictEqual((await solo.load()).events.length, 0);
  await solo.putEvent(ev('s1', 'SOLO', 5));
  await solo.replaceAll({ settings: core.normalizeSettings({}), events: [], blockers: [] });
  assert.strictEqual((await d1Store(DB, A).load()).events.length, 1, 'Einzelnutzer-Import berührt keine Bereiche');
  // Jede Zeile eines Bereichs trägt sein Präfix
  for (const r of DB.sq.prepare('SELECT kind FROM items').all()) assert.match(r.kind, /^(t_[0-9a-f]{32}\|)?(event|blocker)$/);
  for (const r of DB.sq.prepare('SELECT k FROM kv').all()) assert.match(r.k, /^(t_[0-9a-f]{32}\|)?(settings|google|x:.+)$/);

  // --- über die HTTP-Schicht (core.handle) wie im Clon ---
  const files = { '/index.html': 'APP' };
  const ctxOf = (email) => (async () => ({ store: d1Store(DB, await tenantOf(email)), mode: 'cloud', user: email, shareOrigin: '', noGoogle: true, multiUser: true, operator: 'Betreiber X', staticFile: async (p) => (files[p] ? new Response(files[p]) : null), template: async () => '<script>__DATA__</script>' }))();
  const H = { 'X-Planer': '1', 'Content-Type': 'application/json' };
  const call = async (c, method, p, body) => {
    const r = await core.handle(new Request('https://team.example.org' + p, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) }), c);
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, j, t };
  };
  const ca = await ctxOf('carla@example.org'), cd = await ctxOf('dora@example.org');
  const made = await call(ca, 'POST', '/api/events', { name: 'CARLA-GEHEIM', location: 'Ort', start: '2027-03-01', end: '2027-03-01', status: 'zusage', dayRate: 65431, notes: 'CARLA-NOTIZ' });
  assert.strictEqual(made.status, 200, made.t);
  const carlaId = made.j.events.find((e) => e.name === 'CARLA-GEHEIM').id;
  const dora = await call(cd, 'GET', '/api/data');
  assert.strictEqual(dora.status, 200);
  assert.ok(!dora.t.includes('CARLA') && !dora.t.includes('65431'), 'Dora sieht nichts von Carla');
  assert.strictEqual(dora.j.multiUser, true); assert.strictEqual(dora.j.operator, 'Betreiber X');
  assert.deepStrictEqual(dora.j.google, { disabled: true, configured: false, connected: false });
  // fremdes Event über die ID: nicht änderbar, nicht löschbar, nicht im Export
  assert.notStrictEqual((await call(cd, 'PUT', '/api/events/' + carlaId, { name: 'ÜBERSCHRIEBEN', start: '2027-03-01' })).status, 200);
  await call(cd, 'DELETE', '/api/events/' + carlaId);
  for (const ex of ['/export/csv', '/export/ics', '/export/backup', '/print?prices=1']) {
    const r = await call(cd, 'GET', ex);
    assert.ok(!r.t.includes('CARLA'), 'Export ohne fremde Daten: ' + ex);
  }
  const carla = await call(ca, 'GET', '/api/data');
  assert.deepStrictEqual(carla.j.events.map((e) => e.name), ['CARLA-GEHEIM'], 'Carlas Event unverändert');
  // Google im Clon: alle Wege 404
  for (const [m, p] of [['POST', '/api/google/config'], ['GET', '/api/google/connect'], ['GET', '/oauth/callback?code=x&state=y'], ['POST', '/api/google/sync'], ['POST', '/api/google/disconnect']]) {
    assert.strictEqual((await call(ca, m, p, m === 'POST' ? {} : undefined)).status, 404, 'Google im Clon aus: ' + p);
  }
  assert.deepStrictEqual((await call(ca, 'POST', '/api/ping', {})).j.google.disabled, true);
  // Eigener Planer (ohne Mehrbenutzer) meldet keinen Clon-Modus
  const own = await call({ ...ca, store: d1Store(DB), multiUser: false, noGoogle: false, operator: 'x' }, 'GET', '/api/data');
  assert.strictEqual(own.j.multiUser, false); assert.strictEqual(own.j.operator, '');

  // --- Worker: Clon-Zweig nutzt den Bereich der angemeldeten Person, ohne Google/Mail/Teilen; Cron ruht ---
  const idx = fs.readFileSync(path.join(__dirname, '../worker/src/index.js'), 'utf8');
  assert.match(idx, /d1Store\(env\.DB, await tenantOf\(auth\.email\)\)/);
  const branch = idx.slice(idx.indexOf('if (multi(env)) {'), idx.indexOf("const store = d1Store(env.DB);\n    return core.handle"));
  assert.ok(/noGoogle: true/.test(branch) && /shareOrigin: ''/.test(branch) && !/sendBackup|syncNow|afterChange/.test(branch), 'Clon ohne Google, Mail, Teilen');
  assert.match(idx, /async scheduled\(event, env, ctx\) \{\n\s+if \(multi\(env\)\) return;/);
  assert.ok(idx.indexOf('verifyAccess(request, env)') < idx.indexOf('if (multi(env)) {'), 'Zugangsprüfung vor allem anderen');

  // --- Clon-Konfiguration ---
  const W = path.join(__dirname, '../worker');
  const tpl = fs.readFileSync(path.join(W, C.TEMPLATE_CLONE), 'utf8');
  const body = tpl.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  assert.ok(!/@|cloudflareaccess\.com|[0-9a-f]{32,}/.test(body), 'Vorlage ohne persönliche Werte');
  // Die echte Adresse des Clons (aus der lokalen Konfiguration) darf nie in der Vorlage stehen
  const realCfg = path.join(W, 'wrangler.clone.jsonc');
  if (fs.existsSync(realCfg)) { const dom = C.parseTemplate(fs.readFileSync(realCfg, 'utf8')).routes[0].pattern.split('.').slice(-2).join('.'); assert.ok(!body.includes(dom), 'Vorlage ohne eigene Domain'); }
  assert.match(body, /"MULTI_USER": "1"/);
  const AUD = 'ab'.repeat(32), D1 = '12345678-1234-1234-1234-123456789abc';
  const okv = { name: 'saisonplaner-team', dbName: 'saisonplaner-team', d1Id: D1, domain: 'team.example.org', teamDomain: 'beispielteam', aud: AUD, emails: ['A@example.org', 'b@example.org'], operator: 'Betreiber X' };
  const txt = C.renderCloneConfig(tpl, okv);
  assert.deepStrictEqual(C.checkCloneConfig(txt), []);
  const cj = C.parseTemplate(txt);
  assert.strictEqual(cj.vars.ALLOWED_EMAILS, 'a@example.org,b@example.org');
  assert.strictEqual(cj.workers_dev, false); assert.strictEqual(cj.assets.run_worker_first, true);
  assert.ok(!cj.triggers && !cj.send_email && !cj.vars.SHARE_ORIGIN);
  for (const [n, o] of Object.entries({ 'Name des eigenen Planers': { name: 'saisonplaner' }, 'Teilen-Worker': { name: 'saisonplaner-teilen' }, 'eigene Datenbank': { dbName: 'saisonplaner' }, 'ohne E-Mail': { emails: [] }, 'kaputte E-Mail': { emails: ['x'] }, 'AUD kurz': { aud: 'x' }, 'Domain kaputt': { domain: 'a b' }, 'Betreiber mit HTML': { operator: '<b>' } })) {
    assert.throws(() => C.renderCloneConfig(tpl, { ...okv, ...o }), undefined, 'muss abgelehnt werden: ' + n);
  }
  const bad = (f) => C.checkCloneConfig(f(txt)).length > 0;
  assert.ok(bad((t) => t.replace('"MULTI_USER": "1"', '"MULTI_USER": "0"')), 'ohne MULTI_USER abgelehnt');
  assert.ok(bad((t) => t.replace('"name": "saisonplaner-team"', '"name": "saisonplaner"')), 'eigener Planer abgelehnt');
  assert.ok(bad((t) => t.replace('"database_name": "saisonplaner-team"', '"database_name": "saisonplaner"')), 'eigene Datenbank abgelehnt');
  assert.ok(bad((t) => t.replace('"MULTI_USER": "1",', '"MULTI_USER": "1", "DEV_BYPASS_ACCESS": "1",')), 'Testmodus abgelehnt');
  assert.ok(bad((t) => t.replace('"run_worker_first": true', '"run_worker_first": false')), 'Dateien ohne Zugangsprüfung abgelehnt');
  assert.ok(bad((t) => t.replace(/("observability": \{\s*"enabled": )false/, '$1true')), 'gespeicherte Protokolle abgelehnt');
  assert.ok(bad((t) => t.replace(/"observability": \{[^}]*\}/, '"x": 1')), 'fehlende Protokoll-Einstellung abgelehnt');
  // Die echte Clon-Konfiguration (falls eingerichtet) muss alle Regeln erfüllen und ist nicht im Repo
  const real = path.join(W, 'wrangler.clone.jsonc');
  if (fs.existsSync(real)) assert.deepStrictEqual(C.checkCloneConfig(fs.readFileSync(real, 'utf8')), [], 'worker/wrangler.clone.jsonc');
  assert.ok(fs.readFileSync(path.join(__dirname, '../.gitignore'), 'utf8').split('\n').includes('worker/wrangler.clone.jsonc'));

  // Oberfläche: Google ausgeblendet, Hinweis zur Datentrennung
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  assert.match(app, /\$\('#google-card'\)\.hidden = !!g\.disabled/);
  assert.match(app, /p\.hidden = !!g\.disabled/);
  assert.match(fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8'), /id="dlg-multi"[\s\S]*Deine Termine, Preise und Notizen siehst nur du/);
  assert.match(fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8'), /id="dlg-multi"[\s\S]*OpenStreetMap[\s\S]*<\/dialog>/, 'Hinweis nennt die Kartendienste');
  assert.match(app, /if \(S\.data\.multiUser\) \{[^}]*kein Teilen/, 'Clon bietet kein Teilen an');
  console.log('multiuser ok');
})().catch((e) => { console.error(e); process.exit(1); });
