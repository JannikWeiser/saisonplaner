// Zeitplanrechner (zeitplan/public): Formeln nach DAV Nationalem Regelwerk 27.1, Regelprüfungen,
// Lücke/Überschneidung, Planer-Export, Import-Prüfung, Escaping, CSP-Regeln der Browser-Dateien.
// Nur erfundene Testdaten.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const dir = path.join(__dirname, '../zeitplan/public');
const ZP = require(path.join(dir, 'calc.js'));

const round = (fmt, phase, cats, p, org) => {
  const b = ZP.newRound(fmt, phase, cats);
  Object.assign(b.p, p || {});
  Object.assign(b.org, org || {});
  return b;
};
const refs = (warns) => warns.map((w) => w.ref);
const has = (warns, ref, lvl) => warns.some((w) => w.ref === ref && (!lvl || w.lvl === lvl));
const day = (blocks, start) => ({ date: '2027-05-08', start: start || '09:00', blocks });

// ---------- Lead
const LP = ZP.defaults('lead', 'final');
assert.deepStrictEqual([LP.climb, LP.change, LP.routes, LP.insp, LP.cleanEvery, LP.cleanDur], [6, 2, 1, 6, 20, 5], 'Lead-Vorgaben Finale');
assert.strictEqual(ZP.defaults('lead', 'quali').routes, 2, 'Lead-Quali: 2 Routen');
assert.strictEqual(ZP.defaults('lead', 'quali').insp, 0, 'Lead-Quali: Flash, keine Besichtigung');
assert.strictEqual(ZP.leadCalc(8, LP).dur, 64, '8 × (6 + 2) = 64');
let rc = ZP.roundCalc(round('lead', 'final', [{ name: 'Damen', n: 8 }], {}, { pres: 0 }));
assert.strictEqual(rc.insp, 6);
assert.strictEqual(rc.raw, 70, '64 min + 6 min Besichtigung');
assert.ok(rc.f.some((x) => x.includes('8 × (6 + 2) min = 64 min')), 'so gerechnet');
// Reinigung: erst bei mehr als 22 Startenden, alle 20
assert.strictEqual(ZP.leadCalc(22, LP).dur, 176, '22 Startende: keine Reinigung');
assert.strictEqual(ZP.leadCalc(30, LP).dur, 245, '30 × 8 + 1 × 5');
assert.strictEqual(ZP.leadCalc(41, LP).dur, 41 * 8 + 2 * 5, '41 Startende: 2 Reinigungen');
// mehrere Kategorien: gleichzeitig = längste, nacheinander = Summe
let b = round('lead', 'final', [{ name: 'Damen', n: 8 }, { name: 'Herren', n: 10 }], {}, { pres: 0 });
assert.strictEqual(ZP.roundCalc(b).comp, 80);
b.mode = 'seq';
assert.strictEqual(ZP.roundCalc(b).comp, 64 + 6 + 80, 'nacheinander: Herren bekommen eigene 6 min Besichtigung');
assert.deepStrictEqual(ZP.roundCalc(b).cat, [{ s: 0, e: 64, pre: null }, { s: 70, e: 150, pre: 64 }]);

// 50 min zwischen den Routen (Lead 4.4), versetzt um floor(n/2), auch über das Listenende hinweg
const Q = ZP.defaults('lead', 'quali');
assert.strictEqual(ZP.leadCalc(20, Q).minGap, 74, '20 Startende: 10 × 8 − 6 = 74 min');
assert.strictEqual(ZP.leadCalc(13, Q).minGap, 42, '13 Startende: Wrap-around 6 × 8 − 6 = 42 min');
assert.ok(!has(ZP.roundCalc(round('lead', 'quali', [{ name: 'Damen', n: 20 }])).warns, 'Lead 4.4'), '20 Startende: keine Warnung');
assert.ok(has(ZP.roundCalc(round('lead', 'quali', [{ name: 'Damen', n: 12 }])).warns, 'Lead 4.4', 'err'), '12 Startende: Warnung');
assert.strictEqual(ZP.leadCalc(12, { ...Q, routes: 1 }).minGap, null, '1 Route: keine Prüfung');

// ---------- Bouldern Intervall: Rotationen = n + (B − 1) × (1 + r)
const BI = ZP.defaults('bi', 'quali');
assert.deepStrictEqual([BI.boulders, BI.interval, BI.pauseSec, BI.rest], [5, 5, 15, 1]);
let r = ZP.rotCalc(20, 5, 1, 5, 15);
assert.strictEqual(r.rot, 28);
assert.strictEqual(r.dur, 147, '28 × 5,25 min = 147 min');
assert.strictEqual(ZP.rotCalc(20, 5, 0, 5, 15).rot, 24, 'ohne Ruheintervall');
rc = ZP.roundCalc(round('bi', 'quali', [{ name: 'Damen', n: 20 }]));
assert.strictEqual(rc.dur, 147);
// Ablauf nachgespielt: Intervall klettern, 15 s Pause, ein Intervall Ruhe (dann klettert schon die nächste Person),
// Person i (ab 1) ist an Boulder k (ab 1) in Rotation i + (k − 1) × (1 + r) → letzte Rotation = Zahl der Rotationen
for (const [n, B, rr] of [[20, 5, 1], [1, 4, 1], [7, 4, 0], [12, 3, 2]]) {
  let maxRot = 0;
  const busy = new Map(); // Rotation|Boulder → Person: nie zwei Personen gleichzeitig am selben Boulder
  for (let i = 1; i <= n; i++) for (let k = 1; k <= B; k++) {
    const rot = i + (k - 1) * (1 + rr);
    assert.ok(!busy.has(rot + '|' + k), 'Boulder doppelt belegt');
    busy.set(rot + '|' + k, i);
    maxRot = Math.max(maxRot, rot);
  }
  assert.strictEqual(ZP.rotCalc(n, B, rr, 5, 15).rot, maxRot, 'Rotationen n=' + n + ' B=' + B + ' r=' + rr);
}
// Beispiel aus der Beschreibung: Rotation 3 → Person 1 an Boulder 2, Person 3 an Boulder 1, Person 2 hat Pause
assert.deepStrictEqual([1, 2, 3].map((i) => [1, 2].find((k) => i + (k - 1) * 2 === 3) || 0), [2, 0, 1]);
assert.strictEqual(ZP.roundCalc(round('bi', 'quali', [{ name: 'U14 w', n: 20 }], { interval: 4 })).dur, ZP.toMin('00:00') + Math.ceil(28 * 4.25), 'Jugendcup 4 min');

// ---------- Bouldern Finale
// World Series, Damen/Herren abwechselnd an derselben Wand: Besichtigung + B × n_gesamt × (4 + 1)
b = round('bws', 'final', [{ name: 'Damen', n: 8 }, { name: 'Herren', n: 8 }], {}, { pres: 0 });
assert.strictEqual(b.mode, 'alt');
rc = ZP.roundCalc(b);
assert.strictEqual(rc.comp, 320, '4 × 16 × 5 = 320');
assert.strictEqual(rc.insp, 8, '2 min × 4 Boulder');
assert.ok(rc.f.some((x) => /Höchstwert/.test(x)), 'als Planungs-Maximum gekennzeichnet');
b.p.inspMode = 'all';
assert.strictEqual(ZP.roundCalc(b).insp, 8, '8 min gesamt');
b.p.inspAll = 10;
assert.strictEqual(ZP.roundCalc(b).insp, 10);
// Classic: wie Intervall mit 4 min max + 15 s
rc = ZP.roundCalc(round('bcl', 'final', [{ name: 'Damen', n: 8 }], {}, { pres: 0 }));
assert.strictEqual(rc.comp, (8 + 3 * 2) * 4.25);
assert.strictEqual(rc.insp, 8);

// ---------- Flash (Sets) und JAM
r = ZP.flashCalc(20, { perSet: 3, sets: 2, interval: 4, pauseSec: 15, recovery: 3, setMode: 'seq' });
assert.strictEqual(r.dur, (2 * (20 + 3 - 1) + 3 * 1) * 4.25, '2 × 22 + 3 = 47 Rotationen');
assert.ok(r.f.join(' ').includes('Näherung'));
// Regelwerk „zufällig/versetzt“: beide Sets laufen gleichzeitig, Gruppen wechseln nach ≥ 3 Intervallen Erholung
assert.strictEqual(ZP.defaults('bfl', 'quali').setMode, 'stag');
assert.strictEqual(ZP.flashStag(40, 3, 2, 3), 42, '40 Personen, 2 × 3 Boulder: 20 + 20 Einstiege je Set + 2');
assert.strictEqual(ZP.flashStag(2, 3, 2, 3), 9, 'Einstieg 1, fertig 3, 3 Intervalle Pause, Einstieg 7, fertig 9');
assert.strictEqual(ZP.flashStag(12, 3, 1, 3), 14, 'ein Set = n + B − 1');
assert.strictEqual(ZP.flashCalc(40, { perSet: 3, sets: 2, interval: 4, pauseSec: 15, recovery: 3, setMode: 'stag' }).dur, 42 * 4.25);
// nachgespielt: kein Boulder doppelt belegt, jede Person jedes Set genau einmal, Erholung eingehalten
{
  const n = 13, B = 3, sets = 2, rec = 3;
  const ready = new Array(n).fill(1), next = new Array(sets).fill(1), used = new Set(), seen = Array.from({ length: n }, () => []);
  let lastFin = 0;
  for (let j = 0; j < sets; j++) {
    for (const a of Array.from({ length: n }, (x, i) => i).sort((x, y) => ready[x] - ready[y] || x - y)) {
      const set = (Math.floor(a * sets / n) + j) % sets, entry = Math.max(next[set], ready[a]);
      next[set] = entry + 1;
      for (let k = 0; k < B; k++) { const key = set + '|' + k + '|' + (entry + k); assert.ok(!used.has(key)); used.add(key); }
      if (seen[a].length) assert.ok(entry - seen[a][seen[a].length - 1].fin - 1 >= rec, 'Erholung');
      seen[a].push({ set, fin: entry + B - 1 }); ready[a] = entry + B + rec; lastFin = Math.max(lastFin, entry + B - 1);
    }
  }
  assert.ok(seen.every((x) => new Set(x.map((y) => y.set)).size === sets));
  assert.strictEqual(ZP.flashStag(n, B, sets, rec), lastFin);
}
assert.strictEqual(ZP.roundCalc(round('bjam', 'quali', [{ name: 'Damen', n: 40 }], { total: 150 })).comp, 150);
assert.ok(ZP.roundCalc(round('bfl', 'quali', [{ name: 'Damen', n: 20 }])).flash);

// ---------- Speed
assert.deepStrictEqual([3, 4, 7, 8, 15, 16, 31, 32, 40].map((n) => ZP.speedQuota(n, 2)), [0, 4, 4, 8, 8, 16, 16, 16, 16], 'Quoten Speed 2');
assert.deepStrictEqual([7, 8, 16, 31, 32, 40].map((n) => ZP.speedQuota(n, 4)), [4, 8, 16, 16, 32, 32], 'Quoten Speed 4');
const sum = (a) => a.reduce((x, y) => x + y, 0);
assert.deepStrictEqual([16, 8, 4].map((q) => sum(ZP.speedStages(q, 2))), [16, 8, 4], 'Speed 2: Races inkl. kleinem und großem Finale');
assert.deepStrictEqual(ZP.speedStages(16, 2), [8, 4, 2, 2]);
assert.deepStrictEqual(ZP.speedStages(16, 4), [4, 2, 1], 'Speed 4: je Race 4, 2 weiter');
assert.deepStrictEqual(ZP.speedStages(32, 4), [8, 4, 2, 1]);
// Quali: ceil(2n / Bahnen) Läufe
rc = ZP.roundCalc(round('sq', 'quali', [{ name: 'Damen', n: 21 }]));
assert.strictEqual(rc.comp, 21, '⌈42 / 2⌉ × 1 min');
assert.strictEqual(ZP.roundCalc(round('sq', 'quali', [{ name: 'Damen', n: 21 }], { lanes: 4 })).comp, 11, '⌈42 / 4⌉');
assert.ok(has(ZP.roundCalc(round('sq', 'quali', [{ name: 'Damen', n: 21 }], { lanes: 4 })).warns, 'Speed B 2.2'), 'Speed 4 mit 2 Läufen: Hinweis je Bahn ein Lauf');
// 5 min Pause zwischen zwei Läufen (Speed B 4.2 C)
assert.strictEqual(ZP.speedQualiRest(20, { lanes: 2, runs: 2, race: 1 }), 9);
assert.ok(!has(ZP.roundCalc(round('sq', 'quali', [{ name: 'Damen', n: 20 }])).warns, 'Speed B 4.2 C'));
assert.ok(has(ZP.roundCalc(round('sq', 'quali', [{ name: 'Damen', n: 8 }])).warns, 'Speed B 4.2 C', 'err'), '8 Startende: nur 3 min');
// Finale: K.-o.; Pause zwischen den Phasen 3 min, Präsentation 5 + 2 min standardmäßig vor den Medal Races
b = round('sf', 'final', [{ name: 'Damen', n: 20 }]);
assert.strictEqual(b.phase, 'final');
assert.deepStrictEqual([b.p.stagePause, b.p.presAt, b.org.pres, b.org.presPause, b.org.iso], [3, 'medal', 5, 2, null]);
rc = ZP.roundCalc(b);
assert.strictEqual(rc.sop, 0, 'Start of Play gleich zu Beginn');
assert.strictEqual(rc.comp, 16 + 3 * 3 + 7, '16 Races + 3 Pausen + Präsentation 7');
assert.deepStrictEqual(rc.presAt, [8 + 3 + 4 + 3 + 2 + 3], 'Präsentation nach Achtel-, Viertel-, Halbfinale');
assert.ok(has(rc.warns, 'Speed B 4.2 C', 'err'), 'eine Kategorie, 3 min Phasenpause: zu kurz');
b.p.stagePause = 6;
assert.ok(!has(ZP.roundCalc(b).warns, 'Speed B 4.2 C'), '6 min Phasenpause reicht');
b.p.presAt = 'semi';
assert.deepStrictEqual(ZP.roundCalc(b).presAt, [8 + 6 + 4 + 6], 'vor dem Halbfinale');
b.p.presAt = 'start';
rc = ZP.roundCalc(b);
assert.deepStrictEqual([rc.presAt, rc.sop], [[], 7], 'vor Rundenbeginn');
// Unterzeile Präsentation in der Zeitleiste an der richtigen Stelle
const sd = ZP.computeDay({ date: '', start: '14:00', blocks: [round('sf', 'final', [{ name: 'Damen', n: 8 }])] });
assert.deepStrictEqual(sd.rows[0].sub.filter((x) => x.kind === 'pres').map((x) => ZP.timeRange(x.t, x.end)), ['14:12–14:17'], '4 + 3 + 2 + 3 = 12 min nach Beginn');
// zwei Kategorien abwechselnd: Phasen vom Ende her ausgerichtet, eine Präsentation vor allen Medal Races
b = round('sf', 'final', [{ name: 'Damen', n: 8 }, { name: 'Herren', n: 16 }]);
rc = ZP.roundCalc(b);
assert.strictEqual(rc.comp, (8 + 4 + 2 + 2) + (4 + 2 + 2) + 3 * 3 + 7, 'Herren 16 + Damen 8 Races, 3 Pausen, 1 Präsentation');
assert.strictEqual(rc.presAt.length, 1);
assert.deepStrictEqual(rc.cat.map((x) => x.e), [rc.comp - 2, rc.comp], 'Medal Races Damen, dann Herren am Schluss');
b = round('sf', 'final', [{ name: 'Damen', n: 8 }, { name: 'Herren', n: 8 }]);
rc = ZP.roundCalc(b);
assert.strictEqual(rc.comp, 16 + 2 * 3 + 7, 'abwechselnd: 16 Races + 2 Pausen + Präsentation');
assert.ok(!has(rc.warns, 'Speed B 4.2 C'), 'abwechselnd: genug Pause');
assert.ok(has(ZP.roundCalc(round('sf', 'final', [{ name: 'Damen', n: 3 }])).warns, 'Speed B 2.3', 'err'), 'unter 4: kein Finale');

// ---------- Regelprüfungen (jeweils an/aus)
const base = () => round('lead', 'final', [{ name: 'Damen', n: 8 }]);
const warnsOf = (org, p) => ZP.roundCalc(Object.assign(base(), { org: Object.assign(base().org, org || {}), p: Object.assign(base().p, p || {}) })).warns;
assert.ok(has(warnsOf({ warm: 50 }), '6.4 A', 'err'), 'Aufwärmen < 60: Fehler');
assert.ok(has(warnsOf({ warm: 80 }), '6.4 A', 'hint') && !has(warnsOf({ warm: 80 }), '6.4 A', 'err'), 'Aufwärmen < 90: Hinweis');
assert.ok(!has(warnsOf({ warm: 90 }), '6.4 A'), 'Aufwärmen 90: ok');
assert.ok(has(warnsOf({ iso: 20 }), '6.4 B', 'err'), 'Iso 20 min: zu spät');
assert.ok(!has(warnsOf({ iso: 30 }), '6.4 B'), 'Iso 30 min: ok');
assert.ok(!has(warnsOf({ iso: null }), '6.4 B'), 'keine Iso: keine Prüfung');
assert.ok(has(warnsOf({ pres: 5, presPause: 1 }), '6.4 C', 'err'), 'Pause nach Präsentation 1 min');
assert.ok(!has(warnsOf({ pres: 5, presPause: 2 }), '6.4 C'), '2 min: ok');
assert.ok(has(warnsOf({ pres: 0 }), 'Lead 4.6'), 'Finale ohne Präsentation: Hinweis');
assert.ok(has(warnsOf({}, { climb: 7 }), 'Lead 2.1', 'hint'), 'Kletterzeit > 6: Hinweis');
assert.ok(!has(warnsOf({}, { climb: 6 }), 'Lead 2.1'));
assert.ok(has(warnsOf({ appeal: 1 }), 'Lead 9.2'), 'Einspruchsfrist im Finale < 2');
assert.ok(!has(warnsOf({ appeal: 2 }), 'Lead 9.2'));
const clean = (every, n) => ZP.roundCalc(round('lead', 'semi', [{ name: 'Herren', n }], { cleanEvery: every })).warns;
assert.ok(has(clean(23, 30), 'Lead 4.3', 'err'), 'Reinigung nach 23: Fehler');
assert.ok(has(clean(22, 30), 'Lead 4.3', 'hint'), 'Reinigung nach 22: Hinweis (sollte 20)');
assert.ok(!has(clean(20, 30), 'Lead 4.3'), 'Reinigung nach 20: ok');
assert.ok(!has(clean(23, 22), 'Lead 4.3'), '22 Startende: keine Reinigung nötig');
assert.strictEqual(ZP.orgDefaults('lead', 'quali').appeal, 5);
assert.strictEqual(ZP.orgDefaults('lead', 'final').appeal, 2);

// Lead 4.5: 60 min zwischen Ergebnis (inkl. Einspruchsfrist) und Start of Play der nächsten Runde derselben Kategorie
const semi = Object.assign(round('lead', 'semi', [{ name: 'Damen', n: 10 }]), { fix: '10:00' }); // 6 + 80 min → 11:26, Ergebnis 11:31
const fin = (fix, cat) => Object.assign(round('lead', 'final', [{ name: cat || 'Damen', n: 8 }], {}, { pres: 0 }), { fix }); // Start of Play = fix + 6
let d = ZP.computeDay(day([semi, fin('12:20')]));
assert.ok(has(d.rows[1].warns, 'Lead 4.5', 'err'), '12:26 − 11:31 = 55 min');
d = ZP.computeDay(day([semi, fin('12:30')]));
assert.ok(!has(d.rows[1].warns, 'Lead 4.5'), '61 min: ok');
d = ZP.computeDay(day([semi, fin('12:20', 'Herren')]));
assert.ok(!has(d.rows[1].warns, 'Lead 4.5'), 'andere Kategorie: keine Prüfung');

// 6.5: Jugend (U… oder „Jugend“) nach 20:00
const late = (name) => ZP.computeDay(day([Object.assign(round('bi', 'quali', [{ name, n: 20 }]), { fix: '18:00' })])); // 147 min → 20:27
assert.ok(has(late('U16 m').rows[0].warns, '6.5', 'err'));
assert.ok(has(late('Jugend B').rows[0].warns, '6.5', 'err'));
assert.ok(!has(late('Herren').rows[0].warns, '6.5'), 'Erwachsene: keine Prüfung');
assert.ok(!has(ZP.computeDay(day([Object.assign(round('bi', 'quali', [{ name: 'U16 m', n: 20 }]), { fix: '17:00' })])).rows[0].warns, '6.5'), 'endet 19:27: ok');
assert.ok(ZP.isYouth('U12') && ZP.isYouth('u 14 w') && !ZP.isYouth('Ü40') && !ZP.isYouth('Universität'));

// ---------- Lücke / Überschneidung / abgeleitete Zeiten
d = ZP.computeDay(day([ZP.newItem('Technical Meeting', 30, '08:00'), ZP.newItem('Siegerehrung', 30, '09:00')]));
assert.strictEqual(d.rows[1].gap, 30, 'Lücke 30 min');
assert.ok(!d.rows[1].warns.length);
assert.ok(ZP.dayHtml(d, 0).includes('Lücke 30 min'));
d = ZP.computeDay(day([ZP.newItem('Training', 60, '08:00'), ZP.newItem('Technical Meeting', 30, '08:45')]));
assert.strictEqual(d.rows[1].gap, -15);
assert.ok(/Überschneidung 15 min/.test(d.rows[1].warns[0].msg), 'Überschneidung');
d = ZP.computeDay(day([ZP.newItem('A', 20), ZP.newItem('B', 25)], '08:10'));
assert.deepStrictEqual(d.rows.map((x) => ZP.timeRange(x.start, x.end)), ['08:10–08:30', '08:30–08:55'], 'ohne feste Zeit im Anschluss');
// Unterzeilen: Finale Lead 16:00, Besichtigung 6, Präsentation 5 + 2 → Start of Play 16:13
d = ZP.computeDay(day([Object.assign(round('lead', 'final', [{ name: 'Damen', n: 8 }]), { fix: '16:00' })]));
const sub = Object.fromEntries(d.rows[0].sub.map((s) => [s.kind, ZP.timeRange(s.t, s.end)]));
assert.deepStrictEqual(sub, { warm: '14:43', iso: '15:43', insp: '16:00–16:06', pres: '16:06–16:11', sop: '16:13', appeal: '17:17–17:19' });
assert.strictEqual(ZP.timeRange(d.rows[0].start, d.rows[0].end), '16:00–17:17');
// Flash: keine Isolation; keine Zeile „Routendemo spätestens“ (vom Nutzer am 22.12.2026 gestrichen)
d = ZP.computeDay(day([Object.assign(round('lead', 'quali', [{ name: 'Damen', n: 20 }]), { fix: '10:00' })]));
assert.ok(!d.rows[0].sub.some((s) => s.kind === 'demo' || /Routendemo/.test(s.text)), 'Lead-Flash: keine Routendemo-Zeile');
assert.ok(!d.rows[0].sub.some((s) => s.kind === 'iso'));
assert.ok(ZP.computeDay(day([ZP.newItem('Party', 120, '23:00')])).warns.length, 'über Mitternacht');

// Keine Routendemo-Zeile mehr – weder Lead noch Bouldern (Flash, JAM, On Sight)
const demoOf = (blk) => ZP.computeDay(day([Object.assign(blk, { fix: '10:00' })])).rows[0].sub.filter((x) => x.kind === 'demo').map((x) => ZP.hhmm(x.t));
assert.deepStrictEqual(demoOf(round('bfl', 'quali', [{ name: 'U14 w', n: 20 }])), [], 'Boulder Flash: keine Routendemo-Zeile');
assert.deepStrictEqual(demoOf(round('lead', 'quali', [{ name: 'Damen', n: 20 }])), [], 'Lead Flash: keine Routendemo-Zeile');
assert.ok(ZP.hasDemo('bfl', ZP.defaults('bfl', 'quali')), 'Flash bleibt Flash (Isolation entfällt weiter)');
assert.deepStrictEqual(demoOf(round('bjam', 'quali', [{ name: 'U14 w', n: 20 }])), [], 'JAM: keine Routendemo');
assert.deepStrictEqual(demoOf(round('lead', 'final', [{ name: 'Damen', n: 8 }])), [], 'On Sight: keine Routendemo');

// ---------- Mehrere Kategorien: Zeiten je Kategorie, Verteilung auf Bereiche
const four = [{ name: 'U12 w', n: 10 }, { name: 'U12 m', n: 20 }, { name: 'U14 w', n: 10 }, { name: 'U14 m', n: 10 }];
b = round('bi', 'quali', four, { boulders: 4, interval: 4 }); // Rotationen n + 6; je 4,25 min
const durs = four.map((c) => (c.n + 6) * 4.25); // 68, 110,5, 68, 68
b.mode = 'parallel';
assert.strictEqual(ZP.roundCalc(b).comp, durs[1], 'alle gleichzeitig: längste');
b.tracks = 2; // U12 w → A, U12 m → B, U14 w → A (frei ab 68), U14 m → B (frei ab 110,5)
rc = ZP.roundCalc(b);
assert.deepStrictEqual(rc.cat.map((c) => [c.s, c.e, c.pre]), [[0, 68, null], [0, 110.5, null], [68, 136, null], [110.5, 178.5, null]], 'ohne Besichtigung kein Vorlauf');
assert.strictEqual(rc.comp, 178.5);
assert.ok(rc.f.some((x) => x.includes('auf 2 Bereiche')));
b.mode = 'seq';
assert.strictEqual(ZP.roundCalc(b).comp, sum(durs), 'nacheinander: Summe');
d = ZP.computeDay(day([Object.assign(b, { fix: '09:00' })]));
assert.deepStrictEqual(d.rows[0].sub.filter((x) => x.kind === 'cat').map((x) => x.text + ' ' + ZP.timeRange(x.t, x.end)), ['U12 w klettert 09:00–10:08', 'U12 m klettert 10:08–11:59', 'U14 w klettert 11:59–13:07', 'U14 m klettert 13:07–14:15']);
// Lead 4.5 je Kategorie: Damen und Herren nacheinander im Halbfinale, Finale gleichzeitig
const semi2 = Object.assign(round('lead', 'semi', [{ name: 'Damen', n: 10 }, { name: 'Herren', n: 10 }]), { fix: '10:00', mode: 'seq' }); // Damen 10:06–11:26, Herren (Besichtigung 11:26) 11:32–12:52
d = ZP.computeDay(day([semi2, Object.assign(round('lead', 'final', [{ name: 'Damen', n: 8 }, { name: 'Herren', n: 8 }], {}, { pres: 0 }), { fix: '13:00' })]));
assert.ok(has(d.rows[1].warns, 'Lead 4.5'), 'Herren: 12:52 + 5 → 13:06 sind nur 9 min');
assert.ok(/Herren: Nur 9 min/.test(d.rows[1].warns.find((w) => w.ref === 'Lead 4.5').msg));
assert.ok(d.rows[1].warns.filter((w) => w.ref === 'Lead 4.5').length === 1);
d = ZP.computeDay(day([semi2, Object.assign(round('lead', 'final', [{ name: 'Damen', n: 8 }], {}, { pres: 0 }), { fix: '12:30' })]));
assert.ok(!has(d.rows[1].warns, 'Lead 4.5'), 'Damen fertig 11:26 (+5) → Finale 12:36: ok, obwohl die Runde erst 12:52 endet');
// 6.5 je Kategorie: nur die Jugendkategorie zählt
d = ZP.computeDay(day([Object.assign(round('bi', 'quali', [{ name: 'U16 m', n: 20 }, { name: 'Herren', n: 20 }]), { fix: '17:00', mode: 'seq' })]));
assert.ok(!has(d.rows[0].warns, '6.5'), 'U16 fertig 19:27, Herren danach bis 21:54');
b = Object.assign(round('bi', 'quali', [{ name: 'Herren', n: 20 }, { name: 'U16 m', n: 20 }]), { fix: '17:00', mode: 'seq' });
assert.ok(has(ZP.computeDay(day([b])).rows[0].warns, '6.5'), 'U16 nach Herren: zu spät');

// ---------- Eigene Vorgaben werden wie ein Import geprüft
b = ZP.applyOwn(ZP.newRound('sf', 'final'), { p: { race: 2, stagePause: 999, presAt: 'evil', x: 1 }, org: { pres: 4, iso: 5 } });
assert.deepStrictEqual([b.p.race, b.p.stagePause, b.p.presAt, 'x' in b.p, b.org.pres, b.org.iso], [2, 30, 'medal', false, 4, 5]);
assert.strictEqual(ZP.applyOwn(ZP.newRound('lead', 'final'), null).p.climb, 6);
assert.strictEqual(ZP.applyOwn(ZP.newRound('lead', 'final'), 'kaputt').p.climb, 6);
assert.strictEqual(ZP.ownKey('sf', 'final'), 'sf|final');

// ---------- Export für den Planer
const ex = ZP.example();
const pi = ZP.toPlanItems(ex);
assert.strictEqual(pi.version, 1);
assert.strictEqual(pi.name, ex.name);
assert.strictEqual(pi.days.length, 1);
assert.deepStrictEqual(Object.keys(pi.days[0]).sort(), ['date', 'items', 'start']);
assert.deepStrictEqual(pi.days[0].items[0], { t: '08:00', dur: 30, text: 'Technical Meeting', fix: true });
assert.ok(pi.days[0].items.every((it) => /^\d{2}:\d{2}$/.test(it.t) && Number.isInteger(it.dur) && typeof it.text === 'string' && Object.keys(it).every((k) => ['t', 'dur', 'text', 'fix'].includes(k))));
assert.ok(!pi.days[0].items.some((it) => /Routendemo/.test(it.text)), 'Planer-Export ohne Routendemo-Zeile');
assert.ok(pi.days[0].items.some((it) => it.text.startsWith('Aufwärmbereich öffnet')), 'übrige Unterzeilen bleiben');
const times = pi.days[0].items.map((it) => it.t);
assert.deepStrictEqual(times, times.slice().sort(), 'chronologisch');

// ---------- Textausgabe, Escaping
const evil = ZP.newSchedule('<b>x</b>');
evil.days[0].blocks.push(ZP.newItem('<b>x</b><img src=x onerror=alert(1)>', 30));
evil.days[0].blocks.push(Object.assign(round('lead', 'final', [{ name: '<b>x</b>', n: 8 }]), { title: '"><script>alert(1)</script>' }));
const html = ZP.compute(evil).days.map((x, i) => ZP.dayHtml(x, i)).join('');
assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'), 'maskiert');
assert.ok(!/<b>x<\/b>|<img|<script/i.test(html), 'kein Nutzer-HTML in der Zeitleiste');
assert.ok(ZP.warnHtml({ lvl: 'err', msg: '<b>x</b>', ref: '<i>' }).includes('&lt;b&gt;x&lt;/b&gt;'));
const txt = ZP.toText(ex);
assert.ok(txt.startsWith('Zeitplan: Beispiel'));
assert.ok(txt.includes('08:00–08:30  Technical Meeting'));
assert.ok(txt.includes('16:00–17:17  Finale Lead – Damen, Herren'));
assert.ok(ZP.toText(evil).includes('<b>x</b>'), 'Text zum Kopieren bleibt Klartext (kein HTML)');

// ---------- Import-Prüfung
assert.throws(() => ZP.parseImport('{kaputt'), /kein gültiges JSON/);
assert.throws(() => ZP.parseImport('x'.repeat(ZP.LIMITS.bytes + 1)), /zu groß/);
assert.throws(() => ZP.parseImport('[]'), /Keine gültige/);
assert.throws(() => ZP.parseImport('{"days":[]}'), /keinen Tag/);
const round1 = ZP.parseImport(ZP.exportJson(ex));
assert.deepStrictEqual(round1.days, ex.days, 'Export → Import unverändert');
const dirty = ZP.parseImport(JSON.stringify({
  zeitplan: {
    id: '../../x', name: 'N'.repeat(500), hack: 1, __proto__x: 1,
    days: [
      { date: 'gestern', start: '25:00', extra: 1, blocks: [
        { kind: 'item', text: 'Pause\u0000', dur: 99999, fix: '7:00', evil: true },
        { kind: 'script', text: 'x' },
        { kind: 'round', fmt: 'nope' },
        { kind: 'round', fmt: 'lead', phase: 'xyz', cats: [{ name: 'D', n: -5 }, { name: 'H', n: 1e9 }, 'x'], p: { climb: 999, routes: 3, foo: 1 }, org: { warm: -1, iso: '' }, mode: 'alt' },
      ] },
      ...Array.from({ length: 20 }, () => ({ blocks: [] })),
    ],
  },
}));
assert.ok(/^[a-z0-9]{4,24}$/.test(dirty.id), 'unsichere ID ersetzt');
assert.strictEqual(dirty.name.length, ZP.LIMITS.name);
assert.ok(!('hack' in dirty));
assert.strictEqual(dirty.days.length, ZP.LIMITS.days, 'Tage begrenzt');
assert.deepStrictEqual([dirty.days[0].date, dirty.days[0].start], ['', '09:00']);
assert.strictEqual(dirty.days[0].blocks.length, 2, 'unbekannte Blöcke fallen weg');
const [it0, rd0] = dirty.days[0].blocks;
assert.deepStrictEqual([it0.text, it0.dur, it0.fix, 'evil' in it0], ['Pause', 720, '', false]);
assert.strictEqual(rd0.phase, 'quali');
assert.deepStrictEqual(rd0.cats, [{ name: 'D', n: 0 }, { name: 'H', n: ZP.LIMITS.n }]);
assert.deepStrictEqual([rd0.p.climb, rd0.p.routes, 'foo' in rd0.p], [15, 2, false], 'Werte begrenzt, unbekannte weg');
assert.deepStrictEqual([rd0.org.warm, rd0.org.iso], [0, null]);
assert.strictEqual(rd0.mode, 'parallel', '„abwechselnd“ gibt es bei Lead nicht');
const many = { days: [{ blocks: Array.from({ length: 100 }, () => ({ kind: 'item', text: 'a', dur: 1 })) }] };
assert.strictEqual(ZP.parseImport(JSON.stringify(many)).days[0].blocks.length, ZP.LIMITS.blocks, 'Blöcke begrenzt');

// ---------- Vorlaufzeiten (nacheinander): Isolationszone öffnet/schließt nur EINMAL je Runde (Wunsch 22.12.2026), Besichtigung je Kategorie, auch im Text und Planer-Export
{
  const b2 = Object.assign(round('lead', 'semi', [{ name: 'Damen', n: 10 }, { name: 'Herren', n: 10 }]), { fix: '10:00', mode: 'seq' });
  const dd = ZP.computeDay(day([b2]));
  const subs = dd.rows[0].sub.map((x) => ZP.hhmm(x.t) + ' ' + x.text);
  assert.ok(subs.includes('08:36 Isolationszone öffnet') && subs.includes('09:36 Isolationszone schließt'), 'Halbfinale: Iso öffnet/schließt ab erstem Start of Play');
  assert.strictEqual(dd.rows[0].sub.filter((x) => x.kind === 'warm' || x.kind === 'iso').length, 2, 'nur ein Paar je Runde');
  assert.ok(!subs.some((x) => /Aufwärmbereich|– Herren$/.test(x) && /öffnet|schließt/.test(x)), 'keine Zeiten je Kategorie');
  assert.ok(subs.includes('11:26 Besichtigung – Herren'), 'eigene Besichtigung');
  const lines = ZP.dayLines(dd).map((x) => ZP.hhmm(x.t) + ' ' + x.text);
  assert.ok(lines.includes('11:32 Herren klettert (Halbfinale Lead – Damen, Herren)'), 'Kategorie-Zeile im Export');
  // gleichzeitig: nur eine gemeinsame Vorlaufzeit, keine Kategorie-Zeilen im Export
  const par = ZP.computeDay(day([Object.assign(round('lead', 'semi', [{ name: 'Damen', n: 10 }, { name: 'Herren', n: 12 }]), { fix: '10:00' })]));
  assert.strictEqual(par.rows[0].sub.filter((x) => x.kind === 'warm').length, 1);
  assert.ok(!par.rows[0].sub.some((x) => x.kind === 'cat'), 'gleichzeitig: keine doppelten Kategorie-Zeilen');
  const neg = ZP.computeDay(day([Object.assign(round('lead', 'semi', [{ name: 'Damen', n: 10 }]), { fix: '10:00' }), Object.assign(round('lead', 'final', [{ name: 'Damen', n: 8 }], {}, { pres: 0 }), { fix: '11:00' })]));
  assert.ok(/Start liegt 25 min vor Ergebnis/.test(neg.rows[1].warns.find((w) => w.ref === 'Lead 4.5').msg), 'negativer Abstand verständlich');
  assert.ok(!ZP.dayLines(par).some((x) => /klettert/.test(x.text)));
}

// ---------- Verknüpfung: eventId bleibt im Zeitplan, aber nicht in der weitergegebenen Datei
{
  const z = ZP.sanitize({ days: [{ blocks: [] }], eventId: 'abc123DEF' });
  assert.strictEqual(z.eventId, 'abc123DEF');
  assert.ok(!('eventId' in ZP.sanitize({ days: [{ blocks: [] }], eventId: '../x' })));
  assert.ok(!('eventId' in JSON.parse(ZP.exportJson(z)).zeitplan), 'Export ohne Verknüpfung');
  assert.strictEqual(z.eventId, 'abc123DEF', 'Export ändert den Zeitplan nicht');
}

// ---------- Verbindung zum Saisonplaner (sync.js) mit nachgebautem Server
const S = require(path.join(dir, 'sync.js'));
(async () => {
  const calls = [];
  const db = new Map();
  const json = (status, body) => ({ ok: status < 300, status, headers: { get: () => 'application/json; charset=utf-8' }, json: async () => body });
  const fake = async (url, opt) => {
    calls.push({ url, opt });
    assert.strictEqual(opt.redirect, 'error'); assert.strictEqual(opt.credentials, 'same-origin'); assert.strictEqual(opt.headers['X-Zeitplan'], '1');
    const m = /^\/api\/zeitplaene\/([a-z0-9]+)$/.exec(url);
    if (url === '/api/me') return json(200, { planer: true, email: 'geheim@example.org' });
    if (url === '/api/events') return json(200, { events: [{ id: 'e2', name: 'Cup <b>', start: '2027-06-01', end: '2027-06-01' }, { id: 'e1', name: 'DM', start: '2027-05-01' }, { id: '../x', name: 'böse' }] });
    if (url === '/api/zeitplaene') return json(200, { items: [...db.values()].map((x) => ({ id: x.id, name: x.zeitplan.name, eventId: x.eventId, updated: x.updated, extra: 1 })) });
    if (m && opt.method === 'PUT') {
      const body = JSON.parse(opt.body);
      const cur = db.get(m[1]);
      if (cur && !body.force && body.base !== cur.updated) return json(409, { error: 'anderswo geändert' });
      const updated = new Date(Date.UTC(2027, 0, 1, 0, 0, db.size + calls.length)).toISOString();
      db.set(m[1], { id: m[1], zeitplan: body.zeitplan, eventId: body.eventId, updated });
      return json(200, { updated });
    }
    if (m && opt.method === 'GET') return db.has(m[1]) ? json(200, db.get(m[1])) : json(404, { error: 'nicht gefunden' });
    if (m && opt.method === 'DELETE') { db.delete(m[1]); return json(200, { ok: true }); }
    return json(404, { error: 'x' });
  };
  const api = S.createApi(fake, ZP);
  assert.deepStrictEqual(await api.me(), { planer: true }, 'nur das Nötige übernehmen');
  const evs = await api.events();
  assert.deepStrictEqual(evs.map((e) => e.id), ['e1', 'e2'], 'geprüft und nach Datum sortiert');
  assert.strictEqual(evs[1].name, 'Cup <b>', 'Text bleibt Text (maskiert wird beim Anzeigen)');
  const z = Object.assign(ZP.example(), { eventId: 'e1' });
  const r1 = await api.put(z);
  assert.ok(r1.updated);
  const sent = JSON.parse(calls[calls.length - 1].opt.body);
  assert.strictEqual(sent.eventId, 'e1'); assert.ok(!('eventId' in sent.zeitplan), 'Verknüpfung getrennt vom Inhalt');
  assert.strictEqual(calls[calls.length - 1].url, '/api/zeitplaene/' + z.id);
  assert.deepStrictEqual((await api.list()).map((x) => [x.id, x.eventId, 'extra' in x]), [[z.id, 'e1', false]]);
  const got = await api.get(z.id);
  assert.deepStrictEqual(got.zeitplan.days, z.days); assert.strictEqual(got.zeitplan.eventId, 'e1'); assert.strictEqual(got.updated, r1.updated);
  await assert.rejects(api.put(z, 'alter-stand'), (e) => e.conflict === true && /anderswo/.test(e.message), '409 → Konflikt');
  const r2 = await api.put(z, r1.updated);
  assert.notStrictEqual(r2.updated, r1.updated, 'mit richtigem Stand: gespeichert');
  assert.ok((await api.put(z, 'egal', true)).updated, 'force überschreibt');
  await assert.rejects(api.get('../../etc'), /Ungültige ID/);
  await assert.rejects(api.put(Object.assign({}, z, { id: 'A B' })), /Ungültige ID/);
  await api.del(z.id);
  await assert.rejects(api.get(z.id), (e) => e.status === 404);
  // Server antwortet mit Müll / HTML (z. B. Anmeldeseite) / gar nicht
  const html = S.createApi(async () => ({ ok: true, status: 200, headers: { get: () => 'text/html' }, json: async () => ({}) }), ZP);
  await assert.rejects(html.me(), /Unerwartete Antwort/);
  const down = S.createApi(async () => { throw new TypeError('Failed to fetch'); }, ZP);
  await assert.rejects(down.me(), (e) => e.status === 0 && /nicht erreichbar/.test(e.message));
  const evil = S.createApi(async () => json(200, { id: 'abcd1234', zeitplan: { name: '<script>', days: [{ blocks: [{ kind: 'x' }] }], hack: 1 }, updated: 'gestern', eventId: '<x>' }), ZP);
  const ev = await evil.get('abcd1234');
  assert.deepStrictEqual([ev.zeitplan.name, ev.zeitplan.days[0].blocks.length, 'hack' in ev.zeitplan, ev.zeitplan.eventId, ev.updated], ['<script>', 0, false, '', '']);
  assert.deepStrictEqual(S.cleanMe({ planer: 'true' }), { planer: false }, 'nur echtes true');
  // Abgleich: neu → hochladen; war schon auf dem Server und ist dort weg → anderswo gelöscht
  assert.deepStrictEqual(S.reconcile(['a1b2', 'c3d4', 'e5f6'], ['a1b2'], ['a1b2', 'c3d4']), { upload: ['e5f6'], removedElsewhere: ['c3d4'] });
  // Start-Beispiel eines neuen Browsers: nur hochladen, wenn es im Saisonplaner noch nichts gibt oder es geändert wurde
  assert.deepStrictEqual(S.dropAutoExample(['ex01', 'own1'], 'ex01', true, 2), { drop: true, upload: ['own1'] }, 'unverändert + Server hat Zeitpläne → nicht hochladen');
  assert.deepStrictEqual(S.dropAutoExample(['ex01'], 'ex01', false, 2), { drop: false, upload: ['ex01'] }, 'geändert → hochladen');
  assert.deepStrictEqual(S.dropAutoExample(['ex01'], 'ex01', true, 0), { drop: false, upload: ['ex01'] }, 'Server leer → hochladen');
  assert.deepStrictEqual(S.dropAutoExample(['own1'], null, true, 2), { drop: false, upload: ['own1'] }, 'kein Start-Beispiel');
  const appSrc = require('fs').readFileSync(require('path').join(__dirname, '../zeitplan/public/app.js'), 'utf8');
  assert.ok(/ZPSync\.dropAutoExample\(rc\.upload/.test(appSrc) && appSrc.indexOf('dropAutoExample') < appSrc.indexOf('rc.upload.forEach((id) => setDirty(id, true))'), 'vor dem Hochladen angewendet');
  console.log('test_zeitplan ok');
})().catch((e) => { console.error(e); process.exit(1); });

// ---------- Browser-Dateien: CSP (kein Inline-Script, kein style=, keine on…=-Handler, nichts von außen), Syntax
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const index = read('index.html');
assert.ok(!/style\s*=/i.test(index), 'index.html: kein style=');
assert.ok(!/<style/i.test(index), 'index.html: kein <style>');
assert.ok(!/\son[a-z]+\s*=/i.test(index), 'index.html: keine on…=-Handler');
for (const m of index.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
  assert.ok(/\ssrc="[a-z]+\.js"/.test(m[1]), 'nur eigene Skriptdateien: ' + m[1]);
  assert.strictEqual(m[2].trim(), '', 'kein Inline-Script');
}
assert.ok(!/(src|href)\s*=\s*"(https?:)?\/\//i.test(index), 'nichts von fremden Servern');
assert.ok(!/javascript:/i.test(index));
for (const f of ['app.js', 'calc.js', 'theme.js', 'sync.js']) {
  const src = read(f);
  assert.ok(!/style\s*=/i.test(src), f + ': kein style= in Vorlagen');
  assert.ok(!/<[a-z][^>]*\son[a-z]+\s*=/i.test(src), f + ': keine on…=-Handler in Vorlagen');
  assert.ok(!/\.on[a-z]+\s*=[^=]/.test(src), f + ': keine on…-Zuweisungen');
  assert.ok(!/\beval\s*\(|new Function|setTimeout\(\s*['"`]/.test(src), f + ': kein eval');
  assert.ok(!/<script/i.test(src), f + ': kein Script in Vorlagen');
  assert.ok(!/\b(XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts)\b/.test(src), f + ': kein anderes Netzwerk');
  // Netzwerk nur über sync.js (fetchFn an '/api' + Pfad); app.js reicht nur window.fetch an sync.js weiter
  const fetches = src.match(/\bfetch\w*\s*\(/g) || [];
  if (f === 'sync.js') assert.deepStrictEqual(fetches, ['fetchFn('], 'sync.js: genau ein Aufruf');
  else if (f === 'app.js') assert.ok(!fetches.length && (src.match(/\bfetch\b/g) || []).length === 1 && src.includes('ZPSync.createApi(window.fetch.bind(window), ZP)'), 'app.js: fetch nur an sync.js');
  else assert.ok(!/\bfetch\b/.test(src), f + ': kein Netzwerk');
  assert.ok(!/https?:\/\//.test(src), f + ': keine fremden Adressen');
  const chk = spawnSync(process.execPath, ['--check', path.join(dir, f)], { encoding: 'utf8' });
  assert.strictEqual(chk.status, 0, f + ': ' + chk.stderr);
}
assert.ok(/localStorage/.test(read('app.js')) && /'zp:/.test(read('app.js')), 'Speichern lokal mit Präfix zp:');
assert.ok(/res = await fetchFn\('\/api' \+ path,/.test(read('sync.js')), 'nur eigene Adresse /api/…');
assert.ok(/redirect: 'error'/.test(read('sync.js')) && /credentials: 'same-origin'/.test(read('sync.js')), 'keine Umleitungen, keine fremden Cookies');
assert.ok(!/@import|url\(\s*['"]?https?:/i.test(read('app.css')), 'CSS ohne fremde Quellen');


// ---------- Flash mit ungleich großen Sets (z. B. 5 Boulder = 3 + 2), Feld in gleich große Hälften
assert.deepStrictEqual(ZP.flashSizes({ boulders: 5, sets: 2 }), [3, 2], '5 Boulder in 2 Sets → 3 + 2');
assert.deepStrictEqual(ZP.flashSizes({ boulders: 6, sets: 2 }), [3, 3]);
assert.deepStrictEqual(ZP.flashSizes({ boulders: 4, sets: 2 }), [2, 2]);
assert.deepStrictEqual(ZP.flashSizes({ boulders: 7, sets: 3 }), [3, 2, 2]);
assert.deepStrictEqual(ZP.flashSizes({ boulders: 5, sets: 1 }), [5], 'ein Set: alle nacheinander');
assert.deepStrictEqual(ZP.flashSizes({ boulders: 2, sets: 3 }), [1, 1], 'mehr Sets als Boulder: leere Sets fallen weg');
assert.deepStrictEqual(ZP.flashSizes({ perSet: 3, sets: 2 }), [3, 3], 'alte Angabe „Boulder je Set“');
assert.strictEqual(ZP.flashStag(40, [3, 2], 2, 3), 42, '40 Personen, 3 + 2: zuletzt fertig in Rotation 42');
assert.strictEqual(ZP.flashStag(10, [3, 2], 2, 3), 12);
assert.strictEqual(ZP.flashStag(40, [3, 3], 2, 3), ZP.flashStag(40, 3, 2, 3), 'Liste und Zahl gleichwertig');
assert.strictEqual(ZP.flashStag(2, [3, 2], 2, 3), 8, 'Person 1: 1–3, 3 Pause, Einstieg 7, fertig 8; Person 2: 1–2, Einstieg 6, fertig 8');
// nachgespielt mit 3 + 2: kein Boulder doppelt belegt, jede Person jedes Set genau einmal, 3 Intervalle Erholung, gleich große Hälften
for (const n of [1, 2, 7, 13, 40]) {
  const size = [3, 2], sets = 2, rec = 3;
  const ready = new Array(n).fill(1), next = new Array(sets).fill(1), used = new Set(), seen = Array.from({ length: n }, () => []);
  let lastFin = 0;
  for (let j = 0; j < sets; j++) {
    for (const a of Array.from({ length: n }, (x, i) => i).sort((x, y) => ready[x] - ready[y] || x - y)) {
      const set = (Math.floor(a * sets / n) + j) % sets, entry = Math.max(next[set], ready[a]);
      next[set] = entry + 1;
      for (let k = 0; k < size[set]; k++) { const key = set + '|' + k + '|' + (entry + k); assert.ok(!used.has(key), 'Boulder doppelt belegt'); used.add(key); }
      if (seen[a].length) assert.ok(entry - seen[a][seen[a].length - 1].fin - 1 >= rec, 'Erholung');
      seen[a].push({ set, fin: entry + size[set] - 1 }); ready[a] = entry + size[set] + rec; lastFin = Math.max(lastFin, entry + size[set] - 1);
    }
  }
  assert.ok(seen.every((x) => new Set(x.map((y) => y.set)).size === sets));
  const firstSet = seen.map((x) => x[0].set);
  assert.ok(Math.abs(firstSet.filter((s) => s === 0).length - firstSet.filter((s) => s === 1).length) <= 1, 'Feld in gleich große Hälften');
  assert.strictEqual(ZP.flashStag(n, size, sets, rec), lastFin, n + ' Personen');
}
{
  const r = ZP.flashCalc(40, { boulders: 5, sets: 2, interval: 4, pauseSec: 15, recovery: 3, setMode: 'stag' });
  assert.strictEqual(r.dur, 42 * 4.25);
  assert.ok(r.f.join(' ').includes('3 + 2'), 'Rechenweg nennt die Aufteilung');
  assert.strictEqual(ZP.flashCalc(40, { boulders: 5, sets: 2, interval: 4, pauseSec: 15, recovery: 3, setMode: 'seq' }).dur, (42 + 41 + 3) * 4.25, 'nacheinander: (40+3−1) + (40+2−1) + 3');
  assert.strictEqual(ZP.flashCalc(20, { boulders: 5, sets: 1, interval: 4, pauseSec: 15, recovery: 3, setMode: 'stag' }).dur, 24 * 4.25, 'ein Set: n + 5 − 1');
  const one = ZP.roundCalc(round('bfl', 'quali', [{ name: 'U14', n: 20 }], { boulders: 5, sets: 1 }));
  assert.ok(!refs(one.warns).includes('Boulder 4.7 C'), 'ein Set: keine Erholungs-Warnung');
  assert.ok(refs(ZP.roundCalc(round('bfl', 'quali', [{ name: 'U14', n: 20 }], { boulders: 5, sets: 2, recovery: 2 })).warns).includes('Boulder 4.7 C'), '2 Sets, 2 Intervalle: Warnung');
  assert.strictEqual(ZP.defaults('bfl', 'quali').boulders, 6, 'Vorgabe 6 Boulder (DJC 2 × 3)');
  assert.ok(!('perSet' in ZP.defaults('bfl', 'quali')));
}
// alte gespeicherte Zeitpläne mit „Boulder je Set“ bleiben gleich
{
  const z = ZP.sanitize({ days: [{ blocks: [{ kind: 'round', fmt: 'bfl', phase: 'quali', cats: [{ name: 'A', n: 20 }], p: { perSet: 2, sets: 3 } }] }] });
  const p = z.days[0].blocks[0].p;
  assert.strictEqual(p.boulders, 6); assert.strictEqual(p.sets, 3); assert.ok(!('perSet' in p));
  const z2 = ZP.sanitize({ days: [{ blocks: [{ kind: 'round', fmt: 'bfl', phase: 'quali', cats: [{ name: 'A', n: 20 }], p: { boulders: 5, sets: 2 } }] }] });
  assert.strictEqual(z2.days[0].blocks[0].p.boulders, 5);
}

// ---------- Warnungen wegklicken (Schlüssel je Punkt und Art, im Zeitplan gespeichert)
{
  const z = ZP.newSchedule('Test');
  const a = ZP.newItem('Eins', 60), b = ZP.newItem('Zwei', 30, '09:30'); // Zwei beginnt fest 09:30 → Überschneidung 30 min
  z.days[0].blocks.push(a, b);
  let res = ZP.compute(z);
  const w = res.days[0].rows[1].warns.find((x) => /Überschneidung/.test(x.msg));
  assert.ok(w && /^[a-z0-9]+:[a-z0-9]+$/.test(w.key) && w.key.startsWith(b.id + ':'), 'Warnung hat Schlüssel des Punkts');
  z.hide = [w.key];
  res = ZP.compute(z);
  assert.ok(!res.days[0].rows[1].warns.some((x) => /Überschneidung/.test(x.msg)), 'ausgeblendet');
  assert.strictEqual(res.days[0].rows[1].hiddenWarns.length, 1, 'zählt als ausgeblendet');
  assert.ok(!ZP.dayHtml(res.days[0], 0).includes('Überschneidung'), 'nicht in Zeitleiste/Ausdruck');
  b.fix = '09:20'; // andere Minutenzahl, gleiche Art → bleibt ausgeblendet
  assert.strictEqual(ZP.compute(z).days[0].rows[1].hiddenWarns.length, 1, 'Zahlen ändern den Schlüssel nicht');
  delete z.hide;
  const html = ZP.dayHtml(ZP.compute(z).days[0], 0, { dismiss: true });
  assert.ok(html.includes('data-hide="' + w.key + '"'), 'Knopf zum Ausblenden');
  assert.ok(!ZP.dayHtml(ZP.compute(z).days[0], 0).includes('data-hide'), 'ohne Option kein Knopf (Ausdruck)');
  assert.notStrictEqual(ZP.warnKey('abcd', { msg: 'A', ref: '' }), ZP.warnKey('abcd', { msg: 'B', ref: '' }), 'verschiedene Warnungen, verschiedene Schlüssel');
  assert.strictEqual(ZP.warnKey('abcd', { msg: 'Lücke 5 min', ref: 'x' }), ZP.warnKey('abcd', { msg: 'Lücke 25,5 min', ref: 'x' }));
}
// Schlüssel werden beim Laden/Import geprüft und begrenzt
{
  const base = { days: [{ blocks: [] }] };
  assert.ok(!('hide' in ZP.sanitize(base)), 'leer → kein Feld');
  const z = ZP.sanitize({ ...base, hide: ['abcd1234:1x2y', 'abcd1234:1x2y', '<img>:x', 'tag0:abc', 42, 'a'.repeat(30) + ':x'] });
  assert.deepStrictEqual(z.hide, ['abcd1234:1x2y', 'tag0:abc'], 'nur gültige, ohne Dubletten');
  const many = Array.from({ length: 400 }, (x, i) => 'k' + i + ':a');
  const zm = ZP.sanitize({ ...base, hide: many });
  assert.strictEqual(zm.hide.length, ZP.LIMITS.hide); assert.strictEqual(zm.hide[zm.hide.length - 1], 'k399:a', 'neueste bleiben');
  assert.ok(ZP.parseImport(ZP.exportJson({ id: 'abcd1234', name: 'x', days: [{ date: '', start: '09:00', blocks: [] }], hide: ['tag0:abc'] })).hide.includes('tag0:abc'), 'Export/Import behält sie');
}
const appSrc = read('app.js');
assert.ok(/data-hide="' \+ esc\(w\.key\)/.test(read('calc.js')), 'Schlüssel maskiert');
assert.ok(/data-unhide="' \+ esc\(r\.block\.id\)/.test(appSrc), 'Punkt-ID maskiert');

// ---------- Flash mit Ruheintervall nach jedem Boulder (abgeglichen mit einer echten Running Order:
// 33 Startende, 6 Boulder in 2 Sets à 3, 4 min + 15 s; B1 in Rotation k, B2 in k + 2, B3 in k + 4;
// Set 1 nimmt 1…33 der Reihe nach, Set 2 beginnt mit der zweiten Hälfte und nimmt danach die erste)
assert.strictEqual(ZP.defaults('bfl', 'quali').rest, 1, 'Vorgabe: 1 Ruheintervall nach jedem Boulder');
assert.strictEqual(ZP.flashStag(33, 3, 2, 3, 1), 37, 'Running Order: letzte Rotation 37');
assert.strictEqual(ZP.flashStag(33, 3, 2, 3), 35, 'ohne Ruheintervall 2 Rotationen kürzer');
{
  const n = 33, B = 3, r = 1, step = 1 + r, s = Math.floor(n / 2);
  const q1 = Array.from({ length: n }, (x, i) => i + 1);
  const q2 = q1.slice(s - 1).concat(q1.slice(0, s - 1)); // 16…33, dann 1…15
  const at = new Map(); // Person → belegte Rotationen
  let lastRot = 0;
  const seen = {};
  [q1, q2].forEach((q, set) => q.forEach((who, i) => {
    const entry = i + 1;
    for (let k = 0; k < B; k++) {
      const rot = entry + k * step;
      const l = at.get(who) || [];
      assert.ok(!l.includes(rot), 'niemand an zwei Bouldern gleichzeitig');
      l.push(rot); at.set(who, l); lastRot = Math.max(lastRot, rot);
    }
    (seen[who] = seen[who] || []).push({ start: entry, end: entry + (B - 1) * step });
  }));
  for (const w of Object.keys(seen)) {
    const [a, b] = seen[w].sort((x, y) => x.start - y.start);
    assert.ok(b.start - a.end - 1 >= 3, 'Erholung ≥ 3 Intervalle (Person ' + w + ')');
  }
  assert.strictEqual(lastRot, 37);
  assert.strictEqual(ZP.flashStag(n, B, 2, 3, r), lastRot, 'Rechner = Running Order');
  const c = ZP.flashCalc(n, { boulders: 6, sets: 2, interval: 4, pauseSec: 15, recovery: 3, rest: 1, setMode: 'stag' });
  assert.strictEqual(c.dur, 37 * 4.25, '37 × 4:15 = 157,25 min → Start 09:00, letzte Rotation 11:33–11:37');
  assert.ok(c.f[0].includes('1 Ruheintervall'), 'Rechenweg nennt das Ruheintervall');
}
// Ruheintervall auch bei ungleichen Sets, einem Set und „nacheinander“
assert.strictEqual(ZP.flashStag(2, [3, 2], 2, 3, 1), 11, 'P1: 1, 3, 5 · Erholung 6–8 · 9, 11; P2: 1, 3 · Erholung 4–6 · 7, 9, 11');
assert.strictEqual(ZP.flashCalc(20, { boulders: 5, sets: 1, interval: 4, pauseSec: 15, recovery: 3, rest: 1, setMode: 'stag' }).dur, (20 + 4 * 2) * 4.25, 'ein Set: n + (B − 1) × 2');
assert.strictEqual(ZP.flashCalc(40, { boulders: 6, sets: 2, interval: 4, pauseSec: 15, recovery: 3, rest: 1, setMode: 'seq' }).dur, ((40 + 4) * 2 + 3) * 4.25);
// nachgespielt mit Ruheintervall und 3 + 2: kein Boulder doppelt belegt, niemand doppelt, Erholung eingehalten
for (const n of [1, 2, 9, 33]) {
  const size = [3, 2], sets = 2, rec = 3, r = 1, step = 2;
  const ready = new Array(n).fill(1), next = new Array(sets).fill(1), used = new Set(), busy = new Set();
  let lastFin = 0;
  for (let j = 0; j < sets; j++) {
    for (const a of Array.from({ length: n }, (x, i) => i).sort((x, y) => ready[x] - ready[y] || x - y)) {
      const set = (Math.floor(a * sets / n) + j) % sets, entry = Math.max(next[set], ready[a]);
      next[set] = entry + 1;
      for (let k = 0; k < size[set]; k++) {
        const t = entry + k * step;
        const key = set + '|' + k + '|' + t; assert.ok(!used.has(key), 'Boulder doppelt belegt'); used.add(key);
        assert.ok(!busy.has(a + '|' + t), 'Person doppelt'); busy.add(a + '|' + t);
      }
      const fin = entry + (size[set] - 1) * step;
      ready[a] = fin + rec + 1; lastFin = Math.max(lastFin, fin);
    }
  }
  assert.strictEqual(ZP.flashStag(n, size, sets, rec, r), lastFin, n + ' Personen');
}

// ---------- Startzeit und „fest“ getrennt: Startzeit ohne fest rückt im Planer mit, fest bleibt stehen
{
  const z = ZP.newSchedule('Start');
  z.days[0].start = '08:00';
  const a = ZP.newItem('Begrüßung', 30), b = ZP.newItem('Pause', 20, '09:00'), c = ZP.newItem('Siegerehrung', 30, '10:00');
  b.soft = true; // Startzeit eingetragen, nicht fest
  z.days[0].blocks.push(a, b, c);
  const d = ZP.compute(z).days[0];
  assert.deepStrictEqual(d.rows.map((r) => ZP.timeRange(r.start, r.end)), ['08:00–08:30', '09:00–09:20', '10:00–10:30'], 'Startzeit gilt auch ohne fest');
  assert.deepStrictEqual(d.rows.map((r) => [r.timed, r.fixed]), [[false, false], [true, false], [true, true]]);
  assert.strictEqual(d.rows[1].gap, 30, 'Lücke davor wird angezeigt');
  const plan = ZP.toPlanItems(z).days[0].items;
  assert.ok(!('fix' in plan.find((x) => x.text === 'Pause')), 'Startzeit ohne fest → im Planer nicht 🔒');
  assert.strictEqual(plan.find((x) => x.text === 'Siegerehrung').fix, true, 'fest → im Planer 🔒');
  const html = ZP.dayHtml(d, 0);
  assert.ok(html.includes('>Start</span>') && html.includes('>fest</span>'), 'Zeitleiste zeigt Start bzw. fest');
  // Überschneidung auch bei Startzeit ohne fest
  b.fix = '08:20';
  assert.ok(ZP.compute(z).days[0].rows[1].warns.some((w) => /Überschneidung 10 min/.test(w.msg)));
  // Speichern/Import: soft nur zusammen mit einer Startzeit, alte Zeitpläne (fix ohne soft) bleiben fest
  const s = ZP.sanitize({ days: [{ blocks: [{ kind: 'item', text: 'A', dur: 10, fix: '09:00', soft: true }, { kind: 'item', text: 'B', dur: 10, fix: '', soft: true }, { kind: 'item', text: 'C', dur: 10, fix: '11:00' }, { kind: 'item', text: 'D', dur: 10, fix: '12:00', soft: 'ja' }] }] });
  assert.deepStrictEqual(s.days[0].blocks.map((x) => x.soft === true), [true, false, false, false]);
  assert.ok(ZP.compute(s).days[0].rows[2].fixed, 'alte feste Uhrzeit bleibt fest');
  const r = ZP.sanitize({ days: [{ blocks: [Object.assign(ZP.newRound('bfl', 'quali'), { fix: '13:00', soft: true })] }] });
  assert.strictEqual(r.days[0].blocks[0].soft, true, 'auch bei Runden');
}
assert.ok(/data-k="fix" value="' \+ esc\(b\.fix\)/.test(read('app.js')), 'Startzeit-Feld immer da, Wert maskiert');
assert.ok(/data-k="fest"/.test(read('app.js')) && !/data-k="fixon"/.test(read('app.js')), 'eigener Haken „fest“');

// ---------- Je Runde EIN Paar: Qualifikation „Aufwärmbereich öffnet“ (keine Iso), Halbfinale/Finale Isolationszone öffnet/schließt
{
  const subsOf = (b) => ZP.computeDay(day([Object.assign(b, { fix: '10:00' })])).rows[0].sub.filter((x) => x.kind === 'warm' || x.kind === 'iso').map((x) => ZP.hhmm(x.t) + ' ' + x.text);
  const q = round('lead', 'quali', [{ name: 'Damen', n: 20 }, { name: 'Herren', n: 20 }], { insp: 6 });
  assert.strictEqual(q.org.iso, null, 'Quali: keine Iso als Vorgabe');
  q.org.iso = 30; // auch wenn gespeichert: in der Quali keine Iso-Zeile
  assert.deepStrictEqual(subsOf(q), ['08:36 Aufwärmbereich öffnet']);
  assert.ok(!refs(ZP.roundCalc(Object.assign(q, { org: Object.assign(q.org, { iso: 5 }) })).warns).includes('6.4 B'), 'Quali: keine Iso-Prüfung');
  const fi = round('bcl', 'final', [{ name: 'Damen', n: 6 }, { name: 'Herren', n: 6 }], {}, { pres: 0 });
  fi.mode = 'seq';
  const s = subsOf(fi);
  assert.strictEqual(s.length, 2, 'Finale nacheinander: trotzdem nur ein Paar');
  assert.ok(/ Isolationszone öffnet$/.test(s[0]) && / Isolationszone schließt$/.test(s[1]));
  assert.strictEqual(ZP.newRound('lead', 'semi').org.iso, 30, 'Halbfinale: Iso 30 min');
  assert.strictEqual(ZP.newRound('sf', 'final').org.iso, null, 'Speed: keine Iso');
  const wf = ZP.roundCalc(Object.assign(round('lead', 'final', [{ name: 'Damen', n: 8 }], {}, { warm: 50 }))).warns.find((w) => w.ref === '6.4 A');
  assert.ok(/^Isolationszone öffnet nur 50 min/.test(wf.msg), 'Finale: Prüfung nennt Isolationszone');
}
// ---------- Besichtigung bei 4 Kategorien auf 2 Bereichen: je Kategorie / je Durchgang / gemeinsam vorab
{
  const mk = (ig) => { const b = round('lead', 'semi', [{ name: 'U14 w', n: 10 }, { name: 'U14 m', n: 12 }, { name: 'U16 w', n: 8 }, { name: 'U16 m', n: 10 }]); b.tracks = 2; b.fix = '10:00'; if (ig) b.inspGroup = ig; return b; };
  const subs = (b) => ZP.computeDay(day([b])).rows[0].sub.map((x) => ZP.timeRange(x.t, x.end) + ' ' + x.text);
  // je Kategorie (Standard): wer später beginnt, besichtigt direkt vorher
  let rc = ZP.roundCalc(mk());
  assert.deepStrictEqual(rc.cat.map((c) => c.s), [0, 0, 86, 102]);
  assert.ok(subs(mk()).includes('11:26–11:32 Besichtigung – U16 w') && subs(mk()).includes('11:42–11:48 Besichtigung – U16 m'));
  // je Durchgang: Durchgang 2 wartet, bis Durchgang 1 ganz fertig ist, dann gemeinsame Besichtigung
  rc = ZP.roundCalc(mk('wave'));
  assert.deepStrictEqual(rc.cat.map((c) => c.s), [0, 0, 102, 102], 'Durchgang 2 startet gemeinsam');
  assert.deepStrictEqual(rc.waves, [{ pre: 96, cats: [2, 3], w: 2 }]);
  const sw = subs(mk('wave'));
  assert.ok(sw.includes('10:00–10:06 Besichtigung – Durchgang 1') && sw.includes('11:42–11:48 Besichtigung – Durchgang 2 (U16 w, U16 m)'));
  assert.strictEqual(sw.filter((x) => /Besichtigung/.test(x)).length, 2, 'genau eine Besichtigung je Durchgang');
  // gemeinsam vorab: nur eine Besichtigung am Anfang, danach sofort weiter
  rc = ZP.roundCalc(mk('all'));
  assert.deepStrictEqual(rc.cat.map((c) => c.s), [0, 0, 80, 96], 'ohne eigene Besichtigung');
  assert.strictEqual(rc.comp, 176);
  const sa = subs(mk('all'));
  assert.deepStrictEqual(sa.filter((x) => /Besichtigung/.test(x)), ['10:00–10:06 Besichtigung – alle Kategorien']);
  // Präsentation bleibt je Kategorie bzw. Durchgang
  const fin = (ig) => { const b = round('bcl', 'final', [{ name: 'A', n: 6 }, { name: 'B', n: 6 }, { name: 'C', n: 6 }]); b.tracks = 2; b.inspGroup = ig; return b; };
  assert.ok(ZP.roundCalc(fin('all')).cat[2].pre !== null, 'gemeinsame Besichtigung: Präsentation trotzdem vor späterer Kategorie');
  // gespeichert nur, wenn nicht Standard; Unsinn fällt weg
  const z = ZP.sanitize({ days: [{ blocks: [Object.assign(mk('wave')), Object.assign(mk('all')), Object.assign(mk('x')), mk()] }] });
  assert.deepStrictEqual(z.days[0].blocks.map((b) => b.inspGroup), ['wave', 'all', undefined, undefined]);
}

// ---------- Finale mit 4 Kategorien auf 2 Bereichen (Screenshot-Fall): Präsentation nur einmal, Ergebnis je Kategorie
{
  const mk = (once) => {
    const b = round('lead', 'final', [{ name: 'U15 W', n: 8 }, { name: 'U15 M', n: 8 }, { name: 'U17 W', n: 8 }, { name: 'U17 M', n: 8 }], { insp: 0 }, { pres: 8, presPause: 2 });
    b.tracks = 2; b.fix = '16:20'; if (once) b.presGroup = 'once';
    return b;
  };
  const subs = (b) => ZP.computeDay(day([b])).rows[0].sub.map((x) => ZP.timeRange(x.t, x.end) + ' ' + x.text);
  // vor jedem späteren Start (Standard, wie bisher)
  const e = subs(mk());
  assert.strictEqual(e.filter((x) => /Präsentation/.test(x)).length, 3, 'Anfang + je U17-Kategorie');
  // nur einmal: U17 startet direkt nach U15, eine Präsentation
  const rc = ZP.roundCalc(mk(true));
  assert.strictEqual(rc.cat[2].s, rc.cat[0].e, 'U17 W startet direkt nach U15 W');
  assert.strictEqual(rc.cat[2].pre, null);
  const o = subs(mk(true));
  assert.deepStrictEqual(o.filter((x) => /Präsentation/.test(x)).map((x) => x.split(' ').slice(1).join(' ')), ['Präsentation – alle Kategorien']);
  assert.ok(rc.comp < ZP.roundCalc(mk()).comp, 'kürzer als mit zweiter Präsentation');
  // Ergebnis + Einspruchsfrist je Kategorie-Ende, gleiche Enden zusammengefasst
  const ap = o.filter((x) => /Ergebnis/.test(x));
  assert.strictEqual(ap.length, 2);
  assert.ok(/ Ergebnis \+ Einspruchsfrist – U15 W, U15 M$/.test(ap[0]) && / Ergebnis \+ Einspruchsfrist – U17 W, U17 M$/.test(ap[1]));
  const d = ZP.computeDay(day([mk(true)])).rows[0];
  const u15end = d.cat[0].end;
  assert.ok(d.sub.some((x) => x.kind === 'appeal' && x.t === u15end && x.end === u15end + 2), 'U15: Ergebnis direkt nach eigenem Ende');
  // eine Kategorie bzw. gleiches Ende: wie bisher eine Zeile ohne Namen
  const single = ZP.computeDay(day([Object.assign(round('lead', 'final', [{ name: 'Damen', n: 8 }, { name: 'Herren', n: 8 }]), { fix: '16:00' })])).rows[0].sub.filter((x) => x.kind === 'appeal');
  assert.deepStrictEqual(single.map((x) => x.text), ['Ergebnis + Einspruchsfrist']);
  // gespeichert nur „once“
  const z = ZP.sanitize({ days: [{ blocks: [mk(true), Object.assign(mk(), { presGroup: 'x' })] }] });
  assert.deepStrictEqual(z.days[0].blocks.map((b) => b.presGroup), ['once', undefined]);
}

// ---------- Text/Planer-Übergabe: Ergebnis je Kategorie nur, wenn Kategorien unterschiedlich enden
{
  const b = round('lead', 'final', [{ name: 'U15 W', n: 8 }, { name: 'U17 W', n: 8 }], { insp: 0 }, { pres: 8, presPause: 2 });
  b.tracks = 1; b.fix = '16:20'; b.presGroup = 'once';
  const it = ZP.toPlanItems({ name: 'x', days: [{ date: '', start: '09:00', blocks: [b] }] }).days[0].items.map((x) => x.t + ' ' + x.text.split(' (')[0]);
  assert.deepStrictEqual(it.filter((x) => /Ergebnis/.test(x)).length, 2);
  const i15 = it.findIndex((x) => /Ergebnis \+ Einspruchsfrist – U15 W$/.test(x)), i17 = it.findIndex((x) => /^\S+ U17 W klettert/.test(x));
  assert.ok(i15 >= 0 && i15 < i17 && it[i15].slice(0, 5) === it[i17].slice(0, 5), 'Ergebnis U15 vor Start U17, gleiche Uhrzeit');
  const one = ZP.toPlanItems({ name: 'x', days: [{ date: '', start: '09:00', blocks: [round('lead', 'final', [{ name: 'Damen', n: 8 }])] }] }).days[0].items;
  assert.ok(!one.some((x) => /Ergebnis/.test(x.text)), 'eine Kategorie: keine eigene Ergebnis-Zeile');
}

// ---------- Speed-Finale: jede Phase als eigene Zeile, Reihenfolge der Finals wählbar
{
  const mk = (fo, mode) => { const b = round('sf', 'final', [{ name: 'W', n: 16 }, { name: 'M', n: 16 }]); b.mode = mode || 'alt'; if (fo) b.p.finalOrder = fo; b.fix = '14:00'; return b; };
  const lines = (b) => ZP.computeDay(day([b])).rows[0].sub.filter((x) => x.kind === 'phase').map((x) => ZP.timeRange(x.t, x.end) + ' ' + x.text);
  assert.strictEqual(mk().p.finalOrder, 'cat', 'Standard: je Kategorie kleines → großes Finale');
  assert.deepStrictEqual(lines(mk()), ['14:00–14:08 Achtelfinale – W', '14:08–14:16 Achtelfinale – M', '14:19–14:23 Viertelfinale – W', '14:23–14:27 Viertelfinale – M',
    '14:30–14:32 Halbfinale – W', '14:32–14:34 Halbfinale – M', '14:44–14:45 Kleines Finale – W', '14:45–14:46 Finale – W', '14:46–14:47 Kleines Finale – M', '14:47–14:48 Finale – M']);
  assert.deepStrictEqual(lines(mk('mixed')).slice(6), ['14:44–14:45 Kleines Finale – W', '14:45–14:46 Kleines Finale – M', '14:46–14:47 Finale – W', '14:47–14:48 Finale – M']);
  assert.strictEqual(ZP.roundCalc(mk('mixed')).comp, ZP.roundCalc(mk()).comp, 'gleiche Gesamtdauer');
  // Ergebnis je Kategorie nach dem eigenen großen Finale
  const ap = ZP.computeDay(day([mk('mixed')])).rows[0].sub.filter((x) => x.kind === 'appeal').map((x) => ZP.timeRange(x.t, x.end) + ' ' + x.text);
  assert.deepStrictEqual(ap, ['14:47–14:49 Ergebnis + Einspruchsfrist – W', '14:48–14:50 Ergebnis + Einspruchsfrist – M']);
  // Pause Halbfinale → Finale wird geprüft (Speed B 4.2 C): mit 0 min Phasenpause zu kurz
  const tight = mk('mixed'); tight.p.stagePause = 0; tight.org.pres = 0;
  assert.ok(has(ZP.roundCalc(tight).warns, 'Speed B 4.2 C', 'err'));
  // Speed 4 und eine Kategorie: keine Auswahl; eine Kategorie ohne Namenszusatz, Speed 2 mit kleinem + großem Finale
  const f = ZP.PARAMS.sf.find((x) => x.k === 'finalOrder');
  assert.ok(f.show({ lanes: 2 }, mk()) && !f.show({ lanes: 4 }, mk()) && !f.show({ lanes: 2 }, mk(null, 'seq')) && !f.show({ lanes: 2 }, round('sf', 'final', [{ name: 'W', n: 8 }])));
  const one = ZP.computeDay(day([round('sf', 'final', [{ name: 'Damen', n: 8 }])])).rows[0].sub.filter((x) => x.kind === 'phase').map((x) => x.text);
  assert.deepStrictEqual(one, ['Viertelfinale', 'Halbfinale', 'Kleines Finale', 'Finale']);
  const s4 = round('sf', 'final', [{ name: 'Damen', n: 16 }]); s4.p.lanes = 4;
  assert.deepStrictEqual(ZP.computeDay(day([s4])).rows[0].sub.filter((x) => x.kind === 'phase').map((x) => x.text), ['Viertelfinale', 'Halbfinale', 'Finale'], 'Speed 4 (Abbildung 3): kein kleines Finale');
  const s32 = round('sf', 'final', [{ name: 'Damen', n: 40 }]); s32.p.lanes = 4;
  assert.deepStrictEqual(ZP.computeDay(day([s32])).rows[0].sub.filter((x) => x.kind === 'phase').map((x) => x.text), ['Vorrunde', 'Viertelfinale', 'Halbfinale', 'Finale'], 'Speed 4, Quote 32 (Abbildung 4)');
  // „mixed“ bei „nacheinander“ ohne Wirkung; ungültige Werte → Standard
  assert.deepStrictEqual(lines(mk('mixed', 'seq')), lines(mk('cat', 'seq')));
  assert.strictEqual(ZP.sanitize({ days: [{ blocks: [Object.assign(mk(), { p: Object.assign(mk().p, { finalOrder: 'evil' }) })] }] }).days[0].blocks[0].p.finalOrder, 'cat');
  // an den Planer gehen die Phasen mit
  const it = ZP.toPlanItems({ name: 'x', days: [{ date: '', start: '09:00', blocks: [mk('mixed')] }] }).days[0].items.map((x) => x.text.split(' (')[0]);
  assert.ok(it.includes('Kleines Finale – M') && it.includes('Achtelfinale – W'));
}
