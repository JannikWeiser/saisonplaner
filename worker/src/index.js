/*
 * Saisonplaner – Cloud-Version (Cloudflare Worker + D1).
 * Zugriff nur über Cloudflare Access: Jede Anfrage muss ein gültiges Access-Token tragen,
 * sonst antwortet der Worker mit 403 (auch wenn Access versehentlich abgeschaltet würde).
 * Links für eingeladene Personen laufen über einen eigenen Worker (src/share.js), nicht über diesen.
 */
import core from '../../core.js';
import { EmailMessage } from 'cloudflare:email';
import { verifyAccess } from './access.mjs';
import { d1Store, tenantOf } from './store.mjs';
import { postBox, acctOf } from './post.mjs';
import { zeitplanLinks, zeitplanPlan, zeitplanRounds } from './zeitplanstore.mjs';

// Speicher: D1 (store.mjs; im Clon mit getrennten Bereichen je Person)
const multi = (env) => env.MULTI_USER === '1';

// Kostenloser Tarif: höchstens 50 externe Aufrufe pro Anfrage – Rest erledigt der Cron
const MAX_GOOGLE_OPS = 35;
const log = (...a) => console.log(...a);

async function autoSync(store, reason) {
  const db = await store.load();
  if (!db.settings.googleAutoSync) return;
  await core.runGoogleSync(store, reason, MAX_GOOGLE_OPS, log);
}

// =====================================================================
// Wöchentliche Sicherung per Mail (Cloudflare Email Routing, kostenlos)
// Nur verschlüsselt; ohne gesetztes Backup-Passwort wird nichts verschickt.
// =====================================================================
const BACKUP_EVERY = 7 * 24 * 3600000;
const mimeWord = (s) => '=?UTF-8?B?' + btoa(String.fromCharCode(...new TextEncoder().encode(s))) + '?=';
const wrap76 = (s) => s.replace(/.{1,76}/g, '$&\r\n');
const utf8b64 = (s) => { let o = ''; for (const b of new TextEncoder().encode(s)) o += String.fromCharCode(b); return btoa(o); };

async function sendBackup(env, store) {
  const k = await store.getKv('backupKey');
  if (!k || !k.key) return { error: 'Kein Backup-Passwort gesetzt' };
  if (!env.MAIL || !env.BACKUP_FROM || !env.BACKUP_TO) return { error: 'Mailversand nicht eingerichtet' };
  const db = await core.withGuestTodos(store, await store.load());
  const day = new Date().toISOString().slice(0, 10);
  try {
    const att = await core.encryptBackup(db, k);
    const boundary = 'sp' + crypto.randomUUID().replace(/-/g, '');
    const text = `Wöchentliche Sicherung vom ${day.split('-').reverse().join('.')}: ${db.events.length} Events, ${db.blockers.length} Blocker.\r\n\r\n`
      + 'Der Anhang ist mit deinem Backup-Passwort verschlüsselt.\r\n'
      + 'Wiederherstellen: Saisonplaner → Einstellungen → Daten → „Sicherung einspielen …“, Datei wählen, Passwort eingeben.\r\n';
    const raw = [
      `From: Saisonplaner <${env.BACKUP_FROM}>`, `To: <${env.BACKUP_TO}>`,
      `Subject: ${mimeWord('Saisonplaner-Sicherung ' + day.split('-').reverse().join('.'))}`,
      `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomUUID()}@${env.BACKUP_FROM.split('@')[1]}>`,
      'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${boundary}"`, '',
      `--${boundary}`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', wrap76(utf8b64(text)),
      `--${boundary}`, `Content-Type: application/json; name="saisonplaner-backup-${day}.verschluesselt.json"`,
      `Content-Disposition: attachment; filename="saisonplaner-backup-${day}.verschluesselt.json"`, 'Content-Transfer-Encoding: base64', '', wrap76(utf8b64(att)),
      `--${boundary}--`, '',
    ].join('\r\n');
    await env.MAIL.send(new EmailMessage(env.BACKUP_FROM, env.BACKUP_TO, raw));
    await store.putKv('backupLast', { at: new Date().toISOString(), events: db.events.length, error: '' });
    log(`Backup per Mail gesendet (${db.events.length} Events)`);
    return {};
  } catch (e) {
    const last = (await store.getKv('backupLast')) || {};
    await store.putKv('backupLast', { ...last, error: e.message, errorAt: new Date().toISOString() });
    log('Backup fehlgeschlagen: ' + e.message);
    return { error: e.message };
  }
}

function forbidden(msg) {
  const html = `<!DOCTYPE html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kein Zugang</title>
<body style="font-family:-apple-system,system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;color:#121521">
<div style="max-width:420px;text-align:center"><h1 style="font-size:20px">Saisonplaner</h1><p>${msg.replace(/[<>&]/g, '')}</p></div></body></html>`;
  return new Response(html, { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' } });
}

export default {
  async fetch(request, env, ctx) {
    const auth = await verifyAccess(request, env);
    if (auth.error) return forbidden(auth.error);
    if (multi(env)) {
      // Clon mit mehreren Personen: jede sieht nur ihren eigenen Bereich. Ohne Google, ohne Mail, ohne Teilen-Seite.
      const store = d1Store(env.DB, await tenantOf(auth.email));
      return core.handle(request, {
        store, mode: 'cloud', user: auth.email, shareOrigin: '', noGoogle: true, multiUser: true,
        // Termin-Einladungen: Briefkasten-Tabellen in derselben Datenbank (nur post_*)
        post: postBox(env.DB, acctOf('c', store.tenant)),
        operator: env.OPERATOR_NAME || '',
        staticFile: async (p) => {
          const res = await env.ASSETS.fetch(new Request(new URL(p, request.url)));
          return res.ok ? res : null;
        },
        template: async () => (await env.ASSETS.fetch(new Request(new URL('/print.html', request.url)))).text(),
      });
    }
    // Zeitplanrechner (nur eigener Planer, nur lesen, nur mit ZEITPLAN_ORIGIN): welche Zeitpläne zu welchen Events gehören
    if (env.ZEITPLAN_ORIGIN && request.method === 'GET' && new URL(request.url).pathname === '/api/zeitplan-links') {
      return new Response(JSON.stringify({ origin: env.ZEITPLAN_ORIGIN, items: await zeitplanLinks(env.DB) }), {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      });
    }
    // … und den fertig gerechneten Ablauf eines verknüpften Zeitplans (Vorschau im Event, „In Ablauf übernehmen“)
    const zpm = env.ZEITPLAN_ORIGIN && request.method === 'GET' ? /^\/api\/zeitplan-plan\/([a-z0-9]{4,24})$/.exec(new URL(request.url).pathname) : null;
    // … und die Runden mit ihren Eingaben (Showcaller-Generator)
    const zrm = env.ZEITPLAN_ORIGIN && request.method === 'GET' ? /^\/api\/zeitplan-rounds\/([a-z0-9]{4,24})$/.exec(new URL(request.url).pathname) : null;
    if (zrm) {
      const rr = await zeitplanRounds(env.DB, zrm[1]);
      return new Response(JSON.stringify(rr || { error: 'Zeitplan nicht gefunden' }), {
        status: rr ? 200 : 404,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      });
    }
    if (zpm) {
      const plan = await zeitplanPlan(env.DB, zpm[1]);
      return new Response(JSON.stringify(plan || { error: 'Zeitplan nicht gefunden' }), {
        status: plan ? 200 : 404,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      });
    }
    const store = d1Store(env.DB);
    return core.handle(request, {
      store, mode: 'cloud', user: auth.email, shareOrigin: env.SHARE_ORIGIN || '',
      // Termin-Einladungen: nur wenn der Briefkasten (Tabellen post_* in der Clon-Datenbank) als POST eingebunden ist.
      // postBox fasst ausschließlich die post_*-Tabellen an – nie die Termine der Clon-Personen.
      post: env.POST && auth.email ? postBox(env.POST, acctOf('p', await tenantOf(auth.email))) : null,
      afterChange: (reason) => ctx.waitUntil(autoSync(d1Store(env.DB), reason || 'Änderung')),
      syncNow: () => core.runGoogleSync(store, 'manuell', MAX_GOOGLE_OPS, log),
      sendBackup: env.MAIL ? () => sendBackup(env, store) : null,
      staticFile: async (p) => {
        const res = await env.ASSETS.fetch(new Request(new URL(p, request.url)));
        return res.ok ? res : null;
      },
      template: async () => (await env.ASSETS.fetch(new Request(new URL('/print.html', request.url)))).text(),
    });
  },

  // Regelmäßig: unterbrochene oder fällige Google-Abgleiche nachholen
  async scheduled(event, env, ctx) {
    if (multi(env)) return; // Clon: kein Google-Abgleich, keine Mail-Sicherung
    const store = d1Store(env.DB);
    // Wöchentliche Sicherung (frühestens 7 Tage nach der letzten; nach Fehler erst am nächsten Tag erneut)
    const [bk, last] = [await store.getKv('backupKey'), (await store.getKv('backupLast')) || {}];
    const lastTry = Math.max(Date.parse(last.at || 0) || 0, (Date.parse(last.errorAt || 0) || 0) - BACKUP_EVERY + 24 * 3600000);
    if (bk && bk.key && env.MAIL && Date.now() - lastTry > BACKUP_EVERY) ctx.waitUntil(sendBackup(env, store));
    const cfg = await store.getGoogle();
    if (!cfg.refreshToken) return;
    const age = cfg.lastSync ? Date.now() - Date.parse(cfg.lastSync) : Infinity;
    // Mit Google Aufgaben stündlich, damit Abhaken in Google zeitnah im Planer ankommt
    const tasks = cfg.taskListId && (await store.load()).settings.googleTasks;
    const due = cfg.pending || age > (tasks ? 3600000 : 6 * 3600000);
    if (due) ctx.waitUntil(core.runGoogleSync(store, 'Cron', MAX_GOOGLE_OPS, log));
  },
};
