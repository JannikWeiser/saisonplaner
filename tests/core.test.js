const core = require('../core.js');
const assert = require('node:assert');
let db = core.normalizeDb({}); const kv = new Map();
// Prüft die Rollen-Vorlagen: Vorbereitung je Disziplin (Lead) ausdrücklich leer – die prüft prepdisc.test.js
db.settings.checklists['disc-L'] = [];
const store = {
  async load() { return db; }, async putEvent(e) { const i = db.events.findIndex((x) => x.id === e.id); if (i >= 0) db.events[i] = e; else db.events.push(e); },
  async delEvent(id) { db.events = db.events.filter((e) => e.id !== id); }, async putBlocker() {}, async delBlocker() {},
  async putSettings(s) { db.settings = s; }, async replaceAll(n) { db = n; }, async getGoogle() { return {}; }, async putGoogle() {},
  async getKv(k) { return kv.get(k) || null; }, async putKv(k, v) { kv.set(k, v); },
};
const files = { '/teilen/index.html': 'SHAREPAGE', '/lib.js': 'LIB', '/teilen/teilen.js': 'TJS', '/app.css': 'CSS', '/index.html': 'APP' };
const ctx = { store, mode: 'cloud', staticFile: async (p) => (files[p] ? new Response(files[p]) : null), template: async () => '__DATA__' };
const pub = { ...ctx, public: true };
const H = { 'X-Planer': '1', 'Content-Type': 'application/json' };
const call = async (c, method, path, body, headers = H) => {
  const r = await core.handle(new Request('https://x.test' + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), c);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, j };
};
(async () => {
  // Event anlegen als JP
  let r = await call(ctx, 'POST', '/api/events', { name: 'DM Lead', location: 'Augsburg', start: '2027-05-15', end: '2027-05-16', role: 'jury', meldeschluss: '2027-05-01', dayRate: 97531, notes: 'GEHEIM', contact: { name: 'Herr X' } });
  assert.equal(r.status, 200); const id = r.j.event.id;
  assert.equal(r.j.event.meldeschluss, '2027-05-01');
  assert.equal(r.j.event.checklist, null); // virtuell aus Vorlage
  const rows = core.Lib.checklistRows(r.j.event, r.j.settings);
  assert.equal(rows.length, 5);
  assert.equal(rows[0].due, '2027-04-10'); // WK-35
  const brief = rows.find((x) => x.it.termin); assert.equal(brief.due, '2027-05-08');
  // Delegate-Vorlage: WK-60 und MS-Punkte
  const dl = core.Lib.checklistRows({ ...r.j.event, role: 'delegate' }, r.j.settings);
  assert.equal(dl[0].due, '2027-03-16'); assert.equal(dl.length, 16);
  assert.ok(dl.some((x) => x.it.id === 'd15' && x.due === '2027-05-02'));
  const noMs = core.Lib.checklistRows({ ...r.j.event, role: 'delegate', meldeschluss: '' }, r.j.settings);
  assert.equal(noMs[noMs.length - 1].due, null);
  // ICS + Google-Items
  assert.ok(core.Lib.terminOpen(brief.it), 'Briefing zuerst offen');
  assert.ok(!core.buildIcs(db).includes('Briefing'), 'offener Termin nicht im Kalender');
  // Abhaken + eigener Punkt
  const cl = core.Lib.checklistOf(r.j.event, r.j.settings);
  const items2 = cl.items.map((x) => ({ ...x })); items2[0].done = true;
  items2.push({ id: 'cabc', text: 'Eigener Punkt', anchor: 'wk', offset: -3, custom: true });
  items2.push({ id: 'BAD ID!', text: '<script>x</script>', anchor: 'evil', offset: 99999 });
  items2.find((x) => x.termin).date = '2027-05-11';
  r = await call(ctx, 'PUT', '/api/events/' + id, { checklist: { template: 'jury', items: items2 } });
  assert.equal(r.status, 200);
  const ics = core.buildIcs(db);
  assert.ok(ics.includes('BEGIN:VTIMEZONE'));
  assert.ok(ics.includes('DTSTART;TZID=Europe/Berlin:20270511T190000'));
  assert.ok(ics.includes('DTEND;TZID=Europe/Berlin:20270511T200000'));
  assert.ok(/SUMMARY:Briefing Schiedsrichter – DM Lead/.test(ics));
  assert.ok(!ics.includes('97531') && !ics.includes('GEHEIM'));
  const bi = core.calendarItems(db).find((x) => x.time);
  assert.ok(/^[a-v0-9]{5,}$/.test('sp' + bi.pid), 'Google-ID gültig');
  const gb = await core.Google.body(bi);
  assert.deepEqual(gb.body.start, { dateTime: '2027-05-11T19:00:00', timeZone: 'Europe/Berlin' });
  const saved = r.j.event.checklist; assert.equal(saved.items.length, 7);
  assert.ok(saved.items[0].done && saved.items[0].doneAt);
  const bad = saved.items[6]; assert.ok(/^[a-v0-9]+$/.test(bad.id)); assert.equal(bad.anchor, 'wk'); assert.equal(bad.offset, 400);
  // normales Speichern behält Checkliste
  r = await call(ctx, 'PUT', '/api/events/' + id, { name: 'DM Lead 2027' });
  assert.equal(r.j.event.checklist.items.length, 7);
  // Vorlagen in Einstellungen
  r = await call(ctx, 'PUT', '/api/settings', { checklists: { delegate: [{ id: 'x1', text: 'Nur einer', anchor: 'ms', offset: -2 }], jury: 'quatsch' } });
  assert.equal(r.j.settings.checklists.delegate.length, 1); assert.equal(r.j.settings.checklists.jury.length, 5);

  // Kalender: Tagestermine mit Uhrzeit, Halle
  r = await call(ctx, 'PUT', '/api/settings', { calendar: { angefragt: true, info: false, blocker: false, dayFrom: '09:00', dayTo: '08:00', arrFrom: 'xx', arrTo: '21:00' } });
  assert.equal(r.j.settings.calendar.dayFrom, '08:00'); assert.equal(r.j.settings.calendar.dayTo, '20:00');
  assert.equal(r.j.settings.calendar.arrFrom, '16:00'); assert.equal(r.j.settings.calendar.arrTo, '21:00');
  r = await call(ctx, 'PUT', '/api/events/' + id, { anreise: true, venue: { name: 'Halle A', address: 'Weg 1, 86161 Augsburg', mapsUrl: 'javascript:x' },
    times: { anreise: { from: '15:00', to: '19:00' }, '2027-05-16': { from: '09:00', to: '08:00' }, bad: { from: '01:00', to: '02:00' } } });
  assert.deepEqual(r.j.event.venue, { name: 'Halle A', address: 'Weg 1, 86161 Augsburg', mapsUrl: '' });
  assert.deepEqual(r.j.event.times, { anreise: { from: '15:00', to: '19:00' } });
  {
    const items = core.calendarItems({ settings: r.j.settings, events: [r.j.event], blockers: [] }).filter((i) => !i.pid.includes('t'));
    assert.deepEqual(items.map((i) => [i.start, i.time, i.endTime]), [['2027-05-14', '15:00', '19:00'], ['2027-05-15', '08:00', '20:00'], ['2027-05-16', '08:00', '20:00']]);
    assert.ok(items.every((i) => i.location === 'Halle A, Weg 1, 86161 Augsburg' && /^[a-v0-9]+$/.test(i.pid)));
    assert.ok(items[1].description.includes('Navigation: https://www.google.com/maps/search/?api=1&query=Halle%20A'));
    const icsRaw = core.buildIcs({ settings: r.j.settings, events: [r.j.event], blockers: [] });
    const ics = typeof icsRaw === 'string' ? icsRaw : new TextDecoder().decode(icsRaw);
    assert.ok(ics.includes('DTSTART;TZID=Europe/Berlin:20270514T150000') && ics.includes('DTEND;TZID=Europe/Berlin:20270514T190000'), 'ics');
    const g = await core.Google.body(items[1]);
    assert.deepEqual([g.body.start.dateTime, g.body.end.dateTime], ['2027-05-15T08:00:00', '2027-05-15T20:00:00']);
  }
  await call(ctx, 'PUT', '/api/events/' + id, { anreise: false, venue: {}, times: {} });
  // Einsatzübersicht
  r = await call(ctx, 'PUT', '/api/events/' + id, { report: { level: 'National', days: '3', comment: 'Kommentar\tmit Tab', done: true, evil: 1 } });
  assert.deepEqual(Object.keys(r.j.event.report).sort(), ['comment', 'days', 'discipline', 'done', 'doneAt', 'level', 'place', 'role']);
  assert.equal(r.j.event.report.days, 3); assert.ok(r.j.event.report.doneAt);
  const tsv = core.Lib.reportTsv(core.Lib.reportRow(r.j.event, r.j.settings));
  assert.equal(tsv.split('\t').length, 8); assert.ok(tsv.startsWith('15./16.05.2027\tDM Lead 2027\tNational\tGER/ Augsburg\tL\tJurypräsident\tKommentar mit Tab\t3'), tsv);
  r = await call(ctx, 'PUT', '/api/settings', { reportLink: 'javascript:alert(1)' }); assert.equal(r.j.settings.reportLink, '');
  r = await call(ctx, 'PUT', '/api/settings', { reportLink: 'https://onedrive.live.com/x' }); assert.equal(r.j.settings.reportLink, 'https://onedrive.live.com/x');
  // Teilen (seit 15.12.2026 nur noch je Person; die alte Checklisten-Freigabe ist entfernt)
  assert.equal((await call(ctx, 'POST', `/api/events/${id}/share`, { password: 'geheim123' })).status, 404, 'alte Freigabe entfernt');
  r = await call(ctx, 'POST', `/api/events/${id}/guests`, { name: 'Gast', password: 'kurz' }); assert.equal(r.status, 400);
  r = await call(ctx, 'POST', `/api/events/${id}/guests`, { name: 'Gast', password: 'geheim123' }); assert.equal(r.status, 200);
  const evView = r.j.events.find((e) => e.id === id);
  assert.ok(evView.guests[0].token && !evView.guests[0].hash && !evView.guests[0].salt, 'kein Hash im Browser');
  assert.ok(!('share' in evView), 'kein altes Teilen-Feld');
  const token = evView.guests[0].token, gid = evView.guests[0].id;
  assert.ok(db.events[0].guests[0].hash);
  // Seite + Assets öffentlich
  for (const c of [pub, ctx]) {
    assert.equal((await call(c, 'GET', '/teilen/' + token, null, {})).j, 'SHAREPAGE');
    assert.equal((await call(c, 'GET', '/teilen/lib.js', null, {})).j, 'LIB');
    assert.equal((await call(c, 'GET', '/teilen/app.css', null, {})).j, 'CSS');
  }
  // öffentlich: nichts anderes erreichbar
  for (const p of ['/api/data', '/export/backup', '/export/ics', '/', '/index.html', '/teilen/../api/data', '/teilen/%2e%2e/api/data', '/teilen/index.html/../../api/data', '/print']) {
    const x = await call(pub, 'GET', p, null, {});
    assert.ok(x.status === 404 && !JSON.stringify(x.j).includes('GEHEIM'), 'öffentlich gesperrt: ' + p + ' ' + x.status);
  }
  assert.equal((await call(pub, 'PUT', '/api/events/' + id, { name: 'hack' })).status, 404);
  assert.equal((await call(pub, 'PUT', `/api/events/${id}/guests/${gid}`, { password: 'neuesPasswort' })).status, 404);
  // ohne Header
  assert.equal((await call(pub, 'POST', '/teilen/api/' + token, { password: 'geheim123' }, { 'Content-Type': 'application/json' })).status, 403);
  // falsches Passwort, richtiges Passwort
  r = await call(pub, 'POST', '/teilen/api/' + token, { password: 'falsch' }); assert.equal(r.status, 403);
  r = await call(pub, 'POST', '/teilen/api/' + token, { password: 'geheim123' }); assert.equal(r.status, 200);
  const { session: _s, ...shown } = r.j;
  const txt = JSON.stringify(shown);
  for (const leak of ['97531', 'GEHEIM', 'Herr X', 'hash', 'salt', 'token', 'invoice', 'dayRate', 'Kommentar', 'report', 'vlLink']) assert.ok(!txt.includes(leak), 'Leak: ' + leak);
  assert.equal(r.j.hotel, null, 'Hotel nur mit Freigabe');
  assert.equal(r.j.items.length, 7); assert.equal(r.j.name, 'DM Lead 2027'); assert.ok(r.j.items.some((i) => i.done));
  // Sperre nach 5 Fehlversuchen
  for (let i = 0; i < 5; i++) await call(pub, 'POST', '/teilen/api/' + token, { password: 'falsch' + i });
  r = await call(pub, 'POST', '/teilen/api/' + token, { password: 'geheim123' }); assert.equal(r.status, 429, 'gesperrt');
  // Neues Passwort hebt die Sperre sofort auf, Link bleibt gleich
  await call(ctx, 'PUT', `/api/events/${id}/guests/${gid}`, { password: 'reset-pw-123' });
  assert.equal(db.events[0].guests[0].token, token);
  r = await call(pub, 'POST', '/teilen/api/' + token, { password: 'reset-pw-123' }); assert.equal(r.status, 200, 'nach Reset offen');
  r = await call(pub, 'POST', '/teilen/api/' + token, { password: 'geheim123' }); assert.equal(r.status, 403, 'altes Passwort ungültig');
  kv.clear();
  // normales PUT darf Personen nicht überschreiben / setzen, alte Freigabe nicht wieder einschleusen
  await call(ctx, 'PUT', '/api/events/' + id, { guests: [{ id: 'evil', name: 'X', token: 'A'.repeat(40), salt: 'x', hash: 'y', created: '' }], share: { token: 'B'.repeat(40), salt: 'x', hash: 'y' } });
  assert.equal(db.events[0].guests.length, 1); assert.equal(db.events[0].guests[0].token, token);
  assert.ok(!('share' in db.events[0]));
  // Backup + Import erhalten Personen; eine alte Freigabe aus einer Sicherung wird verworfen
  const backup = (await call(ctx, 'GET', '/export/backup', null, {})).j;
  backup.events[0].share = { token: 'C'.repeat(40), salt: 'c2FsdA', hash: 'x', iter: 1000, created: '' };
  r = await call(ctx, 'POST', '/api/import', backup); assert.equal(r.status, 200);
  assert.equal(db.events[0].guests[0].token, token); assert.ok(db.events[0].guests[0].hash);
  assert.ok(!('share' in db.events[0]));
  assert.equal((await call(pub, 'POST', '/teilen/api/' + 'C'.repeat(40), { password: 'egal-egal' })).status, 403);
  // Druck enthält keinen Hash
  const pr = (await call(ctx, 'GET', '/print?year=2027&prices=1', null, {})).j;
  assert.ok(!String(pr).includes(db.events[0].guests[0].hash) && !String(pr).includes(token));
  // Person entfernen
  await call(ctx, 'DELETE', `/api/events/${id}/guests/${gid}`);
  assert.deepEqual(db.events[0].guests, []);
  assert.equal((await call(pub, 'POST', '/teilen/api/' + token, { password: 'reset-pw-123' })).status, 403);
  // CSV unverändert lesbar
  assert.ok(core.buildCsv(db, 2027).includes('DM Lead 2027'));
  // --- Absicherungen (Runde 2) ---
  r = await call(ctx, 'POST', '/api/events', { name: 'Lock-Test', start: '2027-06-01', end: '2027-06-01', status: 'zusage', role: 'dav' });
  const lid = r.j.event.id, rev0 = r.j.event.rev || 0;
  r = await call(ctx, 'PUT', '/api/events/' + lid, { notes: 'Handy', baseRev: rev0 }); assert.equal(r.status, 200);
  r = await call(ctx, 'PUT', '/api/events/' + lid, { notes: 'Desktop alt', baseRev: rev0 }); assert.equal(r.status, 409, 'veralteter Stand muss abgelehnt werden');
  assert.equal(db.events.find((e) => e.id === lid).notes, 'Handy');
  r = await call(ctx, 'PUT', '/api/events/' + lid, { notes: 'Desktop', baseRev: rev0, force: true }); assert.equal(r.status, 200);
  r = await call(ctx, 'PUT', '/api/events/' + lid, { status: 'angefragt' }); assert.equal(r.status, 200, 'Teil-Update ohne baseRev geht');
  // Löschen + Rückgängig (gleiche ID, Teilen-Link bleibt)
  const before = db.events.find((e) => e.id === lid);
  r = await call(ctx, 'DELETE', '/api/events/' + lid); assert.ok(!db.events.some((e) => e.id === lid));
  r = await call(ctx, 'POST', '/api/restore-event'); assert.equal(r.status, 200); assert.equal(r.j.event.id, lid); assert.equal(r.j.event.notes, before.notes);
  r = await call(ctx, 'POST', '/api/restore-event'); assert.equal(r.status, 404);
  // Import + Rückgängig
  const n0 = db.events.length;
  r = await call(ctx, 'POST', '/api/import', { events: [], blockers: [] }); assert.equal(db.events.length, 0);
  r = await call(ctx, 'POST', '/api/import/undo'); assert.equal(r.status, 200); assert.equal(db.events.length, n0);
  // Druck ohne Preise: keine Tagessätze im HTML
  const ph = core.printHtml('__DATA__', db, 2027, false);
  assert.ok(!/"rate":(?!0[,}])\d/.test(ph), 'keine Tagessätze im PDF ohne Preise');
  // Caching: Programmdateien no-cache, Daten no-store
  files['/app.js'] = 'JS';
  const sr = await core.handle(new Request('https://x.test/app.css'), { ...ctx, staticFile: async () => new Response('CSS', { headers: { 'Content-Type': 'text/css' } }) });
  assert.equal(sr.headers.get('Cache-Control'), 'no-cache');
  const dr = await core.handle(new Request('https://x.test/api/data'), ctx);
  assert.equal(dr.headers.get('Cache-Control'), 'no-store');
  console.log('ALLE TESTS OK');
})().catch((e) => { console.error('FEHLER', e); process.exit(1); });
