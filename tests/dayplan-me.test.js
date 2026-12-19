// Ablauf: „Ich“ als Zuständige (Entscheidung 19.12.2026). Im Planer heißt es „Ich“, im Team-Link, Text und Ausdruck
// steht dein Name mit deiner Rolle im Event. Das Team kann deine Punkte sehen, aber nicht abhaken.
const assert = require('assert');
const core = require('../core.js');
const L = require('../public/lib.js');

const today = L.todayIso();
const st = core.normalizeSettings({ myName: 'Erika Muster' });
const team = [{ id: 'anna1', pos: 'Routenrichter', name: 'Anna' }];
const ev = core.cleanEvent({ name: 'Cup', start: today, role: 'jury', team, plan: [
  { id: 'm1', d: today, t: '08:00', text: 'Jury-Briefing', todo: true, who: 'me' },
  { id: 'm2', d: today, t: '09:00', text: 'Funk', todo: true, who: 'ME' },
] }, null);
assert.strictEqual(ev.plan.find((x) => x.id === 'm1').who, 'me');
assert.strictEqual(ev.plan.find((x) => x.id === 'm2').who, undefined, 'nur genau „me“');

const role = L.roleName(ev, st);
assert.ok(role, 'Rolle hat einen Namen');
assert.strictEqual(L.meLabel(ev, st), `Erika Muster (${role})`);
assert.strictEqual(L.meLabel(ev, core.normalizeSettings({})), role, 'ohne Namen: nur die Rolle');
assert.strictEqual(L.planWho(ev, 'me'), 'Ich', 'im Planer selbst: „Ich“');
assert.ok(!L.planFor(ev.plan[0], team[0]), 'gehört keiner Team-Person');
assert.ok(L.planDayText(ev, today, '', L.meLabel(ev, st)).includes(`08:00 ☐ Jury-Briefing → Erika Muster (${role})`));
assert.ok(L.planDayPrint(ev, today, L.meLabel(ev, st)).includes(`<td>Erika Muster (${L.roleName(ev, st).replace(/&/g, '&amp;')})</td>`));

// Team-Link: sichtbar mit Name und Rolle, nicht abhakbar
let db = core.normalizeDb({ settings: st });
const store = {
  async load() { return db; },
  async putEvent(e) { const i = db.events.findIndex((x) => x.id === e.id); if (i >= 0) db.events[i] = e; else db.events.push(e); },
  async putSettings(x) { db.settings = x; }, kv: new Map(), async getKv(k) { return this.kv.get(k) || null; }, async putKv(k, v) { this.kv.set(k, v); },
  async getGoogle() { return null; }, async putGoogle() {},
};
const ctx = { store, mode: 'cloud', template: async () => '', staticFile: async () => null };
const H = { 'X-Planer': '1', 'Content-Type': 'application/json' };
const call = async (method, p, body, c = ctx) => {
  const r = await core.handle(new Request('https://planer.test' + p, { method, headers: H, body: JSON.stringify(body) }), c);
  return { status: r.status, j: await r.json() };
};
(async () => {
  let r = await call('POST', '/api/events', { name: 'Cup', start: today, role: 'jury', team, plan: [{ id: 'm1', d: today, t: '08:00', text: 'Jury-Briefing', todo: true, who: 'me' }] });
  const id = r.j.event.id;
  r = await call('POST', `/api/events/${id}/teamlink`, { password: 'richtig-geheim-1' });
  const tok = r.j.event.teamLink.token, pub = { ...ctx, public: true };
  const s = (await call('POST', `/teilen/tapi/${tok}`, { password: 'richtig-geheim-1' }, pub)).j.session;
  r = await call('POST', `/teilen/tapi/${tok}`, { session: s, member: 'anna1' }, pub);
  assert.strictEqual(r.j.plan[0].who, `Erika Muster (${role})`);
  assert.strictEqual(r.j.plan[0].mine, false);
  assert.strictEqual((await call('POST', `/teilen/tapi/${tok}/check`, { session: s, member: 'anna1', item: 'm1', done: true }, pub)).status, 403);
  // Ich selbst hake im Planer ab
  assert.strictEqual((await call('POST', `/api/events/${id}/plan-done`, { item: 'm1', done: true })).status, 200);
  console.log('dayplan-me ok');
})().catch((e) => { console.error(e); process.exit(1); });
