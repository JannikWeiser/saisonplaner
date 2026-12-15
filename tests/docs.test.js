const core = require('../core.js'), assert = require('assert');
const ev = core.cleanEvent({ name: 'X', start: '2026-05-01', docs: { folder: 'https://1drv.ms/f/abc', links: [
  { id: 'aaaa1111', name: 'Zeitplan', url: 'https://drive.google.com/file/d/1' },
  { name: 'Böse', url: 'javascript:alert(1)' }, { name: 'http', url: 'http://x.de' }, { name: 'leer', url: '' },
  { id: 'aaaa1111', name: 'Doppelt', url: 'https://x.de' }, { name: 'x'.repeat(200), url: 'https://y.de/ a' } ] } });
assert.equal(ev.docs.folder, 'https://1drv.ms/f/abc');
assert.deepEqual(ev.docs.links.map((x) => x.name), ['Zeitplan']);
assert.equal(core.cleanEvent({ name: 'X', start: '2026-05-01', docs: { folder: 'javascript:1' } }).docs.folder, '');
assert.deepEqual(core.cleanEvent({ name: 'X', start: '2026-05-01' }).docs, { folder: '', folder2: '', folderName: '', folder2Name: '', folderGuest: false, folder2Guest: false, links: [] });
// Freigabe für Eingeladene nur bei echtem true (geändert 15.12.2026)
{ const d = core.cleanEvent({ name: 'X', start: '2026-05-01', docs: { folder: 'https://a.de/f', folderGuest: 'true', folder2Guest: 1, links: [{ id: 'g1', name: 'a', url: 'https://a.de/1', guest: true }, { id: 'g2', name: 'b', url: 'https://a.de/2', guest: 'ja' }] } }).docs;
  assert.deepEqual([d.folderGuest, d.folder2Guest, d.links.map((x) => x.guest)], [false, false, [true, false]]); }
const many = core.cleanEvent({ name: 'X', start: '2026-05-01', docs: { links: Array.from({ length: 30 }, (_, i) => ({ name: 'd' + i, url: 'https://a.de/' + i })) } });
assert.equal(many.docs.links.length, 20);
// Freigabe-Ansicht und Druck ohne Links
const db = core.normalizeDb({ events: [{ ...ev, status: 'zusage', checklist: { items: [{ text: 'a', offset: 0 }] } }] });
assert.ok(!JSON.stringify(core.sharedView(db.events[0], db.settings)).includes('1drv'));
for (const p of [true, false]) assert.ok(!core.printHtml('<script id="data">__DATA__</script>', db, 2026, p).includes('1drv'), 'Druck enthält Link');
for (const v of ['voll', 'kompakt']) assert.ok(!core.buildIcs(db, v).includes('1drv'), 'ICS enthält Link');
console.log('DOCS OK');
{
  const e = core.cleanEvent({ name: 'Y', start: '2026-05-01', docs: { folder: 'https://1drv.ms/f/a', folder2: 'https://drive.google.com/drive/folders/x' }, feedback: { rating: 9, good: ' gut ', better: 'b', skip: 'ja' } });
  assert.equal(e.docs.folder2, 'https://drive.google.com/drive/folders/x');
  assert.deepEqual(e.feedback, { rating: 0, good: 'gut', better: 'b', skip: false });
  assert.equal(core.cleanEvent({ name: 'Y', start: '2026-05-01', feedback: { rating: '4' } }).feedback.rating, 4);
  const db2 = core.normalizeDb({ events: [{ ...e, status: 'zusage', feedback: { good: 'GEHEIMFEEDBACK' } }] });
  for (const p of [true, false]) assert.ok(!core.printHtml('<script id="data">__DATA__</script>', db2, 2026, p).includes('GEHEIMFEEDBACK'));
  assert.ok(!JSON.stringify(core.sharedView(db2.events[0], db2.settings)).includes('GEHEIMFEEDBACK'));
  assert.ok(!core.buildIcs(db2, 'voll').includes('GEHEIMFEEDBACK'));
  console.log('FEEDBACK OK');
}
