// Feste Punkte, Verzug und Endzeiten im Ablauf (Entscheidung 21.12.2026, Ideen aus Rundown-Software):
// B: „Ab hier verschieben“ merkt sich die ursprüngliche Zeit (t0) → „… hinter Plan“; „Plan neu festlegen“ vergisst sie.
// C: feste Punkte (fix) bleiben stehen, Verschieben endet dort; Überschneidungen werden gemeldet.
// E: Dauer (dur) je Punkt → Ende „10:00–13:00“, rückt beim Verschieben mit; aus der Ausschreibung „(bis 13:00)“.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const L = require('../public/lib.js');
const core = require('../core.js');

const D = '2027-05-08';
const plan = [
  { id: 'q1', d: D, t: '10:00', text: 'Qualifikation', dur: 180 },
  { id: 'r1', d: D, t: '10:00', text: 'Ergebnislisten veröffentlichen', todo: true, after: 'q1' },
  { id: 'm1', d: D, t: '13:30', text: 'Mittag' },
  { id: 'f1', d: D, t: '15:00', text: 'Finale', dur: 90 },
  { id: 's1', d: D, t: '17:00', text: 'Siegerehrung', fix: true },
  { id: 'a1', d: D, t: '18:00', text: 'Abbau', todo: true },
];
const by = (p) => Object.fromEntries(p.map((x) => [x.id, x]));

// ---------- E: Ende und Anzeige
assert.strictEqual(L.planEnd(plan[0]), '13:00');
assert.strictEqual(L.planEnd(plan[2]), '');
assert.strictEqual(L.planEnd({ ...plan[1], dur: 30 }), '', 'Danach-Punkt hat kein eigenes Ende');
assert.strictEqual(L.planTime(plan[0]), '10:00–13:00');
assert.strictEqual(L.planTime(plan[2]), '13:30');
assert.strictEqual(L.planTime(plan[1]), 'danach');

// ---------- C + B: Verschieben endet am festen Punkt, ursprüngliche Zeit bleibt
let r = L.planShift(plan, D, 'q1', 20);
let p = by(r.plan);
assert.strictEqual(r.n, 3, 'Quali, Mittag, Finale – nicht Siegerehrung und Abbau');
assert.deepStrictEqual([p.q1.t, p.m1.t, p.f1.t, p.s1.t, p.a1.t], ['10:20', '13:50', '15:20', '17:00', '18:00']);
assert.deepStrictEqual([p.q1.t0, p.m1.t0, p.f1.t0, p.s1.t0], ['10:00', '13:30', '15:00', undefined]);
assert.strictEqual(p.r1.t, '10:20', 'Danach-Punkt folgt seiner Runde');
assert.strictEqual(p.r1.t0, undefined);
assert.strictEqual(L.planEnd(p.f1), '16:50', 'Ende rückt mit, Dauer bleibt');
assert.strictEqual(p.f1.dur, 90);
assert.deepStrictEqual(r.stop, { id: 's1', t: '17:00', text: 'Siegerehrung' });
assert.deepStrictEqual(r.clash, []);
assert.strictEqual(L.planDelay(p.q1), 20);
assert.strictEqual(L.planDelay(p.s1), 0);

// zweimal verschieben: t0 bleibt die ursprüngliche Zeit; zurück auf t0 löscht sie
let r2 = L.planShift(r.plan, D, 'm1', 15);
assert.strictEqual(by(r2.plan).m1.t, '14:05');
assert.strictEqual(by(r2.plan).m1.t0, '13:30');
assert.strictEqual(L.planDelay(by(r2.plan).m1), 35);
const back = L.planShift(L.planShift(r2.plan, D, 'm1', -15).plan, D, 'q1', -20).plan;
assert.deepStrictEqual(back, plan, 'Rückgängig ergibt genau den alten Stand (ohne t0)');

// Überschneidung mit dem festen Punkt: Finale endet nach 17:00 bzw. beginnt danach
r = L.planShift(plan, D, 'f1', 40);
assert.deepStrictEqual(r.clash, [{ id: 'f1', text: 'Finale', t: '15:40', end: '17:10' }]);
r = L.planShift(plan, D, 'f1', 150);
assert.deepStrictEqual(r.clash.map((c) => c.t), ['17:30']);
assert.strictEqual(by(r.plan).s1.t, '17:00', 'fester Punkt bleibt auch bei Überschneidung');

// festen Punkt selbst antippen: er rückt mit (und alles danach bis zum nächsten festen Punkt)
r = L.planShift(plan, D, 's1', 30);
assert.deepStrictEqual([by(r.plan).s1.t, by(r.plan).a1.t, by(r.plan).f1.t], ['17:30', '18:30', '15:00']);
assert.strictEqual(r.stop, null);
assert.strictEqual(by(r.plan).s1.fix, true, 'bleibt fest');

// Ende über Mitternacht: nicht möglich
assert.strictEqual(L.planShift([{ id: 'x', d: D, t: '22:00', text: 'Party', dur: 100 }], D, 'x', 30), null);
assert.ok(L.planShift([{ id: 'x', d: D, t: '22:00', text: 'Party', dur: 100 }], D, 'x', 15));

// „Plan neu festlegen“: t0 weg, nur an diesem Tag
const other = { id: 'o1', d: '2027-05-09', t: '09:20', t0: '09:00', text: 'Tag 2' };
const rb = L.planRebase([...L.planShift(plan, D, 'q1', 20).plan, other], D);
assert.ok(rb.filter((x) => x.d === D).every((x) => !x.t0));
assert.strictEqual(by(rb).q1.t, '10:20');
assert.strictEqual(by(rb).o1.t0, '09:00');

// ---------- Verzug als Text
assert.strictEqual(L.delayText(20), '20 Min hinter Plan');
assert.strictEqual(L.delayText(-10), '10 Min vor Plan');
assert.strictEqual(L.delayText(75), '1 h 15 Min hinter Plan');
assert.strictEqual(L.delayText(0), 'im Plan');

// ---------- Ausschreibung: „(bis …)“ wird zur Dauer
assert.deepStrictEqual(L.schedSplit('09:00', 'Qualifikation (bis 14:35)'), { text: 'Qualifikation', dur: 335 });
assert.deepStrictEqual(L.schedSplit('16:00', 'Registrierung (bis 15:00)'), { text: 'Registrierung (bis 15:00)', dur: 0 }, 'Ende vor Beginn: bleibt Text');
assert.deepStrictEqual(L.schedSplit('16:00', 'Halle offen'), { text: 'Halle offen', dur: 0 });

// ---------- Server: übernimmt fix, dur, t0 – mit Grenzen
const ev = core.cleanEvent({ name: 'TEST Cup', start: D, end: D, status: 'zusage', role: 'jury', dayStart: { [D]: '10:00' }, plan: [
  { id: 'q1', d: D, t: '10:20', t0: '10:00', text: 'Qualifikation', dur: 180, fix: true },
  { id: 'r1', d: D, t: '10:20', text: 'Danach', todo: true, after: 'q1', fix: true, dur: 30, t0: '09:00' },
  { id: 'b1', d: D, t: '11:00', t0: '11:00', text: 'Gleich', dur: 0, fix: 'ja' },
  { id: 'b2', d: D, t: '12:00', t0: '25:00', text: 'Unsinn', dur: 9999 },
  { id: 'b3', d: D, off: 30, t0: '10:00', text: 'Relativ', dur: 45 },
] }, null);
const sp = by(ev.plan);
assert.deepStrictEqual([sp.q1.t0, sp.q1.dur, sp.q1.fix], ['10:00', 180, true]);
assert.deepStrictEqual([sp.r1.fix, sp.r1.dur, sp.r1.t0, sp.r1.t], [undefined, undefined, undefined, '10:20'], 'Danach-Punkt: nichts davon, Zeit der Runde');
assert.deepStrictEqual([sp.b1.t0, sp.b1.dur, sp.b1.fix], [undefined, undefined, undefined], 't0 gleich t, Dauer 0, fix nur true');
assert.deepStrictEqual([sp.b2.t0, sp.b2.dur], [undefined, undefined]);
assert.deepStrictEqual([sp.b3.t, sp.b3.t0, sp.b3.dur], ['10:30', '10:00', 45]);

// ---------- Oberfläche: Schloss und „bis“ im Ablauf, Verzug/Countdown in der Tagesübersicht, Team-Seite, Hilfe
const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const team = fs.readFileSync(path.join(__dirname, '../public/teilen/team.js'), 'utf8');
const help = fs.readFileSync(path.join(__dirname, '../public/help.js'), 'utf8');
for (const k of ['data-fixtg', 'data-p="e"', 'data-ls-rebase', 'ls-fixnext', 'L.schedSplit(', 'r.clash']) assert.ok(app.includes(k), 'fehlt in app.js: ' + k);
assert.ok(team.includes('ls-t0') && team.includes('p.fix'));
for (const k of ["'[data-ls-rebase]'", "'[data-fixtg]'", "'.pl-end'"]) assert.ok(help.includes(k), 'Hilfe fehlt: ' + k);
console.log('planfix ok');
