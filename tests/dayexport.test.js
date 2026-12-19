// Wettkampftag als Text (WhatsApp/Mail) und als A4-Ausdruck (Stufe 3, Entscheidung 19.12.2026):
// ganzer Tag mit Zuständigen, Team-Link ohne Passwort; Ausdruck mit Team nur aus Name und Position – nie Telefon, E-Mail, Zimmer, Preise, Notizen.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const L = require('../public/lib.js');

const d = '2027-03-06';
const ev = {
  name: 'Cup <Süd>', start: d, end: '2027-03-07', venue: { name: 'Kletterhalle', address: 'Weg 1' }, dayStart: { [d]: '09:00' },
  dayRate: 4321, notes: 'GEHEIMNOTIZ', contact: { phone: '0170-GEHEIM' }, hotel: { name: 'GEHEIMHOTEL' },
  team: [
    { id: 'cem1', pos: 'Technik', name: 'Cem', email: 'cem@example.org', room: 'EZ', task: 'GEHEIMAUFGABE' },
    { id: 'anna1', pos: 'Routenrichter', name: 'Anna', phone: '0151-GEHEIM' },
  ],
  plan: [
    { id: 'p1', d, t: '08:00', text: 'Funk', todo: true, who: 'pos:Routenrichter' },
    { id: 'p2', d, t: '09:00', text: 'Qualifikation' },
    { id: 'p3', d, t: '10:00', text: 'Kamera <prüfen>', todo: true, who: 'p:cem1' },
    { id: 'p4', d: '2027-03-07', t: '09:00', text: 'Finale' },
  ],
  planDone: { p1: { at: '2027-03-06T07:00:00.000Z', by: 'GEHEIMNAME' } },
};

// ---------- Text
const txt = L.planDayText(ev, d, 'https://orga.test/teilen/team/TOKEN');
assert.strictEqual(txt, [
  '*Cup <Süd> – Sa 06.03.*',
  'Beginn 09:00 · Kletterhalle, Weg 1',
  '',
  '08:00 ☐ Funk → Routenrichter',
  '09:00 Qualifikation',
  '10:00 ☐ Kamera <prüfen> → Cem',
  '',
  'Eigene To-dos abhaken: https://orga.test/teilen/team/TOKEN',
  '(Passwort kommt separat)',
].join('\n'));
assert.ok(!L.planDayText(ev, d, '').includes('abhaken'), 'ohne Team-Link kein Link-Hinweis');
assert.ok(!L.planDayText(ev, d, '').includes('Finale'), 'nur dieser Tag');
assert.strictEqual(L.planDayText({ ...ev, plan: [] }, d, ''), '*Cup <Süd> – Sa 06.03.*\nBeginn 09:00 · Kletterhalle, Weg 1\n\nNoch kein Ablauf.');

// ---------- Ausdruck
const html = L.planDayPrint(ev, d);
for (const bad of ['0151', '0170', 'example.org', 'GEHEIM', '4321', '"EZ"', '>EZ<', 'Finale', '<Süd>', '<prüfen>'])
  assert.ok(!html.includes(bad), 'Ausdruck enthält nicht: ' + bad);
assert.ok(html.includes('Cup &lt;Süd&gt;') && html.includes('Kamera &lt;prüfen&gt;'), 'Text wird maskiert');
assert.ok(html.includes('☑') && html.includes('☐') && html.includes('◷'));
assert.ok(html.indexOf('Anna') < html.indexOf('Cem') || html.includes('<h2>Team</h2>'), 'Team-Liste vorhanden');
assert.ok(html.includes('<td>Anna</td><td>Routenrichter</td>'));

// ---------- Druckbereich: beim Drucken nur der Tag, Bildschirm unverändert
const css = fs.readFileSync(path.join(__dirname, '../public/app.css'), 'utf8');
assert.match(css, /#day-print \{ display: none; \}/);
assert.match(css, /body\.print-day > \*:not\(#day-print\) \{ display: none !important; \}/);

console.log('dayexport ok');
