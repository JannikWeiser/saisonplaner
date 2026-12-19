// Kommentare zu Ablauf-Punkten (Entscheidung 19.12.2026): ich und die Zuständigen im Team-Link können schreiben.
// Team: nur zu eigenen Punkten (direkt oder über die Position), löschen nur eigene Kommentare; alle im Team lesen mit.
// Kommentare ändern den Stand (rev) nicht und gehen beim Speichern des Formulars nie verloren – auch nicht in der Cloud (D1).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const core = require('../core.js');
const L = require('../public/lib.js');

const today = L.todayIso();
let db = core.normalizeDb({});
const store = {
  async load() { return db; },
  async putEvent(e) { const i = db.events.findIndex((x) => x.id === e.id); if (i >= 0) db.events[i] = e; else db.events.push(e); },
  async putSettings(x) { db.settings = x; }, async replaceAll(n) { db = n; },
  kv: new Map(), async getKv(k) { return this.kv.get(k) || null; }, async putKv(k, v) { this.kv.set(k, v); },
  async getGoogle() { return null; }, async putGoogle() {},
};
const ctx = { store, mode: 'cloud', template: async () => '<script>__DATA__</script>', staticFile: async (p) => new Response('static:' + p) };
const shareCtx = { ...ctx, public: true };
const H = { 'X-Planer': '1', 'Content-Type': 'application/json' };
const call = async (method, p, body, c = ctx) => {
  const r = await core.handle(new Request('https://planer.test' + p, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) }), c);
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
  return { status: r.status, j, t };
};
const team = [{ id: 'anna1', pos: 'Routenrichter', name: 'Anna' }, { id: 'ben1', pos: 'Routenrichter', name: 'Ben' }, { id: 'cem1', pos: 'Technik', name: 'Cem' }];

(async () => {
  let r = await call('POST', '/api/events', {
    name: 'Cup', start: today, end: today, team, dayStart: { [today]: '09:00' },
    plan: [
      { id: 'p1', d: today, text: 'Funk', todo: true, t: '08:00', who: 'pos:Routenrichter' },
      { id: 'p2', d: today, text: 'Kamera', todo: true, t: '10:00', who: 'p:cem1' },
      { id: 'p3', d: today, text: 'Halle offen', t: '07:30' },
    ],
  });
  const id = r.j.event.id;
  const ev = () => db.events.find((e) => e.id === id);

  // ---------- Ich (Planer): anhängen, löschen; Stand bleibt; leer/zu lang/fremder Punkt
  const rev = ev().rev;
  r = await call('POST', `/api/events/${id}/plan-note`, { item: 'p3', text: '  Schlüssel bei Hausmeister  ' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.j.event.planNotes.p3[0].text, 'Schlüssel bei Hausmeister');
  assert.strictEqual(r.j.event.planNotes.p3[0].by, 'me');
  assert.strictEqual(ev().rev, rev, 'Stand des Events bleibt');
  assert.strictEqual((await call('POST', `/api/events/${id}/plan-note`, { item: 'p3', text: '   ' })).status, 400);
  assert.strictEqual((await call('POST', `/api/events/${id}/plan-note`, { item: 'nix', text: 'x' })).status, 404);
  r = await call('POST', `/api/events/${id}/plan-note`, { item: 'p3', text: 'x'.repeat(900) });
  assert.strictEqual(r.j.event.planNotes.p3[1].text.length, 500, 'höchstens 500 Zeichen');
  await call('POST', `/api/events/${id}/plan-note`, { item: 'p3', op: 'del', note: r.j.event.planNotes.p3[1].id });
  assert.strictEqual(ev().planNotes.p3.length, 1);
  assert.strictEqual((await call('POST', `/api/events/${id}/plan-note`, { item: 'p3', op: 'del', note: 'gibtsnicht' })).status, 404);

  // ---------- Formular-Speichern: kann Kommentare weder setzen noch löschen; gelöschter Punkt nimmt seine Kommentare mit
  await call('PUT', `/api/events/${id}`, { name: 'Cup 2', planNotes: { p1: [{ id: 'fake1', text: 'gefälscht', by: 'p:anna1' }] } });
  assert.deepStrictEqual(Object.keys(ev().planNotes), ['p3'], 'Formular setzt keine Kommentare');
  assert.strictEqual(ev().planNotes.p3[0].text, 'Schlüssel bei Hausmeister');

  // ---------- Team-Link
  const token = (await call('POST', `/api/events/${id}/teamlink`, { password: 'richtig-geheim-1' })).j.event.teamLink.token;
  const api = (b, ck = '') => call('POST', `/teilen/tapi/${token}${ck}`, b, shareCtx);
  const session = (await api({ password: 'richtig-geheim-1' })).j.session;
  const rev2 = ev().rev;
  r = await api({ session });
  assert.deepStrictEqual(r.j.plan.find((x) => x.id === 'p3').notes.map((n) => [n.name, n.text, n.own]), [['Ich', 'Schlüssel bei Hausmeister', false]], 'alle lesen mit');
  assert.ok(!r.t.includes('"by"'), 'keine internen Kennungen');
  assert.strictEqual((await api({ session, item: 'p1', text: 'x' }, '/note')).status, 400, 'ohne Namen kein Kommentar');
  assert.strictEqual((await api({ session, member: 'anna1', item: 'p2', text: 'x' }, '/note')).status, 403, 'fremder Punkt');
  assert.strictEqual((await api({ session, member: 'anna1', item: 'p3', text: 'x' }, '/note')).status, 403, 'Punkt ohne Zuständige');
  assert.strictEqual((await api({ session: 'kaputt', member: 'anna1', item: 'p1', text: 'x' }, '/note')).status, 401);
  assert.strictEqual((await api({ session, member: 'anna1', item: 'p1', text: '' }, '/note')).status, 400);
  r = await api({ session, member: 'anna1', item: 'p1', text: 'Akku 4 fehlt <b>' }, '/note');
  assert.strictEqual(r.status, 200);
  const n1 = r.j.plan.find((x) => x.id === 'p1').notes[0];
  assert.deepStrictEqual([n1.name, n1.text, n1.own], ['Anna', 'Akku 4 fehlt <b>', true]);
  assert.strictEqual(ev().planNotes.p1[0].by, 'p:anna1');
  assert.strictEqual(ev().rev, rev2, 'Team ändert den Stand nicht');
  // Ben (gleiche Position) sieht den Kommentar, darf ihn aber nicht löschen; ich darf alles löschen
  r = await api({ session, member: 'ben1' });
  assert.strictEqual(r.j.plan.find((x) => x.id === 'p1').notes[0].own, false);
  assert.strictEqual((await api({ session, member: 'ben1', item: 'p1', op: 'del', note: n1.id }, '/note')).status, 403);
  assert.strictEqual((await api({ session, member: 'anna1', item: 'p3', op: 'del', note: ev().planNotes.p3[0].id }, '/note')).status, 403);
  r = await api({ session, member: 'anna1', item: 'p1', op: 'del', note: n1.id }, '/note');
  assert.strictEqual(r.j.plan.find((x) => x.id === 'p1').notes.length, 0);
  // Höchstens 20 je Punkt
  for (let i = 0; i < 20; i++) assert.strictEqual((await api({ session, member: 'cem1', item: 'p2', text: 'n' + i }, '/note')).status, 200);
  assert.strictEqual((await api({ session, member: 'cem1', item: 'p2', text: 'zu viel' }, '/note')).status, 400);
  // Ohne Team-Link keine Kommentare von außen
  await call('DELETE', `/api/events/${id}/teamlink`);
  assert.strictEqual((await api({ session, member: 'cem1', item: 'p2', text: 'x' }, '/note')).status, 403);
  // Punkt löschen nimmt seine Kommentare mit
  await call('PUT', `/api/events/${id}`, { plan: ev().plan.filter((x) => x.id !== 'p2') });
  assert.ok(!('p2' in ev().planNotes));
  // Export ohne Preise: keine Kommentare
  assert.ok(!core.printHtml('<script>__DATA__</script>', db, Number(today.slice(0, 4)), true).includes('Schlüssel bei Hausmeister'));

  // ---------- D1: atomar, Grenze, Löschen, Formular-Speichern verliert nichts
  const { eventPutKeepDone, planNoteAdd, planNoteDel } = await import(path.join(__dirname, '../worker/src/store.mjs'));
  const sq = new DatabaseSync(':memory:');
  sq.exec(fs.readFileSync(path.join(__dirname, '../worker/migrations/0001_init.sql'), 'utf8'));
  const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, a), run: async () => sq.prepare(sql).run(...args) });
  const DB = { prepare: (sql) => stmt(sql) };
  const row = () => JSON.parse(sq.prepare("SELECT data FROM items WHERE kind = 'event' AND id = 'e1'").get().data);
  await eventPutKeepDone(DB, 'event', { id: 'e1', name: 'X', plan: [{ id: '9b' }] }).run();
  const stale = { ...row() };
  assert.strictEqual((await planNoteAdd(DB, 'event', 'e1', '9b', { id: 'n1', text: 'a' }, 2).run()).changes, 1);
  await planNoteAdd(DB, 'event', 'e1', '9b', { id: 'n2', text: 'b' }, 2).run();
  assert.strictEqual((await planNoteAdd(DB, 'event', 'e1', '9b', { id: 'n3', text: 'c' }, 2).run()).changes, 0, 'Grenze');
  await eventPutKeepDone(DB, 'event', { ...stale, name: 'Y', planNotes: {} }).run();
  assert.strictEqual(row().name, 'Y');
  assert.deepStrictEqual(row().planNotes['9b'].map((n) => n.id), ['n1', 'n2'], 'Formular-Speichern verliert keinen Kommentar');
  assert.strictEqual((await planNoteDel(DB, 'event', 'e1', '9b', 'n1').run()).changes, 1);
  assert.strictEqual((await planNoteDel(DB, 'event', 'e1', '9b', 'zz').run()).changes, 0);
  assert.deepStrictEqual(row().planNotes['9b'].map((n) => n.id), ['n2']);
  assert.throws(() => planNoteAdd(DB, 'event', 'e1', 'a"]x', {}, 2), 'kein eingeschleuster JSON-Pfad');
  assert.throws(() => planNoteDel(DB, 'event', 'e1', '9b', "x' OR 1"), 'keine eingeschleuste Kennung');

  console.log('plannotes ok');
})().catch((e) => { console.error(e); process.exit(1); });
