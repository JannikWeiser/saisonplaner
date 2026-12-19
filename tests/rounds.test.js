// Standardpunkte je Disziplin und „nach jeder Runde“ (Entscheidung 19.12.2026):
// Vorlagen je Rolle + „Alle Disziplinen“ + eigene Disziplin; „Alle Disziplinen“ ist mit „Ergebnislisten veröffentlichen“ (nach jeder Runde) vorbelegt.
// Punkte nach der Runde stehen direkt hinter ihr (gleiche Uhrzeit, „danach“), nie doppelt, nie hinter Nicht-Runden.
const assert = require('assert');
const core = require('../core.js');
const L = require('../public/lib.js');

// ---------- Runden erkennen
for (const t of ['Qualifikation', 'Qualifikation Damen', 'Quali U17', 'Halbfinale Herren', 'Finale', 'Final Women', 'Beginn Finale', 'Semifinal', 'Finalrunde'])
  assert.ok(L.isRound({ text: t }), 'Runde: ' + t);
for (const t of ['Isoschluss Finale', 'Siegerehrung', 'Technical Meeting', 'Finalisten aufrufen', ''])
  assert.ok(!L.isRound({ text: t }), 'keine Runde: ' + t);
assert.ok(!L.isRound({ text: 'Finale', todo: true }), 'To-do ist keine Runde');
assert.ok(!L.isRound({ text: 'Finale', after: 'x' }), 'Danach-Punkt ist keine Runde');

// ---------- Disziplinen des Events
assert.deepStrictEqual(L.planDiscs({ name: 'DM Bouldern', report: { discipline: '' } }), ['B']);
assert.deepStrictEqual(L.planDiscs({ name: 'Cup', report: { discipline: 'L, S' } }), ['L', 'S']);
assert.deepStrictEqual(L.planDiscs({ name: 'Para Cup' }), ['Para']);
assert.deepStrictEqual(L.planDiscs({ name: 'Cup' }), []);
assert.deepStrictEqual(L.dayTplKeys({ role: 'jury', name: 'Speed-Cup' }), ['jury', 'disc-all', 'disc-S']);

// ---------- Vorbelegung: ohne Eintrag „Ergebnislisten veröffentlichen“, geleert = leer
assert.strictEqual(L.dayTplOf({}, 'disc-all')[1].text, 'Ergebnislisten veröffentlichen');
assert.strictEqual(L.dayTplOf({}, 'disc-all')[1].mode, 'round');
assert.deepStrictEqual(L.dayTplOf({ 'disc-all': [] }, 'disc-all'), []);
// Entscheidung Inhaber (19.12.): Bouldern und Lead vorbelegt mit Startlisten/Tablets vor und nach jeder Runde; Speed nicht
assert.deepStrictEqual(L.dayTplOf({}, 'disc-B').map((x) => [x.mode, x.text]), [['before', 'Startlisten und Tablets verteilen'], ['round', 'Startlisten und Tablets einsammeln']]);
// Lead zusätzlich (19.12.): Topos-Hinweis vor jeder Runde
assert.deepStrictEqual(L.dayTplOf({}, 'disc-L').map((x) => [x.mode, x.text]), [['before', 'Topos veröffentlichen (Quali vor dem Start, Halbfinale/Finale erst nach der Besichtigung)'], ['before', 'Startlisten und Tablets verteilen'], ['round', 'Startlisten und Tablets einsammeln']]);
assert.deepStrictEqual(L.dayTplOf({}, 'disc-S'), []);
assert.deepStrictEqual(L.dayTplOf({ 'disc-B': [] }, 'disc-B'), [], 'geleerte Bouldern-Vorlage bleibt leer');

// ---------- Hinter jede Runde, nicht doppelt, nur gewünschte Runden
let k = 0; const nid = () => 'n' + (++k);
const ev = { role: 'jury', name: 'DM Bouldern' };
// Mechanik-Tests mit „Alle Disziplinen“ = nur Ergebnislisten (die volle Vorbelegung prüfen eigene Tests weiter unten)
const ERG = { 'disc-all': [L.dayTplOf({}, 'disc-all')[1]] };
const tpls = { ...ERG, 'disc-B': [{ text: 'Wertungszettel einsammeln', todo: true, mode: 'round', pos: 'Ich' }, { text: 'Fest', mode: 'fix', t: '08:00' }] };
const plan = [
  { id: 'a', d: '2027-03-06', t: '09:00', text: 'Qualifikation Damen' },
  { id: 'b', d: '2027-03-06', t: '12:00', text: 'Mittag' },
  { id: 'c', d: '2027-03-06', t: '15:00', text: 'Finale' },
];
let r = L.addRoundFollowers(plan, ev, tpls, nid);
assert.strictEqual(r.n, 4);
assert.deepStrictEqual(r.plan.map((x) => x.text), ['Qualifikation Damen', 'Ergebnislisten veröffentlichen', 'Wertungszettel einsammeln', 'Mittag', 'Finale', 'Ergebnislisten veröffentlichen', 'Wertungszettel einsammeln']);
const f = r.plan[1];
assert.deepStrictEqual([f.after, f.t, f.todo, f.d], ['a', '09:00', true, '2027-03-06']);
assert.strictEqual(r.plan[2].who, 'me', '„Ich“ als Zuständige');
assert.strictEqual(L.addRoundFollowers(r.plan, ev, tpls, nid).n, 0, 'nie doppelt');
assert.strictEqual(L.addRoundFollowers(plan, ev, tpls, nid, ['c']).n, 2, 'nur die genannte Runde');
assert.strictEqual(L.addRoundFollowers(plan, { role: 'jury', name: 'Lead Cup' }, { ...tpls, 'disc-L': [] }, nid).n, 2, 'Bouldern-Punkte nicht bei Lead');
// Vor und nach der Runde, mit Vorbelegung (Lead): verteilen → Runde → Ergebnislisten, einsammeln; Anzeige „davor“
r = L.addRoundFollowers([plan[0]], { role: 'jury', name: 'Lead Cup' }, ERG, nid);
assert.deepStrictEqual(r.plan.map((x) => x.text.split(' ')[0]), ['Topos', 'Startlisten', 'Qualifikation', 'Ergebnislisten', 'Startlisten']);
assert.deepStrictEqual([r.plan[0].before, r.plan[0].t, L.planTime(r.plan[0])], ['a', '09:00', 'davor']);
assert.deepStrictEqual(r.plan.slice().reverse().sort(L.planSort).map((x) => (x.before ? 'davor' : x.after ? 'danach' : 'Runde')), ['davor', 'davor', 'Runde', 'danach', 'danach'], 'Sortierung davor → Runde → danach');
assert.deepStrictEqual(r.plan.slice().sort(L.planSort).map((x) => x.text), r.plan.map((x) => x.text), 'Sortierung behält die Reihenfolge der Vorlage');
assert.strictEqual(L.addRoundFollowers(r.plan, { role: 'jury', name: 'Lead Cup' }, ERG, nid).n, 0, 'davor nie doppelt');
// Nachträglich ergänzt: neue Danach-Punkte hinter die vorhandenen (Ergebnislisten bleiben vorn)
const old = L.addRoundFollowers([plan[0]], { role: 'jury', name: 'Lead Cup' }, { ...ERG, 'disc-L': [] }, nid).plan;
assert.deepStrictEqual(L.addRoundFollowers(old, { role: 'jury', name: 'Lead Cup' }, ERG, nid).plan.map((x) => x.text), r.plan.map((x) => x.text), 'gleiche Reihenfolge wie bei neuem Ablauf');
// Nachträglich mit voller Vorbelegung: Danach-Block in Vorlagen-Reihenfolge, eigener Punkt bleibt dahinter
const own = [...old, { id: 'own', d: '2027-03-06', t: '09:00', text: 'Eigener Punkt', todo: true, after: 'a' }];
assert.deepStrictEqual(L.addRoundFollowers(own, { role: 'jury', name: 'Lead Cup' }, {}, nid).plan.filter((x) => x.after).map((x) => x.text),
  ['Ergebnislisten veröffentlichen', 'Einspruchsfrist beachten', 'Startliste nächste Runde erstellen', 'Startlisten und Tablets einsammeln', 'Eigener Punkt']);
const kept = [plan[0], { id: 'z', d: '2027-03-06', t: '09:00', text: 'Startlisten und Tablets einsammeln', todo: true, after: 'a' }, { id: 'y', d: '2027-03-06', t: '09:00', text: 'Ergebnislisten veröffentlichen', todo: true, after: 'a' }];
assert.deepStrictEqual(L.addRoundFollowers(kept, { role: 'jury', name: 'Lead Cup' }, { 'disc-all': [L.dayTplOf({}, 'disc-all')[1]], 'disc-L': L.dayTplOf({}, 'disc-L').filter((x) => x.mode === 'round') }, nid).plan.map((x) => x.id), ['a', 'z', 'y'], 'ohne neue Punkte bleibt die eigene Reihenfolge');
// Davor/Danach kleben an ihrer Runde, auch wenn zur selben Uhrzeit noch etwas anderes steht
const mixed = [...r.plan, { id: 'iso', d: '2027-03-06', t: '09:00', text: 'Isoschluss' }].reverse();
assert.deepStrictEqual(L.planOrder(mixed).map((x) => x.text.split(' ')[0]), ['Isoschluss', 'Startlisten', 'Topos', 'Qualifikation', 'Startlisten', 'Ergebnislisten']);
assert.deepStrictEqual(L.planOrder([{ id: 'w', d: '2027-03-06', t: '08:00', text: 'Waise', after: 'weg' }]).length, 1, 'Punkt ohne Runde bleibt stehen');
assert.ok(!L.isRound({ text: 'Finale', before: 'x' }), 'Davor-Punkt ist keine Runde');
assert.strictEqual(L.addRoundFollowers(plan, { role: 'jury', name: 'Speed Cup' }, ERG, nid).n, 2, 'Speed: nur Ergebnislisten');
// Volle Vorbelegung „Alle Disziplinen“ (Entscheidung Inhaber 19.12.): Ergebnislisten, Einspruchsfrist, Startliste nächste Runde – letzteres nicht nach einem Finale
// Dazu (19.12.): „Uhr prüfen“ vor jeder Runde, „Ergebnisse finalisieren“ nach jedem Finale
assert.deepStrictEqual(L.dayTplOf({}, 'disc-all').map((x) => [x.mode, x.text]), [['before', 'Uhr prüfen'], ['round', 'Ergebnislisten veröffentlichen'], ['round', 'Einspruchsfrist beachten'], ['round', 'Startliste nächste Runde erstellen'], ['final', 'Ergebnisse finalisieren']]);
const full = L.addRoundFollowers([...plan, { id: 'h', d: '2027-03-06', t: '13:00', text: 'Halbfinale' }, { id: 'f', d: '2027-03-06', t: '18:00', text: 'Finale U15, im Anschluss U17' }], { role: 'jury', name: 'Speed Cup' }, {}, nid);
const after = (id) => full.plan.filter((x) => x.after === id).map((x) => x.text);
assert.deepStrictEqual(after('a'), ['Ergebnislisten veröffentlichen', 'Einspruchsfrist beachten', 'Startliste nächste Runde erstellen']);
assert.deepStrictEqual(after('h'), ['Ergebnislisten veröffentlichen', 'Einspruchsfrist beachten', 'Startliste nächste Runde erstellen'], 'Halbfinale ist kein Finale');
assert.deepStrictEqual(after('c'), ['Ergebnislisten veröffentlichen', 'Einspruchsfrist beachten', 'Ergebnisse finalisieren'], 'nach dem Finale keine nächste Runde, aber finalisieren');
assert.deepStrictEqual(after('f'), ['Ergebnislisten veröffentlichen', 'Einspruchsfrist beachten', 'Ergebnisse finalisieren']);
assert.ok(!after('h').includes('Ergebnisse finalisieren') && !after('a').includes('Ergebnisse finalisieren'), 'finalisieren nur nach Finals');
assert.deepStrictEqual(full.plan.filter((x) => x.before === 'f').map((x) => x.text), ['Uhr prüfen']);
r = L.addRoundFollowers(plan, ev, tpls, nid);
assert.strictEqual(L.addRoundFollowers(plan, ev, { 'disc-all': [], 'disc-B': [] }, nid).n, 0, 'geleerte Vorbelegung');
// Sortierung: Danach-Punkt direkt hinter der Runde mit gleicher Uhrzeit, Anzeige „danach“
const sorted = [r.plan[1], r.plan[0]].sort(L.planSort);
assert.strictEqual(sorted[0].id, 'a');
assert.strictEqual(L.planTime(r.plan[1]), 'danach');
assert.strictEqual(L.planTime({ t: '' }), '–');

(async () => {
  // ---------- Server: Einstellungen und Ablauf
  let db = core.normalizeDb({});
  const store = {
    async load() { return db; },
    async putEvent(e) { const i = db.events.findIndex((x) => x.id === e.id); if (i >= 0) db.events[i] = e; else db.events.push(e); },
    async putSettings(x) { db.settings = x; }, async replaceAll(n) { db = n; },
    kv: new Map(), async getKv(key) { return this.kv.get(key) || null; }, async putKv(key, v) { this.kv.set(key, v); },
    async getGoogle() { return null; }, async putGoogle() {},
  };
  const ctx = { store, mode: 'cloud', template: async () => '<script>__DATA__</script>', staticFile: async (p) => new Response('static:' + p) };
  const call = async (method, p, body) => {
    const res = await core.handle(new Request('https://planer.test' + p, { method, headers: { 'X-Planer': '1', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }), ctx);
    const t = await res.text(); let j = null; try { j = JSON.parse(t); } catch {}
    return { status: res.status, j, t };
  };
  const st = (await call('GET', '/api/data')).j.settings;
  let out = await call('PUT', '/api/settings', { ...st, dayTpls: { 'disc-B': [{ id: 'x1', text: 'Zettel', todo: true, mode: 'round' }, { id: 'x2', text: 'Vorher', mode: 'before' }], 'disc-all': [], 'disc-L': [], 'disc-X': [{ text: 'weg' }] } });
  assert.strictEqual(out.status, 200, out.t);
  const dt = out.j.settings.dayTpls;
  assert.strictEqual(dt['disc-B'][0].mode, 'round');
  assert.deepStrictEqual(dt['disc-all'], [], 'geleerte Vorbelegung bleibt leer');
  assert.deepStrictEqual(dt['disc-L'], [], 'geleerte Lead-Vorlage bleibt leer');
  assert.strictEqual(dt['disc-B'][1].mode, 'before');
  assert.ok(!('disc-X' in dt), 'unbekannte Disziplin fällt weg');

  const today = L.todayIso();
  out = await call('POST', '/api/events', { name: 'Cup', start: today, end: today, dayStart: { [today]: '09:00' }, plan: [
    { id: 'r1', d: today, text: 'Finale', off: 60 },
    { id: 'f1', d: today, t: '01:00', off: 5, text: 'Ergebnislisten veröffentlichen', todo: true, after: 'r1' },
    { id: 'f2', d: today, t: '07:00', text: 'Waise', todo: true, after: 'gibtsnicht' },
    { id: 'f3', d: today, t: '07:00', text: 'Kette', todo: true, after: 'f1' },
    { id: 'f4', d: L.addDays(today, 1), t: '07:00', text: 'Anderer Tag', todo: true, after: 'r1' },
    { id: 'f5', d: today, t: '07:00', text: 'Selbst', todo: true, after: 'f5' },
    { id: 'b1', d: today, t: '01:00', off: 3, text: 'Startlisten verteilen', todo: true, before: 'r1' },
    { id: 'b2', d: today, t: '07:00', text: 'Vor Danach', todo: true, before: 'f1' },
  ] });
  const p = Object.fromEntries(out.j.event.plan.map((x) => [x.id, x]));
  assert.deepStrictEqual([p.f1.after, p.f1.t, 'off' in p.f1], ['r1', '10:00', false], 'Uhrzeit immer wie die Runde');
  for (const id of ['f2', 'f3', 'f5']) assert.ok(!p[id].after, 'ungültiger Bezug fällt weg: ' + id);
  assert.ok(!p.f4 || !p.f4.after, 'nur am selben Tag');
  assert.deepStrictEqual([p.b1.before, p.b1.t, 'off' in p.b1], ['r1', '10:00', false], 'davor: Uhrzeit wie die Runde');
  assert.ok(!p.b2.before, 'nicht vor einem Danach-Punkt');
  // Text für WhatsApp: „danach“ statt Uhrzeit
  const e = db.events[0];
  assert.ok(L.planDayText(e, today, '', 'Ich').includes('danach ☐ Ergebnislisten veröffentlichen'));
  assert.ok(L.planDayText(e, today, '', 'Ich').includes('davor ☐ Startlisten verteilen'));
  console.log('rounds ok');
})().catch((e) => { console.error(e); process.exit(1); });
