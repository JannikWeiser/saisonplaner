// „Ab hier verschieben“ in der Tagesübersicht (gebaut 20.12.2026): Verspätung für alle späteren Punkte eines Tages.
const assert = require('node:assert');
const L = require('../public/lib.js');
const core = require('../core.js');
const D = '2027-03-06', D2 = '2027-03-07';
const plan = [
  { id: 'a1', d: D, t: '08:00', text: 'Halle offen' },
  { id: 'q1', d: D, t: '10:00', text: 'Qualifikation' },
  { id: 'b1', d: D, t: '10:00', text: 'Uhr prüfen', todo: true, before: 'q1' },
  { id: 'r1', d: D, t: '10:00', text: 'Ergebnislisten veröffentlichen', todo: true, after: 'q1' },
  { id: 'x1', d: D, t: '12:30', text: 'Mittag', off: 150 },
  { id: 'f1', d: D, t: '15:00', text: 'Finale' },
  { id: 'f2', d: D, t: '15:00', text: 'Ergebnisse finalisieren', todo: true, after: 'f1' },
  { id: 'n1', d: D, t: '', text: 'Material zählen', todo: true },
  { id: 'o1', d: D2, t: '09:00', text: 'Tag 2 Beginn' },
];
const by = (p, id) => p.find((x) => x.id === id);

// +15 ab der Qualifikation: Quali, Mittag, Finale rücken; davor/danach bleiben an der Runde; früherer Punkt, Punkt ohne Zeit und anderer Tag bleiben
let r = L.planShift(plan, D, 'q1', 15);
assert.strictEqual(r.n, 3);
assert.strictEqual(by(r.plan, 'a1').t, '08:00');
assert.strictEqual(by(r.plan, 'q1').t, '10:15');
assert.strictEqual(by(r.plan, 'b1').t, '10:15');
assert.strictEqual(by(r.plan, 'r1').t, '10:15');
assert.strictEqual(by(r.plan, 'x1').t, '12:45');
assert.strictEqual(by(r.plan, 'x1').off, 165, 'relativer Punkt ändert seinen Abstand zum Beginn');
assert.strictEqual(by(r.plan, 'f1').t, '15:15');
assert.strictEqual(by(r.plan, 'f2').t, '15:15');
assert.strictEqual(by(r.plan, 'n1').t, '');
assert.strictEqual(by(r.plan, 'o1').t, '09:00');
assert.strictEqual(plan.find((x) => x.id === 'q1').t, '10:00', 'Original bleibt unverändert');
// Reihenfolge bleibt: davor → Runde → danach
assert.deepStrictEqual(L.planOrder(r.plan.filter((x) => x.d === D)).map((x) => x.id), ['n1', 'a1', 'b1', 'q1', 'r1', 'x1', 'f1', 'f2']);

// ab dem Finale, früher: nur Finale und sein Danach-Punkt
r = L.planShift(plan, D, 'f1', -30);
assert.strictEqual(r.n, 1);
assert.strictEqual(by(r.plan, 'f1').t, '14:30');
assert.strictEqual(by(r.plan, 'f2').t, '14:30');
assert.strictEqual(by(r.plan, 'q1').t, '10:00');

// Rückgängig: dieselbe Verschiebung zurück ergibt den alten Stand
r = L.planShift(L.planShift(plan, D, 'q1', 25).plan, D, 'q1', -25);
assert.deepStrictEqual(r.plan, plan);

// nicht erlaubt: Punkt ohne eigene Uhrzeit, Davor/Danach-Punkt, über Mitternacht, 0 Minuten, unbekannter Punkt, falscher Tag
assert.strictEqual(L.planShift(plan, D, 'n1', 15), null);
assert.strictEqual(L.planShift(plan, D, 'r1', 15), null);
assert.strictEqual(L.planShift(plan, D, 'b1', 15), null);
assert.strictEqual(L.planShift(plan, D, 'f1', 600), null);
assert.strictEqual(L.planShift(plan, D, 'a1', -500), null);
assert.strictEqual(L.planShift(plan, D, 'q1', 0), null);
assert.strictEqual(L.planShift(plan, D, 'q1', 'abc'), null);
assert.strictEqual(L.planShift(plan, D, 'zz', 15), null);
assert.strictEqual(L.planShift(plan, D2, 'q1', 15), null);

// Server übernimmt das Ergebnis unverändert (relative Zeit aus Beginn + neuem Abstand, Davor/Danach wie die Runde)
r = L.planShift(plan, D, 'q1', 15);
const ev = core.cleanEvent({ name: 'TEST Cup', start: D, end: D2, status: 'zusage', role: 'jury', dayStart: { [D]: '10:00' }, plan: r.plan }, null);
assert.ok(ev, 'Event gültig');
assert.strictEqual(by(ev.plan, 'x1').t, '12:45');
assert.strictEqual(by(ev.plan, 'x1').off, 165);
assert.strictEqual(by(ev.plan, 'b1').t, '10:15');
assert.strictEqual(by(ev.plan, 'r1').t, '10:15');
assert.strictEqual(by(ev.plan, 'f2').t, '15:15');
console.log('planshift ok');
