// Vorbereitungs-Checkliste je Disziplin (Entscheidung Inhaber 19.12.2026): Vorabend-Punkte für Bouldern, Lead, Speed,
// nur bei Rollen mit eigener Checkliste, Vorbelegung bis man die Disziplin-Vorlage selbst ändert, geleert bleibt leer.
// Dazu: Wettkampftag-Zeitangabe „nach jedem Finale“ wird vom Server angenommen. Nur erfundene Daten.
const core = require('../core.js');
const assert = require('node:assert');
const L = core.Lib;

const VA = (x) => [x.text, x.anchor, x.offset];
assert.deepStrictEqual(L.prepTplOf({}, 'disc-B').map(VA), [['Bouldercheck', 'wk', -1], ['Positionen Kameras prüfen', 'wk', -1]]);
assert.deepStrictEqual(L.prepTplOf({}, 'disc-L').map((x) => x.text), ['Routentopos prüfen', 'Positionen Kameras prüfen']);
assert.deepStrictEqual(L.prepTplOf({}, 'disc-S').map((x) => x.text), ['Route checken', 'Autobelays prüfen', 'Zeitmessung und Fehlstart-Erkennung testen', 'Positionen Kameras prüfen']);
assert.deepStrictEqual(L.prepTplOf({}, 'disc-all'), []);
assert.deepStrictEqual(L.prepTplOf({}, 'disc-Para'), []);
assert.deepStrictEqual(L.prepTplOf({ 'disc-S': [] }, 'disc-S'), [], 'geleert bleibt leer');

const st = core.normalizeDb({}).settings;
const ev = (name, role, extra) => ({ id: 'e' + name.length, name, role, status: 'zusage', start: '2027-06-12', end: '2027-06-12', ...extra });
// Jurypräsident bei Speed: Rollen-Punkte, dann Speed-Punkte am Vorabend
const rows = L.checklistRows(ev('Speed Cup', 'jury'), st);
assert.strictEqual(rows.length, L.DEFAULT_CHECKLISTS.jury.length + 4);
assert.ok(rows.filter((r) => r.it.id.startsWith('ps')).every((r) => r.due === '2027-06-11'), 'Vorabend');
// Disziplin aus dem Feld Disziplin geht vor dem Namen
assert.ok(L.checklistOf(ev('Cup', 'delegate', { report: { discipline: 'B' } }), st).items.some((x) => x.text === 'Bouldercheck'));
// Rolle ohne eigene Punkte (DAV-Schiedsrichter): keine automatische Liste, auch nicht mit Disziplin
assert.strictEqual(L.checklistOf(ev('Speed Cup', 'dav'), st), null);
assert.deepStrictEqual(L.checklistTemplate(st, '', ev('Speed Cup', 'jury')), [], 'leere Liste bleibt leer');
// Para / ohne Disziplin: nur Rollen-Punkte
assert.strictEqual(L.checklistRows(ev('Para Cup', 'jury'), st).length, L.DEFAULT_CHECKLISTS.jury.length);
// Eigene Disziplin-Vorlage ersetzt die Vorbelegung; doppelte IDs kommen nur einmal
const st2 = { ...st, checklists: { ...st.checklists, 'disc-L': [{ id: 'j01', text: 'Doppelt', anchor: 'wk', offset: -1 }, { id: 'x1', text: 'Eigener Lead-Punkt', anchor: 'wk', offset: -2 }] } };
const t2 = L.checklistTemplate(st2, 'jury', ev('Lead Cup', 'jury')).map((x) => x.text);
assert.ok(t2.includes('Eigener Lead-Punkt') && !t2.includes('Routentopos prüfen') && !t2.includes('Doppelt'));

(async () => {
  let db = core.normalizeDb({});
  const store = {
    async load() { return db; }, async putEvent() {}, async putSettings(x) { db.settings = x; }, async replaceAll(n) { db = n; },
    kv: new Map(), async getKv(k) { return this.kv.get(k) || null; }, async putKv(k, v) { this.kv.set(k, v); }, async getGoogle() { return null; }, async putGoogle() {},
  };
  const ctx = { store, mode: 'cloud', template: async () => '__DATA__', staticFile: async () => null };
  const call = async (method, p, body) => {
    const res = await core.handle(new Request('https://planer.test' + p, { method, headers: { 'X-Planer': '1', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }), ctx);
    const t = await res.text(); let j = null; try { j = JSON.parse(t); } catch {}
    return { status: res.status, j, t };
  };
  const s0 = (await call('GET', '/api/data')).j.settings;
  assert.ok(!('disc-B' in s0.checklists), 'Vorbelegung wird nicht gespeichert');
  const out = await call('PUT', '/api/settings', { ...s0,
    checklists: { ...s0.checklists, 'disc-S': [], 'disc-B': [{ id: 'q1', text: 'Mein Boulderpunkt', anchor: 'wk', offset: -1 }], 'disc-X': [{ id: 'q2', text: 'weg', anchor: 'wk', offset: -1 }] },
    dayTpls: { 'disc-all': [{ id: 'f1', text: 'Fertig', todo: true, mode: 'final' }] } });
  assert.strictEqual(out.status, 200, out.t);
  const cl = out.j.settings.checklists;
  assert.deepStrictEqual(cl['disc-S'], [], 'geleerte Speed-Vorlage bleibt leer');
  assert.strictEqual(cl['disc-B'][0].text, 'Mein Boulderpunkt');
  assert.ok(!('disc-X' in cl) && !('disc-L' in cl), 'unbekannte fallen weg, nicht gespeicherte bleiben Vorbelegung');
  assert.strictEqual(out.j.settings.dayTpls['disc-all'][0].mode, 'final', '„nach jedem Finale“ bleibt erhalten');
  console.log('prepdisc ok');
})().catch((e) => { console.error(e); process.exit(1); });
