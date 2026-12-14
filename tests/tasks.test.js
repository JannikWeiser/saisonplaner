const core = require('../core.js');
const L = core.Lib, assert = require('assert');
const today = L.todayIso();
const settings = core.normalizeDb ? core.normalizeDb({}).settings : null;
let db = core.normalizeDb({ events: [
  { id: 'aaaaaaaaaa', name: 'Test Cup', start: L.addDays(today, 10), end: L.addDays(today, 10), status: 'zusage', role: 'jury' },
  { id: 'bbbbbbbbbb', name: 'Vorbei', start: L.addDays(today, -5), end: L.addDays(today, -5), status: 'zusage', role: 'live' },
  { id: 'cccccccccc', name: 'Anfrage', start: L.addDays(today, 20), end: L.addDays(today, 20), status: 'angefragt', role: 'dav' },
], settings: { googleTasks: true } });
const items = core.taskItems(db);
assert(items.length > 0 && !items.some((t) => t.ev === 'cccccccccc'), 'nur Zusagen');
assert(items.some((t) => t.pid === 'bbbbbbbbbbr' && !t.done), 'Rechnung');
assert(!JSON.stringify(items).includes('€'), 'keine Preise');
// Mock-Google
const tasks = new Map(); let n = 0, lists = 0;
global.fetch = async (url, o = {}) => {
  const u = new URL(url), m = o.method || 'GET', b = o.body ? JSON.parse(o.body) : null;
  const ok = (j, s = 200) => ({ ok: true, status: s, json: async () => j });
  if (u.pathname === '/tasks/v1/users/@me/lists' && m === 'POST') { lists++; return ok({ id: 'L1' }); }
  if (u.pathname.startsWith('/tasks/v1/users/@me/lists/')) return ok({ id: 'L1' });
  if (u.pathname === '/tasks/v1/lists/L1/tasks' && m === 'GET') return ok({ items: [...tasks.values()] });
  if (u.pathname === '/tasks/v1/lists/L1/tasks' && m === 'POST') { const id = 'T' + (++n); tasks.set(id, { id, ...b }); return ok(tasks.get(id)); }
  const tid = decodeURIComponent(u.pathname.split('/').pop());
  if (m === 'PATCH') { tasks.set(tid, { ...tasks.get(tid), ...b }); return ok(tasks.get(tid)); }
  if (m === 'DELETE') { tasks.delete(tid); return { ok: true, status: 204, json: async () => ({}) }; }
  throw new Error('unerwartet ' + m + ' ' + url);
};
const store = { ev: null, async putEvent(e) { this.ev = e; }, async load() { return db; } };
(async () => {
  const g = new core.Google(store); g.cfg = { accessToken: 'x', accessExpiry: Date.now() + 3600e3, refreshToken: 'r' };
  let r = await g.syncTasks(store, db);
  assert.equal(r.created, items.filter((t) => !t.done).length); assert.equal(lists, 1);
  // zweiter Lauf: nichts zu tun
  g.ops = 0; r = await g.syncTasks(store, db); assert.deepEqual([r.created, r.updated, r.removed, r.pulled], [0, 0, 0, 0]);
  // in Google Rechnung abhaken -> Planer übernimmt
  const inv = g.cfg.taskMap['bbbbbbbbbbr'].id; tasks.get(inv).status = 'completed';
  r = await g.syncTasks(store, db); assert.equal(r.pulled, 1); assert.equal(db.events.find((e) => e.id === 'bbbbbbbbbb').invoice, 'gestellt');
  // in Google Checklistenpunkt abhaken
  const cl = items.find((t) => t.kind === 'cl' && t.ev === 'aaaaaaaaaa');
  console.log('cl-test', !!cl); if (cl) { tasks.get(g.cfg.taskMap[cl.pid].id).status = 'completed'; r = await g.syncTasks(store, db);
    assert.equal(r.pulled, 1); assert(L.checklistOf(db.events.find((e) => e.id === 'aaaaaaaaaa'), db.settings).items.find((x) => x.id === cl.item).done); }
  // im Planer Event löschen -> Aufgaben weg
  db.events = db.events.filter((e) => e.id !== 'aaaaaaaaaa');
  r = await g.syncTasks(store, db); assert(r.removed > 0); assert(![...tasks.values()].some((t) => t.title.includes('Test Cup')));
  // In Google gelöschte Aufgabe wird nicht neu angelegt
  const rep = g.cfg.taskMap['bbbbbbbbbbe'].id; tasks.delete(rep);
  r = await g.syncTasks(store, db); assert.equal(r.created, 0);
  console.log('TASKS OK', JSON.stringify(r));
})().catch((e) => { console.error(e); process.exit(1); });
