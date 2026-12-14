#!/usr/bin/env node
/*
 * Einrichtung des Saisonplaners im eigenen Cloudflare-Konto: npm run setup (Ordner worker/ oder Hauptordner).
 * Schritte: Anmeldung (wrangler login) → Access-Werte (automatisch per API-Token oder von Hand) →
 * D1-Datenbank → wrangler.jsonc / wrangler.teilen.jsonc schreiben → Migrationen → Tests + Deploy beider Worker.
 * Anleitung: INSTALL.md. Das Skript speichert keine Tokens und schickt nichts außer an Cloudflare.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { renderConfigs, normTeamDomain, normSubdomain, hosts, RX, TEMPLATE_MAIN, TEMPLATE_SHARE } from './config.mjs';

const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CFG_MAIN = path.join(WORKER, 'wrangler.jsonc');
const CFG_SHARE = path.join(WORKER, 'wrangler.teilen.jsonc');
const API = 'https://api.cloudflare.com/client/v4';
const DB_NAME = 'saisonplaner';

const say = (s = '') => console.log(s);
const step = (n, s) => say(`\n\x1b[1m${n}. ${s}\x1b[0m`);
const fail = (s) => { console.error(`\n\x1b[31m✗ ${s}\x1b[0m`); process.exit(1); };

// ---------- Eingaben ----------
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
let muted = false;
rl._writeToOutput = (s) => { if (!muted) rl.output.write(s); else if (s.includes('\n')) rl.output.write('\n'); };
const ask = (q, def = '') => new Promise((res) => rl.question(`${q}${def ? ` [${def}]` : ''}: `, (a) => res(a.trim() || def)));
const askSecret = (q) => new Promise((res) => { rl.output.write(`${q}: `); muted = true; rl.question('', (a) => { muted = false; res(a.trim()); }); });
const yes = async (q, def = true) => /^(j|ja|y|yes)$/i.test(await ask(`${q} (j/n)`, def ? 'j' : 'n'));
async function askValid(q, rx, def, norm = (x) => x) {
  for (;;) { const v = norm(await ask(q, def)); if (rx.test(v)) return v; say('  Das passt nicht. Bitte noch einmal.'); }
}

// ---------- wrangler ----------
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const env = { ...process.env };
function wrangler(args, { capture = false, allowFail = false } = {}) {
  const r = spawnSync(NPX, ['wrangler', ...args], { cwd: WORKER, env, encoding: 'utf8', stdio: capture ? ['inherit', 'pipe', 'pipe'] : 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0 && !allowFail) fail(`wrangler ${args.join(' ')} ist fehlgeschlagen.${capture ? '\n' + (r.stderr || r.stdout || '').trim() : ''}`);
  return r;
}
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };

// ---------- Cloudflare-API (nur für Access, mit eigenem Token) ----------
async function cf(token, method, p, body) {
  const res = await fetch(API + p, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.success === false) {
    const msg = (j.errors || []).map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
    const err = new Error(msg); err.status = res.status; throw err;
  }
  return j.result;
}

async function accessViaApi(token, account, host, email) {
  let org;
  try { org = await cf(token, 'GET', `/accounts/${account}/access/organizations`); } catch (e) {
    fail(`Zero Trust ist noch nicht aktiv oder dem Token fehlt „Access: Organizations, Identity Providers, and Groups – Read“ (${e.message}).\n  Siehe INSTALL.md, Schritt 2.`);
  }
  const teamDomain = normTeamDomain(org && org.auth_domain);
  if (!RX.team.test(teamDomain)) fail('Team-Domain von Zero Trust nicht gefunden. Siehe INSTALL.md, Schritt 2.');
  say(`  Team-Domain: ${teamDomain}`);

  const apps = await cf(token, 'GET', `/accounts/${account}/access/apps`);
  const existing = (apps || []).find((a) => a.domain === host || (a.self_hosted_domains || []).includes(host));
  if (existing) {
    say(`  Es gibt schon eine Access-Anwendung für ${host} („${existing.name}“). Ich verwende sie.`);
    say('  Prüfe in Zero Trust, dass ihre Richtlinie nur deine E-Mail-Adresse zulässt.');
    return { teamDomain, aud: existing.aud };
  }
  const policy = await cf(token, 'POST', `/accounts/${account}/access/policies`, {
    name: 'Saisonplaner – nur ich', decision: 'allow', include: [{ email: { email } }], session_duration: '24h',
  });
  const app = await cf(token, 'POST', `/accounts/${account}/access/apps`, {
    name: 'Saisonplaner', type: 'self_hosted', domain: host, session_duration: '24h',
    app_launcher_visible: false, policies: [{ id: policy.id, precedence: 1 }],
  });
  say(`  Access-Anwendung „Saisonplaner“ für ${host} angelegt, Richtlinie: nur ${email}.`);
  return { teamDomain, aud: app.aud };
}

async function checkTeamDomain(teamDomain) {
  try {
    const r = await fetch(`${teamDomain}/cdn-cgi/access/certs`);
    const j = await r.json();
    return r.ok && Array.isArray(j.keys) && j.keys.length > 0;
  } catch { return false; }
}

// =====================================================================
async function main() {
  say('\x1b[1mSaisonplaner einrichten\x1b[0m – Schritt-für-Schritt-Anleitung: INSTALL.md');

  if (fs.existsSync(CFG_MAIN) || fs.existsSync(CFG_SHARE)) {
    fail('Es gibt schon eine Konfiguration (worker/wrangler.jsonc bzw. wrangler.teilen.jsonc). Ich überschreibe sie nicht.\n'
      + '  Aktualisieren: cd worker && npm run deploy\n  Ganz neu einrichten: beide Dateien vorher selbst löschen oder umbenennen.');
  }
  for (const t of [TEMPLATE_MAIN, TEMPLATE_SHARE]) if (!fs.existsSync(path.join(WORKER, t))) fail(`Vorlage ${t} fehlt.`);

  // 1. Anmeldung
  step(1, 'Bei Cloudflare anmelden');
  let who = json(wrangler(['whoami', '--json'], { capture: true, allowFail: true }).stdout);
  if (!who || !who.loggedIn) {
    say('  Gleich öffnet sich der Browser. Dort bei Cloudflare anmelden und „Allow“ klicken.');
    wrangler(['login']);
    who = json(wrangler(['whoami', '--json'], { capture: true }).stdout);
    if (!who || !who.loggedIn) fail('Anmeldung hat nicht geklappt.');
  }
  const accounts = who.accounts || [];
  if (!accounts.length) fail('Kein Cloudflare-Konto gefunden.');
  let account = accounts[0];
  if (accounts.length > 1) {
    accounts.forEach((a, i) => say(`  ${i + 1}) ${a.name}`));
    const n = Number(await ask('  Welches Konto?', '1'));
    account = accounts[n - 1] || fail('Ungültige Auswahl.');
  }
  env.CLOUDFLARE_ACCOUNT_ID = account.id;
  say(`  Konto: ${account.name}`);

  // 2. Wer darf hinein
  step(2, 'Wer darf den Planer öffnen?');
  say('  Genau eine E-Mail-Adresse. Nur mit ihr kommt man hinein (Anmeldung per Einmal-Code).');
  const email = (await askValid('  E-Mail-Adresse', RX.email, who.email || '')).toLowerCase();

  // 3. Access
  step(3, 'Zugangsschutz (Cloudflare Access)');
  say('  Ohne Access bleibt der Planer komplett gesperrt. Das ist Absicht.');
  say('  Automatisch: mit einem API-Token, das du selbst anlegst (INSTALL.md, Schritt 3a).');
  say('  Von Hand: im Cloudflare-Dashboard klicken und zwei Werte hier einfügen (INSTALL.md, Schritt 3b).');
  const auto = await yes('  Automatisch einrichten?', true);
  let subdomain = '', teamDomain = '', aud = '';
  if (auto) {
    const token = process.env.CF_ACCESS_TOKEN || await askSecret('  API-Token einfügen (wird nicht angezeigt und nicht gespeichert)');
    if (!token) fail('Kein Token eingegeben.');
    try { subdomain = (await cf(token, 'GET', `/accounts/${account.id}/workers/subdomain`)).subdomain || ''; } catch { /* Token ohne Workers-Leserecht: fragen */ }
    if (!subdomain) subdomain = await askValid('  Deine workers.dev-Subdomain (Dashboard → Workers & Pages, rechts „Subdomain“)', RX.subdomain, '', normSubdomain);
    else say(`  workers.dev-Subdomain: ${subdomain}`);
    ({ teamDomain, aud } = await accessViaApi(token, account.id, hosts(subdomain).main, email));
  } else {
    subdomain = await askValid('  Deine workers.dev-Subdomain (Dashboard → Workers & Pages, rechts „Subdomain“)', RX.subdomain, '', normSubdomain);
    say(`\n  Lege jetzt in Zero Trust eine Access-Anwendung an (INSTALL.md, Schritt 3b):`);
    say(`    Domain:     ${hosts(subdomain).main}`);
    say(`    Richtlinie: Allow, Include → Emails → ${email}`);
    say('  Danach hier die beiden Werte einfügen.');
    teamDomain = await askValid('  Team-Domain (z. B. meinteam.cloudflareaccess.com)', RX.team, '', normTeamDomain);
    aud = await askValid('  Application Audience (AUD) Tag (64 Zeichen)', RX.aud, '', (x) => x.toLowerCase());
  }
  if (!(await checkTeamDomain(teamDomain))) fail(`Unter ${teamDomain} antwortet kein Cloudflare Access. Team-Domain prüfen.`);
  if (!RX.aud.test(aud || '')) fail('Access hat keinen gültigen AUD-Wert geliefert.');

  // 4. Sicherung per Mail (optional)
  step(4, 'Wöchentliche verschlüsselte Sicherung per Mail (optional)');
  say('  Braucht eine eigene Domain bei Cloudflare mit aktivem Email Routing und bestätigter Zieladresse.');
  let backup = null;
  if (await yes('  Einrichten?', false)) {
    backup = {
      from: await askValid('  Absender (Adresse auf deiner Domain, z. B. planer@deinedomain.de)', RX.email, ''),
      to: await askValid('  Empfänger (in Email Routing bestätigte Adresse)', RX.email, email),
    };
  }

  // 5. Datenbank
  step(5, 'Datenbank (D1) anlegen');
  const list = () => json(wrangler(['d1', 'list', '--json'], { capture: true }).stdout) || [];
  let db = list().find((d) => d.name === DB_NAME);
  if (db) say(`  Datenbank „${DB_NAME}“ gibt es schon, ich verwende sie.`);
  else {
    const eu = await yes('  Daten nur in der EU speichern?', true);
    const r = wrangler(['d1', 'create', DB_NAME, ...(eu ? ['--jurisdiction', 'eu'] : [])], { capture: true, allowFail: true });
    if (r.status !== 0) { if (eu) { say('  EU-Speicherort nicht möglich, lege sie ohne an.'); wrangler(['d1', 'create', DB_NAME], { capture: true }); } else fail((r.stderr || r.stdout || '').trim()); }
    db = list().find((d) => d.name === DB_NAME) || fail('Datenbank wurde nicht gefunden.');
    say(`  Datenbank „${DB_NAME}“ angelegt.`);
  }

  // 6. Konfiguration schreiben
  step(6, 'Konfiguration schreiben');
  const cfg = renderConfigs(fs.readFileSync(path.join(WORKER, TEMPLATE_MAIN), 'utf8'), fs.readFileSync(path.join(WORKER, TEMPLATE_SHARE), 'utf8'),
    { email, teamDomain, aud, d1Id: db.uuid, subdomain, backup });
  fs.writeFileSync(CFG_MAIN, cfg.main, { mode: 0o600 });
  fs.writeFileSync(CFG_SHARE, cfg.share, { mode: 0o600 });
  say('  worker/wrangler.jsonc und worker/wrangler.teilen.jsonc geschrieben (nur lokal, nicht veröffentlichen).');

  // 7. Tabellen + Deploy
  step(7, 'Tabellen anlegen');
  wrangler(['d1', 'migrations', 'apply', DB_NAME, '--remote']);
  step(8, 'Tests und Veröffentlichen (beide Worker)');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const d = spawnSync(npm, ['run', 'deploy'], { cwd: WORKER, env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (d.status !== 0) fail('Tests oder Deploy fehlgeschlagen. Fehler oben beheben, dann: cd worker && npm run deploy');

  say(`\n\x1b[32m✓ Fertig.\x1b[0m`);
  say(`  Planer:  https://${cfg.hosts.main}  (Anmeldung mit ${email}, Code kommt per Mail)`);
  say(`  Teilen:  https://${cfg.hosts.share}  (nur geteilte Checklisten und Kalender-Abo)`);
  say('  Optional: Google Kalender verbinden, siehe INSTALL.md, Schritt 5.');
  say('  Updates später: cd worker && npm run deploy');
  rl.close();
}

main().catch((e) => fail(e.message || String(e)));
