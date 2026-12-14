const core = require('../core.js');
const L = core.Lib, assert = require('assert');
const st = core.normalizeSettings({});
const ev = core.cleanEvent({
  name: 'DM Lead 2026', start: '2026-10-31', end: '2026-11-01', status: 'zusage', role: 'live', location: 'Darmstadt',
  venue: { name: 'Kletterzentrum Darmstadt', address: 'Lichtwiesenweg 15, 64287 Darmstadt' },
  hotel: { status: 'organizer', name: 'Heiner Hotel Darmstadt', address: 'Eschollbrücker Straße 16, 64295 Darmstadt' },
  report: { discipline: 'L' },
  team: [
    { pos: 'Livestream', name: 'Max Mustermann', email: 'a@b.de', room: 'EZ', from: '2026-10-30', to: '2026-11-02' },
    { pos: 'Technical Delegate', name: 'Ricardo Schumann', email: 'bad mail', room: 'EZ', from: '2026-10-29', to: '2026-11-02' },
    { pos: 'Routenbauer', name: 'Luke Brady', room: 'EZ', from: '2026-11-01', to: '2026-10-26' },
    { pos: 'Fotograf', name: '<script>x</script>' },
  ],
  mail: { intro: 'Weiter geht es mit dem letzten Lead-Wettkampf 2025 der Saison.\n\nZweiter Absatz.', resultsLink: 'https://dav.results.info/event/2062/registrations', helper: 'Rebekka Schütze', venueTransit: 'Hochschulstadion (Linie 2)', sections: [{ k: 'food', on: false }, { k: 'bogus' }] },
}, null);
assert.equal(ev.team[1].email, '', 'ungültige Mail verworfen');
assert.equal(ev.team[2].to, ev.team[2].from, 'Abreise vor Anreise korrigiert');
assert.deepEqual(ev.mail.sections, [{ k: 'food', on: false }]);
const others = [{ id: 'x', name: '4. DJC (S)' }];
const m = L.officialMail(ev, st, 'official', others);
console.log('SUBJECT', m.subject);
console.log(m.text);
console.log('WARN', m.warnings.map((w) => w.level + ': ' + w.text));
assert.ok(m.html.indexOf('Technical Delegate') < m.html.indexOf('Routenbauer'), 'Team nach Position sortiert');
assert.ok(!m.html.includes('<script>'), 'HTML maskiert');
assert.ok(!m.text.includes('Verpflegung'), 'Abschnitt abgewählt');
assert.ok(m.warnings.some((w) => /2025/.test(w.text)), 'falsches Jahr erkannt');
assert.deepEqual(m.recipients, ['a@b.de']);
const hm = L.officialMail(ev, st, 'hotel');
console.log('---HOTEL', hm.subject); console.log(hm.text);
console.log('MAIL OK');
