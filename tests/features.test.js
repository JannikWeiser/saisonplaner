// Festgelegte Entscheidungen, die nicht aus Versehen verloren gehen dürfen (siehe tests/TESTS.md).
const assert = require('assert');
const core = require('../core.js');
const L = require('../public/lib.js');

// „Heute“: Standard = Systemzeit des Geräts, sonst eingestellte Zeitzone; Server (UTC) nimmt eigene Zone → Gerätezone → Berlin
// (Entscheidung 14.12.2026, ersetzt „immer deutsche Zeit“)
{
  const RealDate = Date;
  const at = (isoUtc) => { global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [isoUtc])); } static now() { return new RealDate(isoUtc).getTime(); } }; };
  try {
    at('2027-03-09T23:30:00Z');
    L.setTimeZone('Europe/Berlin'); assert.strictEqual(L.todayIso(), '2027-03-10', 'Berlin (Winterzeit): schon der nächste Tag');
    L.setTimeZone('America/New_York'); assert.strictEqual(L.todayIso(), '2027-03-09', 'New York: noch derselbe Tag');
    L.setTimeZone(''); const d = new Date(); assert.strictEqual(L.todayIso(), d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'), 'ohne Einstellung: Systemzeit');
    L.setTimeZone('Mars/Olympus'); assert.strictEqual(L.todayIso(), L.todayIso(), 'ungültige Zone: Systemzeit');
    at('2027-07-09T22:30:00Z');
    L.setTimeZone('Europe/Berlin'); assert.strictEqual(L.todayIso(), '2027-07-10', 'Berlin (Sommerzeit)');
    // Server: eigene Zone vor Gerätezone vor Berlin
    core.normalizeSettings({}); assert.strictEqual(L.todayIso(), '2027-07-10', 'Server ohne Angaben: Berlin');
    core.normalizeSettings({ deviceTz: 'America/New_York' }); assert.strictEqual(L.todayIso(), '2027-07-09', 'Server: gemeldete Gerätezone');
    core.normalizeSettings({ deviceTz: 'America/New_York', timeZone: 'Asia/Tokyo' }); assert.strictEqual(L.todayIso(), '2027-07-10', 'Server: eigene Zone geht vor');
    const st = core.normalizeSettings({ timeZone: '<script>', deviceTz: 'Nirgendwo/Stadt' });
    assert.deepStrictEqual([st.timeZone, st.deviceTz], ['', ''], 'ungültige Zonen werden verworfen');
  } finally { global.Date = RealDate; core.normalizeSettings({}); }
}

// Eigene Angaben bleiben gespeichert
{
  const s = core.normalizeSettings({ myName: '  Max Muster ', homeAddress: 'Hauptstr. 1, 86150 Augsburg' });
  assert.strictEqual(s.myName, 'Max Muster');
  assert.strictEqual(s.homeAddress, 'Hauptstr. 1, 86150 Augsburg');
  assert.deepStrictEqual(core.normalizeSettings({}).taxRates, L.TAX_RATES, 'Standard-Pauschalen 28/14/0,30/20 %/40 %');
  assert.deepStrictEqual(L.TAX_RATES[0], { from: '2020-01-01', full: 28, partial: 14, km: 0.30, breakfast: 20, meal: 40 });
}

// Reisekosten-Exporte: kein Hinweis „Erstellt mit dem Saisonplaner – keine Steuerberatung“
{
  const db = core.normalizeDb({ events: [{ id: 'aa11', name: 'Cup', location: 'Augsburg', start: '2027-05-15', end: '2027-05-16', status: 'zusage', role: 'jury', hotel: { status: 'organizer' }, travel: { km: 120 } }], blockers: [] });
  assert.ok(!L.taxNote(db.settings.taxRates, 2027).includes('Erstellt mit dem Saisonplaner'));
  const x = core.buildTaxXlsx(db, 2027);
  assert.ok(!Buffer.from(x).toString('latin1').includes('Erstellt mit dem Saisonplaner'));
  const printJs = require('fs').readFileSync(require('path').join(__dirname, '../public/print.js'), 'utf8');
  assert.ok(!printJs.includes('Erstellt mit dem Saisonplaner'), 'PDF-Hinweis entfernt');
}

// Keine Rechnungs- oder Beleg-Funktionen (liegen im Buchhaltungsprogramm): Tickets zählen nicht zur Summe
{
  const t = L.travelTax({ id: 'b', name: 'B', start: '2027-05-15', end: '2027-05-15', status: 'zusage', hotel: { status: 'none' }, travel: { km: 100, bahn: 80, other: 20 } });
  assert.strictEqual(t.fahrt, 0, 'Ticket ersetzt km-Pauschale');
  assert.strictEqual(t.total, t.vma, 'Tickets/Sonstiges nur nachrichtlich');
  assert.strictEqual(t.info, 100);
}

// Tagesreise vs. Übernachtung (Entscheidung 14.12.2026)
{
  const day = L.travelTax({ id: 'c', name: 'C', start: '2027-05-15', end: '2027-05-16', status: 'zusage', hotel: { status: 'none' }, travel: { km: 50 } });
  assert.ok(day.daily && day.trips === 2 && day.kmTotal === 100 && day.vma === 28, 'ohne Hotel: zwei Tagesreisen à 14 €');
  const stay = L.travelTax({ id: 'd', name: 'D', start: '2027-05-15', end: '2027-05-16', anreise: true, status: 'zusage', hotel: { status: 'organizer' }, travel: { km: 50 } });
  assert.ok(!stay.daily && stay.trips === 1 && stay.nDays === 3 && stay.vma === 14 + 28 + 14, 'mit Hotel: eine Reise, Anreise am Vortag');
  const early = L.travelTax({ id: 'e', name: 'E', start: '2027-05-15', end: '2027-05-16', status: 'zusage', hotel: { status: 'self', from: '2027-05-12', to: '2027-05-17' }, travel: { km: 50 } });
  assert.match(L.travelFlag(early), /Außergewöhnlich frühe Anreise/);
}

console.log('features ok');
