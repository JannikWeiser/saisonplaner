const core = require('../core.js');
const assert = require('assert');
const b64 = (bytes) => Buffer.from(bytes).toString('base64'), unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
async function deriveKey(pw, salt, iter) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, 256);
}
(async () => {
  const db = core.normalizeDb({ events: [{ id: 'aaaaaaaaaa', name: 'Preis-Test', start: '2027-05-01', end: '2027-05-01', status: 'zusage', role: 'dav', rateOverride: 777 }] });
  const salt = crypto.getRandomValues(new Uint8Array(16)), t0 = Date.now();
  const key = await deriveKey('richtig-langes-passwort', salt, 600000);
  console.log('PBKDF2 ms', Date.now() - t0);
  const file = JSON.parse(await core.encryptBackup(db, { key: b64(key), salt: b64(salt), iter: 600000 }));
  assert.equal(file.app, 'saisonplaner-backup');
  assert(!JSON.stringify(file).includes('Preis-Test'), 'Klartext im Anhang!');
  const dec = async (pw) => { const k = await crypto.subtle.importKey('raw', await deriveKey(pw, unb64(file.salt), file.iter), 'AES-GCM', false, ['decrypt']);
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, k, unb64(file.data)))); };
  const out = await dec('richtig-langes-passwort');
  assert.equal(out.events[0].name, 'Preis-Test'); assert.equal(out.app, 'saisonplaner');
  await assert.rejects(() => dec('falsch'));
  console.log('BACKUP OK');
})().catch((e) => { console.error(e); process.exit(1); });
