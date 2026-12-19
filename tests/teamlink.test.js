// Team-Link (Stufe 2, Entscheidung 19.12.2026): ein Link + Passwort pro Event, manuell freigeschaltet, aus 2 Tage nach dem Event.
// Name nur aus dem Team, ganzer Ablauf sichtbar, abhaken nur eigene To-dos (direkt oder über die Position).
// Nie sichtbar: Preise, Notizen, Kontakte, Telefon, E-Mail, Zimmer, Hotel, Passwort-Hash, wer abgehakt hat.
// Dazu: Häkchen gehen in der Cloud (D1) nie verloren, auch wenn gleichzeitig das Event gespeichert wird.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const core = require('../core.js');
const L = require('../public/lib.js');

const today = L.todayIso();
// Gültigkeit: bis einschließlich 2 Tage nach dem letzten Tag
assert.strictEqual(L.teamLinkUntil({ start: '2027-03-06', end: '2027-03-07' }), '2027-03-09');
assert.ok(L.teamLinkActive({ start: '2027-03-06', end: '2027-03-07', teamLink: {} }, '2027-03-09'));
assert.ok(!L.teamLinkActive({ start: '2027-03-06', end: '2027-03-07', teamLink: {} }, '2027-03-10'));
assert.ok(!L.teamLinkActive({ start: '2027-03-06', end: '2027-03-07' }, '2027-03-01'), 'ohne Link nie aktiv');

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
const team = [
  { id: 'anna1', pos: 'Routenrichter', name: 'Anna', email: 'anna@example.org', task: 'GEHEIMAUFGABE', room: 'EZ' },
  { id: 'ben1', pos: 'Routenrichter', name: 'Ben' },
  { id: 'cem1', pos: 'Technik', name: 'Cem' },
];

(async () => {
  let r = await call('POST', '/api/events', {
    name: 'Cup', start: today, end: today, location: 'Halle Süd', dayRate: 4321, notes: 'GEHEIMNOTIZ', team, venue: { name: 'Kletterhalle', address: 'Weg 1' },
    hotel: { status: 'gebucht', name: 'GEHEIMHOTEL' }, contact: { name: 'Kontakt', phone: '0170-GEHEIM', email: 'k@example.org' },
    dayStart: { [today]: '09:00' },
    plan: [
      { id: 'p1', d: today, text: 'Funk', todo: true, off: -60, who: 'pos:Routenrichter' },
      { id: 'p2', d: today, text: 'Kamera', todo: true, t: '10:00', who: 'p:cem1' },
      { id: 'p3', d: today, text: 'Halle offen', t: '07:30' },
      { id: 'p4', d: today, text: 'Ohne Zuständige', todo: true, t: '11:00' },
    ],
  });
  const id = r.j.event.id;

  // ---------- Freischalten nur über eigene Schnittstelle, Passwort nie im Browser
  r = await call('PUT', `/api/events/${id}`, { teamLink: { token: 'x'.repeat(40), salt: 'abc', hash: 'abc', iter: 1 } });
  assert.strictEqual(r.j.event.teamLink, null, 'Formular kann keinen Team-Link setzen');
  assert.strictEqual((await call('POST', `/api/events/${id}/teamlink`, { password: 'kurz' })).status, 400);
  r = await call('POST', `/api/events/${id}/teamlink`, { password: 'richtig-geheim-1' });
  assert.strictEqual(r.status, 200);
  const token = r.j.event.teamLink.token;
  assert.match(token, /^[A-Za-z0-9_-]{30,64}$/);
  assert.ok(!/"salt"|"hash"/.test(r.t), 'Hash und Salt gehen nie an den Browser');
  assert.ok(!/"salt"|"hash"/.test((await call('GET', '/api/data')).t));
  assert.ok(db.events[0].teamLink.hash, 'gespeichert nur als Hash');
  assert.ok(!JSON.stringify(db.events[0]).includes('richtig-geheim-1'));
  // Formular-Speichern lässt den Link stehen (und kann ihn nicht abschalten)
  await call('PUT', `/api/events/${id}`, { name: 'Cup neu', teamLink: null });
  assert.strictEqual(db.events[0].teamLink.token, token);
  // Druck ohne Team-Link
  assert.ok(!core.printHtml('<script>__DATA__</script>', db, Number(today.slice(0, 4)), true).includes(token));

  // ---------- Seite und Anmeldung (öffentlicher Teilen-Worker)
  assert.strictEqual((await call('GET', `/teilen/team/${token}`, undefined, shareCtx)).t, 'static:/teilen/team.html');
  assert.strictEqual((await call('GET', '/teilen/team.js', undefined, shareCtx)).t, 'static:/teilen/team.js');
  const api = (b, ck = '') => call('POST', `/teilen/tapi/${token}${ck}`, b, shareCtx);
  r = await call('POST', `/teilen/tapi/${'y'.repeat(40)}`, { password: 'richtig-geheim-1' }, shareCtx);
  assert.strictEqual(r.status, 403, 'unbekannter Link');
  const wrong = await api({ password: 'falsch' });
  assert.strictEqual(wrong.status, 403);
  assert.strictEqual(wrong.j.error, r.j.error, 'unbekannter Link und falsches Passwort antworten gleich');
  r = await api({ password: 'richtig-geheim-1' });
  assert.strictEqual(r.status, 200);
  const session = r.j.session;
  assert.ok(session);
  assert.strictEqual(r.j.me, null);
  assert.deepStrictEqual(r.j.members.map((m) => Object.keys(m).sort().join()), ['id,name,pos', 'id,name,pos', 'id,name,pos'], 'Team nur mit Name und Position');
  for (const bad of ['4321', 'GEHEIMNOTIZ', 'GEHEIMHOTEL', '0170-GEHEIM', 'example.org', 'GEHEIMAUFGABE', '"EZ"', '"by"', 'salt', 'hash', 'richtig-geheim-1'])
    assert.ok(!r.t.replace(JSON.stringify(session), '""').includes(bad), 'Team-Ansicht enthält nicht: ' + bad); // Sitzungs-Token (Zeitstempel + Signatur) ausgenommen: Zufallstreffer bei Ziffern
  assert.strictEqual(r.j.venue.name, 'Kletterhalle');
  assert.deepStrictEqual(r.j.plan.map((x) => x.text), ['Halle offen', 'Funk', 'Kamera', 'Ohne Zuständige'], 'ganzer Ablauf, sortiert');
  assert.deepStrictEqual(r.j.days, [{ d: today, start: '09:00' }]);

  // ---------- Name nur aus dem Team; abhaken nur eigene To-dos
  r = await api({ session, member: 'anna1' });
  assert.deepStrictEqual(r.j.me, { id: 'anna1', name: 'Anna', pos: 'Routenrichter' });
  assert.deepStrictEqual(r.j.plan.filter((x) => x.mine).map((x) => x.id), ['p1'], 'Position Routenrichter');
  assert.strictEqual((await api({ session, member: 'fremd' })).status, 409, 'Name nicht im Team');
  assert.strictEqual((await api({ session, item: 'p1', done: true }, '/check')).status, 400, 'ohne Namen kein Abhaken');
  assert.strictEqual((await api({ session, member: 'anna1', item: 'p2', done: true }, '/check')).status, 403, 'fremdes To-do');
  assert.strictEqual((await api({ session, member: 'anna1', item: 'p4', done: true }, '/check')).status, 403, 'To-do ohne Zuständige');
  assert.strictEqual((await api({ session, member: 'anna1', item: 'p3', done: true }, '/check')).status, 404, 'Programmpunkt');
  assert.strictEqual((await api({ session: 'kaputt', member: 'anna1', item: 'p1', done: true }, '/check')).status, 401, 'ohne gültige Sitzung');
  const rev = db.events[0].rev;
  r = await api({ session, member: 'anna1', item: 'p1', done: true }, '/check');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.j.plan.find((x) => x.id === 'p1').done, true);
  assert.ok(!r.t.includes('"by"') && !r.t.includes('"at"'), 'wer/wann nur für die verantwortliche Person');
  assert.strictEqual(db.events[0].planDone.p1.by, 'Anna', 'im Planer: wer abgehakt hat');
  assert.strictEqual(db.events[0].rev, rev, 'Stand des Events bleibt');
  // Ben (gleiche Position) darf denselben Punkt wieder öffnen
  r = await api({ session, member: 'ben1', item: 'p1', done: false }, '/check');
  assert.strictEqual(r.j.plan.find((x) => x.id === 'p1').done, false);
  // Häkchen vom Team überlebt ein Formular-Speichern im Planer
  await api({ session, member: 'cem1', item: 'p2', done: true }, '/check');
  await call('PUT', `/api/events/${id}`, { name: 'Cup 2', planDone: {} });
  assert.ok(db.events[0].planDone.p2);

  // ---------- Fehlversuche: nach 5 gesperrt, auch für das richtige Passwort
  for (let i = 0; i < 5; i++) assert.strictEqual((await api({ password: 'falsch' + i })).status, 403);
  assert.strictEqual((await api({ password: 'falsch' })).status, 429);
  assert.strictEqual((await api({ password: 'richtig-geheim-1' })).status, 429);
  assert.strictEqual((await api({ session })).status, 200, 'angemeldete Personen arbeiten weiter');

  // ---------- Neues Passwort: Link bleibt, alte Sitzungen und Passwort ungültig, Sperre aufgehoben
  r = await call('POST', `/api/events/${id}/teamlink`, { password: 'neues-geheimnis-2' });
  assert.strictEqual(r.j.event.teamLink.token, token);
  assert.strictEqual((await api({ session })).status, 401);
  assert.strictEqual((await api({ password: 'richtig-geheim-1' })).status, 403);
  const s2 = (await api({ password: 'neues-geheimnis-2' })).j.session;
  assert.ok(s2);

  // ---------- Ausschalten: sofort weg
  await call('DELETE', `/api/events/${id}/teamlink`);
  assert.strictEqual(db.events[0].teamLink, null);
  assert.strictEqual((await api({ session: s2 })).status, 403);
  assert.ok(db.events[0].planDone.p2, 'Häkchen bleiben');

  // ---------- Abgelaufen: 2 Tage nach dem Event aus; vorbei = nicht freischaltbar
  r = await call('POST', '/api/events', { name: 'Alt', start: L.addDays(today, -10), end: L.addDays(today, -3), team });
  const oldId = r.j.event.id;
  assert.strictEqual((await call('POST', `/api/events/${oldId}/teamlink`, { password: 'richtig-geheim-1' })).status, 400);
  r = await call('POST', '/api/events', { name: 'Gestern', start: L.addDays(today, -2), end: L.addDays(today, -2), team });
  const yId = r.j.event.id;
  r = await call('POST', `/api/events/${yId}/teamlink`, { password: 'richtig-geheim-1' });
  const yTok = r.j.event.teamLink.token;
  assert.strictEqual((await call('POST', `/teilen/tapi/${yTok}`, { password: 'richtig-geheim-1' }, shareCtx)).status, 200, 'bis 2 Tage danach');
  await call('PUT', `/api/events/${yId}`, { start: L.addDays(today, -3), end: L.addDays(today, -3) });
  r = await call('POST', `/teilen/tapi/${yTok}`, { password: 'richtig-geheim-1' }, shareCtx);
  assert.strictEqual(r.status, 410, 'danach abgelaufen');
  assert.ok(!r.t.includes('Cup') && !r.t.includes('Anna'));

  // ---------- Clon mit mehreren Personen: kein Team-Link
  assert.notStrictEqual((await call('POST', `/api/events/${id}/teamlink`, { password: 'richtig-geheim-1' }, { ...ctx, multiUser: true })).status, 200);

  // ---------- D1: gleichzeitiges Speichern verliert kein Häkchen (gleiches SQL wie in der Cloud)
  const { eventPutKeepDone, planDonePatch } = await import(path.join(__dirname, '../worker/src/store.mjs'));
  const sq = new DatabaseSync(':memory:');
  sq.exec(fs.readFileSync(path.join(__dirname, '../worker/migrations/0001_init.sql'), 'utf8'));
  const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, a), run: async () => sq.prepare(sql).run(...args) });
  const DB = { prepare: (sql) => stmt(sql) };
  const row = () => JSON.parse(sq.prepare("SELECT data FROM items WHERE kind = 'event' AND id = 'e1'").get().data);
  const ev = { id: 'e1', name: 'X', plan: [{ id: 'a1', todo: true }, { id: '9b', todo: true }], planDone: { a1: { at: '2027-01-01T00:00:00.000Z', by: '' } } };
  await eventPutKeepDone(DB, 'event', ev).run();
  assert.deepStrictEqual(row().planDone, ev.planDone, 'neues Event behält planDone');
  const stale = { ...row() };                                    // Formular lädt das Event …
  await planDonePatch(DB, 'event', 'e1', '9b', { at: '2027-01-01T01:00:00.000Z', by: 'Anna' }).run(); // … Team hakt ab …
  await eventPutKeepDone(DB, 'event', { ...stale, name: 'Y', planDone: {} }).run();                 // … Formular speichert
  assert.strictEqual(row().name, 'Y');
  assert.deepStrictEqual(Object.keys(row().planDone).sort(), ['9b', 'a1'], 'kein Häkchen verloren');
  await planDonePatch(DB, 'event', 'e1', 'a1', null).run();
  assert.deepStrictEqual(Object.keys(row().planDone), ['9b']);
  sq.prepare("UPDATE items SET data = json_remove(data, '$.planDone') WHERE id = 'e1'").run();
  await planDonePatch(DB, 'event', 'e1', 'a1', { at: 'x', by: '' }).run();
  assert.deepStrictEqual(Object.keys(row().planDone), ['a1'], 'auch ohne vorhandenes planDone');
  assert.throws(() => planDonePatch(DB, 'event', 'e1', 'a"]x', null), 'kein eingeschleuster JSON-Pfad');

  console.log('teamlink ok');
})().catch((e) => { console.error(e); process.exit(1); });
