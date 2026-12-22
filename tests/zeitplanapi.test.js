// Zeitplanrechner speichert im eigenen Saisonplaner (worker/src/zeitplanstore.mjs + /api in worker/src/zeitplan.mjs).
// Prüft gegen eine echte SQLite-Datenbank (gleiches SQL wie D1): nur eigene Tabelle `zeitplaene`, Planer-Daten unberührt,
// nur PLANER_EMAILS, Schutz gegen fremde Seiten, Konflikte (409), Bereinigung, Grenzen, Lesen im Planer. Nur erfundene Daten.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const ZP = require('../zeitplan/public/calc.js');
const ZPSync = require('../zeitplan/public/sync.js');

function fakeD1() {
  const sq = new DatabaseSync(':memory:');
  sq.exec(fs.readFileSync(path.join(__dirname, '../worker/migrations/0001_init.sql'), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => sq.prepare(sql).get(...args) || null,
    all: async () => ({ results: sq.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(sq.prepare(sql).run(...args).changes) } }),
    _exec: () => sq.prepare(sql).run(...args),
  });
  return { sq, prepare: (sql) => stmt(sql), batch: async (list) => { sq.exec('BEGIN'); try { for (const s of list) s._exec(); sq.exec('COMMIT'); } catch (e) { sq.exec('ROLLBACK'); throw e; } return []; } };
}

(async () => {
  const { zeitplanStore, zeitplanLinks, zeitplanPlan, zeitplanRounds, MAX_ROWS } = await import(path.join(__dirname, '../worker/src/zeitplanstore.mjs'));
  const w = (await import(path.join(__dirname, '../worker/src/zeitplan.mjs'))).default;
  const DB = fakeD1();
  const today = new Date().toISOString().slice(0, 10);
  // Planer-Daten (erfunden): ein Event mit Preisen und Notizen, ein altes Event, ein Blocker, Einstellungen
  const ev = { id: 'ev1', name: 'Test-Cup Musterstadt', start: today, end: today, fee: 999, notes: 'geheim' };
  DB.sq.prepare('INSERT INTO items (kind, id, data) VALUES (?, ?, ?)').run('event', 'ev1', JSON.stringify(ev));
  DB.sq.prepare('INSERT INTO items (kind, id, data) VALUES (?, ?, ?)').run('event', 'evalt', JSON.stringify({ id: 'evalt', name: 'Uralt', start: '2001-01-01', end: '2001-01-02' }));
  DB.sq.prepare('INSERT INTO items (kind, id, data) VALUES (?, ?, ?)').run('blocker', 'bl1', JSON.stringify({ id: 'bl1', reason: 'Urlaub' }));
  DB.sq.prepare('INSERT INTO kv (k, v) VALUES (?, ?)').run('settings', '{"x":1}');
  const before = JSON.stringify([DB.sq.prepare('SELECT * FROM items ORDER BY kind, id').all(), DB.sq.prepare('SELECT * FROM kv').all()]);

  // Planer liest ohne Tabelle: leer, kein Fehler
  assert.deepStrictEqual(await zeitplanLinks(DB), []);

  // ---------- Speicher direkt
  const st = zeitplanStore(DB);
  const z = ZP.example(); z.id = 'abcd1234'; z.name = 'Cup <b>2027</b>';
  assert.deepStrictEqual(await st.list(), []);
  const r1 = await st.put('abcd1234', { zeitplan: Object.assign({}, z, { evil: 'x', days: z.days.map((d) => Object.assign({}, d, { hack: 1 })) }), eventId: 'ev1', base: null });
  assert.match(r1.updated, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
  let got = await st.get('abcd1234');
  assert.strictEqual(got.eventId, 'ev1');
  assert.strictEqual(got.name, 'Cup <b>2027</b>', 'Name als Text gespeichert (Escaping beim Anzeigen)');
  assert.ok(!('evil' in got.zeitplan) && !('hack' in got.zeitplan.days[0]), 'Unbekanntes fällt weg (ZP.sanitize)');
  assert.ok(!('eventId' in got.zeitplan), 'Verknüpfung nur in der Spalte, nicht im Zeitplan');
  assert.deepStrictEqual(ZP.sanitize(got.zeitplan).days, ZP.sanitize(z).days);
  // Konflikte
  await assert.rejects(() => st.put('abcd1234', { zeitplan: z, eventId: 'ev1', base: null }), (e) => e.status === 409, 'ohne Stand → 409');
  await assert.rejects(() => st.put('abcd1234', { zeitplan: z, eventId: 'ev1', base: '2000-01-01T00:00:00.000Z' }), (e) => e.status === 409, 'alter Stand → 409');
  const r2 = await st.put('abcd1234', { zeitplan: z, eventId: 'ev1', base: r1.updated });
  assert.ok(r2.updated > r1.updated, 'jede Änderung bekommt einen neuen, späteren Stand');
  await assert.rejects(() => st.put('abcd1234', { zeitplan: z, base: r1.updated }), (e) => e.status === 409);
  const r3 = await st.put('abcd1234', { zeitplan: z, eventId: 'gibtsnicht', base: 'egal', force: true });
  assert.ok(r3.updated > r2.updated, 'force überschreibt');
  assert.strictEqual((await st.get('abcd1234')).eventId, '', 'unbekanntes Event → keine Verknüpfung');
  // Ungültiges
  await assert.rejects(() => st.put('../x', { zeitplan: z }), (e) => e.status === 400);
  await assert.rejects(() => st.put('abcd9999', { zeitplan: { days: 'x' } }), (e) => e.status === 400);
  await assert.rejects(() => st.put('abcd9999', null), (e) => e.status === 400);
  await assert.rejects(() => st.get("x' OR 1=1"), (e) => e.status === 400);
  await assert.rejects(() => st.get('nichtda1'), (e) => e.status === 404);
  // Events: nur ID, Name, Datum, nur aktuelle
  const evs = await st.events();
  assert.deepStrictEqual(evs, [{ id: 'ev1', name: 'Test-Cup Musterstadt', start: today, end: today }], 'keine Preise/Notizen, keine alten Events');
  // Planer-Daten unverändert
  assert.strictEqual(JSON.stringify([DB.sq.prepare('SELECT * FROM items ORDER BY kind, id').all(), DB.sq.prepare('SELECT * FROM kv').all()]), before, 'items/kv nie verändert');
  // Grenze Anzahl
  for (let i = 0; i < MAX_ROWS - 1; i++) DB.sq.prepare("INSERT INTO zeitplaene (id, name, event_id, updated, data) VALUES (?, 'x', NULL, '2020-01-01T00:00:00.000Z', '{}')").run('fill' + String(i).padStart(4, '0'));
  await assert.rejects(() => st.put('neu00001', { zeitplan: z }), (e) => e.status === 409 && /Höchstens/.test(e.message));
  await st.put('abcd1234', { zeitplan: z, base: r3.updated }); // vorhandene weiter änderbar
  DB.sq.exec("DELETE FROM zeitplaene WHERE id LIKE 'fill%'");

  // ---------- Worker-API (Testmodus nur auf localhost)
  const assets = { fetch: async () => new Response('<!DOCTYPE html>', { headers: { 'Content-Type': 'text/html' } }) };
  const env = { ASSETS: assets, DEV_BYPASS_ACCESS: '1', DB, PLANER_EMAILS: 'Lokal@Test' };
  const call = (method, p, body, headers) => w.fetch(new Request('http://localhost:8787/api' + p, {
    method, headers: Object.assign({ 'X-Zeitplan': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}, headers || {}),
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  }), env);
  let r = await call('GET', '/me');
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(await r.json(), { planer: true });
  assert.match(r.headers.get('Content-Type'), /application\/json/);
  assert.strictEqual(r.headers.get('Cache-Control'), 'no-store');
  r = await call('GET', '/zeitplaene');
  assert.deepStrictEqual((await r.json()).items.map((x) => x.id), ['abcd1234']);
  r = await call('GET', '/events');
  assert.deepStrictEqual((await r.json()).events.map((x) => x.id), ['ev1']);
  // Schutz: ohne eigenen Header, fremde Herkunft, kein JSON
  r = await w.fetch(new Request('http://localhost:8787/api/zeitplaene/abcd1234', { method: 'DELETE' }), env);
  assert.strictEqual(r.status, 403, 'ohne X-Zeitplan kein Löschen');
  r = await call('DELETE', '/zeitplaene/abcd1234', undefined, { Origin: 'https://boese.example' });
  assert.strictEqual(r.status, 403, 'fremde Herkunft');
  r = await call('PUT', '/zeitplaene/abcd1234', 'x', { 'Content-Type': 'text/plain' });
  assert.strictEqual(r.status, 415);
  r = await call('PUT', '/zeitplaene/abcd1234', '{kaputt');
  assert.strictEqual(r.status, 400);
  r = await call('PUT', '/zeitplaene/abcd1234', 'x'.repeat(400001));
  assert.strictEqual(r.status, 413);
  assert.ok((await call('GET', '/zeitplaene')).ok, 'nach Abweisungen noch alles da');
  r = await call('POST', '/zeitplaene', {});
  assert.strictEqual(r.status, 404);

  // Zusammenspiel mit dem Rechner (sync.js) über die echte API
  const fetchFn = (url, init) => w.fetch(new Request('http://localhost:8787' + url, init), env);
  const apiC = ZPSync.createApi(fetchFn, ZP);
  assert.deepStrictEqual(await apiC.me(), { planer: true });
  const z2 = ZP.example(); z2.id = 'zz990011'; z2.eventId = 'ev1';
  const p1 = await apiC.put(z2, '', false);
  const doc = await apiC.get('zz990011');
  assert.strictEqual(doc.zeitplan.eventId, 'ev1');
  assert.strictEqual(doc.updated, p1.updated);
  await assert.rejects(() => apiC.put(z2, '2000-01-01T00:00:00.000Z', false), (e) => e.conflict === true);
  const p2 = await apiC.put(z2, p1.updated, false);
  await apiC.put(z2, 'egal', true);
  assert.ok((await apiC.list()).some((x) => x.id === 'zz990011' && x.eventId === 'ev1'));
  assert.deepStrictEqual((await apiC.events()).map((x) => x.id), ['ev1']);
  await apiC.del('zz990011');
  assert.ok(!(await apiC.list()).some((x) => x.id === 'zz990011'));
  assert.ok(p2.updated);

  // andere Personen: nur „planer: false“, sonst nichts
  const env2 = Object.assign({}, env, { PLANER_EMAILS: 'jemand@example.org' });
  r = await w.fetch(new Request('http://localhost:8787/api/me', { headers: { 'X-Zeitplan': '1' } }), env2);
  assert.deepStrictEqual(await r.json(), { planer: false });
  for (const p of ['/zeitplaene', '/events', '/zeitplaene/abcd1234']) {
    r = await w.fetch(new Request('http://localhost:8787/api' + p), env2);
    assert.strictEqual(r.status, 403, 'nicht freigegeben: ' + p);
  }
  r = await w.fetch(new Request('http://localhost:8787/api/me'), Object.assign({}, env, { PLANER_EMAILS: '' }));
  assert.deepStrictEqual(await r.json(), { planer: false }, 'ohne Liste: niemand');
  // ohne Datenbank: 404 → Rechner läuft nur im Browser
  r = await w.fetch(new Request('http://localhost:8787/api/me'), { ASSETS: assets, DEV_BYPASS_ACCESS: '1', PLANER_EMAILS: 'lokal@test' });
  assert.strictEqual(r.status, 404);
  // ohne Anmeldung: JSON-403, keine Daten
  r = await w.fetch(new Request('https://zeitplan.comptools.cloud/api/zeitplaene'), Object.assign({}, env, { DEV_BYPASS_ACCESS: '', ACCESS_TEAM_DOMAIN: 'https://t.cloudflareaccess.com', ACCESS_AUD: 'a', ALLOWED_EMAILS: 'a@example.org' }));
  assert.strictEqual(r.status, 403);
  assert.ok(!(await r.text()).includes('abcd1234'));

  // ---------- Planer liest (nur verknüpfte, nur Kennung/Name/Stand)
  await st.put('abcd1234', { zeitplan: z, eventId: 'ev1', force: true });
  const links = await zeitplanLinks(DB);
  assert.deepStrictEqual(links.map((x) => [x.id, x.eventId, x.name]), [['abcd1234', 'ev1', 'Cup <b>2027</b>']]);
  assert.deepStrictEqual(Object.keys(links[0]).sort(), ['eventId', 'id', 'name', 'updated']);
  const idx = fs.readFileSync(path.join(__dirname, '../worker/src/index.js'), 'utf8');
  const multiAt = idx.indexOf('if (multi(env))'), linkAt = idx.indexOf("'/api/zeitplan-links'");
  assert.ok(linkAt > multiAt && idx.indexOf('return core.handle', multiAt) < linkAt, 'Clon (multi) kommt nie an die Zeitplan-Links');
  assert.ok(/env\.ZEITPLAN_ORIGIN && request\.method === 'GET'/.test(idx), 'nur lesen, nur wenn eingeschaltet');
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const fn = app.slice(app.indexOf('function zeitplanLinks('), app.indexOf('function setData('));
  assert.ok(/esc\(S\.zp\.origin \+ '\/#' \+ z\.id\)/.test(fn) && /esc\(z\.name\)/.test(fn) && /noopener noreferrer/.test(fn), 'Links escaped, eigenes Fenster');
  assert.ok(/\^https:\\\/\\\/\[a-z0-9\.-\]\+\$/.test(app), 'nur https-Adresse des Rechners');
  // ---------- Planer liest den fertig gerechneten Ablauf (Vorschau, „In Ablauf übernehmen“) – nur verknüpfte Zeitpläne
  const zpp = await zeitplanPlan(DB, 'abcd1234');
  assert.strictEqual(zpp.eventId, 'ev1');
  assert.deepStrictEqual(zpp.days, ZP.toPlanItems(ZP.sanitize(z)).days, 'gleiche Zeiten wie im Rechner');
  assert.deepStrictEqual(Object.keys(zpp).sort(), ['days', 'eventId', 'id', 'name']);
  assert.strictEqual(await zeitplanPlan(DB, 'nichtda1'), null);
  assert.strictEqual(await zeitplanPlan(DB, "x' OR 1=1 --"), null, 'ungültige Kennung');
  await st.put('unlink01', { zeitplan: z, force: true });
  assert.strictEqual(await zeitplanPlan(DB, 'unlink01'), null, 'nicht verknüpfte Zeitpläne liest der Planer nicht');
  // Showcaller: Runden mit Eingaben (nur verknüpfte, Kennung streng geprüft, Clon kommt nicht dran)
  const zr = await zeitplanRounds(DB, 'abcd1234');
  const plan0 = ZP.toPlanItems(ZP.sanitize(z));
  assert.ok(zr.rounds.length >= 1 && zr.rounds.every((r) => r.fmt && /^\d{2}:\d{2}$/.test(r.start) && Array.isArray(r.cats)), 'Runden mit Format, Beginn, Kategorien');
  assert.ok(zr.rounds.every((r) => plan0.days.some((d) => d.items.some((x) => x.t === r.start && x.text === r.title))), 'gleicher Beginn wie im Rechner');
  assert.strictEqual(await zeitplanRounds(DB, 'unlink01'), null);
  assert.strictEqual(await zeitplanRounds(DB, "x' OR 1=1 --"), null);
  assert.ok(idx.includes('/api\\/zeitplan-rounds\\/([a-z0-9]{4,24})$/') && idx.indexOf('return core.handle', multiAt) < idx.indexOf('zeitplanRounds(env.DB'), 'Clon (multi) kommt nie an die Runden');
  assert.ok(idx.includes('/api\\/zeitplan-plan\\/([a-z0-9]{4,24})$/') && idx.indexOf('return core.handle', multiAt) < idx.indexOf('zeitplanPlan(env.DB'), 'Clon (multi) kommt nie an den Ablauf; Kennung streng geprüft');
  // Planer prüft die Antwort selbst (nur erwartete Felder, Längen begrenzt)
  const L = require('../public/lib.js');
  const cl = L.zpPlanClean({ name: 'X', evil: 1, days: [{ date: '2027-05-01', items: [{ t: '09:00', dur: 30, text: 'Quali', fix: true, html: '<b>' }, { t: '9 Uhr', text: 'kaputt' }, { t: '10:00', dur: -5, text: 'a'.repeat(500) }] }, { date: 'nope', items: 'x' }] });
  assert.deepStrictEqual(cl, { name: 'X', days: [{ date: '2027-05-01', items: [{ t: '09:00', text: 'Quali', dur: 30, fix: true }, { t: '10:00', text: 'a'.repeat(200), dur: 0, fix: false }] }, { date: '', items: [] }] });
  assert.strictEqual(L.zpPlanClean({ days: 'x' }), null);
  assert.strictEqual(L.zpPlanClean(null), null);
  // Zieltage: gleiches Datum im Event (ab Anreisetag), ohne Datum n-ter Wettkampftag, außerhalb → wählen
  const evx = { start: '2027-05-01', end: '2027-05-02' };
  const g = L.zpSchedGroups([{ name: 'A', days: [
    { date: '2027-05-02', items: [{ t: '09:00', text: 'Finale', dur: 60, fix: true }] },
    { date: '2027-04-30', items: [{ t: '18:00', text: 'Technical Meeting', dur: 0, fix: false }] },
    { date: '2027-06-01', items: [{ t: '09:00', text: 'Woanders', dur: 0, fix: false }] },
    { date: '', items: [] }] }, { name: 'B', days: [{ date: '', items: [{ t: '10:00', text: 'x', dur: 0, fix: false }] }, { date: '', items: [{ t: '11:00', text: 'y', dur: 0, fix: false }] }, { date: '', items: [{ t: '12:00', text: 'z', dur: 0, fix: false }] }] }], evx);
  assert.deepStrictEqual(g.map((x) => x.target), ['2027-05-02', '2027-04-30', '', '2027-05-01', '2027-05-02', '']);
  assert.ok(g[0].label.startsWith('A · ') && g[0].items[0].zp && g[0].items[0].on && g[0].items[0].fix);
  // Übernahme in den Ablauf: Dauer und „fest“ kommen mit, Texte nie als HTML
  const take = app.slice(app.indexOf('function takeSched('), app.indexOf('// ---------- Team-Link'));
  assert.ok(/x\.zp \? \{ text: x\.text, dur: x\.dur \}/.test(take) && /x\.zp && x\.fix \? \{ fix: true \}/.test(take));
  const pv = app.slice(app.indexOf('function zpPreviewHtml('), app.indexOf('async function loadZpPreview('));
  assert.ok(/esc\(x\.text\)/.test(pv) && /esc\(x\.t\)/.test(pv) && /esc\(p\.name\)/.test(pv), 'Vorschau escaped');
  // Modul fasst items/kv nicht schreibend an
  const src = fs.readFileSync(path.join(__dirname, '../worker/src/zeitplanstore.mjs'), 'utf8');
  assert.ok(!/(INSERT|UPDATE|DELETE|DROP|ALTER)[^;`']*\b(items|kv)\b/i.test(src), 'zeitplanstore schreibt nie in items/kv');
  // Vorlage ohne echte Werte
  const tpl = fs.readFileSync(path.join(__dirname, '../worker/wrangler.zeitplan.template.jsonc'), 'utf8');
  assert.ok(tpl.includes('"__PLANER_EMAILS__"') && tpl.includes('"__DATABASE_ID__"'));
  console.log('zeitplanapi ok');
})().catch((e) => { console.error(e); process.exit(1); });
