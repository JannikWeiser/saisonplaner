/*
 * Zeitplanrechner (zeitplan.comptools.cloud): liefert die Dateien aus zeitplan/public aus.
 * Gerechnet wird immer im Browser. Gesperrt wie der Planer: jede Anfrage braucht ein gültiges
 * Cloudflare-Access-Token einer freigegebenen E-Mail. Fehlen die Access-Werte (ACCESS_AUD), ist alles gesperrt.
 *
 * Speichern im Saisonplaner (optional, /api/…): nur mit Datenbank-Bindung DB und nur für PLANER_EMAILS.
 * Alle anderen bekommen { planer: false } und speichern nur in ihrem Browser. Ohne DB antwortet /api mit 404
 * (der Rechner läuft dann einfach lokal). Die Daten liegen in der eigenen Tabelle `zeitplaene` (zeitplanstore.mjs).
 */
import { verifyAccess } from './access.mjs';
import { zeitplanStore, ZpError, MAX_BYTES } from './zeitplanstore.mjs';

export const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export function secure(res, html) {
  const r = new Response(res.body, res);
  const h = r.headers;
  h.set('Content-Security-Policy', CSP);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('Strict-Transport-Security', 'max-age=31536000');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cache-Control', html ? 'no-store' : 'private, max-age=300');
  return r;
}

function page(status, title, msg) {
  const esc = (s) => String(s).replace(/[<>&"]/g, '');
  const html = `<!DOCTYPE html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<body><h1>Zeitplanrechner</h1><p>${esc(msg)}</p></body></html>`;
  return secure(new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } }), true);
}

const json = (status, obj) => secure(new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } }), true);
const isPlaner = (env, email) => (env.PLANER_EMAILS || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean).includes(String(email || '').toLowerCase());

async function api(request, env, auth, url) {
  if (!env.DB) return json(404, { error: 'Kein Speicher eingerichtet.' });
  const method = request.method;
  const path = url.pathname.slice(4); // ohne /api
  if (method !== 'GET') {
    // Schutz gegen fremde Seiten (zusätzlich zu Access): eigener Header, gleiche Herkunft, JSON
    if (request.headers.get('X-Zeitplan') !== '1') return json(403, { error: 'Anfrage abgelehnt.' });
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return json(403, { error: 'Anfrage abgelehnt.' });
  }
  if (path === '/me' && method === 'GET') return json(200, { planer: isPlaner(env, auth.email) });
  if (!isPlaner(env, auth.email)) return json(403, { error: 'Nur für den eigenen Saisonplaner.' });
  const store = zeitplanStore(env.DB);
  try {
    if (path === '/zeitplaene' && method === 'GET') return json(200, { items: await store.list() });
    if (path === '/events' && method === 'GET') return json(200, { events: await store.events() });
    const m = path.match(/^\/zeitplaene\/([^/]+)$/);
    if (m) {
      const id = m[1];
      if (method === 'GET') return json(200, await store.get(id));
      if (method === 'DELETE') { await store.del(id); return json(200, { ok: true }); }
      if (method === 'PUT') {
        if (!/application\/json/.test(request.headers.get('Content-Type') || '')) return json(415, { error: 'Nur JSON.' });
        if (Number(request.headers.get('Content-Length') || 0) > MAX_BYTES * 2) return json(413, { error: 'Zeitplan zu groß (höchstens 200 KB).' });
        const text = await request.text();
        if (text.length > MAX_BYTES * 2) return json(413, { error: 'Zeitplan zu groß (höchstens 200 KB).' });
        let body;
        try { body = JSON.parse(text); } catch { return json(400, { error: 'Ungültiges JSON.' }); }
        return json(200, await store.put(id, body));
      }
    }
    return json(404, { error: 'Unbekannte Anfrage.' });
  } catch (e) {
    if (e instanceof ZpError) return json(e.status, { error: e.message });
    console.log('Zeitplan-API: ' + e.message);
    return json(500, { error: 'Speichern im Saisonplaner fehlgeschlagen.' });
  }
}

export default {
  async fetch(request, env) {
    const auth = await verifyAccess(request, env);
    const url = new URL(request.url);
    const isApi = url.pathname === '/api' || url.pathname.startsWith('/api/');
    if (auth.error) return isApi ? json(403, { error: auth.error }) : page(403, 'Kein Zugang', auth.error);
    if (isApi) return api(request, env, auth, url);
    if (request.method !== 'GET' && request.method !== 'HEAD') return page(405, 'Nicht erlaubt', 'Nur Lesen ist erlaubt.');
    // nur Dateien aus zeitplan/public; / → index.html
    if (url.pathname === '/' || url.pathname === '/index.html') url.pathname = '/index.html';
    const res = await env.ASSETS.fetch(new Request(url, { method: request.method }));
    if (res.status === 404) return page(404, 'Nicht gefunden', 'Diese Seite gibt es nicht.');
    return secure(res, (res.headers.get('Content-Type') || '').includes('text/html'));
  },
};
