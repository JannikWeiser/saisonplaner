// Weitere Einnahmen (ohne Event) für die Kalkulation, Entscheidung 15.12.2026:
// Liste in Finanzen (Datum, Bezeichnung, Betrag, fest/möglich), feste zählen zu den Einnahmen und in den Saisonvergleich,
// nie in Kalender, Teilen oder Druck ohne Preise.
const assert = require('assert');
const core = require('../core.js');
const L = require('../public/lib.js');

// ---------- Prüfung der Eingaben
const clean = L.cleanExtraIncome([
  { id: 'b2', date: '2027-03-10', name: '  Kurs  ', amount: '150.555', status: 'moeglich' },
  { id: 'a1', date: '2027-02-01', name: 'Vortrag', amount: 200, status: 'quatsch' },
  { id: 'a1', date: '2027-02-02', name: 'doppelt', amount: 1 },
  { id: 'BAD!', date: '2027-02-01', amount: 5 },
  { id: 'c3', date: '2027-02-30', amount: 5 },
  { id: 'd4', date: '2027-04-01', amount: -50 },
  null, 'x',
]);
assert.deepStrictEqual(clean, [
  { id: 'a1', date: '2027-02-01', name: 'Vortrag', amount: 200, status: 'fest' },
  { id: 'b2', date: '2027-03-10', name: 'Kurs', amount: 150.56, status: 'moeglich' },
  { id: 'd4', date: '2027-04-01', name: '', amount: 0, status: 'fest' },
]);
assert.deepStrictEqual(L.cleanExtraIncome('kaputt'), []);
assert.strictEqual(L.cleanExtraIncome(Array.from({ length: 600 }, (_, i) => ({ id: 'x' + i, date: '2027-01-01', amount: 1 }))).length, 500);
assert.deepStrictEqual(core.normalizeSettings({}).extraIncome, []);
assert.deepStrictEqual(core.normalizeSettings({ extraIncome: clean }).extraIncome, clean);

// ---------- Kalkulation: feste zählen, mögliche nicht; Ø pro Einsatztag nur aus Events
const st = core.normalizeSettings({ extraIncome: [
  { id: 'k1', date: '2027-06-01', name: 'Kurs', amount: 300, status: 'fest' },
  { id: 'k2', date: '2027-07-01', name: 'Vielleicht', amount: 1000, status: 'moeglich' },
  { id: 'k3', date: '2028-01-05', name: 'Nächstes Jahr', amount: 70, status: 'fest' },
] });
assert.deepStrictEqual(L.extraIn(st, 2027).map((x) => x.id), ['k1', 'k2']);
assert.deepStrictEqual(L.extraIn(st, '2028').map((x) => x.id), ['k3']);
const ev = { id: 'e1', name: 'Cup', start: '2027-05-15', end: '2027-05-15', status: 'zusage', role: 'jury', dayRate: 100 };
const s = L.seasonStats([ev], [], st, 2027);
const base = L.seasonStats([ev], [], core.normalizeSettings({}), 2027);
assert.strictEqual(s.extra, 300);
assert.strictEqual(s.income, base.income + 300);
assert.strictEqual(s.eventIncome, base.income);
assert.strictEqual(s.perDay, base.perDay, 'weitere Einnahmen verfälschen den Tagesschnitt nicht');
assert.strictEqual(L.seasonStats([], [], st, 2028).income, 70);

// ---------- Speichern über die Schnittstelle und Datenschutz
let db = core.normalizeDb({});
const store = {
  async load() { return db; }, async putEvent(e) { db.events.push(e); }, async putSettings(x) { db.settings = x; }, async replaceAll(n) { db = n; },
  async getKv() { return null; }, async putKv() {}, async getGoogle() { return null; }, async putGoogle() {},
};
const ctx = { store, mode: 'cloud', template: async () => '<script>__DATA__</script>', staticFile: async () => null };
const H = { 'X-Planer': '1', 'Content-Type': 'application/json' };
const call = async (method, path, body) => {
  const r = await core.handle(new Request('https://planer.test' + path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) }), ctx);
  return { status: r.status, t: await r.text() };
};
(async () => {
  let r = await call('PUT', '/api/settings', { extraIncome: [{ id: 'g1', date: '2027-05-20', name: 'GEHEIMKURS', amount: 98765, status: 'fest' }, { id: 'zz', date: 'nix', amount: 1 }] });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(JSON.parse(r.t).settings.extraIncome, [{ id: 'g1', date: '2027-05-20', name: 'GEHEIMKURS', amount: 98765, status: 'fest' }]);
  r = await call('POST', '/api/events', { name: 'Lead Cup', start: '2027-05-15', end: '2027-05-16', role: 'jury', status: 'zusage' });
  assert.strictEqual(r.status, 200);
  const evId = JSON.parse(r.t).event.id;

  // Andere Einstellungen speichern lässt die Liste stehen
  await call('PUT', '/api/settings', { anreiseFee: 30 });
  assert.strictEqual(db.settings.extraIncome.length, 1);

  // Nie im Kalender, im Druck ohne Preise oder in der geteilten Ansicht
  for (const p of ['/export/ics', '/print?year=2027']) {
    r = await call('GET', p);
    assert.ok(!r.t.includes('GEHEIMKURS') && !r.t.includes('98765'), 'weitere Einnahmen sichtbar in ' + p);
  }
  const shared = JSON.stringify(core.sharedView(db.events.find((e) => e.id === evId), db.settings));
  assert.ok(!shared.includes('GEHEIMKURS') && !shared.includes('98765'), 'weitere Einnahmen beim Teilen');
  // Im Druck mit Preisen enthalten (für die eigene Kalkulation)
  r = await call('GET', '/print?year=2027&prices=1');
  assert.ok(r.t.includes('GEHEIMKURS') && r.t.includes('98765'));

  // Sicherung und Wiederherstellung behalten die Liste
  const backup = JSON.parse(JSON.stringify(db));
  db = core.normalizeDb({});
  r = await call('POST', '/api/import', backup);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(db.settings.extraIncome[0].name, 'GEHEIMKURS');
  console.log('extra ok');
})().catch((e) => { console.error(e); process.exit(1); });
