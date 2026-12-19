// Zu große Anfragen werden abgelehnt, ohne den Inhalt einzulesen (Härtung 19.12.2026, Team-Seite ist öffentlich erreichbar).
const core = require('../core.js');
const assert = require('node:assert');
(async () => {
  const db = core.normalizeDb({});
  const store = { async load() { return db; }, async putEvent() {}, async putSettings() {}, kv: new Map(), async getKv() { return null; }, async putKv() {}, async getGoogle() { return null; }, async putGoogle() {} };
  const ctx = { store, mode: 'cloud', template: async () => '', staticFile: async () => null };
  let read = false;
  const body = new ReadableStream({ pull(c) { read = true; c.enqueue(new TextEncoder().encode('{}')); c.close(); } }, { highWaterMark: 0 });
  const req = new Request('https://planer.test/api/settings', { method: 'PUT', body, duplex: 'half', headers: { 'X-Planer': '1', 'Content-Type': 'application/json', 'Content-Length': String(5e6) } });
  const res = await core.handle(req, ctx);
  assert.strictEqual(res.status, 400);
  assert.ok(!read, 'Inhalt wurde nicht gelesen');
  // normale Anfrage geht weiter
  const ok = await core.handle(new Request('https://planer.test/api/data', { headers: { 'X-Planer': '1' } }), ctx);
  assert.strictEqual(ok.status, 200);
  console.log('limits ok');
})().catch((e) => { console.error(e); process.exit(1); });
