const core = require('../core.js');
const L = core.Lib, assert = require('assert'), fs = require('fs'), { execSync } = require('child_process');
(async () => {
const db = core.normalizeDb({
  settings: { calendar: { blocker: true } },
  events: [
    // Anreise Vortag, 1 Aufbautag, 2 Wettkampftage -> 4 Reisetage: 14 + 28 + 28 + 14 = 84
    { id: 'aaaaaaaa11', name: 'DM Lead', location: 'Hamburg', start: '2026-10-31', end: '2026-11-01', aufbauDays: 1, anreise: true, status: 'zusage', role: 'jury', hotel: { status: 'organizer' },
      notes: 'GEHEIMNOTIZ', dayRate: 999, contact: { name: 'Kontakt-XY' },
      travel: { km: '412.6', bahn: 89.9, flug: -5, other: '12,5', refund: 20, breakfast: true, lunch: true, from: 'kaputt' } },
    // eintägig: 14
    { id: 'bbbbbbbb22', name: 'Bayerncup', location: 'München', start: '2026-03-14', status: 'zusage', role: 'delegate', travel: { km: 100 } },
    // eigener Betrag (Ausland)
    { id: 'cccccccc33', name: 'EC Innsbruck', location: 'Innsbruck', start: '2026-06-20', end: '2026-06-21', status: 'zusage', role: 'jury', travel: { vma: 120, flug: 250 } },
    { id: 'dddddddd44', name: 'Angefragt', start: '2026-05-01', status: 'angefragt' },
    { id: 'eeeeeeee55', name: 'Skip', start: '2026-05-02', status: 'zusage', travel: { skip: true } },
  ],
  blockers: [{ id: 'ffffffff66', start: '2026-07-01', end: '2026-07-02', reason: 'BLOCKGRUND' }],
});
const e1 = db.events[0];
assert.equal(e1.travel.km, 413); assert.equal(e1.travel.flug, 0); assert.equal(e1.travel.other, 0, 'Komma-Zahl ungültig -> 0'); assert.equal(e1.travel.from, '');
assert.ok(!('vma' in e1.travel));
const t1 = L.travelTax(e1);
assert.equal(t1.from, '2026-10-29'); assert.equal(t1.to, '2026-11-01'); assert.equal(t1.nDays, 4);
// Kürzung: Frühstück ab Tag 2 (5,60), Mittag an Einsatztagen 30.10., 31.10., 01.11. (11,20)
// 29.: 14 ; 30.: 28-5.6-11.2=11.2 ; 31.: 11.2 ; 01.: 14-16.8 -> 0
assert.equal(t1.vma, 36.4);
// Bahnticket ersetzt die km-Pauschale, Tickets nur nachrichtlich
assert.equal(t1.kmCost, 0); assert.ok(t1.kmReplaced); assert.equal(t1.fahrt, 0); assert.equal(t1.info, 89.9); assert.equal(t1.total, 16.4);
const t1b = L.travelTax({ ...e1, travel: { ...e1.travel, bahn: 0 } });
assert.equal(t1b.kmCost, 123.9); assert.equal(t1b.fahrt, 123.9); assert.equal(t1b.info, 0); assert.equal(t1b.total, 140.3);
assert.equal(L.travelTax({ ...e1, travel: { ...e1.travel, bahn: 0, other: 15 } }).kmCost, 123.9, 'Parken ersetzt km nicht');
// Ohne Übernachtung: jeder Einsatztag eine Tagesreise (14 €), je Tag eine Fahrt
{
  const aug = { id: 'a1', name: 'EYCH Augsburg', start: '2026-09-25', end: '2026-09-27', aufbauDays: 0, anreise: true, status: 'zusage', hotel: { status: 'none' }, travel: { km: 134 } };
  const ta = L.travelTax(aug);
  assert.ok(ta.daily); assert.equal(ta.nDays, 3); assert.equal(ta.vma, 42); assert.equal(ta.trips, 3); assert.equal(ta.kmTotal, 402); assert.equal(ta.kmCost, 120.6);
  assert.equal(L.travelTax({ ...aug, travel: { km: 134, under8: true } }).vma, 0);
  assert.equal(L.travelTax({ ...aug, travel: { km: 134, lunch: true } }).vma, 8.4);
  assert.equal(L.travelFlag(ta), '');
  // Mit Hotel: Check-in/Check-out bestimmen die Reise, km einmal
  const room = { ...aug, hotel: { status: 'self', room: 'EZ', from: '2026-09-22', to: '2026-09-28' } };
  const tr = L.travelTax(room);
  assert.ok(!tr.daily); assert.equal(tr.from, '2026-09-22'); assert.equal(tr.to, '2026-09-28'); assert.equal(tr.nDays, 7); assert.equal(tr.vma, 14 + 5 * 28 + 14);
  assert.equal(tr.kmTotal, 134); assert.equal(tr.early, 2); assert.equal(tr.late, 0);
  assert.ok(/frühe Anreise \(3 Tage/.test(L.travelFlag(tr)));
  // Hotel ohne Zimmerdaten: Anreise am Vortag
  const t2 = L.travelTax({ ...aug, hotel: { status: 'organizer' } });
  assert.equal(t2.from, '2026-09-24'); assert.equal(t2.vma, 14 + 28 + 28 + 14); assert.equal(t2.early, 0);
  assert.equal(L.dayKind(ta, 0), 'Tagesreise (> 8 Std.)');
}
assert.equal(core.normalizeDb({ events: [{ ...e1, travel: { km: 100, kmAuto: 50 } }] }).events[0].travel.kmAuto, 50);
assert.ok(!('kmAuto' in core.normalizeDb({ events: [{ ...e1, travel: { km: 100, kmAuto: 99999 } }] }).events[0].travel));
assert.equal(L.routeTarget({ venue: { name: 'Halle', address: 'Weg 1, 80331 München' }, location: 'M' }), 'Weg 1, 80331 München');
assert.equal(L.routeTarget({ venue: { name: 'Boulderwelt', address: '' }, location: 'Regensburg' }), 'Boulderwelt, Regensburg');
assert.equal(L.travelTax(db.events[1]).vma, 14);
const t3 = L.travelTax(db.events[2]); assert.equal(t3.vma, 120); assert.ok(t3.manual);
const sum = L.taxSummary(db.events, 2026);
assert.deepEqual(sum.rows.map((r) => r.ev.name), ['Bayerncup', 'EC Innsbruck', 'DM Lead']);
assert.equal(sum.totals.vma, 170.4);
// Excel
const x = core.buildTaxXlsx(db, 2026);
const XP = require('os').tmpdir() + '/sp-reise-test.xlsx'; fs.writeFileSync(XP, x);
execSync('unzip -tq ' + XP + '');
const sheet = execSync('unzip -p ' + XP + ' xl/worksheets/sheet1.xml').toString();
assert.ok(sheet.includes('DM Lead') && sheet.includes('SUM(F2:F4)'));
for (const bad of ['GEHEIMNOTIZ', '999', 'Kontakt-XY', 'Angefragt', 'Skip']) assert.ok(!execSync('unzip -p ' + XP).toString().includes(bad), 'Excel enthält ' + bad);
// Druck Reisekosten ohne Notizen/Preise
const ph = core.printTaxHtml('__DATA__', db, 2026);
for (const bad of ['GEHEIMNOTIZ', 'Kontakt-XY', '"dayRate"']) assert.ok(!ph.includes(bad), 'Druck enthält ' + bad);
// Druck ohne Preise: keine Reisekosten
assert.ok(!core.printHtml('__DATA__', db, 2026, false).includes('"bahn"'));
// Kalender kompakt: nur Name & Ort
const k = core.buildIcs(db, 'kompakt');
assert.ok(k.includes('SUMMARY:DM Lead\r\n') && k.includes('LOCATION:Hamburg'));
assert.ok(k.includes('DTSTART;VALUE=DATE:20261029\r\n') && k.includes('DTEND;VALUE=DATE:20261102\r\n'), 'kompakt: ganztägig von der Anreise bis einschließlich letzter Tag');
assert.ok(!k.includes('TZID') && !k.includes('VTIMEZONE'), 'kompakt: keine Uhrzeiten');
assert.ok(core.buildIcs(db, 'voll').includes('DTSTART;TZID=Europe/Berlin:'), 'ausführlich behält Uhrzeiten');
{ // Google kompakt ganztägig; eigenes Zimmer über den letzten Tag hinaus → bis einschließlich Check-out-Tag
  const ki = core.calendarItems(db, 'kompakt');
  assert.ok(ki.length && ki.every((it) => !it.time), 'kompakt ohne Uhrzeit');
  const gb = (await core.Google.body(ki.find((it) => it.summary === 'DM Lead'))).body;
  assert.deepEqual([gb.start, gb.end], [{ date: '2026-10-29' }, { date: '2026-11-02' }], 'Google kompakt ganztägig');
  const db2 = JSON.parse(JSON.stringify(db));
  db2.events[0].hotel = { status: 'self', room: 'EZ', from: '2026-10-29', to: '2026-11-02' };
  const h = core.buildIcs(core.normalizeDb(db2), 'kompakt');
  assert.ok(h.includes('DTSTART;VALUE=DATE:20261029\r\n') && h.includes('DTEND;VALUE=DATE:20261103\r\n'), 'kompakt: bis einschließlich Check-out-Tag');
}
for (const bad of ['DESCRIPTION', 'Jurypräsident', 'BLOCKGRUND', 'Kontakt-XY', 'Aufbau']) assert.ok(!k.includes(bad), 'kompakt enthält ' + bad);
assert.equal((k.match(/BEGIN:VEVENT/g) || []).length, 5, 'je Event ein Eintrag');
const v = core.buildIcs(db);
assert.ok(v.includes('BLOCKGRUND') && v.includes('DESCRIPTION'));

// Kalender-Abo: Store-Attrappe
const kv = {};
const store = { load: async () => db, getKv: async (k) => kv[k] ?? null, putKv: async (k, val) => { kv[k] = JSON.parse(JSON.stringify(val)); },
  getGoogle: async () => ({}), putGoogle: async () => {} };
const H = { 'x-planer': '1', 'content-type': 'application/json' };
const req = (u, o = {}) => core.handle(new Request('https://planer.test' + u, o), { store, mode: 'cloud', shareOrigin: 'https://teilen.test' });
const pub = (u, o = {}) => core.handle(new Request('https://teilen.test' + u, o), { store, mode: 'cloud', public: true });
let r = await req('/api/calfeed/kompakt', { method: 'POST', headers: H, body: '{}' });
let j = await r.json();
assert.equal(r.status, 200);
const pw = j.feedSecret.password, url = j.calfeed.kompakt.url;
assert.ok(url.startsWith('https://teilen.test/kalender/') && pw.length >= 20 && j.calfeed.voll === null);
assert.ok(!JSON.stringify(kv).includes(pw), 'Passwort nicht im Klartext gespeichert');
const path = new URL(url).pathname;
const basic = (u, p) => ({ headers: { authorization: 'Basic ' + Buffer.from(u + ':' + p).toString('base64') } });
assert.equal((await pub(path)).status, 401);
assert.equal((await pub(path)).headers.get('www-authenticate').startsWith('Basic'), true);
assert.equal((await pub(path, basic('planer', 'falsch'))).status, 401);
assert.equal((await pub(path.replace(/.{4}\.ics$/, 'AAAA.ics'), basic('planer', pw))).status, 404);
r = await pub(path, basic('Planer', pw));
assert.equal(r.status, 200);
const body = await r.text();
assert.ok(body.includes('SUMMARY:DM Lead') && !body.includes('BLOCKGRUND'));
assert.ok(kv.calfeed.kompakt.lastFetch);
// Über den Hauptworker ohne public-Modus nicht erreichbar mit falschem Passwort, Planerdaten nie über Teilen-Worker
assert.equal((await pub('/api/data')).status, 404);
assert.equal((await pub('/export/reisekosten.xlsx?year=2026')).status, 404);
// Sperre nach 10 Fehlversuchen
for (let i = 0; i < 10; i++) await pub(path, basic('planer', 'x' + i));
assert.equal((await pub(path, basic('planer', pw))).status, 429);
// Neues Passwort: Link bleibt, Sperre aufgehoben, altes Passwort ungültig
j = await (await req('/api/calfeed/kompakt', { method: 'POST', headers: H, body: '{"keepLink":true}' })).json();
assert.equal(j.calfeed.kompakt.url, url);
assert.equal((await pub(path, basic('planer', pw))).status, 401);
assert.equal((await pub(path, basic('planer', j.feedSecret.password))).status, 200);
// Abschalten
j = await (await req('/api/calfeed/kompakt', { method: 'DELETE', headers: H })).json();
assert.equal(j.calfeed.kompakt, null);
assert.equal((await pub(path, basic('planer', pw))).status, 404);
// Ohne x-planer-Header kein Anlegen
assert.equal((await req('/api/calfeed/voll', { method: 'POST', body: '{}' })).status, 403);
// Export-Routen
r = await req('/export/reisekosten.xlsx?year=2026'); assert.equal(r.status, 200); assert.ok(r.headers.get('content-type').includes('spreadsheetml'));
r = await req('/export/reisekosten.pdf?year=2026'); assert.equal(r.status, 302);
r = await req('/export/ics?v=kompakt'); assert.ok((await r.text()).includes('Saisonplanung (kompakt)'));
console.log('REISE OK');
})().catch((e) => { console.error(e); process.exit(1); });
