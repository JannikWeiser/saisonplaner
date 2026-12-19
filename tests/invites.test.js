// Termin-Einladungen zwischen Personen (eigener Planer ↔ Clon) über den Briefkasten (worker/src/post.mjs).
// Prüft: nur freigegebene Teile verlassen den eigenen Planer (nie Preise, Notizen, Rechnung, Reisekosten, Checkliste),
// Kontakte nur mit Häkchen, nur der Empfänger kann annehmen, Änderungen nur mit Bestätigung, Absagen, Zurückziehen,
// Personenliste ohne E-Mails, der Briefkasten fasst keine Termine an. Echte SQLite statt D1, nur erfundene Daten.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const core = require('../core.js');

function fakeD1() {
  const sq = new DatabaseSync(':memory:');
  sq.exec(fs.readFileSync(path.join(__dirname, '../worker/migrations/0001_init.sql'), 'utf8'));
  // trips zählt Datenbank-Runden (jede Abfrage oder jeder batch = eine Runde, wie bei D1 über das Netz)
  const db = { sq, trips: 0 };
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => { db.trips++; return sq.prepare(sql).get(...args) || null; },
    all: async () => { db.trips++; return { results: sq.prepare(sql).all(...args) }; },
    run: async () => { db.trips++; sq.prepare(sql).run(...args); return {}; },
    _exec: () => (/^\s*SELECT/i.test(sql) ? { results: sq.prepare(sql).all(...args) } : (sq.prepare(sql).run(...args), { results: [] })),
  });
  db.prepare = (sql) => stmt(sql);
  db.batch = async (list) => { db.trips++; sq.exec('BEGIN'); try { const r = list.map((s) => s._exec()); sq.exec('COMMIT'); return r; } catch (e) { sq.exec('ROLLBACK'); throw e; } };
  return db;
}

(async () => {
  const { d1Store, tenantOf } = await import(path.join(__dirname, '../worker/src/store.mjs'));
  const { postBox, acctOf } = await import(path.join(__dirname, '../worker/src/post.mjs'));
  const CDB = fakeD1(), PDB = fakeD1(); // Clon-Datenbank (mit Briefkasten) und eigene Planer-Datenbank

  const H = { 'X-Planer': '1', 'Content-Type': 'application/json' };
  const call = async (c, method, p, body) => {
    const r = await core.handle(new Request('https://x.example.org' + p, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) }), c);
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, j, t };
  };
  const base = { mode: 'cloud', shareOrigin: '', staticFile: async () => null, template: async () => '' };
  const cloneCtx = async (email) => { const t = await tenantOf(email); return { ...base, user: email, store: d1Store(CDB, t), post: postBox(CDB, acctOf('c', t)), multiUser: true, noGoogle: true }; };
  const owner = { ...base, user: 'owner@example.org', store: d1Store(PDB), post: postBox(CDB, acctOf('p', await tenantOf('owner@example.org'))) };
  const anna = await cloneCtx('anna@example.org'), ben = await cloneCtx('ben@example.org');

  // Konten nur aus gültigen Bereichen
  assert.throws(() => acctOf('x', 't_' + '0'.repeat(32)), /Ungültiges Konto/);
  assert.throws(() => postBox(CDB, "c:t_1' OR 1=1"), /Ungültiges Konto/);

  // --- Ohne Namen: nicht in der Liste, Einladen nicht möglich ---
  let d = await call(anna, 'GET', '/api/data');
  assert.strictEqual(d.status, 200, d.t);
  assert.deepStrictEqual(d.j.post.members, []);
  assert.strictEqual(d.j.post.me, '');
  for (const [c, n] of [[owner, 'Jonas'], [anna, 'Anna'], [ben, 'Ben']]) assert.strictEqual((await call(c, 'PUT', '/api/settings', { myName: n })).status, 200);
  await call(anna, 'PUT', '/api/settings', { roles: [{ id: 'jury', rate: 333, aufbauRate: 0 }] });

  // Personenliste: nur Name und zufällige Kennung, keine E-Mail, kein Bereich, nicht man selbst
  d = await call(owner, 'GET', '/api/data');
  assert.deepStrictEqual(d.j.post.members.map((m) => m.name), ['Anna', 'Ben']);
  for (const m of d.j.post.members) { assert.deepStrictEqual(Object.keys(m).sort(), ['name', 'pid']); assert.match(m.pid, /^[a-v0-9]{16}$/); }
  assert.ok(!/example\.org|t_[0-9a-f]{32}|[pc]:t_/.test(JSON.stringify(d.j.post)), 'keine E-Mail, kein Bereich in der Liste');
  const pidOf = (n) => d.j.post.members.find((m) => m.name === n).pid;
  const annaPid = pidOf('Anna'), benPid = pidOf('Ben');

  // --- Event mit allem, was nie mitgehen darf ---
  const SECRETS = ['98761', '55501', 'GEHEIM-NOTIZ', 'booking.example', 'privat.example', 'CL-GEHEIM', 'FB-GEHEIM', 'RP-GEHEIM', 'MAIL-GEHEIM', 'team-mail@example.net', 'veranstalter@example.net', '0171-555', '4321', 'bezahlt'];
  const made = await call(owner, 'POST', '/api/events', {
    name: 'DM Lead Test', location: 'Augsburg', start: '2027-05-08', end: '2027-05-09', status: 'zusage', role: 'delegate', meldeschluss: '2027-04-01',
    venue: { name: 'Halle X', address: 'Weg 1, 86150 Augsburg' }, vlLink: 'https://vertical-life.info/x',
    dayRate: 98761, extras: [{ name: 'Zuschlag', amount: 55501 }], notes: 'GEHEIM-NOTIZ', invoice: 'bezahlt', travel: { km: 4321 },
    hotel: { status: 'organizer', name: 'Hotel Sonne', address: 'Platz 2', link: 'https://booking.example/geheim', room: 'EZ', from: '2027-05-07', to: '2027-05-09' },
    contact: { name: 'Frau Veranstalter', phone: '0171-555', email: 'veranstalter@example.net' },
    team: [{ name: 'Chris', pos: 'Routenbau', email: 'team-mail@example.net', task: 'Aufbau' }],
    plan: [{ d: '2027-05-08', t: '09:00', text: 'Technical Meeting' }],
    docs: { links: [{ name: 'Zeitplan', url: 'https://docs.example.org/zeitplan', guest: true }, { name: 'Vertrag', url: 'https://privat.example/vertrag', guest: false }] },
    checklist: { template: '', items: [{ text: 'CL-GEHEIM', anchor: 'wk', offset: -3 }] },
    feedback: { good: 'FB-GEHEIM' }, report: { comment: 'RP-GEHEIM' }, mail: { intro: 'MAIL-GEHEIM' },
  });
  assert.strictEqual(made.status, 200, made.t);
  const evId = made.j.event.id;

  // Einladen ohne Personen / mit fremder Kennung: abgelehnt
  assert.strictEqual((await call(owner, 'POST', `/api/events/${evId}/invite`, { to: [], parts: [] })).status, 400);
  assert.strictEqual((await call(owner, 'POST', `/api/events/${evId}/invite`, { to: ['0123456789abcdef'], parts: [] })).status, 400);

  // Anna einladen: Hotel, Team, Ablauf – ohne Kontakte
  let r = await call(owner, 'POST', `/api/events/${evId}/invite`, { to: [annaPid], parts: ['hotel', 'team', 'plan', 'preise', 'notes'] });
  assert.strictEqual(r.status, 200, r.t);
  const ownEv = r.j.events.find((e) => e.id === evId);
  assert.ok(ownEv.team.some((t) => t.name === 'Anna'), 'Eingeladene steht sofort im eigenen Team');
  assert.deepStrictEqual(r.j.post.sent[evId].map((x) => x.name), ['Anna']);
  assert.deepStrictEqual(r.j.post.sent[evId][0].parts, ['hotel', 'team', 'plan'], 'unbekannte Teile fallen weg');
  assert.ok(!('state' in r.j.post.sent[evId][0]), 'kein Annahme-Status für den Einladenden');

  // Was im Briefkasten liegt: nur Freigegebenes
  const raw = () => JSON.stringify(CDB.sq.prepare('SELECT * FROM post_invites').all());
  for (const s of SECRETS) assert.ok(!raw().includes(s), 'nie im Briefkasten: ' + s);
  for (const s of ['DM Lead Test', 'Hotel Sonne', 'Technical Meeting', 'docs.example.org/zeitplan', 'Chris', 'Routenbau']) assert.ok(raw().includes(s), 'freigegeben: ' + s);
  assert.strictEqual(PDB.sq.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'post_%'").get().n, 0, 'eigene Planer-Datenbank bekommt keinen Briefkasten');
  assert.strictEqual(CDB.sq.prepare('SELECT COUNT(*) AS n FROM items').get().n, 0, 'Planer schreibt keine Termine in die Clon-Datenbank');

  // Ben sieht nichts, kann nichts annehmen
  d = await call(ben, 'GET', '/api/data');
  assert.strictEqual(d.j.post.invites.length, 0);
  const invId = (await call(anna, 'GET', '/api/data')).j.post.invites[0].id;
  for (const pth of ['/api/post/accept', '/api/post/decline', '/api/post/apply', '/api/post/dismiss']) assert.strictEqual((await call(ben, 'POST', pth, { id: invId, role: 'jury' })).status, 404, 'fremde Einladung: ' + pth);
  assert.strictEqual((await call(ben, 'DELETE', `/api/events/${evId}/invite/${invId}`)).status, 404, 'Ben hat dieses Event nicht');

  // Anna: Eingang
  d = await call(anna, 'GET', '/api/data');
  assert.strictEqual(d.j.post.invites.length, 1);
  const inv = d.j.post.invites[0];
  assert.strictEqual(inv.from, 'Jonas');
  assert.strictEqual(inv.data.hotel.name, 'Hotel Sonne');
  assert.ok(!inv.data.contact && inv.data.team.every((t) => !t.email), 'Kontakte nur mit Häkchen');
  assert.deepStrictEqual(inv.data.docs, [{ name: 'Zeitplan', url: 'https://docs.example.org/zeitplan' }], 'nur Dokumente „Für Eingeladene“');
  for (const s of SECRETS) assert.ok(!d.t.includes(s), 'nie bei Anna: ' + s);

  // Annehmen mit eigener Rolle und eigenem Status – Vergütung aus Annas Konto
  r = await call(anna, 'POST', '/api/post/accept', { id: inv.id, role: 'jury', status: 'angefragt', dayRate: 1 });
  assert.strictEqual(r.status, 200, r.t);
  let aEv = r.j.event;
  assert.strictEqual(aEv.role, 'jury'); assert.strictEqual(aEv.status, 'angefragt');
  assert.strictEqual(aEv.dayRate, null); assert.strictEqual(aEv.notes, '');
  assert.strictEqual(core.Lib.money(aEv, r.j.settings).total, 333 * 2, 'Tagessatz aus Annas eigenen Einstellungen');
  assert.strictEqual(aEv.hotel.name, 'Hotel Sonne'); assert.strictEqual(aEv.hotel.status, 'organizer'); assert.strictEqual(aEv.hotel.link, '');
  assert.strictEqual(aEv.venue.name, 'Halle X'); assert.strictEqual(aEv.meldeschluss, '2027-04-01');
  assert.ok(aEv.team.some((t) => t.name === 'Anna') && aEv.team.some((t) => t.name === 'Chris'));
  assert.ok(aEv.docs.links.some((x) => x.url === 'https://docs.example.org/zeitplan'));
  assert.strictEqual(aEv.sync.from, 'Jonas');
  assert.strictEqual(r.j.post.invites.length, 0); assert.strictEqual(r.j.post.updates.length, 0);
  assert.strictEqual((await call(anna, 'POST', '/api/post/accept', { id: inv.id, role: 'jury' })).status, 409, 'nur einmal annehmen');
  // Annas eigene Ergänzungen
  r = await call(anna, 'PUT', '/api/events/' + aEv.id, { notes: 'ANNA-NOTIZ', dayRate: 444 });
  assert.strictEqual(r.status, 200);

  // Einladender ändert nur Notizen und Preis: keine neue Version, keine Meldung
  const v = () => CDB.sq.prepare('SELECT v FROM post_invites WHERE id = ?').get(inv.id).v;
  const v1 = v();
  await call(owner, 'PUT', '/api/events/' + evId, { notes: 'NEUE-GEHEIM-NOTIZ', dayRate: 12345 });
  assert.strictEqual(v(), v1, 'Notizen/Preise lösen nichts aus');
  assert.ok(!raw().includes('NEUE-GEHEIM-NOTIZ') && !raw().includes('12345'));
  assert.strictEqual((await call(anna, 'GET', '/api/data')).j.post.updates.length, 0);

  // Hotel ändern: Anna sieht genau „Hotel“ als Änderung, ihr Event bleibt, bis sie übernimmt
  await call(owner, 'PUT', '/api/events/' + evId, { hotel: { name: 'Hotel Mond' } });
  assert.strictEqual(v(), v1 + 1);
  d = await call(anna, 'GET', '/api/data');
  assert.deepStrictEqual(d.j.post.updates.map((u) => [u.event, u.parts]), [[aEv.id, ['hotel']]]);
  assert.strictEqual(d.j.events.find((e) => e.id === aEv.id).hotel.name, 'Hotel Sonne', 'nichts still überschrieben');
  // Ignorieren
  r = await call(anna, 'POST', '/api/post/apply', { id: inv.id, parts: [] });
  assert.strictEqual(r.status, 200, r.t);
  assert.strictEqual(r.j.post.updates.length, 0);
  assert.strictEqual(r.j.event.hotel.name, 'Hotel Sonne');

  // Ablauf ändern und übernehmen: Annas Rolle, Status, Notizen, Satz bleiben
  await call(owner, 'PUT', '/api/events/' + evId, { plan: [{ d: '2027-05-08', t: '10:00', text: 'Briefing neu' }], start: '2027-05-09', end: '2027-05-10' });
  d = await call(anna, 'GET', '/api/data');
  assert.deepStrictEqual(d.j.post.updates[0].parts, ['basics', 'plan']);
  r = await call(anna, 'POST', '/api/post/apply', { id: inv.id, parts: ['basics', 'plan', 'hotel'] });
  aEv = r.j.event;
  assert.strictEqual(aEv.start, '2027-05-09'); assert.strictEqual(aEv.plan[0].text, 'Briefing neu');
  assert.strictEqual(aEv.hotel.name, 'Hotel Mond', 'Hotel war gewählt und ist im aktuellen Stand');
  assert.strictEqual(aEv.notes, 'ANNA-NOTIZ'); assert.strictEqual(aEv.dayRate, 444); assert.strictEqual(aEv.role, 'jury'); assert.strictEqual(aEv.status, 'angefragt');
  assert.strictEqual(aEv.docs.links.filter((x) => x.url === 'https://docs.example.org/zeitplan').length, 1, 'Dokumente nicht doppelt');
  assert.strictEqual(r.j.post.updates.length, 0);
  // Annas eigene Hotel-Änderung meldet nichts
  await call(anna, 'PUT', '/api/events/' + aEv.id, { hotel: { name: 'Mein Hotel' } });
  assert.strictEqual((await call(anna, 'GET', '/api/data')).j.post.updates.length, 0);

  // Ben einladen und zurückziehen: verschwindet ohne Spur
  r = await call(owner, 'POST', `/api/events/${evId}/invite`, { to: [benPid], parts: [] });
  const benInv = (await call(ben, 'GET', '/api/data')).j.post.invites[0];
  assert.ok(benInv && !benInv.data.hotel && !benInv.data.team, 'nur Eckdaten');
  assert.strictEqual((await call(owner, 'DELETE', `/api/events/${evId}/invite/${benInv.id}`)).status, 200);
  assert.strictEqual((await call(ben, 'GET', '/api/data')).j.post.invites.length, 0);
  assert.strictEqual(CDB.sq.prepare('SELECT COUNT(*) AS n FROM post_invites WHERE id = ?').get(benInv.id).n, 0);

  // Absage: Event gelöscht → Anna bekommt den Hinweis, entscheidet selbst
  assert.strictEqual((await call(owner, 'DELETE', '/api/events/' + evId)).status, 200);
  d = await call(anna, 'GET', '/api/data');
  assert.deepStrictEqual(d.j.post.cancels.map((c) => [c.event, c.from]), [[aEv.id, 'Jonas']]);
  assert.ok(!raw().includes('Hotel Mond'), 'nach Absage bleiben nur Name und Datum');
  r = await call(anna, 'POST', '/api/post/dismiss', { id: inv.id });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.j.post.cancels.length, 0);
  const kept = r.j.events.find((e) => e.id === aEv.id);
  assert.ok(kept && kept.sync === null && kept.notes === 'ANNA-NOTIZ', 'behalten: normales eigenes Event');
  assert.strictEqual(CDB.sq.prepare('SELECT COUNT(*) AS n FROM post_invites').get().n, 0, 'Briefkasten leer');

  // Gegenrichtung: Anna lädt den Planer-Inhaber ein, mit Kontakten
  const a2 = await call(anna, 'POST', '/api/events', { name: 'Kadertraining', start: '2027-06-01', contact: { name: 'Herr K', email: 'k@example.net' }, team: [{ name: 'Dora', email: 'dora@example.net' }] });
  const ownerPid = a2.j.post.members.find((m) => m.name === 'Jonas').pid;
  r = await call(anna, 'POST', `/api/events/${a2.j.event.id}/invite`, { to: [ownerPid], parts: ['team', 'contacts'] });
  assert.strictEqual(r.status, 200, r.t);
  d = await call(owner, 'GET', '/api/data');
  assert.strictEqual(d.j.post.invites[0].data.contact.email, 'k@example.net');
  assert.strictEqual(d.j.post.invites[0].data.team.find((t) => t.name === 'Dora').email, 'dora@example.net');
  r = await call(owner, 'POST', '/api/post/decline', { id: d.j.post.invites[0].id });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.j.post.invites.length, 0);
  assert.strictEqual(CDB.sq.prepare("SELECT data FROM post_invites WHERE state = 'declined'").get().data, '{}', 'Abgelehnt: Daten gelöscht');
  assert.deepStrictEqual((await call(anna, 'GET', '/api/data')).j.post.sent[a2.j.event.id].map((x) => x.name), ['Jonas'], 'Einladende sieht nur den Namen');
  // Selbst einladen geht nicht
  const annaSelf = (await postBox(CDB, acctOf('c', await tenantOf('anna@example.org'))).send(a2.j.event.id, annaPid, [], { name: 'x' }, 'Anna'));
  assert.match(annaSelf.error, /selbst/);

  // Name löschen: aus der Liste verschwunden
  await call(ben, 'PUT', '/api/settings', { myName: '' });
  assert.deepStrictEqual((await call(owner, 'GET', '/api/data')).j.post.members.map((m) => m.name), ['Anna']);

  // Ohne Briefkasten (z. B. lokale Version): alles aus
  const solo = { ...base, user: 'x', store: d1Store(fakeD1()) };
  assert.strictEqual((await call(solo, 'GET', '/api/data')).j.post, null);
  assert.strictEqual((await call(solo, 'POST', '/api/post/accept', { id: invId })).status, 404);

  // Briefkasten-Code fasst nur post_*-Tabellen an; der eigene Planer bindet ihn nur über postBox ein
  const src = fs.readFileSync(path.join(__dirname, '../worker/src/post.mjs'), 'utf8');
  const sqls = src.match(/'[^']*(SELECT|INSERT|UPDATE|DELETE|CREATE)[^']*'|`[^`]*(SELECT|INSERT|UPDATE|DELETE|CREATE)[^`]*`|"[^"]*(SELECT|INSERT|UPDATE|DELETE|CREATE)[^"]*"/g);
  assert.ok(sqls.length >= 15);
  for (const q of sqls) {
    const tables = [...q.matchAll(/\b(?:FROM|INTO|UPDATE|JOIN|TABLE(?: IF NOT EXISTS)?|INDEX(?: IF NOT EXISTS)? \w+ ON)\s+(\w+)/gi)].map((x) => x[1]);
    assert.ok(tables.length && tables.every((t) => /^post_/.test(t)), 'nur post_*: ' + q);
  }
  const idx = fs.readFileSync(path.join(__dirname, '../worker/src/index.js'), 'utf8');
  assert.ok(!/d1Store\(env\.POST/.test(idx) && /postBox\(env\.POST, acctOf\('p'/.test(idx), 'Planer nutzt die Clon-Datenbank nur als Briefkasten');
  assert.ok(/post: postBox\(env\.DB, acctOf\('c', store\.tenant\)\)/.test(idx));

  // Eigene Planer-Konfiguration (nur lokal vorhanden): Briefkasten nie die eigene Datenbank, eigene Datenbank unverändert als DB
  const cfgPath = path.join(__dirname, '../worker/wrangler.jsonc');
  if (fs.existsSync(cfgPath)) {
    const top = fs.readFileSync(cfgPath, 'utf8').split(/"env"\s*:/)[0]; // ohne die lokale Testumgebung
    const dbs = [...top.matchAll(/\{\s*"binding":\s*"(\w+)",\s*"database_name":\s*"([^"]+)",\s*"database_id":\s*"([^"]+)"/g)].map((x) => ({ binding: x[1], database_name: x[2], database_id: x[3] }));
    const own = dbs.find((x) => x.binding === 'DB'), box = dbs.find((x) => x.binding === 'POST');
    assert.strictEqual(own.database_name, 'saisonplaner');
    if (box) assert.ok(box.database_name !== own.database_name && box.database_id !== own.database_id, 'Briefkasten ist nie die eigene Datenbank');
  }
  assert.ok(!/"POST"/.test(fs.readFileSync(path.join(__dirname, '../worker/wrangler.clone.template.jsonc'), 'utf8')), 'Clon bindet keine fremde Datenbank');

  // --- Datensparsamkeit in Exporten: PDF (auch „zum Teilen“) trägt keine Einladungs-Verknüpfung, keinen Namen der Einladenden ---
  {
    const a3 = await call(anna, 'POST', '/api/events', { name: 'Sync-Druck', start: '2027-07-01' });
    const lid = (await call(owner, 'POST', '/api/events', { name: 'Druck-Test', start: '2027-07-02' })).j.event.id;
    await call(owner, 'POST', `/api/events/${lid}/invite`, { to: [annaPid], parts: [] });
    const pi = (await call(anna, 'GET', '/api/data')).j.post.invites.find((x) => x.data.name === 'Druck-Test');
    await call(anna, 'POST', '/api/post/accept', { id: pi.id, role: '' });
    const adb = await anna.store.load();
    assert.ok(adb.events.some((e) => e.sync && e.sync.from === 'Jonas'));
    for (const prices of [true, false]) {
      const html = core.printHtml('<script>__DATA__</script>', adb, 2027, prices);
      assert.ok(!html.includes('Jonas') && !html.includes(pi.id), 'PDF ohne Einladungsdaten (Preise: ' + prices + ')');
    }
    assert.ok(a3.status === 200);
  }

  // --- Geschwindigkeit: der Briefkasten kostet je Anfrage höchstens EINE zusätzliche Datenbank-Runde ---
  {
    await call(owner, 'GET', '/api/data'); // Tabellen schon angelegt, Aufräumen schon gelaufen
    const plain = { ...owner, post: null };
    PDB.trips = 0; CDB.trips = 0; await call(plain, 'GET', '/api/data');
    const base = PDB.trips + CDB.trips;
    PDB.trips = 0; CDB.trips = 0; await call(owner, 'GET', '/api/data');
    assert.strictEqual(CDB.trips, 1, 'Planer: Briefkasten in einer Runde (war ' + CDB.trips + ')');
    assert.strictEqual(PDB.trips, base, 'eigene Datenbank unverändert');
    CDB.trips = 0; await call(anna, 'GET', '/api/data');
    const annaTrips = CDB.trips;
    CDB.trips = 0; await call({ ...anna, post: null }, 'GET', '/api/data');
    assert.strictEqual(annaTrips - CDB.trips, 1, 'Clon: eine zusätzliche Runde');
    // auch mit vielen Einladungen nicht mehr Runden (keine Abfrage je Einladung)
    for (let i = 0; i < 15; i++) {
      const e = (await call(owner, 'POST', '/api/events', { name: 'Viele ' + i, start: '2027-08-0' + ((i % 9) + 1) })).j.event.id;
      await call(owner, 'POST', `/api/events/${e}/invite`, { to: [annaPid], parts: ['team'] });
    }
    CDB.trips = 0; await call(anna, 'GET', '/api/data');
    assert.strictEqual(CDB.trips, annaTrips, '15 Einladungen mehr, gleich viele Runden');
    // Event speichern ohne Einladungen: höchstens eine Runde für den Briefkasten-Abgleich zusätzlich
    const plainEv = (await call(owner, 'POST', '/api/events', { name: 'Ohne', start: '2027-09-01' })).j.event.id;
    CDB.trips = 0; await call(owner, 'PUT', '/api/events/' + plainEv, { notes: 'x' });
    assert.ok(CDB.trips <= 2, 'Speichern: Abgleich + Ansicht (' + CDB.trips + ')');
  }

  // --- Aufräumen: vorbei seit > 30 Tagen → weg (frische Modul-Instanz, damit das tägliche Aufräumen sofort läuft) ---
  {
    const fresh = await import(path.join(__dirname, '../worker/src/post.mjs') + '?sweep');
    const DB2 = fakeD1(), t1 = await tenantOf('s1@example.org'), t2 = await tenantOf('s2@example.org');
    const p1 = fresh.postBox(DB2, fresh.acctOf('c', t1)), p2 = fresh.postBox(DB2, fresh.acctOf('c', t2));
    await p1.me('Eins'); const pid2 = await p2.me('Zwei');
    await p1.send('ealt', pid2, [], { name: 'Alt', start: '2020-01-01', end: '2020-01-02' }, 'Eins');
    await p1.send('eneu', pid2, [], { name: 'Neu', start: '2099-01-01', end: '2099-01-02' }, 'Eins');
    const v2 = await p2.view('Zwei');
    assert.deepStrictEqual(v2.inbox.map((x) => x.data.name), ['Neu'], 'vergangene Einladung gelöscht');
    assert.strictEqual(DB2.sq.prepare('SELECT COUNT(*) AS n FROM post_invites').get().n, 1);
    // höchstens 50 Einladungen je Event
    for (let i = 0; i < 52; i++) { const tx = await tenantOf('m' + i + '@example.org'); await fresh.postBox(DB2, fresh.acctOf('c', tx)).me('M' + i); }
    const all = await p1.members();
    let err = null;
    for (const m of all) { const r = await p1.send('eviel', m.pid, [], { name: 'Viel', start: '2099-01-01', end: '2099-01-01' }, 'Eins'); if (r.error) { err = r.error; break; } }
    assert.match(err || '', /Höchstens 50/);
    assert.ok(!/seen/.test(fs.readFileSync(path.join(__dirname, '../worker/src/post.mjs'), 'utf8')), 'keine unnötigen Zeitstempel zu Personen');
  }

  // Clon abgeschaltet / Clon-Datenbank weg: der eigene Planer läuft weiter, nur Einladungen fallen aus
  {
    const OWN = fakeD1();
    const gone = { prepare() { throw new Error('D1_ERROR: no such database'); }, async batch() { throw new Error('D1_ERROR: no such database'); } };
    const solo = { ...base, user: 'solo@example.org', store: d1Store(OWN), post: postBox(gone, acctOf('p', await tenantOf('solo@example.org'))) };
    const origErr = console.error; console.error = () => {};
    try {
      let x = await call(solo, 'GET', '/api/data');
      assert.strictEqual(x.status, 200, x.t);
      assert.deepStrictEqual(x.j.post, { error: true });
      assert.strictEqual((await call(solo, 'PUT', '/api/settings', { myName: 'Solo' })).status, 200);
      x = await call(solo, 'POST', '/api/events', { name: 'Ohne Clon', location: 'Ort', start: '2027-06-01', end: '2027-06-01', status: 'zusage', role: 'delegate' });
      assert.strictEqual(x.status, 200, 'Event anlegen ohne Clon: ' + x.t);
      const id = x.j.event.id;
      x = await call(solo, 'PUT', '/api/events/' + id, { ...x.j.event, name: 'Ohne Clon 2' });
      assert.strictEqual(x.status, 200, 'Event ändern ohne Clon: ' + x.t);
      assert.strictEqual((await call(solo, 'DELETE', '/api/events/' + id)).status, 200, 'Event löschen ohne Clon');
      assert.strictEqual((await call(solo, 'POST', '/api/events/' + id + '/invite', { to: ['0123456789abcdef'], parts: [] })).status >= 400, true, 'Einladen schlägt sauber fehl');
    } finally { console.error = origErr; }
    // Ohne POST-Bindung (aus wrangler.jsonc entfernt) gibt es gar keinen Briefkasten
    const none = { ...base, user: 'solo@example.org', store: d1Store(fakeD1()), post: null };
    const y = await call(none, 'GET', '/api/data');
    assert.strictEqual(y.status, 200); assert.strictEqual(y.j.post, null);
  }

  // Übernommene Teile: reine Funktionen
  const pl = core.invitePayload({ name: 'X', start: '2027-01-01', end: '2027-01-01', dayRate: 5, notes: 'N', contact: { name: 'C', email: 'c@x.de' } }, ['contacts']);
  assert.deepStrictEqual(Object.keys(pl).sort(), ['contact', 'end', 'location', 'meldeschluss', 'name', 'start', 'venue', 'vlLink']);
  assert.strictEqual(core.cleanSync({ id: 'x' }), null);
  assert.notStrictEqual(core.partHash({ hotel: { name: 'a' } }, 'hotel'), core.partHash({ hotel: { name: 'b' } }, 'hotel'));
  console.log('invites ok');
})().catch((e) => { console.error(e); process.exit(1); });
