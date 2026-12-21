/*
 * Zeitplanrechner (zeitplan.comptools.cloud): liefert nur die statischen Dateien aus zeitplan/public aus.
 * Keine Datenbank, keine Daten auf dem Server – gerechnet und gespeichert wird im Browser.
 * Trotzdem gesperrt wie der Planer: jede Anfrage braucht ein gültiges Cloudflare-Access-Token einer freigegebenen E-Mail.
 * Fehlen die Access-Werte (ACCESS_AUD), ist alles gesperrt.
 */
import { verifyAccess } from './access.mjs';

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

export default {
  async fetch(request, env) {
    const auth = await verifyAccess(request, env);
    if (auth.error) return page(403, 'Kein Zugang', auth.error);
    if (request.method !== 'GET' && request.method !== 'HEAD') return page(405, 'Nicht erlaubt', 'Nur Lesen ist erlaubt.');
    const url = new URL(request.url);
    // nur Dateien aus zeitplan/public; / → index.html
    if (url.pathname === '/' || url.pathname === '/index.html') url.pathname = '/index.html';
    const res = await env.ASSETS.fetch(new Request(url, { method: request.method }));
    if (res.status === 404) return page(404, 'Nicht gefunden', 'Diese Seite gibt es nicht.');
    return secure(res, (res.headers.get('Content-Type') || '').includes('text/html'));
  },
};
