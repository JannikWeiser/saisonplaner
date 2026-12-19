// Zeitplan aus der Ausschreibung (Stufe 4, Entscheidung 19.12.2026): PDF-Link (nur Infosheets von dav.results.info) oder Datei,
// gelesen im Browser mit lokal ausgeliefertem pdf.js, Vorschau, Auswahl in den Ablauf.
// Die Zeilen unten sind erfundene Beispiele nach den Mustern echter Ausschreibungen (Bezeichnung vorne/hinten, Spannen, zwei Tage,
// zweizeilige Bezeichnungen, englische Doppelung, Uhrzeiten außerhalb des Zeitplans).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const core = require('../core.js');
const L = require('../public/lib.js');

const P = (lines, year = 2027) => L.parseSchedule(lines, year).map((e) => [e.d, e.t, e.text]);

// ---------- Bezeichnung vorne, „Uhr“ hinten, ein Tag ohne Überschrift; Rauschen danach wird nicht gelesen
assert.deepStrictEqual(P([
  'Ausschreibung Testcup 2027', 'Termin: 06. März 2027', 'Meldeschluss: Montag, 01. März 2027, 22:00 Uhr',
  'Zeitplan:   16:00 – 16:30 Uhr   Registrierung',
  '17:00 Uhr   Technical Meeting',
  '19:00 Uhr Qualifikation',
  'Veranstalter: Testverein', 'Event-Delegate: Erika Muster', 'Jury: Max Muster',
  'Kontakt: 12:00 Uhr bis 14:00 Uhr erreichbar',
  'Registration: 04:00 – 04:30 pm',
]), [
  ['', '16:00', 'Registrierung (bis 16:30)'],
  ['', '17:00', 'Technical Meeting'],
  ['', '19:00', 'Qualifikation'],
]);

// ---------- Zwei Tage mit Überschriften, Bezeichnung vorne mit Doppelpunkt, Punkt als Trenner, „etwa“, Zusatz in Klammern, zweizeilig
assert.deepStrictEqual(P([
  'Zeitplan:   Samstag, 06.03. – U17 & U21',
  'Hallenöffnung:   08.00 Uhr',
  'Quali U17:   10.00 (6 Boulder – Flash-Modus)',
  'Präsentation/',
  'Besichtigung U17:   17.30 Uhr',
  'Siegerehrung:   etwa 20.45 Uhr',
  'Sonntag, 07.03. Finale',
  'Isoöffnung Damen&Herren:   17.30 Uhr',
  'Der Zeitplan kann nach Meldeschluss angepasst werden!', 'Bitte beachten.', 'Ort: Testhalle',
  'Stand 28.01.2027 11:10',
]), [
  ['2027-03-06', '08:00', 'Hallenöffnung'],
  ['2027-03-06', '10:00', 'Quali U17 (6 Boulder – Flash-Modus)'],
  ['2027-03-06', '17:30', 'Präsentation/Besichtigung U17'],
  ['2027-03-06', '20:45', 'Siegerehrung'],
  ['2027-03-07', '17:30', 'Isoöffnung Damen&Herren'],
]);

// ---------- Uhrzeit vorne, Datum mit Jahr in der Überschrift (kein Uhrzeit-Fehlgriff „07.02“), Monatsname, „bis“, Sternchen, „Im Anschluss (ca. …)“
assert.deepStrictEqual(P([
  'Zeitplan (Stand 2.2.27)',
  'Samstag, 06.03.27',
  '7:30 Uhr   Hallenöffnung',
  '9:00 Uhr*   Start Qualifikation U15',
  '15:00 - 15:10 Uhr   Isoöffnung / Isoschluss',
  'Im Anschluss (ca. 19:30 Uhr)   Sieger*innenehrung',
  '*in der Call-Zone immer 3 Intervalle vorher einfinden!',
  'Sonntag, 7. März: U15+m',
  'Qualifikation   09:00 bis 14:35 Uhr',
]), [
  ['2027-03-06', '07:30', 'Hallenöffnung'],
  ['2027-03-06', '09:00', 'Start Qualifikation U15'],
  ['2027-03-06', '15:00', 'Isoöffnung / Isoschluss (bis 15:10)'],
  ['2027-03-06', '19:30', 'Im Anschluss Sieger*innenehrung'],
  ['2027-03-07', '09:00', 'Qualifikation (bis 14:35)'],
]);

// ---------- Ohne „Zeitplan“ nichts, Unsinn wird abgefangen
assert.deepStrictEqual(P(['Termin 06.03.2027', '10:00 Uhr Start']), []);
assert.deepStrictEqual(P(null), []);
assert.deepStrictEqual(P(['Zeitplan', '25:00 Uhr Unsinn', '10:00 Uhr', 'Samstag, 31.02.', '11:00 Uhr Start']), [['', '11:00', 'Start']], 'ungültige Zeit/Tag, Zeile ohne Text');
assert.strictEqual(L.parseSchedule(['Zeitplan', ...Array.from({ length: 300 }, (_, i) => `10:${String(i % 60).padStart(2, '0')} Uhr Punkt ${i}`)], 2027).length, 100, 'höchstens 100 Punkte');

// ---------- Zeilen aus Textstücken (wie pdf.js sie liefert): Reihenfolge, Spalten, Seiten
assert.deepStrictEqual(L.pdfLines([
  { s: '08.00 Uhr', x: 300, y: 700, w: 40, h: 10, p: 1 },
  { s: 'Hallenöffnung:', x: 100, y: 700.6, w: 70, h: 10, p: 1 },
  { s: 'Zeitplan:', x: 20, y: 720, w: 40, h: 10, p: 1 },
  { s: 'Seite', x: 20, y: 800, w: 20, h: 10, p: 2 },
  { s: 'Technical', x: 100, y: 680, w: 40, h: 10, p: 1 },
  { s: 'Meeting:', x: 142, y: 680, w: 40, h: 10, p: 1 },
  { s: '  ', x: 190, y: 680, w: 5, h: 10, p: 1 },
  null, { s: 5 },
]), ['Zeitplan:', 'Hallenöffnung:   08.00 Uhr', 'Technical Meeting:', 'Seite']);

// ---------- Tage zuordnen
const ev = { start: '2027-03-06', end: '2027-03-07' };
assert.deepStrictEqual(L.scheduleDays([{ d: '2027-03-07', t: '1', text: 'a' }, { d: '', t: '2', text: 'b' }, { d: '2027-05-01', t: '3', text: 'c' }], ev).map((g) => [g.d, g.target, g.items.length]),
  [['2027-03-07', '2027-03-07', 1], ['', '2027-03-06', 1], ['2027-05-01', '', 1]], 'fremder Tag wird nicht still einsortiert');

// ---------- Abruf über den Planer: nur Infosheet-Adressen, keine Weiterleitung, nur PDF, höchstens 10 MB
const store = { async load() { return core.normalizeDb({}); }, async getKv() { return null; }, async putKv() {}, async getGoogle() { return null; } };
const OK = 'https://d1n1qj9geboqnb.cloudfront.net/dav/public/abcdefghij0123456789';
let fetched = [];
const mk = (res) => ({ store, mode: 'cloud', template: async () => '', staticFile: async () => null, fetch: async (u, o) => { fetched.push([u, o]); return res(); } });
const pdf = () => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]), { status: 200 });
const post = async (body, c, headers = { 'X-Planer': '1', 'Content-Type': 'application/json' }) => {
  const r = await core.handle(new Request('https://planer.test/api/pdf-fetch', { method: 'POST', headers, body: JSON.stringify(body) }), c);
  return { status: r.status, type: r.headers.get('content-type'), buf: new Uint8Array(await r.arrayBuffer()) };
};
(async () => {
  let r = await post({ url: OK }, mk(pdf));
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.type, 'application/pdf');
  assert.strictEqual(String.fromCharCode(...r.buf.slice(0, 4)), '%PDF');
  assert.strictEqual(fetched[0][1].redirect, 'manual', 'Weiterleitungen werden nicht verfolgt');
  for (const bad of ['http://d1n1qj9geboqnb.cloudfront.net/dav/public/abcdefghij0123456789', 'https://evil.example/dav/public/abcdefghij0123456789',
    'https://d1n1qj9geboqnb.cloudfront.net.evil.example/dav/public/abcdefghij0123456789', 'https://d1n1qj9geboqnb.cloudfront.net/dav/private/abcdefghij0123456789',
    OK + '/../x', OK + '?x=1', 'https://user@d1n1qj9geboqnb.cloudfront.net/dav/public/abcdefghij0123456789', 'http://127.0.0.1/', 'file:///etc/passwd', '', null]) {
    fetched = [];
    r = await post({ url: bad }, mk(pdf));
    assert.strictEqual(r.status, 400, 'abgelehnt: ' + bad);
    assert.strictEqual(fetched.length, 0, 'kein Abruf für: ' + bad);
  }
  assert.strictEqual((await post({ url: OK }, mk(() => new Response('', { status: 302, headers: { Location: 'http://127.0.0.1/' } })))).status, 502);
  assert.strictEqual((await post({ url: OK }, mk(() => new Response('<html>nope</html>', { status: 200 })))).status, 415);
  assert.strictEqual((await post({ url: OK }, mk(() => new Response('%PDF', { status: 200, headers: { 'Content-Length': String(11 * 1024 * 1024) } })))).status, 413);
  const big = new ReadableStream({ start(c) { const chunk = new Uint8Array(1024 * 1024); chunk.set([0x25, 0x50, 0x44, 0x46]); for (let i = 0; i < 11; i++) c.enqueue(chunk); c.close(); } });
  assert.strictEqual((await post({ url: OK }, mk(() => new Response(big, { status: 200 })))).status, 413, 'Größe auch ohne Content-Length');
  assert.strictEqual((await post({ url: OK }, mk(() => { throw new Error('netz'); }))).status, 502);
  assert.strictEqual((await post({ url: OK }, mk(pdf), { 'Content-Type': 'application/json' })).status, 403, 'ohne Schreibschutz-Header');
  // Nie über den öffentlichen Teilen-Worker
  assert.strictEqual((await post({ url: OK }, { ...mk(pdf), public: true })).status, 404);

  // pdf.js liegt lokal (keine fremde Quelle), Sicherheitsregeln unverändert streng
  for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs', 'LICENSE.txt']) assert.ok(fs.existsSync(path.join(__dirname, '../public/vendor/pdfjs', f)), f);
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  assert.match(app, /import\('\/vendor\/pdfjs\/pdf\.min\.mjs'\)/);
  assert.match(app, /isEvalSupported: false/);
  const csp = core.handle && fs.readFileSync(path.join(__dirname, '../core.js'), 'utf8').match(/const CSP = "([^"]+)"/)[1];
  assert.ok(!/unsafe-eval|unsafe-inline|https?:/.test(csp.replace("https://accounts.google.com", '')), 'CSP ohne unsafe-eval/inline und ohne fremde Skriptquellen');
  console.log('schedule ok');
})().catch((e) => { console.error(e); process.exit(1); });
