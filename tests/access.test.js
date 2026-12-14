// Zugangsprüfung des Cloud-Workers (worker/src/access.mjs): nur gültige Cloudflare-Access-Tokens
// für die freigegebene E-Mail kommen durch – auch wenn Access selbst einmal falsch eingestellt wäre.
const assert = require('assert');
const path = require('path');

(async () => {
  const { verifyAccess, _cache } = await import(path.join(__dirname, '../worker/src/access.mjs'));
  const TEAM = 'https://team.cloudflareaccess.com', AUD = 'aud-123', MAIL = 'owner@example.com';
  const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ALLOWED_EMAILS: MAIL };

  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1' };
  let certCalls = 0;
  global.fetch = async (u) => { certCalls++; assert.strictEqual(String(u), TEAM + '/cdn-cgi/access/certs'); return { ok: true, json: async () => ({ keys: [jwk] }) }; };

  const b64u = (buf) => Buffer.from(buf).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  async function token(over = {}, { key = privateKey, alg = 'RS256', kid = 'k1' } = {}) {
    const h = b64u(JSON.stringify({ alg, kid })), p = b64u(JSON.stringify({ aud: [AUD], iss: TEAM, email: MAIL, exp: now + 600, iat: now, ...over }));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(h + '.' + p));
    return `${h}.${p}.${b64u(sig)}`;
  }
  const req = (t, host = 'planer.example.com') => new Request(`https://${host}/api/data`, { headers: t ? { 'cf-access-jwt-assertion': t } : {} });
  const check = async (t, e = env, host) => verifyAccess(req(t, host), e);

  // gültig
  assert.deepStrictEqual(await check(await token()), { email: MAIL });
  assert.deepStrictEqual(await check(await token({ email: 'OWNER@example.com' })), { email: MAIL }, 'Groß-/Kleinschreibung der E-Mail egal');

  // alles andere: abgelehnt
  const bad = {
    'ohne Token': null,
    'Müll': 'abc',
    'falsche E-Mail': await token({ email: 'fremd@example.com' }),
    'falsche Anwendung (aud)': await token({ aud: ['andere'] }),
    'falscher Aussteller': await token({ iss: 'https://evil.cloudflareaccess.com' }),
    'abgelaufen': await token({ exp: now - 120 }),
    'ohne Ablauf': await token({ exp: undefined }),
    'noch nicht gültig': await token({ nbf: now + 3600 }),
    'fremder Schlüssel': await token({}, { key: other.privateKey }),
    'alg none': (await token()).split('.').slice(0, 2).join('.').replace(/^[^.]+/, b64u(JSON.stringify({ alg: 'none', kid: 'k1' }))) + '.',
    'alg HS256': await token({}, { alg: 'HS256' }),
    'unbekannte kid': await token({}, { kid: 'k9' }),
    'Payload nachträglich geändert': await (async () => { const t = (await token()).split('.'); t[1] = b64u(JSON.stringify({ aud: [AUD], iss: TEAM, email: MAIL, exp: now + 99999 })); return t.join('.'); })(),
  };
  for (const [name, t] of Object.entries(bad)) {
    const r = await check(t);
    assert.ok(r.error && !r.email, 'muss abgelehnt werden: ' + name);
  }

  // Fehlende Einstellungen: alles gesperrt
  assert.ok((await check(await token(), { ...env, ALLOWED_EMAILS: '' })).error, 'ohne E-Mail-Liste: niemand');
  assert.ok((await check(await token(), { ...env, ACCESS_AUD: '' })).error, 'ohne AUD: gesperrt');
  assert.ok((await check(await token(), { ...env, ACCESS_TEAM_DOMAIN: '' })).error, 'ohne Team: gesperrt');

  // Testmodus nur auf localhost
  assert.deepStrictEqual(await check(null, { DEV_BYPASS_ACCESS: '1' }, 'localhost'), { email: 'lokal@test' });
  assert.ok((await check(null, { DEV_BYPASS_ACCESS: '1' }, 'planer.example.com')).error, 'Testmodus online verboten');
  assert.ok((await check(null, { DEV_BYPASS_ACCESS: '1', ...env }, 'saisonplaner.workers.dev')).error, 'Testmodus online verboten (auch mit Access-Daten)');

  // Zertifikate werden zwischengespeichert
  _cache.reset(); certCalls = 0;
  await check(await token()); await check(await token());
  assert.strictEqual(certCalls, 1, 'Zertifikate nur einmal laden');

  // Die Konfiguration im Repo: Access-Daten und genau eine freigegebene Adresse, kein Testmodus online
  const cfg = require('fs').readFileSync(path.join(__dirname, '../worker/wrangler.jsonc'), 'utf8');
  const top = cfg.slice(0, cfg.indexOf('"env"'));
  assert.ok(!/DEV_BYPASS_ACCESS/.test(top), 'Testmodus darf nicht in der Live-Konfiguration stehen');
  assert.match(top, /"ACCESS_AUD": "[0-9a-f]{64}"/);
  assert.match(top, /"ALLOWED_EMAILS": "[^",]+@[^",]+"/);
  assert.match(top, /"preview_urls": false/);
  const teilen = require('fs').readFileSync(path.join(__dirname, '../worker/wrangler.teilen.jsonc'), 'utf8');
  assert.match(require('fs').readFileSync(path.join(__dirname, '../worker/src/share.js'), 'utf8'), /public: true/, 'Teilen-Worker muss im öffentlichen Modus laufen');
  assert.ok(!/send_email|MAIL/.test(teilen.replace(/\/\/.*$/gm, '')), 'Teilen-Worker braucht keinen Mailversand');
  console.log('access ok');
})().catch((e) => { console.error(e); process.exit(1); });
