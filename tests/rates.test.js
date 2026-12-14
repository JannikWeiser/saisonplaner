const assert = require('assert');

const L = require('../public/lib.js');
const core = require('../core.js');
const rs = L.cleanRates([{ from: '2027-07-01', full: 30, partial: 15, km: 0.35, breakfast: 25, meal: 50 }, { from: '2020-01-01', full: 28, partial: 14, km: 0.3, breakfast: 20, meal: 40 }, { from: 'kaputt', full: 1 }, { from: '2028-01-01', full: -1, partial: 1, km: 1, breakfast: 1, meal: 1 }]);
assert.deepStrictEqual(rs.map((r) => r.from), ['2020-01-01', '2027-07-01']);
assert.deepStrictEqual(L.cleanRates(undefined), L.TAX_RATES);
// über den Stichtag, mit Übernachtung: jeder Tag sein Satz, km am Abfahrtstag
const ev = { id: 'x', name: 'T', start: '2027-06-30', end: '2027-07-01', aufbauDays: 0, anreise: true, status: 'zusage', hotel: { status: 'organizer' }, travel: { km: 100, breakfast: true } };
let t = L.travelTax(ev, rs);
assert.deepStrictEqual(t.days.map((d) => [d.base, d.cut]), [[14, 0], [28, 5.6], [15, 7.5]]);
assert.strictEqual(t.kmCost, 30); assert.strictEqual(t.kmRate, 0.3);
// Tagesreisen: km je Tag mit eigenem Satz
t = L.travelTax({ ...ev, hotel: { status: 'none' }, anreise: false }, rs);
assert.strictEqual(t.kmCost, 65); assert.strictEqual(t.kmRate, null);
// ohne Tabelle: alte Standardwerte
assert.strictEqual(L.travelTax(ev).kmCost, 30);
// Notiz: zwei Zeiträume im Jahr 2027, einer in 2026
assert.match(L.taxNote(rs, 2027), /bis 30\.06\.2027: 14,00 €.*ab 01\.07\.2027: 15,00 €/);
assert.ok(!/bis \d/.test(L.taxNote(rs, 2026)));
// Einstellungen werden bereinigt gespeichert
const st = core.normalizeSettings({ taxRates: [{ from: '2027-07-01', full: '30', partial: 15, km: 0.35, breakfast: 25, meal: 50 }] });
assert.deepStrictEqual(st.taxRates, [{ from: '2027-07-01', full: 30, partial: 15, km: 0.35, breakfast: 25, meal: 50 }]);
assert.strictEqual(core.normalizeSettings({}).taxRates[0].km, 0.3);
// Excel und PDF laufen mit Tabelle
const db = { settings: core.normalizeSettings({ taxRates: rs }), events: [ev], blockers: [] };
assert.ok(core.buildTaxXlsx(db, 2027).length > 1000);
const html = core.printTaxHtml('<script>__DATA__</script>', db, 2027);
assert.ok(html.includes('"rates":[{"from":"2020-01-01"'));
console.log('test_rates ok');
