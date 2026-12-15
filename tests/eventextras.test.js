// Weitere Einnahmen je Event (Rolle & Vergütung), Entscheidung Inhaber 15.12.2026:
// Bezeichnung + Betrag, zählen in die Summe des Events; nie in Teilen, Kalender-Abo/ICS oder Druck ohne Preise.
const assert = require('assert');
const core = require('../core.js');
const L = require('../public/lib.js');

const base = { name: 'Cup', start: '2027-05-15', end: '2027-05-16', role: 'jury', status: 'zusage', dayRate: 100 };
// ---------- Säubern
const ev = core.cleanEvent({ ...base, extras: [
  { id: 'aa11', name: '  Materialpauschale ', amount: '73519' },
  { id: 'aa11', name: 'doppelte ID', amount: 5 },
  { name: '', amount: '' }, null, 'x',
  { name: 'Minus', amount: -40 },
  { name: 'Riesig', amount: 1e9 },
  { name: '', amount: 12 },
] });
assert.strictEqual(ev.extras[0].id, 'aa11');
assert.notStrictEqual(ev.extras[1].id, 'aa11', 'doppelte ID wird neu vergeben');
assert.deepStrictEqual(ev.extras.map((x) => [x.name, x.amount]), [
  ['Materialpauschale', 73519], ['doppelte ID', 5], ['Minus', 0], ['Riesig', 100000], ['Weitere Einnahme', 12]]);
assert.strictEqual(core.cleanEvent({ ...base, extras: Array.from({ length: 30 }, (_, i) => ({ name: 'x' + i, amount: 1 })) }).extras.length, 10);
assert.deepStrictEqual(core.cleanEvent(base).extras, []);
assert.deepStrictEqual(core.cleanEvent({ ...base, extras: 'quatsch' }).extras, []);

// ---------- Summe
const db = core.normalizeDb({ events: [{ ...ev, extras: [{ id: 'aa11', name: 'Materialpauschale', amount: 73519 }], notes: '' }] });
const m = L.money(db.events[0], db.settings);
assert.strictEqual(m.extras, 73519);
assert.strictEqual(m.total, 100 * 2 + 73519);
assert.strictEqual(L.money({ ...base }, db.settings).extras, 0, 'altes Event ohne Feld');
const y = L.seasonStats(db.events, [], db.settings, 2027);
assert.ok(y.income >= 73519, 'zählt in die Saison');

// ---------- nie ohne Preise sichtbar
const view = JSON.stringify(core.sharedView(db.events[0], db.settings));
assert.ok(!view.includes('73519') && !view.includes('Materialpauschale'), 'Teilen enthält Einnahme');
for (const v of ['voll', 'kompakt']) assert.ok(!core.buildIcs(db, v).includes('73519') && !core.buildIcs(db, v).includes('Materialpauschale'), 'ICS');
const noPrice = core.printHtml('<script id="data">__DATA__</script>', db, 2027, false);
assert.ok(!noPrice.includes('73519') && !noPrice.includes('Materialpauschale'), 'Druck ohne Preise');
assert.ok(core.printHtml('<script id="data">__DATA__</script>', db, 2027, true).includes('73519'), 'Druck mit Preisen enthält sie');
console.log('event extras ok');
