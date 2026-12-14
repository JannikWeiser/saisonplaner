// Auslandsreisen: Pauschalen je Land (BMF-Schreiben 05.12.2025, ab 01.01.2026), Entscheidung 14.12.2026:
// Ländertabelle in den Einstellungen, Satz des Ziellands an allen Reisetagen, Kürzungen vom dortigen vollen Tagessatz.
const assert = require('assert');
const core = require('../core.js');
const L = require('../public/lib.js');

const st = core.normalizeSettings({});
const R = st.taxRates, F = st.foreignRates;
const find = (name) => F.find((r) => r.name === name);

// Vorbelegung exakt nach BMF-Tabelle 2026
const BMF = { 'Österreich': [50, 33], 'Schweiz – Bern': [82, 55], 'Schweiz – Genf': [70, 47], 'Schweiz – im Übrigen': [70, 47],
  'Italien – Mailand': [42, 28], 'Italien – Rom': [48, 32], 'Italien – im Übrigen': [42, 28], 'Frankreich – im Übrigen': [53, 36],
  'Tschechien': [32, 21], 'Polen – Warschau': [40, 27], 'Polen – Breslau': [34, 23], 'Polen – im Übrigen': [34, 23],
  'Niederlande': [58, 39], 'Belgien': [59, 40], 'Luxemburg': [63, 42] };
for (const [name, [full, partial]] of Object.entries(BMF)) {
  const r = find(name);
  assert.ok(r, 'fehlt: ' + name);
  assert.deepStrictEqual([r.full, r.partial, r.from], [full, partial, '2026-01-01'], name);
}
assert.deepStrictEqual([find('Frankreich – Paris (inkl. Dép. 77, 78, 91–95)').full, find('Frankreich – Paris (inkl. Dép. 77, 78, 91–95)').partial], [58, 39]);

const ev = (o) => ({ id: 'a1', name: 'Cup', start: '2026-05-15', end: '2026-05-16', status: 'zusage', role: 'jury', ...o });

// Mit Übernachtung in Österreich, Anreise am Vortag, Frühstück gestellt: 33 + (50 − 10) + (33 − 10)
let t = L.travelTax(ev({ anreise: true, hotel: { status: 'organizer' }, travel: { km: 600, country: 'Österreich', breakfast: true } }), R, F);
assert.deepStrictEqual(t.days.map((d) => [d.base, d.cut]), [[33, 0], [50, 10], [33, 10]]);
assert.strictEqual(t.vma, 96);
assert.ok(t.abroad && t.country === 'Österreich');
assert.strictEqual(t.kmCost, 180, 'km-Pauschale wie im Inland');

// Tagesreisen in die Schweiz, Mittag gestellt: je 47 − 28 (40 % von 70)
t = L.travelTax(ev({ hotel: { status: 'none' }, travel: { km: 200, country: 'Schweiz – im Übrigen', lunch: true } }), R, F);
assert.deepStrictEqual(t.days.map((d) => d.amount), [19, 19]);
assert.strictEqual(t.trips, 2);

// Ohne Land: Inland unverändert
t = L.travelTax(ev({ anreise: true, hotel: { status: 'organizer' }, travel: { km: 100 } }), R, F);
assert.ok(!t.abroad && t.vma === 14 + 28 + 14);

// Land ohne hinterlegten Satz: Inlandssatz + Hinweis
t = L.travelTax(ev({ anreise: true, hotel: { status: 'organizer' }, travel: { country: 'Spanien' } }), R, F);
assert.ok(!t.abroad && t.vma === 56 && /Keine Auslandspauschale für „Spanien“/.test(L.travelFlag(t)));

// Satz mit „gültig ab“: neuer Satz ab 2027, alte Reise behält den alten
const F2 = L.cleanForeign([...F, { name: 'Österreich', from: '2027-01-01', full: 55, partial: 37 }]);
assert.strictEqual(L.travelTax(ev({ hotel: { status: 'organizer' }, travel: { country: 'Österreich' } }), R, F2).vma, 33 + 33);
assert.strictEqual(L.travelTax(ev({ start: '2027-05-15', end: '2027-05-16', hotel: { status: 'organizer' }, travel: { country: 'Österreich' } }), R, F2).vma, 37 + 37);
// Reise vor dem ersten hinterlegten Satz: Hinweis
t = L.travelTax(ev({ start: '2025-05-15', end: '2025-05-15', hotel: { status: 'none' }, travel: { country: 'Österreich' } }), R, F);
assert.match(L.travelFlag(t), /erst ab 01\.01\.2026 hinterlegt/);

// Bereinigung: ungültige Zeilen raus, leere Liste bleibt leer, fehlende Liste → Vorbelegung
assert.deepStrictEqual(L.cleanForeign([]), []);
assert.strictEqual(L.cleanForeign(undefined).length, F.length);
assert.deepStrictEqual(L.cleanForeign([{ name: '  Spanien – Madrid ', from: '2026-01-01', full: '42', partial: 28 }, { name: '', from: '2026-01-01', full: 1, partial: 1 }, { name: 'X', from: 'kaputt', full: 1, partial: 1 }, { name: 'Y', from: '2026-01-01', full: -5, partial: 1 }]),
  [{ name: 'Spanien – Madrid', from: '2026-01-01', full: 42, partial: 28 }]);
assert.strictEqual(core.normalizeSettings({ foreignRates: [] }).foreignRates.length, 0, 'gelöschte Tabelle bleibt gelöscht');

// Land wird am Event gespeichert
const saved = core.cleanEvent({ name: 'Cup', start: '2026-05-15', status: 'zusage', travel: { country: 'Österreich', km: 10 } }, null);
assert.strictEqual(saved.travel.country, 'Österreich');

// Excel und PDF nennen Land und Sätze
const db = core.normalizeDb({ settings: {}, events: [{ id: 'aa11', name: 'Austria Cup', location: 'Innsbruck', start: '2026-05-15', end: '2026-05-16', anreise: true, status: 'zusage', role: 'jury', hotel: { status: 'organizer' }, travel: { km: 400, country: 'Österreich' } }], blockers: [] });
const { execSync } = require('child_process'), fs = require('fs'), XP = require('os').tmpdir() + '/sp-foreign-test.xlsx';
fs.writeFileSync(XP, core.buildTaxXlsx(db, 2026));
const sheets = execSync('unzip -p ' + XP).toString();
assert.ok(sheets.includes('Ausland: Österreich'), 'Excel: Land');
assert.ok(sheets.includes('Ausland (BMF-Tabelle') && sheets.includes('Österreich 50,00 € / 33,00 €'), 'Excel: Erläuterung');
const s = L.taxSummary(db.events, 2026, db.settings.taxRates, db.settings.foreignRates);
assert.strictEqual(s.totals.vma, 33 + 50 + 33);
assert.deepStrictEqual(s.foreignUsed.map((r) => r.name), ['Österreich']);
const html = core.printTaxHtml('__DATA__', db, 2026);
assert.ok(html.includes('"foreign":[') && html.includes('Österreich'), 'PDF bekommt die Ländersätze');
console.log('foreign ok');
