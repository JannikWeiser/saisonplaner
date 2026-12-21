// Worker des Zeitplanrechners (worker/src/zeitplan.mjs, zeitplan.comptools.cloud):
// ohne Cloudflare-Access-Werte oder ohne Token ist alles gesperrt; sonst nur Lesen der statischen Dateien, mit Sicherheits-Headern.
const assert = require('assert');
const path = require('path');
const fs = require('fs');

(async () => {
  const w = (await import(path.join(__dirname, '../worker/src/zeitplan.mjs'))).default;
  const assets = { fetch: async (req) => {
    const p = new URL(req.url).pathname;
    if (p === '/index.html') return new Response('<!DOCTYPE html><title>ZP</title>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (p === '/app.js') return new Response('1', { headers: { 'Content-Type': 'text/javascript' } });
    return new Response('nope', { status: 404 });
  } };

  // gesperrt: keine Access-Werte, kein Token, Testmodus online
  let r = await w.fetch(new Request('https://zeitplan.comptools.cloud/'), { ASSETS: assets, ACCESS_TEAM_DOMAIN: 'https://team.cloudflareaccess.com', ACCESS_AUD: '', ALLOWED_EMAILS: 'a@example.org' });
  assert.strictEqual(r.status, 403);
  assert.ok((await r.text()).includes('gesperrt'));
  assert.ok(r.headers.get('Content-Security-Policy').includes("default-src 'self'"));
  r = await w.fetch(new Request('https://zeitplan.comptools.cloud/app.js'), { ASSETS: assets, ACCESS_TEAM_DOMAIN: 'https://team.cloudflareaccess.com', ACCESS_AUD: 'aud', ALLOWED_EMAILS: 'a@example.org' });
  assert.strictEqual(r.status, 403, 'ohne Token keine Dateien');
  r = await w.fetch(new Request('https://zeitplan.comptools.cloud/'), { ASSETS: assets, DEV_BYPASS_ACCESS: '1' });
  assert.strictEqual(r.status, 403, 'Testmodus nur auf localhost');

  // lokal (Testmodus): Dateien mit Headern, nur GET/HEAD, 404 für Unbekanntes
  const env = { ASSETS: assets, DEV_BYPASS_ACCESS: '1' };
  r = await w.fetch(new Request('http://localhost:8787/'), env);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(await r.text(), '<!DOCTYPE html><title>ZP</title>');
  for (const [k, v] of [['X-Frame-Options', 'DENY'], ['X-Content-Type-Options', 'nosniff'], ['Referrer-Policy', 'no-referrer'], ['Cache-Control', 'no-store']]) assert.strictEqual(r.headers.get(k), v, k);
  assert.ok(/frame-ancestors 'none'/.test(r.headers.get('Content-Security-Policy')) && !/unsafe/.test(r.headers.get('Content-Security-Policy')));
  r = await w.fetch(new Request('http://localhost:8787/app.js'), env);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.headers.get('Cache-Control'), 'private, max-age=300');
  r = await w.fetch(new Request('http://localhost:8787/app.js', { method: 'POST', body: 'x' }), env);
  assert.strictEqual(r.status, 405);
  r = await w.fetch(new Request('http://localhost:8787/../../worker/wrangler.jsonc'), env);
  assert.strictEqual(r.status, 404);

  // Konfiguration: Vorlage ohne echte Werte, Protokolle aus, nur die Dateien des Rechners
  const tpl = fs.readFileSync(path.join(__dirname, '../worker/wrangler.zeitplan.template.jsonc'), 'utf8');
  assert.ok(tpl.includes('"__ACCESS_AUD__"') && tpl.includes('"__ALLOWED_EMAILS__"') && !/@/.test(tpl.replace(/\/\/.*$/gm, '')));
  assert.ok(/"observability":\s*\{\s*"enabled":\s*false/.test(tpl));
  assert.ok(tpl.includes('"directory": "../zeitplan/public"'));
  assert.ok(fs.readFileSync(path.join(__dirname, '../.gitignore'), 'utf8').includes('worker/wrangler.zeitplan.jsonc'));
  console.log('zeitplanworker ok');
})().catch((e) => { console.error(e); process.exit(1); });
