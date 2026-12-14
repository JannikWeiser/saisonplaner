const core = require('../core.js');
const L = core.Lib, assert = require('assert');
const SECRET = ['Geheimname Müller', '0171 9998887', 'geheim@test.de', 'Zeitplan-XYZ', 'Treffpunkt-QQ', 'Vorlage-ABC', 'Aufgabe-777'];
const db = core.normalizeDb({
  settings: { people: [{ name: 'Geheimname Müller', phone: '0171 9998887<script>', email: 'geheim@test.de' }, { name: 'geheimname müller' }, { name: '' }],
    msgTpls: [{ name: 'Vorlage-ABC', channel: 'x', body: 'Hi {event}' }] },
  events: [{ id: 'abcdefgh12', name: 'DM Lead 2026', start: '2026-10-31', end: '2026-11-01', status: 'zusage', role: 'jury',
    team: [{ pos: 'Starter', name: 'Geheimname Müller', email: 'geheim@test.de', task: 'Aufgabe-777' }],
    plan: [{ d: '2026-10-31', t: '25:00', text: 'Zeitplan-XYZ' }, { d: '2026-10-31', t: '08:15', text: 'Briefing' }],
    mail: { meet: 'Treffpunkt-QQ', custom: { briefing: 'eigener Text', 'bad key!': 'x' } } }],
  blockers: [],
});
const st = db.settings, ev = db.events[0];
assert.equal(st.people.length, 1, 'Personen dedupliziert, leere raus');
assert.equal(st.people[0].phone, '0171 9998887', 'Telefon bereinigt');
assert.equal(st.msgTpls[0].channel, 'whatsapp');
assert.equal(ev.plan[0].t, '', 'ungültige Zeit verworfen');
assert.deepEqual(Object.keys(ev.mail.custom), ['briefing']);
assert.equal(ev.team[0].task, 'Aufgabe-777');
assert.equal(core.normalizeSettings({}).msgTpls.length, 3, 'Standardvorlagen');
assert.equal(core.normalizeSettings({ msgTpls: [] }).msgTpls.length, 0, 'gelöschte Vorlagen bleiben gelöscht');
// Kein Ausgang darf Team, Ablauf, Personen oder Vorlagen enthalten
const outs = {
  ics: core.buildIcs(db), csv: core.buildCsv(db, 2026),
  printPrices: core.printHtml('__DATA__', db, 2026, true), printNoPrices: core.printHtml('__DATA__', db, 2026, false),
  calendar: JSON.stringify(core.calendarItems(db)), tasks: JSON.stringify(core.taskItems ? core.taskItems(db) : []),
  share: JSON.stringify(core.sharedView({ ...ev, share: { token: 't' } }, st)),
};
for (const [k, v] of Object.entries(outs)) for (const sec of SECRET) assert.ok(!v.includes(sec), `${k} enthält „${sec}“`);
// Vorlagen
const r = L.templateMsg(ev, st.msgTpls[0], '', []);
assert.ok(r.text.includes('DM Lead 2026'));
const b = L.templateMsg(ev, L.MSG_DEFAULTS[0], '', []);
assert.ok(b.text.includes('08:15 Briefing') && b.text.includes('Treffpunkt-QQ') && b.text.includes('Aufgabe-777'));
assert.ok(!b.html.includes('<script'), 'HTML maskiert');
console.log('TEAM OK');
