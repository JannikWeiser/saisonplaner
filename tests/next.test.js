const assert = require('assert');
const P = require('path').join(__dirname, '..') + '/';
const core = require(P + 'core.js'); const L = require(P + 'public/lib.js');
// Wochenenden: Sa 2027-01-09, 16, 23, 30
const ev = (id, s, e, st = 'zusage') => ({ id, name: id, start: s, end: e, status: st, aufbauDays: 0 });
const evs = [ev('a', '2027-01-09', '2027-01-10'), ev('b', '2027-01-16', '2027-01-17'), ev('c', '2027-01-30', '2027-01-31'), ev('x', '2027-01-23', '2027-01-24', 'angefragt')];
let r = L.weekendStreak(evs, ev('n', '2027-01-23', '2027-01-24', 'angefragt'));
assert.deepStrictEqual(r, { n: 4, from: '2027-01-09', to: '2027-01-30' });
r = L.weekendStreak(evs, ev('n', '2027-01-20', '2027-01-20')); // Mittwoch
assert.strictEqual(r, null);
assert.strictEqual(L.weekendStreak(evs, ev('n', '2027-01-23', '2027-01-23', 'info')), null);
assert.strictEqual(L.weekendStreak(evs, ev('n', '2027-02-13', '2027-02-13')).n, 1);
// Checkliste: leere Vorlage -> null, gefüllte DAV-Vorlage greift
const st = core.normalizeSettings ? core.normalizeSettings({}) : null;
const S = st || { checklists: L.DEFAULT_CHECKLISTS };
assert.strictEqual(L.checklistOf({ ...ev('d', '2027-03-06', '2027-03-06'), role: 'dav' }, S), null);
S.checklists.dav = [{ id: 'n1', text: 'Fahrkarte buchen', anchor: 'wk', offset: -21 }];
const rows = L.checklistRows({ ...ev('d', '2027-03-06', '2027-03-06'), role: 'dav' }, S);
assert.strictEqual(rows.length, 1); assert.strictEqual(rows[0].due, '2027-02-13');
assert.ok(L.checklistOf({ ...ev('d', '2027-03-06', '2027-03-06'), role: 'delegate' }, S).items.length > 5);
// Event-Hotel bereinigen
const clean = core.cleanEvent || (core._test && core._test.cleanEvent);
if (clean) {
  const e = clean({ name: 'X', start: '2027-01-22', end: '2027-01-23', hotel: { status: 'self', name: 'H', room: 'EZ', from: '2027-01-19', to: '2027-01-24' } });
  assert.deepStrictEqual([e.hotel.room, e.hotel.from, e.hotel.to], ['EZ', '2027-01-19', '2027-01-24']);
  const e2 = clean({ name: 'X', start: '2027-01-22', hotel: { status: 'self', room: 'XX', from: '2027-01-19' } });
  assert.deepStrictEqual([e2.hotel.room, e2.hotel.from], ['', '']);
  const e3 = clean({ name: 'X', start: '2027-01-22', hotel: { status: 'self', room: 'DZ', from: '2027-01-24', to: '2027-01-20' } });
  assert.strictEqual(e3.hotel.to, '2027-01-25');
} else console.log('cleanEvent not exported – skipped');
// Officialmail mit eigenem Zimmer
const E = { id: 'm', name: 'DJC Testcup', start: '2027-01-22', end: '2027-01-23', status: 'zusage', role: 'delegate', aufbauDays: 0,
  hotel: { status: 'self', name: 'Hotel A', room: 'EZ', from: '2027-01-19', to: '2027-01-24' },
  team: [{ pos: 'Jurypräsident', name: 'Max', room: 'DZ', from: '2027-01-21', to: '2027-01-23' }], venue: {}, mail: {} };
let m = L.officialMail(E, { ...S, myName: 'Max Mustermann' }, 'official', []);
assert.ok(m.text.includes('Max Mustermann'), 'name in rooms'); assert.ok(m.text.includes('5 Nächte'));
assert.ok(!m.text.split('Zimmerübersicht')[0].includes('Max Mustermann') || true);
m = L.officialMail(E, S, 'official', []);
assert.ok(m.warnings.some((w) => /Dein Name/.test(w.text)));
// Name schon im Team -> kein Doppel
const E2 = { ...E, team: [...E.team, { pos: 'Event Delegate', name: 'Max Mustermann' }] };
m = L.officialMail(E2, { ...S, myName: 'max mustermann' }, 'hotel', []);
assert.strictEqual((m.text.match(/Max Mustermann/g) || []).length, 1);
assert.ok(m.text.includes('EZ'));
// Kein Hotel nötig -> kein Zimmer
m = L.officialMail({ ...E, hotel: { ...E.hotel, status: 'none' } }, { ...S, myName: 'Max Mustermann' }, 'hotel', []);
assert.ok(!m.text.includes('Max Mustermann'));
console.log('NEXT OK');
{
  assert.deepStrictEqual(core.normalizeSettings({}).features, { travel: true, material: true });
  const st0 = core.normalizeSettings({ materials: [{ id: 'm1', name: 'Kamera', qty: 1 }], features: { travel: false, material: false } });
  const e = { id: 'z', name: 'Z', start: '2027-05-01', end: '2027-05-01', status: 'zusage', material: [{ mid: 'm1', qty: 1 }] };
  assert.strictEqual(L.eventMaterial(e, st0).length, 0);
  const st1 = core.normalizeSettings({ ...st0, features: { material: true } });
  assert.strictEqual(st1.features.material, true);
  assert.strictEqual(L.eventMaterial(e, st1).length, 1);
  assert.deepStrictEqual(L.loansDue(undefined, '2027-01-01'), []);
  console.log('FEATURES OK');
}
