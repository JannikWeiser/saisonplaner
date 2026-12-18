#!/usr/bin/env node
/*
 * Clon des Saisonplaners für eingeladene Personen (eigener Worker + eigene D1 im selben Cloudflare-Konto).
 * Jede Person sieht nur ihre eigenen Daten (MULTI_USER, getrennte Bereiche je E-Mail). Updates kommen nur per Befehl.
 *
 *   npm run clone:einrichten              einmalig: Datenbank, Konfiguration, Zugang, erstes Veröffentlichen
 *   npm run clone:einladen -- a@b.de      Person freischalten (Worker-Liste + Access-Richtlinie) und veröffentlichen
 *   npm run clone:entfernen -- a@b.de [--daten-loeschen]
 *   npm run clone:liste                   Eingeladene und Anzahl ihrer Termine
 *   npm run clone:deploy                  aktuellen Code in den Clon übernehmen (Tests laufen vorher)
 *
 * Access-Richtlinie automatisch: Umgebungsvariable CF_ACCESS_TOKEN (Token mit „Access: Apps and Policies – Edit“).
 * Ohne Token zeigt das Skript, was im Dashboard einzutragen ist.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { renderCloneConfig, checkCloneConfig, parseTemplate, parseEmails, normTeamDomain, RX, RX_DOMAIN, TEMPLATE_CLONE } from './config.mjs';

const W = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CFG = path.join(W, 'wrangler.clone.jsonc');
const CFG_REL = 'wrangler.clone.jsonc';
const API = 'https://api.cloudflare.com/client/v4';
const say = (s = '') => console.log(s);
const fail = (s) => { console.error('\n✗ ' + s + '\n'); process.exit(1); };
const win = process.platform === 'win32';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q, def = '') => new Promise((res) => rl.question(`${q}${def ? ` [${def}]` : ''}: `, (a) => res(a.trim() || def)));

function wrangler(args, { capture = false } = {}) {
  const bin = path.join(W, 'node_modules', '.bin', win ? 'wrangler.cmd' : 'wrangler');
  return spawnSync(bin, args, { cwd: W, encoding: 'utf8', stdio: capture ? ['inherit', 'pipe', 'pipe'] : 'inherit', shell: win });
}
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };

/** Gleiche Berechnung wie worker/src/store.mjs (tenantOf). */
const tenantOf = (email) => 't_' + crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex').slice(0, 32);

function readCfg() {
  if (!fs.existsSync(CFG)) fail('Noch kein Clon eingerichtet. Zuerst: npm run clone:einrichten');
  const text = fs.readFileSync(CFG, 'utf8');
  return { text, c: parseTemplate(text) };
}
function writeEmails(emails) {
  const { c } = readCfg();
  c.vars.ALLOWED_EMAILS = emails.join(',');
  const head = fs.readFileSync(CFG, 'utf8').split('\n').filter((l) => /^\s*\/\//.test(l)).join('\n');
  fs.writeFileSync(CFG, (head ? head + '\n' : '') + JSON.stringify(c, null, 2) + '\n', { mode: 0o600 });
}

function account() {
  const who = json(wrangler(['whoami', '--json'], { capture: true }).stdout);
  if (!who || !who.loggedIn) fail('wrangler ist nicht angemeldet: npx wrangler login');
  if ((who.accounts || []).length !== 1) fail('Mehrere Cloudflare-Konten: CLOUDFLARE_ACCOUNT_ID setzen.');
  return who.accounts[0];
}

// ---------- Access-Richtlinie (optional per Token) ----------
async function cf(token, method, p, body) {
  const res = await fetch(API + p, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.success === false) throw new Error((j.errors || []).map((e) => e.message).join('; ') || `HTTP ${res.status}`);
  return j.result;
}
async function syncAccess(domain, emails) {
  const token = process.env.CF_ACCESS_TOKEN;
  const manual = () => {
    say('\n  Access-Richtlinie bitte im Dashboard angleichen:');
    say(`  Zero Trust → Access → Applications → Anwendung für ${domain} → Policy → Include → Emails:`);
    emails.forEach((e) => say('    ' + e));
    say('  (Automatisch: Umgebungsvariable CF_ACCESS_TOKEN setzen, Token mit „Access: Apps and Policies – Edit“.)');
  };
  if (!token) return manual();
  try {
    const acc = account().id;
    const apps = await cf(token, 'GET', `/accounts/${acc}/access/apps`);
    const app = (apps || []).find((a) => a.domain === domain || (a.self_hosted_domains || []).includes(domain));
    if (!app) { say(`  Keine Access-Anwendung für ${domain} gefunden.`); return manual(); }
    const include = emails.map((email) => ({ email: { email } }));
    const pol = (app.policies || [])[0];
    if (!pol) {
      const np = await cf(token, 'POST', `/accounts/${acc}/access/policies`, { name: 'Saisonplaner-Clon – Eingeladene', decision: 'allow', include, session_duration: '24h' });
      await cf(token, 'PUT', `/accounts/${acc}/access/apps/${app.id}`, { ...app, policies: [{ id: np.id, precedence: 1 }] });
    } else {
      const body = { name: pol.name, decision: 'allow', include, exclude: pol.exclude || [], require: pol.require || [], session_duration: pol.session_duration || '24h' };
      try { await cf(token, 'PUT', `/accounts/${acc}/access/policies/${pol.id}`, body); }
      catch { await cf(token, 'PUT', `/accounts/${acc}/access/apps/${app.id}/policies/${pol.id}`, body); }
    }
    say(`  ✓ Access-Richtlinie für ${domain}: ${emails.length} Adresse(n)`);
  } catch (e) { say('  Access per API nicht möglich: ' + e.message); manual(); }
}

// ---------- Veröffentlichen ----------
function deploy() {
  const { text, c } = readCfg();
  const errs = checkCloneConfig(text);
  if (errs.length) fail('Clon-Konfiguration nicht in Ordnung:\n' + errs.map((e) => '  • ' + e).join('\n'));
  account();
  if (spawnSync(process.execPath, [path.join(W, '..', 'tests', 'run.js')], { stdio: 'inherit' }).status !== 0) fail('Tests fehlgeschlagen – Clon nicht aktualisiert.');
  if (wrangler(['d1', 'migrations', 'apply', c.d1_databases[0].database_name, '--remote', '-c', CFG_REL]).status !== 0) fail('Tabellen konnten nicht aktualisiert werden.');
  if (wrangler(['deploy', '-c', CFG_REL]).status !== 0) fail('Veröffentlichen fehlgeschlagen.');
  say(`\n✓ Clon aktualisiert: https://${c.routes[0].pattern}`);
}

// ---------- Befehle ----------
async function einrichten() {
  if (fs.existsSync(CFG)) fail('wrangler.clone.jsonc gibt es schon. Aktualisieren: npm run clone:deploy');
  const acc = account();
  say(`Cloudflare-Konto: ${acc.name}`);
  const main = fs.existsSync(path.join(W, 'wrangler.jsonc')) ? parseTemplate(fs.readFileSync(path.join(W, 'wrangler.jsonc'), 'utf8')) : null;
  const mainHost = main && main.routes && main.routes[0] && main.routes[0].pattern;
  const suggest = mainHost && mainHost.includes('.') ? 'team.' + mainHost.split('.').slice(1).join('.') : '';
  const domain = (await ask('Adresse des Clons (Domain muss bei Cloudflare liegen)', suggest)).toLowerCase();
  if (!RX_DOMAIN.test(domain) || domain === mainHost) fail('Adresse ungültig oder gleich der deines Planers.');
  const name = await ask('Worker-Name', 'saisonplaner-team');
  const dbName = await ask('Datenbank-Name', 'saisonplaner-team');
  const operator = await ask('Dein Name (steht im Datenschutz-Hinweis für die Eingeladenen)', '');
  const emails = parseEmails(await ask('Erste eingeladene E-Mail-Adresse(n), kommagetrennt'));
  if (!emails.length || emails.some((e) => !RX.email.test(e))) fail('Mindestens eine gültige E-Mail-Adresse.');
  const teamDomain = normTeamDomain(await ask('Zero-Trust-Team-Domain', main ? main.vars.ACCESS_TEAM_DOMAIN : ''));

  // Datenbank
  const list = () => json(wrangler(['d1', 'list', '--json'], { capture: true }).stdout) || [];
  let db = list().find((d) => d.name === dbName);
  if (!db) {
    if (wrangler(['d1', 'create', dbName, '--jurisdiction', 'eu'], { capture: true }).status !== 0 && wrangler(['d1', 'create', dbName], { capture: true }).status !== 0) fail('Datenbank konnte nicht angelegt werden.');
    db = list().find((d) => d.name === dbName) || fail('Datenbank nicht gefunden.');
    say(`✓ Datenbank ${dbName} angelegt`);
  } else say(`Datenbank ${dbName} gibt es schon, ich verwende sie.`);

  say(`\nJetzt in Zero Trust eine Access-Anwendung anlegen (INSTALL.md, Schritt 3b):`);
  say(`  Domain: ${domain}   Richtlinie: Allow, Include → Emails:`);
  emails.forEach((e) => say('    ' + e));
  const aud = (await ask('Application Audience (AUD) Tag der neuen Anwendung')).toLowerCase();
  const text = renderCloneConfig(fs.readFileSync(path.join(W, TEMPLATE_CLONE), 'utf8'), { name, dbName, d1Id: db.uuid, domain, teamDomain, aud, emails, operator });
  fs.writeFileSync(CFG, text, { mode: 0o600 });
  say('✓ wrangler.clone.jsonc geschrieben (nur lokal)');
  deploy();
}

async function einladen(email) {
  email = String(email || '').trim().toLowerCase();
  if (!RX.email.test(email)) fail('Aufruf: npm run clone:einladen -- name@beispiel.de');
  const { c } = readCfg();
  const emails = parseEmails(c.vars.ALLOWED_EMAILS);
  if (emails.includes(email)) say(`${email} ist schon eingeladen.`);
  else { emails.push(email); writeEmails(emails); say(`✓ ${email} eingetragen`); }
  await syncAccess(c.routes[0].pattern, emails);
  deploy();
  say(`\nEinladung: ${email} öffnet https://${c.routes[0].pattern} und meldet sich mit dem Einmal-Code an, den Cloudflare per Mail schickt.`);
}

async function entfernen(email, loeschen) {
  email = String(email || '').trim().toLowerCase();
  const { c } = readCfg();
  let emails = parseEmails(c.vars.ALLOWED_EMAILS);
  if (!emails.includes(email)) fail(`${email} ist nicht eingeladen.`);
  emails = emails.filter((e) => e !== email);
  if (!emails.length) fail('Mindestens eine Person muss eingeladen bleiben (sonst Clon löschen).');
  writeEmails(emails);
  await syncAccess(c.routes[0].pattern, emails);
  deploy();
  say(`✓ ${email} hat keinen Zugang mehr.`);
  // Aus der Personenliste für Termin-Einladungen nehmen (Briefkasten; fehlt die Tabelle noch, gibt es nichts zu tun)
  {
    const t = tenantOf(email); // nur Hex-Zeichen, sicher im SQL
    const sql = `DELETE FROM post_members WHERE acct = 'c:${t}';` + (loeschen ? ` DELETE FROM post_invites WHERE from_acct = 'c:${t}' OR to_acct = 'c:${t}';` : '');
    if (wrangler(['d1', 'execute', c.d1_databases[0].database_name, '--remote', '-c', CFG_REL, '--command', sql], { capture: true }).status === 0) say('✓ Aus der Personenliste für Einladungen entfernt.');
  }
  if (loeschen) {
    const t = tenantOf(email); // nur Hex-Zeichen, sicher im SQL
    const sql = `DELETE FROM items WHERE kind IN ('${t}|event','${t}|blocker'); DELETE FROM kv WHERE k LIKE '${t}|%';`;
    if (wrangler(['d1', 'execute', c.d1_databases[0].database_name, '--remote', '-c', CFG_REL, '--command', sql]).status !== 0) fail('Daten konnten nicht gelöscht werden.');
    say(`✓ Daten von ${email} gelöscht.`);
  } else say('  Ihre Daten bleiben gespeichert (endgültig löschen: --daten-loeschen).');
}

function liste() {
  const { c } = readCfg();
  const emails = parseEmails(c.vars.ALLOWED_EMAILS);
  const r = wrangler(['d1', 'execute', c.d1_databases[0].database_name, '--remote', '-c', CFG_REL, '--json', '--command', "SELECT kind, COUNT(*) AS n FROM items GROUP BY kind"], { capture: true });
  const counts = {};
  for (const row of (json(r.stdout) || [{}])[0]?.results || []) counts[row.kind] = row.n;
  say(`Clon: https://${c.routes[0].pattern}`);
  for (const e of emails) say(`  ${e}  –  ${counts[tenantOf(e) + '|event'] || 0} Events`);
  const known = new Set(emails.map((e) => tenantOf(e) + '|event'));
  const orphan = Object.keys(counts).filter((k) => k.endsWith('|event') && !known.has(k));
  if (orphan.length) say(`  (${orphan.length} Bereich(e) ehemaliger Personen mit gespeicherten Daten)`);
}

const [cmd, arg, flag] = process.argv.slice(2);
try {
  if (cmd === 'einrichten') await einrichten();
  else if (cmd === 'einladen') await einladen(arg);
  else if (cmd === 'entfernen') await entfernen(arg, flag === '--daten-loeschen' || arg === '--daten-loeschen');
  else if (cmd === 'liste') liste();
  else if (cmd === 'deploy') deploy();
  else say('Befehle: einrichten | einladen <mail> | entfernen <mail> [--daten-loeschen] | liste | deploy');
} finally { rl.close(); }
