// Ablauf je Person drucken („Function Sheets“, Entscheidung 21.12.2026):
// je Person/Position ein Blatt mit allen Programmpunkten und nur den eigenen To-dos (fett); To-dos anderer und ohne Zuständige fehlen.
// Wie der Tagesausdruck: nie Telefon, E-Mail, Zimmer, Aufgabe, Preise, Notizen, Kommentare, Namen von Abhakenden.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const L = require('../public/lib.js');

const d = '2027-03-06';
const ev = {
  name: 'Cup <Süd>', start: d, end: d, venue: { name: 'Kletterhalle' }, dayStart: { [d]: '09:00' },
  dayRate: 4321, notes: 'GEHEIMNOTIZ', hotel: { name: 'GEHEIMHOTEL' },
  team: [
    { id: 'cem1', pos: 'Technik', name: 'Cem', email: 'cem@example.org', room: 'EZ', task: 'GEHEIMAUFGABE' },
    { id: 'anna1', pos: 'Routenrichter', name: 'Anna', phone: '0151-GEHEIM' },
    { id: 'bo1', pos: 'Routenrichter', name: 'Bo' },
    { id: 'leer', pos: 'Helfer', name: 'Dora' },
  ],
  plan: [
    { id: 'p1', d, t: '08:00', text: 'Funk', todo: true, who: 'pos:Routenrichter' },
    { id: 'p2', d, t: '09:00', text: 'Qualifikation' },
    { id: 'p3', d, t: '10:00', text: 'Kamera <prüfen>', todo: true, who: 'p:cem1' },
    { id: 'p4', d, t: '11:00', text: 'Pause', todo: true },
    { id: 'p5', d, t: '12:00', text: 'Bericht', todo: true, who: 'me' },
    { id: 'p6', d, t: '13:00', text: 'Uhr', todo: true, who: 'pos:Zeitnahme' },
    { id: 'p7', d: '2027-03-07', t: '09:00', text: 'ANDERERTAG', todo: true, who: 'p:leer' },
  ],
  planDone: { p1: { at: '2027-03-06T07:00:00.000Z', by: 'GEHEIMNAME' } },
  planNotes: { p3: [{ id: 'n1', text: 'GEHEIMKOMMENTAR', by: 'me' }] },
};
const me = 'Jannik (Jury)';

// ---------- Wer bekommt ein Blatt: Ich, Personen mit eigenen Punkten, Positionen ohne Person im Team; nicht Dora (nur anderer Tag)
assert.deepStrictEqual(L.planSheetList(ev, d, me).map((s) => s.f).sort(), ['me', 'p:anna1', 'p:bo1', 'p:cem1', 'pos:Zeitnahme']);
assert.strictEqual(L.planSheetList(ev, d, me)[0].f, 'me', 'Ich zuerst');
const list = L.planSheetList(ev, d, me);
assert.ok(!list.some((s) => s.f === 'p:leer'), 'ohne eigene Punkte an diesem Tag kein Blatt');
assert.ok(!list.some((s) => s.f === 'pos:Routenrichter'), 'Position mit Personen im Team: Blätter je Person statt eines Positionsblatts');
assert.strictEqual(list.find((s) => s.f === 'me').title, me);
assert.deepStrictEqual(list.find((s) => s.f === 'p:anna1'), { f: 'p:anna1', title: 'Anna', sub: 'Routenrichter' });

// ---------- Filter (gleiche Logik wie die Tagesübersicht)
const ids = (f) => L.planDayItems(ev, d).filter((x) => L.planMatch(ev, x, f)).map((x) => x.id);
assert.deepStrictEqual(ids('p:anna1'), ['p1']);
assert.deepStrictEqual(ids('pos:routenrichter'), ['p1']);
assert.deepStrictEqual(ids('pos:Technik'), ['p3']);
assert.deepStrictEqual(ids('me'), ['p5']);
assert.deepStrictEqual(ids('-'), ['p2', 'p4']);
assert.deepStrictEqual(ids('unbekannt'), []);

// ---------- Ein Blatt: Programm + eigene To-dos, sonst nichts
const anna = L.planSheetsPrint(ev, d, me, 'p:anna1');
assert.strictEqual((anna.match(/class="dp-sheet"/g) || []).length, 1);
assert.ok(anna.includes('Qualifikation'), 'Programmpunkte zur Orientierung');
assert.ok(/class="todo mine"><td>08:00<\/td><td>☑<\/td><td>Funk/.test(anna), 'eigenes To-do, fett und mit Stand');
for (const no of ['Kamera', 'Pause', 'Bericht', 'Uhr', 'ANDERERTAG']) assert.ok(!anna.includes(no), 'fremdes To-do im Blatt: ' + no);
assert.ok(anna.includes('1 eigenes To-do'));
assert.ok(anna.includes('Cup &lt;Süd&gt;'), 'HTML maskiert');

const cem = L.planSheetsPrint(ev, d, me, 'p:cem1');
assert.ok(cem.includes('Kamera &lt;prüfen&gt;') && !cem.includes('<prüfen>'));

// Position ohne Person im Team; ausgewählte Position mit Personen geht auch als ein Blatt
assert.ok(L.planSheetsPrint(ev, d, me, 'pos:Zeitnahme').includes('Uhr'));
assert.ok(L.planSheetsPrint(ev, d, me, 'pos:Routenrichter').includes('Funk'));
assert.strictEqual(L.planSheetsPrint(ev, d, me, 'p:leer'), '', 'niemand ohne eigene Punkte');
assert.strictEqual(L.planSheetsPrint({ ...ev, plan: [] }, d, me), '');

// ---------- Alle Blätter, je eins pro Seite; nichts Vertrauliches
const all = L.planSheetsPrint(ev, d, me);
assert.strictEqual((all.match(/class="dp-sheet"/g) || []).length, list.length);
for (const secret of ['4321', 'GEHEIM', 'cem@example.org', 'EZ', '0151', 'GEHEIMKOMMENTAR']) assert.ok(!all.includes(secret), 'vertraulich im Ausdruck: ' + secret);

// ---------- Oberfläche: Knopf in der Tagesübersicht, Seitenumbruch je Blatt, Hilfe-Text
const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../public/app.css'), 'utf8');
const help = fs.readFileSync(path.join(__dirname, '../public/help.js'), 'utf8');
assert.ok(app.includes('data-ls-sheets') && app.includes('L.planSheetsPrint('));
assert.ok(/\.dp-sheet \{ break-after: page; \}/.test(css));
assert.ok(help.includes("'[data-ls-sheets]'"));
console.log('sheets ok');
