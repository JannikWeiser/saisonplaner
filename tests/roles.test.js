// Eigene Rollen (z. B. Trainer) mit eigener Checklisten-Vorlage. Eingebaute Rollen bleiben unverändert.
// Im Clon hat jede Person ihre eigenen Rollen und Vorlagen. Nur erfundene Daten.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const core = require('../core.js');
const L = core.Lib;

const TR = 'cabc12345', TR2 = 'cdef67890';
const tpl = [{ id: 't01', text: 'Trainingsplan schicken', anchor: 'wk', offset: -14 }];

// --- Einstellungen säubern ---
const st = core.normalizeSettings({
  roles: [
    { id: 'jury', rate: 333 },
    { id: TR, name: '  Trainer  ', rate: 120, aufbauRate: 80, custom: true },
    { id: TR2, name: 'Kampfrichter <b>', rate: '50', custom: true },
    { id: 'cbad', name: 'zu kurze ID', custom: true },
    { id: 'Cabcdefgh', name: 'Großbuchstabe', custom: true },
    { id: 'cwxyz12345', name: 'w/x/y/z nicht erlaubt', custom: true },
    { id: 'c1111111', name: 'ohne custom-Flag' },
    { id: 'c2222222', name: '', custom: true },
    { id: 'c3333333', name: 'trainer', custom: true }, // gleicher Name (Groß/klein egal)
    { id: 'c4444444', name: 'Jurypräsident', custom: true }, // Name einer eingebauten Rolle
    { id: TR, name: 'Doppelte ID', custom: true },
    { id: 'jury', name: 'Umbenannt', custom: true }, // eingebaute ID kann nicht eigene werden
  ],
  checklists: { [TR]: tpl, cfremd123: tpl, jury: [] },
});
const ids = st.roles.map((r) => r.id);
assert.deepStrictEqual(ids.slice(0, L.DEFAULT_ROLES.length), L.DEFAULT_ROLES.map((r) => r.id), 'eingebaute Rollen zuerst, vollständig');
assert.deepStrictEqual(ids.slice(L.DEFAULT_ROLES.length), [TR, TR2], 'nur gültige eigene Rollen');
assert.strictEqual(st.roles.find((r) => r.id === 'jury').name, 'Jurypräsident', 'eingebaute Rolle nicht umbenennbar');
assert.strictEqual(st.roles.find((r) => r.id === 'jury').rate, 333);
assert.deepStrictEqual(st.roles.find((r) => r.id === TR), { id: TR, name: 'Trainer', rate: 120, aufbauRate: 80, custom: true });
assert.strictEqual(st.roles.find((r) => r.id === TR2).rate, 50);
assert.ok(!st.roles.find((r) => r.id === 'jury').custom);
// Vorlagen: eingebaute + eigene Rollen, fremde Schlüssel verworfen
assert.deepStrictEqual(Object.keys(st.checklists).sort(), [...Object.keys(L.DEFAULT_CHECKLISTS), TR, TR2].sort());
assert.strictEqual(st.checklists[TR][0].text, 'Trainingsplan schicken');
assert.deepStrictEqual(st.checklists[TR2], [], 'neue Rolle: leere Vorlage');
assert.deepStrictEqual(st.checklists.jury, [], 'geleerte Vorlage bleibt leer');
// Höchstzahl
const many = core.normalizeSettings({ roles: Array.from({ length: 30 }, (_, i) => ({ id: 'c' + String(i).padStart(8, '0'), name: 'R' + i, custom: true })) });
assert.strictEqual(many.roles.filter((r) => r.custom).length, L.ROLE_MAX);
// Ohne eigene Rollen ändert sich nichts
assert.deepStrictEqual(core.normalizeSettings({}).roles.map((r) => r.id), L.DEFAULT_ROLES.map((r) => r.id));

// --- Events mit eigener Rolle ---
const db = core.normalizeDb({
  settings: { roles: st.roles, checklists: st.checklists },
  events: [
    { id: 'evtrainer1', name: 'Kadertraining', start: '2027-04-10', status: 'zusage', role: TR },
    { id: 'evkaputt01', name: 'Kaputt', start: '2027-04-11', status: 'zusage', role: 'c<script>' },
    { id: 'evgeloesch', name: 'Alt', start: '2027-04-12', status: 'zusage', role: 'cgone1234' },
    { id: 'evcl000001', name: 'Mit Liste', start: '2027-04-13', status: 'zusage', role: TR, checklist: { template: TR, items: [{ id: 'x1', text: 'eigener Punkt' }] } },
  ],
  blockers: [],
});
const ev = (id) => db.events.find((e) => e.id === id);
assert.strictEqual(ev('evtrainer1').role, TR, 'eigene Rolle am Event gespeichert');
assert.strictEqual(ev('evkaputt01').role, '', 'ungültige Rolle verworfen');
assert.strictEqual(ev('evgeloesch').role, 'cgone1234', 'Rolle einer gelöschten eigenen Rolle bleibt gespeichert');
assert.strictEqual(L.roleName(ev('evtrainer1'), db.settings), 'Trainer');
assert.strictEqual(L.roleName(ev('evgeloesch'), db.settings), '', 'gelöschte eigene Rolle: Rolle offen, keine ID sichtbar');
assert.strictEqual(ev('evcl000001').checklist.template, TR, 'Vorlage einer eigenen Rolle bleibt an der Checkliste');
// Automatische Checkliste aus der Vorlage der eigenen Rolle
const cl = L.checklistOf(ev('evtrainer1'), db.settings);
assert.ok(cl && cl.template === TR && cl.items[0].text === 'Trainingsplan schicken');
assert.strictEqual(L.checklistRows(ev('evtrainer1'), db.settings)[0].due, '2027-03-27', 'Frist 14 Tage vorher');
assert.strictEqual(L.checklistOf(ev('evgeloesch'), db.settings), null, 'gelöschte Rolle: keine automatische Liste');
assert.strictEqual(L.money({ ...ev('evtrainer1'), end: '2027-04-11', aufbauDays: 1 }, db.settings).total, 2 * 120 + 80, 'Sätze der eigenen Rolle');
assert.strictEqual(L.money(ev('evgeloesch'), db.settings).roleMissing, true, 'gelöschte eigene Rolle: Rolle offen');
assert.strictEqual(L.money(ev('evtrainer1'), db.settings).roleMissing, false);
assert.strictEqual(L.checklistName(db.settings, TR), 'Trainer');
assert.strictEqual(L.checklistName(db.settings, 'jury'), 'Jurypräsident');
assert.strictEqual(L.checklistName(db.settings, 'cgone1234'), '');
assert.ok(L.hasTemplate(db.settings, TR) && !L.hasTemplate(db.settings, 'cgone1234') && !L.hasTemplate(db.settings, ''));
// Sichtbare Ausgaben (Kalender, CSV) nutzen den Namen, nie die interne ID.
// Die Druckansicht bettet die Rohdaten ein (Rolle als ID) und rechnet den Namen im Browser per roleName aus.
for (const out of [core.buildIcs(db), core.buildCsv(db, 2027)]) {
  assert.ok(out.includes('Trainer'), 'Rollenname in der Ausgabe');
  assert.ok(!out.includes('cgone1234'), 'keine interne Rollen-ID in der Ausgabe');
}
assert.ok(core.printHtml('__DATA__', db, 2027, true).includes('"name":"Trainer"'), 'Druck kennt den Rollennamen');
// Druck ohne Preise: Sätze eigener Rollen auf 0
assert.ok(!core.printHtml('__DATA__', db, 2027, false).includes('"rate":120'), 'kein Satz der eigenen Rolle im Druck ohne Preise');

// --- Oberfläche: Rollen anlegen/löschen, Vorlagen-Reiter aus den Rollen ---
const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
assert.match(html, /id="role-add"/);
assert.match(html, /<div class="seg" id="tpl-seg"><\/div>/, 'Vorlagen-Reiter werden aus den Rollen gebaut');
assert.match(app, /Ändere dort zuerst die Rolle/, 'benutzte Rolle nicht löschbar');
assert.match(app, /data-t="\$\{r\.id\}"[^`]*\$\{esc\(r\.name/, 'Rollenname im Reiter escaped');

// --- Clon: jede Person hat eigene Rollen und Vorlagen ---
function fakeD1() {
  const sq = new DatabaseSync(':memory:');
  sq.exec(fs.readFileSync(path.join(__dirname, '../worker/migrations/0001_init.sql'), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => sq.prepare(sql).get(...args) || null,
    all: async () => ({ results: sq.prepare(sql).all(...args) }),
    run: async () => { sq.prepare(sql).run(...args); return {}; },
    _exec: () => sq.prepare(sql).run(...args),
  });
  return { prepare: (sql) => stmt(sql), batch: async (list) => { for (const s of list) s._exec(); return []; } };
}
(async () => {
  const { d1Store, tenantOf } = await import(path.join(__dirname, '../worker/src/store.mjs'));
  const DB = fakeD1();
  const ctxOf = async (email) => ({ store: d1Store(DB, await tenantOf(email)), mode: 'cloud', user: email, shareOrigin: '', noGoogle: true, multiUser: true,
    staticFile: async () => null, template: async () => '' });
  const call = async (c, method, p, body) => {
    const r = await core.handle(new Request('https://team.example.org' + p, { method, headers: { 'X-Planer': '1', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }), c);
    return { status: r.status, j: await r.json() };
  };
  const anna = await ctxOf('anna@example.org'), ben = await ctxOf('ben@example.org'), owner = { ...anna, store: d1Store(DB), multiUser: false, noGoogle: false };
  const cur = (await call(anna, 'GET', '/api/data')).j.settings;
  const put = await call(anna, 'PUT', '/api/settings', { roles: [...cur.roles, { id: TR, name: 'ANNA-TRAINERIN', rate: 98761, aufbauRate: 0, custom: true }], checklists: { ...cur.checklists, [TR]: [{ id: 'a1', text: 'ANNA-PUNKT', anchor: 'wk', offset: -3 }], jury: [] } });
  assert.strictEqual(put.status, 200);
  assert.ok(put.j.settings.roles.some((r) => r.name === 'ANNA-TRAINERIN'));
  const made = await call(anna, 'POST', '/api/events', { name: 'Training', start: '2027-05-01', status: 'zusage', role: TR });
  assert.strictEqual(made.status, 200);
  for (const other of [ben, owner]) {
    const d = (await call(other, 'GET', '/api/data')).j;
    const s = JSON.stringify(d);
    assert.ok(!s.includes('ANNA-TRAINERIN') && !s.includes('ANNA-PUNKT') && !s.includes('98761'), 'fremde Rollen/Vorlagen unsichtbar');
    assert.ok(d.settings.checklists.jury.length > 0, 'eigene Standard-Vorlage unberührt');
    assert.strictEqual(d.settings.roles.length, L.DEFAULT_ROLES.length);
  }
  console.log('roles ok');
})().catch((e) => { console.error(e); process.exit(1); });
