// Sicherheit und Datenschutz auf HTTP-Ebene (core.handle): Schreibschutz, Sperren gegen Durchprobieren,
// keine Geheimnisse im Browser, keine Preise in Kalender/Teilen/PDF ohne Preise, Sicherheits-Header.
const core = require('../core.js');
const assert = require('assert');

let db = core.normalizeDb({});
const kv = new Map();
let google = { clientId: 'id.apps.googleusercontent.com', clientSecret: 'GSECRET-xyz', refreshToken: 'RTOKEN-abc', accessToken: 'ATOKEN-def', calendarId: 'cal' };
const store = {
  async load() { return db; },
  async putEvent(e) { const i = db.events.findIndex((x) => x.id === e.id); if (i >= 0) db.events[i] = e; else db.events.push(e); },
  async delEvent(id) { db.events = db.events.filter((e) => e.id !== id); }, async putBlocker(b) { db.blockers.push(b); }, async delBlocker() {},
  async putSettings(s) { db.settings = s; }, async replaceAll(n) { db = n; },
  async getGoogle() { return google; }, async putGoogle(g) { google = g; },
  async getKv(k) { return kv.has(k) ? JSON.parse(JSON.stringify(kv.get(k))) : null; }, async putKv(k, v) { kv.set(k, JSON.parse(JSON.stringify(v))); },
};
// wie D1: atomarer Zähler
const atomicStore = { ...store, async incrKv(k) { const cur = kv.get('' + k) || { n: 0, until: 0 }; const n = (cur.n || 0) + 1; kv.set(k, { ...cur, n }); return n; } };
const files = { '/teilen/index.html': 'SHAREPAGE', '/lib.js': 'LIB', '/teilen/teilen.js': 'TJS', '/app.css': 'CSS', '/index.html': 'APP' };
const ctx = { store, mode: 'cloud', shareOrigin: 'https://teilen.test', staticFile: async (p) => (files[p] ? new Response(files[p]) : null), template: async () => '<script>__DATA__</script>' };
const pub = { ...ctx, store: atomicStore, public: true };
const H = { 'X-Planer': '1', 'Content-Type': 'application/json' };
async function call(c, method, path, body, headers = H, host = 'https://planer.test') {
  const r = await core.handle(new Request(host + path, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), c);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, j, t, h: r.headers };
}

(async () => {
  // ---------- Schreibschutz (CSRF): ohne X-Planer oder von fremder Seite nichts ändern
  assert.strictEqual((await call(ctx, 'POST', '/api/events', { name: 'X', start: '2027-01-01' }, { 'Content-Type': 'application/json' })).status, 403);
  assert.strictEqual((await call(ctx, 'POST', '/api/events', { name: 'X', start: '2027-01-01' }, { ...H, Origin: 'https://evil.test' })).status, 403);
  assert.strictEqual((await call(ctx, 'PUT', '/api/settings', { anreiseFee: 1 }, { 'Content-Type': 'text/plain' })).status, 403);
  assert.strictEqual((await call(ctx, 'POST', '/api/import', { events: [], blockers: [] }, {})).status, 403);
  assert.strictEqual(db.events.length, 0);

  // ---------- Ungültige Anfragen: 400 statt Serverfehler
  // gültiges JSON, aber kein Objekt: nie Serverfehler (ergänzt 15.12.2026)
  for (const bad of ['null', '5', '"x"', '[]', 'true']) {
    for (const [m, p] of [['POST', '/api/events'], ['PUT', '/api/settings'], ['POST', '/api/import'], ['POST', '/api/blockers']])
      assert.ok((await call(ctx, m, p, bad, H)).status < 500, `Serverfehler bei ${m} ${p} mit ${bad}`);
    for (const p of ['/teilen/api/' + 'Q'.repeat(40), '/teilen/api/' + 'Q'.repeat(40) + '/todo'])
      assert.ok((await call(pub, 'POST', p, bad, H, 'https://teilen.test')).status < 500, `Serverfehler öffentlich ${p} mit ${bad}`);
  }
  assert.strictEqual((await call(ctx, 'POST', '/api/events', '{kaputt', H)).status, 400);
  assert.strictEqual((await call(ctx, 'PUT', '/api/settings', 'x'.repeat(2e6 + 10), H)).status, 400);

  // ---------- Event mit Preisen, Notizen, Kontakt anlegen
  let r = await call(ctx, 'POST', '/api/events', { name: 'Lead Cup', location: 'Augsburg', start: '2027-05-15', end: '2027-05-16', role: 'jury', status: 'zusage', dayRate: 98761, notes: 'GEHEIMNOTIZ', contact: { name: 'Kontakt Person', phone: '0151 000', email: 'k@example.com' }, hotel: { status: 'organizer', name: 'Hotel Z' }, travel: { km: 100, bahn: 13579 } });
  assert.strictEqual(r.status, 200);
  const id = r.j.event.id;
  await call(ctx, 'PUT', '/api/settings', { roles: db.settings.roles.map((x) => ({ ...x, rate: 87651, aufbauRate: 76541 })), anreiseFee: 65431 });

  // ---------- Browser bekommt keine Geheimnisse
  r = await call(ctx, 'GET', '/api/data', undefined, {});
  for (const secret of ['GSECRET-xyz', 'RTOKEN-abc', 'ATOKEN-def']) assert.ok(!r.t.includes(secret), 'Google-Geheimnis im Browser: ' + secret);
  await call(ctx, 'POST', `/api/events/${id}/guests`, { name: 'Gast', password: 'geheim-123' });
  r = await call(ctx, 'GET', '/api/data', undefined, {});
  const ev = r.j.events.find((e) => e.id === id);
  assert.ok(ev.guests[0].token && !('hash' in ev.guests[0]) && !('salt' in ev.guests[0]), 'kein Passwort-Hash im Browser');
  const token = ev.guests[0].token;
  // Kalender-Abo: Passwort nur einmal in der Antwort, danach nie wieder
  r = await call(ctx, 'POST', '/api/calfeed/voll', {});
  const feedPw = r.j.feedSecret.password, feedUrl = r.j.calfeed.voll.url;
  assert.ok(feedPw && feedUrl);
  r = await call(ctx, 'GET', '/api/data', undefined, {});
  assert.ok(!r.t.includes(feedPw), 'Abo-Passwort darf später nicht mehr im Browser auftauchen');
  assert.ok(!JSON.stringify(r.j.calfeed).includes('hash'), 'kein Abo-Hash im Browser');

  // ---------- Sicherheits-Header
  r = await call(ctx, 'GET', '/api/data', undefined, {});
  assert.match(r.h.get('content-security-policy'), /default-src 'self'.*script-src 'self'.*frame-ancestors 'none'/);
  assert.ok(!/unsafe-inline|unsafe-eval/.test(r.h.get('content-security-policy')), 'kein unsafe-inline/eval');
  assert.strictEqual(r.h.get('x-frame-options'), 'DENY');
  assert.strictEqual(r.h.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(r.h.get('cache-control'), 'no-store', 'Daten nie zwischenspeichern');
  assert.strictEqual(r.h.get('referrer-policy'), 'no-referrer');
  assert.match(r.h.get('x-robots-tag'), /noindex/);

  // ---------- Öffentlicher Teilen-Worker: nur Teilen, sonst nichts
  for (const p of ['/api/data', '/export/backup', '/export/ics', '/export/csv', '/export/reisekosten.xlsx', '/print?kind=steuer', '/print', '/', '/index.html', '/datenschutz.html', '/oauth/callback', '/api/google/connect', '/teilen/../api/data', '/teilen/%2e%2e/api/data']) {
    const x = await call(pub, 'GET', p, undefined, {}, 'https://teilen.test');
    assert.ok(x.status === 404 || x.status === 400, 'öffentlich erreichbar: ' + p + ' → ' + x.status);
    assert.ok(!x.t.includes('Lead Cup') && !x.t.includes('98761'), 'Daten öffentlich: ' + p);
  }
  for (const [m, p] of [['PUT', '/api/settings'], ['POST', '/api/events'], ['POST', '/api/import'], ['DELETE', '/api/events/' + id], ['POST', `/api/events/${id}/guests`], ['POST', `/api/events/${id}/guesttodos`], ['POST', '/api/calfeed/voll']]) {
    assert.strictEqual((await call(pub, m, p, {}, H, 'https://teilen.test')).status, 404, 'öffentlich schreibbar: ' + m + ' ' + p);
  }
  assert.strictEqual(db.events.length, 1);

  // ---------- Personen-Link: keine Preise/Notizen/Kontakte, Hotel nur mit Freigabe
  r = await call(pub, 'POST', '/teilen/api/' + token, { password: 'geheim-123' }, H, 'https://teilen.test');
  assert.strictEqual(r.status, 200);
  const shownTxt = JSON.stringify({ ...r.j, session: '' });
  for (const bad of ['98761', '87651', 'GEHEIMNOTIZ', 'Kontakt Person', '0151', 'k@example.com', 'Hotel Z', 'share', 'hash', '13579']) assert.ok(!shownTxt.includes(bad), 'geteilt sichtbar: ' + bad);
  // unbekannter Link: gleiche Antwort wie falsches Passwort
  const unknown = await call(pub, 'POST', '/teilen/api/' + 'Z'.repeat(40), { password: 'geheim-123' }, H, 'https://teilen.test');
  const wrong = await call(pub, 'POST', '/teilen/api/' + token, { password: 'falsch-0' }, H, 'https://teilen.test');
  assert.deepStrictEqual([unknown.status, unknown.j], [wrong.status, wrong.j], 'Antwort verrät nicht, ob der Link existiert');
  assert.ok(![...kv.keys()].some((k) => k.includes('Z'.repeat(40))), 'unbekannte Links legen keine Einträge an');

  // ---------- Sperre: auch 30 parallele Versuche testen höchstens 5 Passwörter
  kv.delete('sharefail:' + token);
  const tries = await Promise.all(Array.from({ length: 30 }, (_, i) => call(pub, 'POST', '/teilen/api/' + token, { password: i === 29 ? 'geheim-123' : 'falsch' + i }, H, 'https://teilen.test')));
  const checked = tries.filter((x) => x.status !== 429).length;
  assert.ok(checked <= 5, `parallel ${checked} Passwörter geprüft (max. 5)`);
  // während der Sperre hilft auch das richtige Passwort nicht
  assert.strictEqual((await call(pub, 'POST', '/teilen/api/' + token, { password: 'geheim-123' }, H, 'https://teilen.test')).status, 429);
  // Erfolg setzt den Zähler zurück
  kv.delete('sharefail:' + token);
  for (let i = 0; i < 3; i++) await call(pub, 'POST', '/teilen/api/' + token, { password: 'nein' + i }, H, 'https://teilen.test');
  assert.strictEqual((await call(pub, 'POST', '/teilen/api/' + token, { password: 'geheim-123' }, H, 'https://teilen.test')).status, 200);
  assert.strictEqual(kv.get('sharefail:' + token).n, 0);
  // ohne atomaren Zähler (lokale Version) funktioniert die Sperre ebenso
  kv.delete('sharefail:' + token);
  const pubPlain = { ...pub, store };
  for (let i = 0; i < 5; i++) assert.strictEqual((await call(pubPlain, 'POST', '/teilen/api/' + token, { password: 'x' + i }, H, 'https://teilen.test')).status, 403);
  assert.strictEqual((await call(pubPlain, 'POST', '/teilen/api/' + token, { password: 'geheim-123' }, H, 'https://teilen.test')).status, 429);

  // ---------- Kalender-Abo: Basic-Auth, Sperre nach Fehlversuchen, keine Preise
  const feedPath = new URL(feedUrl).pathname;
  const basic = (u, p) => ({ Authorization: 'Basic ' + Buffer.from(u + ':' + p).toString('base64') });
  assert.strictEqual((await call(pub, 'GET', feedPath, undefined, {}, 'https://teilen.test')).status, 401);
  for (let i = 0; i < 3; i++) await call(pub, 'GET', feedPath, undefined, {}, 'https://teilen.test');
  assert.ok(!kv.get('calfail:voll') || !kv.get('calfail:voll').n, 'Abfrage ohne Passwort zählt nicht als Fehlversuch');
  r = await call(pub, 'GET', feedPath, undefined, basic('planer', feedPw), 'https://teilen.test');
  assert.strictEqual(r.status, 200);
  assert.ok(r.t.includes('BEGIN:VCALENDAR') && r.t.includes('Lead Cup'));
  for (const bad of ['98761', '87651', '76541', '65431', 'GEHEIMNOTIZ', '€']) assert.ok(!r.t.includes(bad), 'Abo enthält ' + bad);
  assert.strictEqual((await call(pub, 'GET', feedPath, undefined, basic('jemand', feedPw), 'https://teilen.test')).status, 401, 'falscher Benutzer');
  assert.strictEqual((await call(pub, 'GET', feedPath.replace(/(.)\.ics$/, (_, c) => (c === 'A' ? 'B' : 'A') + '.ics'), undefined, basic('planer', feedPw), 'https://teilen.test')).status, 404);
  const ftries = await Promise.all(Array.from({ length: 25 }, (_, i) => call(pub, 'GET', feedPath, undefined, basic('planer', 'falsch' + i), 'https://teilen.test')));
  assert.ok(ftries.filter((x) => x.status === 401).length <= 10, 'Abo: höchstens 10 Versuche');
  assert.strictEqual((await call(pub, 'GET', feedPath, undefined, basic('planer', feedPw), 'https://teilen.test')).status, 429, 'Abo gesperrt');

  // ---------- Keine Namen/Kontaktdaten anderer Personen im Kalender (Google, Abo, Datei) – Entscheidung 14.12.2026
  {
    const icsC = core.buildIcs(db, 'voll') + core.buildIcs(db, 'kompakt');
    const gC = core.calendarItems(db).concat(core.calendarItems(db, 'kompakt')).map((it) => JSON.stringify(core.Google.body ? core.Google.body(it) : it)).join('');
    for (const bad of ['Kontakt Person', '0151 000', 'k@example.com', 'Ansprechpartner']) {
      assert.ok(!icsC.includes(bad), 'Kalenderdatei/Abo enthält ' + bad);
      assert.ok(!gC.includes(bad), 'Google-Termin enthält ' + bad);
    }
  }

  // ---------- Exporte ohne Preise
  const icsAll = core.buildIcs(db, 'voll') + core.buildIcs(db, 'kompakt');
  for (const bad of ['98761', '87651', 'GEHEIMNOTIZ']) assert.ok(!icsAll.includes(bad), 'Kalender enthält ' + bad);
  const g = core.calendarItems(db).map((it) => JSON.stringify(core.Google.body ? core.Google.body(it) : it)).join('');
  for (const bad of ['98761', '87651', 'GEHEIMNOTIZ']) assert.ok(!g.includes(bad), 'Google-Termin enthält ' + bad);
  r = await call(ctx, 'GET', '/print?year=2027&prices=0', undefined, {});
  for (const bad of ['98761', '87651', '76541', '65431', 'GEHEIMNOTIZ', 'Kontakt Person', 'refreshToken', 'GSECRET']) assert.ok(!r.t.includes(bad), 'PDF ohne Preise enthält ' + bad);
  r = await call(ctx, 'GET', '/print?kind=steuer&year=2027', undefined, {});
  for (const bad of ['98761', '87651', 'GEHEIMNOTIZ', 'Kontakt Person', 'share']) assert.ok(!r.t.includes(bad), 'Reisekosten-PDF enthält ' + bad);
  // Druckdaten: kein ausbrechendes </script>
  await call(ctx, 'PUT', '/api/events/' + id, { name: 'X</script><script>alert(1)</script>' });
  r = await call(ctx, 'GET', '/print?year=2027&prices=1', undefined, {});
  assert.ok(!r.t.includes('</script><script>alert'), 'HTML-Ausbruch im Druck');

  // ---------- Google-Verbindung: nur Kalender-Scope für eigene Kalender
  r = await core.handle(new Request('https://planer.test/api/google/connect'), ctx);
  const loc = r.headers.get('location');
  assert.match(loc, /^https:\/\/accounts\.google\.com\//);
  const scope = new URL(loc).searchParams.get('scope');
  assert.strictEqual(scope, 'https://www.googleapis.com/auth/calendar.app.created', 'nur eigener Kalender');
  assert.strictEqual(new URL(loc).searchParams.get('code_challenge_method'), 'S256');
  // Rückruf mit falschem state wird abgelehnt
  r = await core.handle(new Request('https://planer.test/oauth/callback?code=x&state=falsch'), ctx);
  assert.match(r.headers.get('location'), /google=fehler/);

  console.log('security ok');
})().catch((e) => { console.error(e); process.exit(1); });
