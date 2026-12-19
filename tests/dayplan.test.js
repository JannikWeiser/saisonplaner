// Ablauf als Tages-Checkliste (Entscheidung 19.12.2026): Programmpunkte und To-dos pro Tag, Zeiten fest oder
// relativ zum Wettkampfbeginn, Zuständige (Person aus dem Team oder Position), Erledigt-Stand getrennt vom Ablauf,
// Wettkampftag-Vorlage je Rolle. Eigene To-dos verlassen den Planer nie (Einladungen, Druck, Officialmail).
const assert = require('assert');
const core = require('../core.js');
const L = require('../public/lib.js');

// ---------- Zeiten
assert.strictEqual(L.addMinutes('09:00', -60), '08:00');
assert.strictEqual(L.addMinutes('09:00', 95), '10:35');
assert.strictEqual(L.addMinutes('00:30', -120), '00:00', 'nicht in den Vortag');
assert.strictEqual(L.addMinutes('23:30', 120), '23:59', 'nicht in den Folgetag');
assert.strictEqual(L.addMinutes('', 10), '');
assert.strictEqual(L.offText(-90), '1:30 h vor Beginn');
assert.strictEqual(L.offText(30), '30 min nach Beginn');
assert.strictEqual(L.offText(0), 'zum Beginn');

// ---------- Prüfung beim Speichern
const team = [{ id: 'anna1', pos: 'Routenrichter', name: 'Anna' }, { id: 'cem1', pos: 'Technik', name: 'Cem' }];
const ev = core.cleanEvent({
  name: 'Cup', start: '2027-02-20', end: '2027-02-21', team,
  dayStart: { '2027-02-20': '09:00', '2027-02-21': '25:00', kaputt: '08:00' },
  plan: [
    { id: 'a1', d: '2027-02-20', text: 'Funk', todo: true, off: -60, who: 'pos:Routenrichter' },
    { id: 'a2', d: '2027-02-21', text: 'Ohne Beginn', todo: true, off: -30, t: '07:00' },
    { id: 'a3', d: '2027-02-20', text: 'Kamera', todo: true, t: '18:00', who: 'p:cem1' },
    { id: 'a4', d: '2027-02-20', text: 'Fremde Person', todo: true, who: 'p:unbekannt' },
    { id: 'a5', d: '2027-02-20', text: 'Unsinn', todo: 'ja', who: 'admin', off: 99999 },
    { id: 'a6', d: '2027-02-20', text: 'Halle offen', t: '08:30' },
  ],
}, null);
assert.deepStrictEqual(ev.dayStart, { '2027-02-20': '09:00' }, 'nur gültige Tage und Zeiten');
const byId = Object.fromEntries(ev.plan.map((x) => [x.id, x]));
assert.deepStrictEqual(byId.a1, { id: 'a1', d: '2027-02-20', t: '08:00', text: 'Funk', off: -60, todo: true, who: 'pos:Routenrichter' }, 'relative Zeit vom Server berechnet');
assert.strictEqual(byId.a2.t, '', 'relativ ohne Beginn: keine Uhrzeit (auch wenn eine mitgeschickt wird)');
assert.strictEqual(byId.a3.who, 'p:cem1');
assert.strictEqual(byId.a4.who, undefined, 'Person, die nicht im Team ist, fällt weg');
assert.strictEqual(byId.a5.todo, undefined, 'nur true macht ein To-do');
assert.strictEqual(byId.a5.who, undefined);
assert.strictEqual(byId.a5.off, 720, 'Minuten begrenzt');
assert.deepStrictEqual(byId.a6, { id: 'a6', d: '2027-02-20', t: '08:30', text: 'Halle offen' }, 'Programmpunkt bleibt wie bisher');
assert.strictEqual(core.cleanEvent({ name: 'X', start: '2027-01-01', plan: Array.from({ length: 300 }, (_, i) => ({ d: '2027-01-01', text: 'P' + i })) }, null).plan.length, 200);

// Zuständig über die Position
assert.ok(L.planFor(byId.a1, team[0]), 'Anna ist Routenrichterin');
assert.ok(!L.planFor(byId.a1, team[1]));
assert.ok(L.planFor({ who: 'pos:routenrichter' }, team[0]), 'Position ohne Groß/klein');
assert.ok(L.planFor(byId.a3, team[1]) && !L.planFor(byId.a3, team[0]));
assert.strictEqual(L.planWho(ev, 'p:cem1'), 'Cem');
assert.strictEqual(L.planWho(ev, 'pos:Technik'), 'Technik');

// Erledigt-Stand nur für vorhandene To-dos
const pd = core.cleanEvent({ ...ev, planDone: { a1: { at: '2027-02-20T07:01:00.000Z', by: '' }, a6: { at: '2027-02-20T07:00:00.000Z' }, weg: { at: 'x' }, a3: 'ja' } }, ev).planDone;
assert.deepStrictEqual(Object.keys(pd), ['a1'], 'nur To-dos, nur Objekte, nur vorhandene Punkte');

// ---------- Officialmail/WhatsApp {ablauf}: nur Programmpunkte, keine eigenen To-dos
const lines = L.planLines(ev, false);
assert.ok(lines.includes('Halle offen'));
assert.ok(!lines.includes('Funk') && !lines.includes('Kamera'), 'To-dos stehen nicht im Ablauf-Text');

// ---------- Einladungen: To-dos gehen nie mit, eigene bleiben beim Übernehmen
const pay = core.invitePayload(ev, ['plan']);
assert.deepStrictEqual(pay.plan.map((x) => x.text), ['Unsinn', 'Halle offen'], 'nur Programmpunkte');
assert.ok(!JSON.stringify(pay).includes('Routenrichter') && !JSON.stringify(pay).includes('cem1'));
const mine = core.cleanEvent({ name: 'Meins', start: '2027-02-20', plan: [{ id: 'm1', d: '2027-02-20', text: 'Mein To-do', todo: true }, { id: 'm2', d: '2027-02-20', text: 'Alter Zeitplan' }] }, null);
const sync = { id: 'inv1', h: {}, links: [] };
const merged = core.cleanEvent(core.applyInvite(mine, { plan: [{ id: 'n1', d: '2027-02-20', t: '10:00', text: 'Neuer Zeitplan', todo: true, who: 'pos:X' }], docs: [] }, ['plan'], sync), mine);
assert.deepStrictEqual(merged.plan.map((x) => [x.text, !!x.todo]).sort(), [['Mein To-do', true], ['Neuer Zeitplan', false]], 'eigene To-dos bleiben, Fremdes wird nie zum To-do');

// ---------- Druck: Ablauf, Beginn und Häkchen nie im Ausdruck
for (const prices of [true, false]) {
  const db = core.normalizeDb({ events: [{ ...ev, planDone: { a1: { at: '2027-02-20T07:01:00.000Z', by: 'GEHEIMNAME' } } }] });
  const out = core.printHtml('<script>__DATA__</script>', db, 2027, prices);
  assert.ok(!out.includes('Funk') && !out.includes('GEHEIMNAME') && !out.includes('09:00'), 'Druck ohne Ablauf-Daten');
}

// ---------- Vorlage „Wettkampftag“ je Rolle
const st = core.normalizeSettings({ dayTpls: {
  jury: [{ id: 't1', text: 'Funk ausgeben', todo: true, mode: 'rel', off: -30, pos: 'Routenrichter' }, { id: 't2', text: '  ', todo: true }, { id: 't3', text: 'Siegerehrung', mode: 'fix', t: '18:30', off: 50 }],
  gibtsnicht: [{ id: 'x', text: 'weg' }],
} });
assert.deepStrictEqual(st.dayTpls, { jury: [
  { id: 't1', text: 'Funk ausgeben', todo: true, mode: 'rel', t: '', off: -30, pos: 'Routenrichter' },
  { id: 't3', text: 'Siegerehrung', todo: false, mode: 'fix', t: '18:30', off: 0, pos: '' },
] }, 'leere Punkte und unbekannte Rollen fallen weg');

// ---------- Schnittstelle: Häkchen nur über /plan-done, Formular-Speichern setzt sie nie zurück
let db = core.normalizeDb({});
const store = {
  async load() { return db; },
  async putEvent(e) { const i = db.events.findIndex((x) => x.id === e.id); if (i >= 0) db.events[i] = e; else db.events.push(e); },
  async putSettings(x) { db.settings = x; }, async replaceAll(n) { db = n; },
  async getKv() { return null; }, async putKv() {}, async getGoogle() { return null; }, async putGoogle() {},
};
const ctx = { store, mode: 'cloud', template: async () => '<script>__DATA__</script>', staticFile: async () => null };
const H = { 'X-Planer': '1', 'Content-Type': 'application/json' };
const call = async (method, path, body, headers = H) => {
  const r = await core.handle(new Request('https://planer.test' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), ctx);
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
  return { status: r.status, j };
};
(async () => {
  let r = await call('POST', '/api/events', { name: 'Cup', start: '2027-02-20', end: '2027-02-21', team, dayStart: { '2027-02-20': '09:00' },
    plan: [{ id: 'a1', d: '2027-02-20', text: 'Funk', todo: true, off: -60 }, { id: 'a6', d: '2027-02-20', text: 'Halle offen', t: '08:30' }] });
  assert.strictEqual(r.status, 200);
  const id = r.j.event.id, rev0 = r.j.event.rev;

  // Abhaken: Stand (rev) bleibt, damit ein offenes Formular woanders nicht in Konflikt gerät
  r = await call('POST', `/api/events/${id}/plan-done`, { item: 'a1', done: true });
  assert.strictEqual(r.status, 200);
  assert.ok(r.j.event.planDone.a1 && /Z$/.test(r.j.event.planDone.a1.at));
  assert.strictEqual(r.j.event.rev, rev0, 'rev unverändert');
  // Programmpunkte und unbekannte Punkte lassen sich nicht abhaken
  assert.strictEqual((await call('POST', `/api/events/${id}/plan-done`, { item: 'a6', done: true })).status, 404);
  assert.strictEqual((await call('POST', `/api/events/${id}/plan-done`, { item: 'gibtsnicht', done: true })).status, 404);
  assert.strictEqual((await call('POST', '/api/events/ffff/plan-done', { item: 'a1', done: true })).status, 404);
  // ohne Schreibschutz-Header kein Abhaken
  assert.notStrictEqual((await call('POST', `/api/events/${id}/plan-done`, { item: 'a1', done: false }, { 'Content-Type': 'application/json' })).status, 200);
  assert.ok(db.events[0].planDone.a1, 'Häkchen noch da');

  // Ein älteres Formular (ohne Häkchen) speichert: Häkchen bleibt
  r = await call('PUT', `/api/events/${id}`, { name: 'Cup neu', planDone: {}, baseRev: rev0 });
  assert.strictEqual(r.status, 200);
  assert.ok(r.j.event.planDone.a1, 'PUT setzt Häkchen nie zurück');
  r = await call('PUT', `/api/events/${id}`, { planDone: { a1: { at: '2027-02-20T07:00:00.000Z', by: 'Fälschung' } } });
  assert.notStrictEqual(r.j.event.planDone.a1.by, 'Fälschung', 'PUT setzt keine Häkchen');

  // Beginn verschieben: relative Zeit wandert mit
  r = await call('PUT', `/api/events/${id}`, { dayStart: { '2027-02-20': '10:15' } });
  assert.strictEqual(r.j.event.plan.find((x) => x.id === 'a1').t, '09:15');

  // Wieder offen, Punkt löschen räumt das Häkchen weg
  r = await call('POST', `/api/events/${id}/plan-done`, { item: 'a1', done: false });
  assert.deepStrictEqual(r.j.event.planDone, {});
  await call('POST', `/api/events/${id}/plan-done`, { item: 'a1', done: true });
  r = await call('PUT', `/api/events/${id}`, { plan: [{ id: 'a6', d: '2027-02-20', text: 'Halle offen', t: '08:30' }] });
  assert.deepStrictEqual(r.j.event.planDone, {}, 'gelöschter Punkt: Häkchen weg');

  // Kalender-Abo/ICS enthält keine To-dos
  await call('PUT', `/api/events/${id}`, { plan: [{ id: 'a1', d: '2027-02-20', text: 'GEHEIMES-TODO', todo: true, who: 'p:anna1' }] });
  const ics = await core.handle(new Request('https://planer.test/export/ics', { headers: H }), ctx);
  assert.ok(!(await ics.text()).includes('GEHEIMES-TODO'));

  console.log('dayplan ok');
})().catch((e) => { console.error(e); process.exit(1); });
