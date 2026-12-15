// Mit Personen teilen, Entscheidung 15.12.2026: je Person eigener Link + Passwort, sieht Checkliste (lesen),
// gemeinsame Liste (eintragen, alle abhaken, eigene löschen), Halle, Dokumente-Links, Hotel nur wenn freigegeben.
// Nie Preise, Notizen, Kontakte, Rechnung, Reisekosten, Hotel-Link oder Daten anderer Personen außer Name am Eintrag.
const assert = require('assert');
const core = require('../core.js');

let db = core.normalizeDb({});
const kv = new Map();
const store = {
  async load() { return db; },
  async putEvent(e) { const i = db.events.findIndex((x) => x.id === e.id); if (i >= 0) db.events[i] = e; else db.events.push(e); },
  async delEvent(id) { db.events = db.events.filter((e) => e.id !== id); },
  async putSettings(s) { db.settings = s; }, async replaceAll(n) { db = n; },
  async getGoogle() { return null; }, async putGoogle() {},
  async getKv(k) { return kv.has(k) ? JSON.parse(JSON.stringify(kv.get(k))) : null; }, async putKv(k, v) { kv.set(k, JSON.parse(JSON.stringify(v))); },
  async incrKv(k) { const cur = kv.get(k) || { n: 0, until: 0 }; const n = (cur.n || 0) + 1; kv.set(k, { ...cur, n }); return n; },
};
const files = { '/teilen/index.html': 'SHAREPAGE', '/lib.js': 'LIB', '/teilen/teilen.js': 'TJS', '/app.css': 'CSS', '/index.html': 'APP' };
const ctx = { store, mode: 'cloud', shareOrigin: 'https://teilen.test', staticFile: async (p) => (files[p] ? new Response(files[p]) : null), template: async () => '<script>__DATA__</script>' };
const pub = { ...ctx, public: true };
const H = { 'X-Planer': '1', 'Content-Type': 'application/json' };
async function call(c, method, path, body, host = 'https://planer.test') {
  const r = await core.handle(new Request(host + path, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) }), c);
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, j, t };
}
const open = (token, body) => call(pub, 'POST', '/teilen/api/' + token, body, 'https://teilen.test');
const todo = (token, body) => call(pub, 'POST', '/teilen/api/' + token + '/todo', body, 'https://teilen.test');

(async () => {
  await call(ctx, 'PUT', '/api/settings', { myName: 'Inhaber Test', roles: db.settings.roles.map((x) => ({ ...x, rate: 87651 })), anreiseFee: 65431 });
  let r = await call(ctx, 'POST', '/api/events', {
    name: 'Lead Cup', location: 'Augsburg', start: '2027-05-15', end: '2027-05-16', role: 'jury', status: 'zusage', dayRate: 98761,
    notes: 'GEHEIMNOTIZ', contact: { name: 'Kontakt Person', phone: '0151 000', email: 'k@example.com' }, invoice: 'gestellt',
    hotel: { status: 'organizer', name: 'Hotel Zentral', address: 'Hotelweg 1, Augsburg', link: 'https://buchung.example/BUCHUNGSNR-777' },
    venue: { name: 'Kletterhalle Süd', address: 'Hallenstr. 5, Augsburg' },
    vlLink: 'https://www.vertical-life.info/de/competitions/lead-cup',
    docs: { folder: 'https://drive.example/ordner', folderGuest: true, folder2: 'https://drive.example/RECHNUNGEN', links: [{ id: 'd1', name: 'Zeitplan', url: 'https://drive.example/zeitplan', guest: true }, { id: 'd2', name: 'Vertrag', url: 'https://drive.example/VERTRAG-HONORAR' }] },
    travel: { km: 100, bahn: 13579 },
    checklist: { template: 'jury', items: [{ id: 'c1', text: 'Startliste prüfen', anchor: 'wk', offset: -3 }] },
  });
  const id = r.j.event.id;

  // ---------- Personen anlegen (nur im Planer), Passwort-Regeln
  assert.strictEqual((await call(ctx, 'POST', `/api/events/${id}/guests`, { name: 'Anna', password: 'kurz' })).status, 400);
  r = await call(ctx, 'POST', `/api/events/${id}/guests`, { name: 'Anna', password: 'anna-pass-123', hotel: false });
  assert.strictEqual(r.status, 200);
  r = await call(ctx, 'POST', `/api/events/${id}/guests`, { name: 'Ben', password: 'ben-pass-456', hotel: true });
  const guests = r.j.events.find((e) => e.id === id).guests;
  assert.deepStrictEqual(guests.map((g) => [g.name, g.hotel]), [['Anna', false], ['Ben', true]]);
  for (const g of guests) assert.ok(!('hash' in g) && !('salt' in g), 'kein Passwort-Hash im Browser');
  const [anna, ben] = guests;
  assert.ok(anna.token !== ben.token && anna.token.length >= 30);

  // Über das normale Speichern lassen sich keine Personen einschleusen oder verändern
  const evNow = db.events.find((e) => e.id === id);
  r = await call(ctx, 'PUT', `/api/events/${id}`, { ...evNow, guests: [{ id: 'evil', name: 'X', token: 'A'.repeat(40), salt: 'x', hash: 'x', created: '' }] });
  assert.deepStrictEqual(db.events.find((e) => e.id === id).guests.map((g) => g.name), ['Anna', 'Ben']);

  // ---------- Öffentliche Seite: falsches Passwort, unbekannter Link
  assert.strictEqual((await open(anna.token, { password: 'falsch-falsch' })).status, 403);
  assert.strictEqual((await open('Z'.repeat(40), { password: 'anna-pass-123' })).status, 403);
  r = await open(anna.token, { password: 'anna-pass-123' });
  assert.strictEqual(r.status, 200);
  const sessA = r.j.session;
  assert.ok(sessA, 'Sitzung nach richtigem Passwort');
  const v = r.j;
  assert.strictEqual(v.kind, 'guest');
  assert.strictEqual(v.guest, 'Anna');
  assert.strictEqual(v.owner, 'Inhaber Test');
  assert.deepStrictEqual(v.items.map((i) => i.text), ['Startliste prüfen']);
  assert.strictEqual(v.venue.name, 'Kletterhalle Süd');
  assert.deepStrictEqual(v.docs.map((d) => d.name), ['Ordner', 'Zeitplan']);
  assert.strictEqual(v.vl, 'https://www.vertical-life.info/de/competitions/lead-cup', 'Vertical Life oben beim Event');
  // eigener Ordner-Name (ergänzt 15.12.2026)
  { const e0 = db.events.find((e) => e.id === id); await call(ctx, 'PUT', `/api/events/${id}`, { ...e0, docs: { ...e0.docs, folderName: 'Unterlagen Jury' } });
    const v2 = (await open(anna.token, { password: 'anna-pass-123' })).j;
    assert.deepStrictEqual(v2.docs.map((d) => d.name), ['Unterlagen Jury', 'Zeitplan']); }
  assert.strictEqual(v.hotel, null, 'Hotel nur wenn freigegeben');
  for (const bad of ['98761', '87651', '65431', '13579', 'GEHEIMNOTIZ', 'Kontakt Person', '0151 000', 'k@example.com', 'gestellt', 'Hotel Zentral', 'BUCHUNGSNR', 'VERTRAG', 'Vertrag', 'RECHNUNGEN', ben.token, 'Ben'])
    assert.ok(!r.t.includes(bad), 'Gast sieht: ' + bad);
  // Ben darf das Hotel sehen – aber nicht den Buchungslink
  r = await open(ben.token, { password: 'ben-pass-456' });
  const sessB = r.j.session;
  assert.strictEqual(r.j.hotel.name, 'Hotel Zentral');
  assert.ok(!r.t.includes('BUCHUNGSNR') && !r.t.includes(anna.token) && !r.t.includes('98761'));
  // Annas Passwort öffnet nicht Bens Link
  assert.strictEqual((await open(ben.token, { password: 'anna-pass-123' })).status, 403);

  // ---------- Sitzung: wieder laden ohne Passwort; gefälscht oder fremd geht nicht
  assert.strictEqual((await open(anna.token, { session: sessA })).status, 200);
  assert.strictEqual((await open(anna.token, { session: sessB })).status, 401, 'fremde Sitzung');
  assert.strictEqual((await open(anna.token, { session: (Date.now() + 3600000) + '.abc' })).status, 401);
  assert.strictEqual((await open(anna.token, { session: '9'.repeat(15) + '.' + sessA.split('.')[1] })).status, 401, 'Ablauf manipuliert');
  assert.strictEqual((await open(anna.token, { session: 'x'.repeat(500) })).status, 401);

  // ---------- Gemeinsame Liste
  assert.strictEqual((await todo(anna.token, { session: sessA, op: 'add', text: '   ' })).status, 400);
  r = await todo(anna.token, { session: sessA, op: 'add', text: 'Seile mitbringen' + 'x'.repeat(500) });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.j.todos[0].text.length, 300, 'Text begrenzt');
  assert.ok(r.j.todos[0].mine && r.j.todos[0].name === 'Anna');
  const tA = r.j.todos[0].id;
  r = await todo(ben.token, { session: sessB, op: 'add', text: 'Kreide' });
  const tB = r.j.todos.find((t) => t.text === 'Kreide').id;
  assert.ok(!r.j.todos.find((t) => t.id === tA).mine);
  // abhaken geht bei allen, löschen nur bei eigenen
  r = await todo(ben.token, { session: sessB, op: 'toggle', id: tA });
  assert.strictEqual(r.j.todos.find((t) => t.id === tA).done, true);
  assert.strictEqual((await todo(ben.token, { session: sessB, op: 'del', id: tA })).status, 400);
  assert.strictEqual((await todo(ben.token, { session: sessB, op: 'quatsch', id: tA })).status, 400);
  // ohne gültige Sitzung und ohne Passwort keine Änderung
  assert.strictEqual((await todo(anna.token, { op: 'add', text: 'ohne' })).status, 403);
  assert.strictEqual((await todo(anna.token, { session: 'kaputt', op: 'add', text: 'ohne' })).status, 401);
  r = await todo(ben.token, { session: sessB, op: 'del', id: tB });
  assert.deepStrictEqual(r.j.todos.map((t) => t.id), [tA]);
  // Der Planer sieht und verwaltet alles
  r = await call(ctx, 'POST', `/api/events/${id}/guesttodos`, { op: 'add', text: 'Vom Planer' });
  assert.strictEqual(r.j.items.length, 2);
  r = await call(ctx, 'POST', `/api/events/${id}/guesttodos`, { op: 'del', id: tA });
  assert.deepStrictEqual(r.j.items.map((t) => t.text), ['Vom Planer']);
  r = await open(anna.token, { session: sessA });
  assert.strictEqual(r.j.todos[0].name, 'Inhaber Test');
  // Obergrenze je Person
  for (let i = 0; i < 50; i++) await todo(anna.token, { session: sessA, op: 'add', text: 'n' + i });
  assert.strictEqual((await todo(anna.token, { session: sessA, op: 'add', text: 'zu viel' })).status, 400);

  // ---------- Die alte Checklisten-Freigabe ist entfernt (Entscheidung 15.12.2026)
  assert.strictEqual((await call(ctx, 'POST', `/api/events/${id}/share`, { password: 'share-pass-1' })).status, 404);

  // ---------- Sperre nach Fehlversuchen gilt auch für Personen-Links
  const tries = await Promise.all(Array.from({ length: 20 }, (_, i) => open(ben.token, { password: 'falsch' + i })));
  assert.ok(tries.some((x) => x.status === 429));
  assert.strictEqual((await open(ben.token, { password: 'ben-pass-456' })).status, 429, 'gesperrt trotz richtigem Passwort');
  // Neues Passwort hebt die Sperre auf und beendet alte Sitzungen
  await call(ctx, 'PUT', `/api/events/${id}/guests/${ben.id}`, { password: 'ben-neu-7890' });
  assert.strictEqual((await open(ben.token, { session: sessB })).status, 401, 'alte Sitzung nach neuem Passwort');
  assert.strictEqual((await open(ben.token, { password: 'ben-neu-7890' })).status, 200);
  // Hotel-Freigabe zurücknehmen
  await call(ctx, 'PUT', `/api/events/${id}/guests/${ben.id}`, { hotel: false });
  assert.strictEqual((await open(ben.token, { password: 'ben-neu-7890' })).j.hotel, null);

  // ---------- Checkliste je Person: nicht zeigen / nur lesen / abhaken (ergänzt 15.12.2026)
  r = await open(ben.token, { password: 'ben-neu-7890' });
  const sessB2 = r.j.session;
  assert.strictEqual(r.j.checklist, 'read', 'Standard: nur lesen');
  assert.strictEqual(r.j.checklistName, 'Jurypräsident', 'Name der Vorlage');
  const itemId = r.j.items[0].id;
  assert.ok(itemId);
  assert.strictEqual((await call(pub, 'POST', '/teilen/api/' + ben.token + '/check', { session: sessB2, id: itemId }, 'https://teilen.test')).status, 403, 'nur lesen: kein Abhaken');
  assert.strictEqual((await call(ctx, 'PUT', `/api/events/${id}/guests/${ben.id}`, { checklist: 'quatsch' })).status, 200);
  assert.strictEqual(db.events.find((e) => e.id === id).guests.find((g) => g.id === ben.id).checklist, 'read', 'ungültiger Wert ignoriert');
  await call(ctx, 'PUT', `/api/events/${id}/guests/${ben.id}`, { checklist: 'edit' });
  const before = JSON.parse(JSON.stringify(db.events.find((e) => e.id === id)));
  r = await call(pub, 'POST', '/teilen/api/' + ben.token + '/check', { session: sessB2, id: itemId }, 'https://teilen.test');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.j.items[0].done, true);
  const after = db.events.find((e) => e.id === id);
  assert.strictEqual(after.checklist.items[0].done, true, 'im Planer abgehakt');
  for (const k of ['dayRate', 'notes', 'contact', 'hotel', 'docs', 'guests', 'invoice', 'name', 'start'])
    assert.deepStrictEqual(after[k], before[k], 'Abhaken ändert nichts anderes: ' + k);
  assert.strictEqual((await call(pub, 'POST', '/teilen/api/' + ben.token + '/check', { session: sessB2, id: 'gibtsnicht' }, 'https://teilen.test')).status, 400);
  assert.strictEqual((await call(pub, 'POST', '/teilen/api/' + ben.token + '/check', { id: itemId }, 'https://teilen.test')).status, 403, 'ohne Sitzung kein Abhaken');
  r = await call(pub, 'POST', '/teilen/api/' + ben.token + '/check', { session: sessB2, id: itemId }, 'https://teilen.test');
  assert.strictEqual(r.j.items[0].done, false, 'zurück auf offen');
  // nicht zeigen: keine Punkte, kein Abhaken
  await call(ctx, 'PUT', `/api/events/${id}/guests/${ben.id}`, { checklist: 'off' });
  r = await open(ben.token, { session: sessB2 });
  assert.deepStrictEqual([r.j.items, r.j.checklist], [[], 'off']);
  assert.ok(!r.t.includes('Startliste prüfen'));
  assert.strictEqual((await call(pub, 'POST', '/teilen/api/' + ben.token + '/check', { session: sessB2, id: itemId }, 'https://teilen.test')).status, 403);
  await call(ctx, 'PUT', `/api/events/${id}/guests/${ben.id}`, { checklist: 'read' });
  // unveränderte Vorlagen-Liste (noch nicht gespeichert) lässt sich ebenfalls abhaken
  r = await call(ctx, 'POST', '/api/events', { name: 'Vorlage', start: '2027-06-10', role: 'jury', status: 'zusage' });
  const vid = r.j.event.id;
  r = await call(ctx, 'POST', `/api/events/${vid}/guests`, { name: 'Cora', password: 'cora-pass-11', checklist: 'edit' });
  const cora = r.j.events.find((e) => e.id === vid).guests[0];
  r = await open(cora.token, { password: 'cora-pass-11' });
  assert.strictEqual(r.j.checklistName, 'Jurypräsident');
  r = await call(pub, 'POST', '/teilen/api/' + cora.token + '/check', { session: r.j.session, id: r.j.items[1].id }, 'https://teilen.test');
  assert.strictEqual(r.status, 200);
  assert.ok(db.events.find((e) => e.id === vid).checklist.items[1].done && db.events.find((e) => e.id === vid).checklist.template === 'jury');
  await call(ctx, 'DELETE', '/api/events/' + vid);

  // ---------- Entfernen: Link sofort tot, auch mit Sitzung
  await call(ctx, 'DELETE', `/api/events/${id}/guests/${anna.id}`);
  assert.strictEqual((await open(anna.token, { session: sessA })).status, 403);
  assert.strictEqual((await open(anna.token, { password: 'anna-pass-123' })).status, 403);
  // Datenschutz: ihre Einträge bleiben, aber ohne Namen (ergänzt 15.12.2026)
  assert.ok(kv.get('gtodo:' + id).items.filter((t) => t.text.startsWith('n')).every((t) => t.by === 'removed' && t.name === ''));
  assert.ok(!JSON.stringify(kv.get('gtodo:' + id)).includes('Anna'), 'Name der entfernten Person gelöscht');
  r = await open(ben.token, { password: 'ben-neu-7890' });
  assert.ok(r.j.todos.some((t) => t.name === 'Entfernte Person') && !r.t.includes('Anna'));

  // ---------- Sicherung enthält die gemeinsamen Listen (ergänzt 15.12.2026)
  const listBefore = kv.get('gtodo:' + id).items.length;
  r = await call(ctx, 'GET', '/export/backup');
  const bk = JSON.parse(r.t);
  assert.strictEqual(bk.guestTodos[id].length, listBefore);
  kv.set('gtodo:' + id, { items: [] });
  assert.strictEqual((await call(ctx, 'POST', '/api/import', bk)).status, 200);
  assert.strictEqual(kv.get('gtodo:' + id).items.length, listBefore, 'Import stellt die Liste wieder her');
  // ältere Sicherung ohne Listen lässt vorhandene Listen unberührt
  const { guestTodos: _gt, ...oldBk } = bk;
  assert.strictEqual((await call(ctx, 'POST', '/api/import', oldBk)).status, 200);
  assert.strictEqual(kv.get('gtodo:' + id).items.length, listBefore);
  // Rückgängig nach Import mit leerer Liste bringt sie zurück
  assert.strictEqual((await call(ctx, 'POST', '/api/import', { ...bk, guestTodos: {} })).status, 200);
  assert.strictEqual(kv.get('gtodo:' + id).items.length, 0);
  assert.strictEqual((await call(ctx, 'POST', '/api/import/undo', {})).status, 200);
  assert.strictEqual(kv.get('gtodo:' + id).items.length, listBefore, 'Rückgängig stellt die Liste wieder her');
  // Verschlüsselte Mail-Sicherung nimmt sie ebenfalls mit
  assert.ok((await core.withGuestTodos(store, db)).guestTodos[id].length === listBefore);

  // ---------- Die öffentliche Adresse erreicht die Verwaltung nie
  for (const [m, p] of [['GET', `/api/events/${id}/guesttodos`], ['POST', `/api/events/${id}/guests`], ['DELETE', `/api/events/${id}/guests/${ben.id}`]])
    assert.strictEqual((await call(pub, m, p, m === 'POST' ? { name: 'X', password: 'xxxxxxxxxx' } : undefined, 'https://teilen.test')).status, 404, p);

  // ---------- Keine Personen-Links im Druck; Duplizieren übernimmt keine Personen
  r = await call(ctx, 'GET', '/print?year=2027&prices=1');
  assert.ok(!r.t.includes(ben.token));
  r = await call(ctx, 'POST', '/api/events', { ...db.events.find((e) => e.id === id), id: undefined, name: 'Kopie' });
  assert.deepStrictEqual(r.j.event.guests, []);

  // ---------- Event löschen: Liste weg, Link tot
  await call(ctx, 'DELETE', `/api/events/${id}`);
  assert.strictEqual(kv.get('gtodo:' + id), null);
  assert.strictEqual((await open(ben.token, { password: 'ben-neu-7890' })).status, 403);
  console.log('guests ok');
})().catch((e) => { console.error(e); process.exit(1); });
