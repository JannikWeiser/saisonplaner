/*
 * Cloudflare Access: Token jeder Anfrage selbst prüfen (Signatur, Anwendung, Aussteller, Ablauf, E-Mail-Freigabe).
 * Eigene Datei, damit die Tests (tests/access.test.js) genau diesen Code prüfen.
 */
// =====================================================================
// Cloudflare Access: Token prüfen
// =====================================================================
export const _cache = { reset() { certCache = { at: 0, keys: [] }; } };
let certCache = { at: 0, keys: [] };

const b64urlDecode = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const parseJson = (bytes) => JSON.parse(new TextDecoder().decode(bytes));

async function accessKeys(team, force) {
  if (!force && Date.now() - certCache.at < 3600000 && certCache.keys.length) return certCache.keys;
  const res = await fetch(`${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error('Access-Zertifikate nicht abrufbar');
  certCache = { at: Date.now(), keys: (await res.json()).keys || [] };
  return certCache.keys;
}

export async function verifyAccess(request, env) {
  // Testmodus nur für "wrangler dev --env local" – und zusätzlich nur, wenn die Anfrage wirklich an localhost geht
  if (env.DEV_BYPASS_ACCESS === '1') {
    const host = new URL(request.url).hostname;
    if (host === 'localhost' || host === '127.0.0.1') return { email: 'lokal@test' };
    return { error: 'Testmodus ist online nicht erlaubt.' };
  }
  const team = (env.ACCESS_TEAM_DOMAIN || '').replace(/\/$/, '');
  const aud = env.ACCESS_AUD || '';
  if (!team || !aud) return { error: 'Der Zugang ist noch nicht eingerichtet (Cloudflare Access fehlt). Alles ist gesperrt.' };
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) return { error: 'Kein Zugang. Bitte über Cloudflare Access anmelden.' };
  try {
    const [h, p, s] = token.split('.');
    const header = parseJson(b64urlDecode(h)), payload = parseJson(b64urlDecode(p));
    let jwk = (await accessKeys(team)).find((k) => k.kid === header.kid);
    if (!jwk) jwk = (await accessKeys(team, true)).find((k) => k.kid === header.kid);
    if (!jwk || header.alg !== 'RS256') throw new Error('Schlüssel unbekannt');
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlDecode(s), new TextEncoder().encode(`${h}.${p}`));
    if (!ok) throw new Error('Signatur ungültig');
    const now = Math.floor(Date.now() / 1000);
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(aud)) throw new Error('Falsche Anwendung');
    if (payload.iss !== team) throw new Error('Falscher Aussteller');
    if (!payload.exp || payload.exp < now - 30 || (payload.nbf && payload.nbf > now + 30)) throw new Error('Token abgelaufen');
    const email = String(payload.email || '').toLowerCase();
    const allowed = (env.ALLOWED_EMAILS || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
    if (!allowed.length || !allowed.includes(email)) throw new Error('E-Mail nicht freigegeben'); // ohne Liste: niemand
    return { email };
  } catch (e) {
    return { error: 'Kein Zugang: ' + e.message };
  }
}

