/*
 * Erzeugt wrangler.jsonc und wrangler.teilen.jsonc aus den Vorlagen (wrangler*.template.jsonc).
 * Reine Funktionen ohne Netz und ohne Dateizugriff auf die echte Konfiguration, damit tests/setup.test.js
 * genau diesen Code prüfen kann. Werte werden geprüft und als JSON eingesetzt (kein Text-Ersetzen).
 */
export const TEMPLATE_MAIN = 'wrangler.template.jsonc';
export const TEMPLATE_SHARE = 'wrangler.teilen.template.jsonc';
export const MAIN_NAME = 'saisonplaner';
export const SHARE_NAME = 'saisonplaner-teilen';

export const RX = {
  email: /^[^\s@,;"'<>]+@[^\s@,;"'<>]+\.[^\s@,;"'<>]+$/,
  aud: /^[0-9a-f]{64}$/,
  team: /^https:\/\/[a-z0-9][a-z0-9-]*\.cloudflareaccess\.com$/,
  d1: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  subdomain: /^[a-z0-9][a-z0-9-]*$/,
};

/** "team", "team.cloudflareaccess.com" oder "https://team.cloudflareaccess.com/" → "https://team.cloudflareaccess.com" */
export function normTeamDomain(s) {
  let t = String(s || '').trim().toLowerCase().replace(/\/+$/, '').replace(/^https?:\/\//, '');
  if (t && !t.includes('.')) t += '.cloudflareaccess.com';
  return t ? 'https://' + t : '';
}

/** "name", "name.workers.dev" oder eine Worker-Adresse → "name" */
export function normSubdomain(s) {
  const t = String(s || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const m = t.match(/^(?:[a-z0-9-]+\.)?([a-z0-9-]+)\.workers\.dev$/);
  return m ? m[1] : t;
}

export const hosts = (subdomain) => ({
  main: `${MAIN_NAME}.${subdomain}.workers.dev`,
  share: `${SHARE_NAME}.${subdomain}.workers.dev`,
});

/** Nur ganze Kommentarzeilen (// …) sind in den Vorlagen erlaubt. */
export function parseTemplate(text) {
  return JSON.parse(text.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'));
}

function check(v) {
  const err = [];
  if (!RX.email.test(v.email || '')) err.push('E-Mail-Adresse ungültig (genau eine Adresse)');
  if (!RX.aud.test(v.aud || '')) err.push('Access-AUD muss 64 Zeichen 0-9/a-f lang sein');
  if (!RX.team.test(v.teamDomain || '')) err.push('Team-Domain muss https://<team>.cloudflareaccess.com sein');
  if (!RX.d1.test(v.d1Id || '')) err.push('D1-Datenbank-ID ungültig');
  if (!RX.subdomain.test(v.subdomain || '')) err.push('workers.dev-Subdomain ungültig');
  if (v.backup) {
    if (!RX.email.test(v.backup.from || '')) err.push('Absender der Sicherung ungültig');
    if (!RX.email.test(v.backup.to || '')) err.push('Empfänger der Sicherung ungültig');
  }
  if (err.length) throw new Error(err.join('; '));
}

const header = (tpl) => `// Erzeugt von "npm run setup" aus ${tpl}. Enthält deine persönlichen Werte: nicht veröffentlichen (steht in .gitignore).\n`;

/**
 * values: { email, teamDomain, aud, d1Id, subdomain, backup?: { from, to } }
 * → { main, share } als Text (JSON mit Kopfkommentar)
 */
export function renderConfigs(mainTemplate, shareTemplate, values) {
  const v = { ...values, teamDomain: normTeamDomain(values.teamDomain), email: String(values.email || '').trim().toLowerCase(), subdomain: normSubdomain(values.subdomain) };
  check(v);
  const h = hosts(v.subdomain);

  const main = parseTemplate(mainTemplate);
  main.d1_databases[0].database_id = v.d1Id;
  Object.assign(main.vars, { ACCESS_TEAM_DOMAIN: v.teamDomain, ACCESS_AUD: v.aud, ALLOWED_EMAILS: v.email, SHARE_ORIGIN: 'https://' + h.share });
  let out = main;
  if (v.backup) {
    main.vars.BACKUP_FROM = v.backup.from;
    main.vars.BACKUP_TO = v.backup.to;
    // send_email vor "env" einsortieren, damit die Live-Werte zusammenstehen
    out = {};
    for (const [k, val] of Object.entries(main)) {
      if (k === 'env') out.send_email = [{ name: 'MAIL', destination_address: v.backup.to }];
      out[k] = val;
    }
  }
  const share = parseTemplate(shareTemplate);
  share.d1_databases[0].database_id = v.d1Id;

  const mainText = header(TEMPLATE_MAIN) + JSON.stringify(out, null, 2) + '\n';
  const shareText = header(TEMPLATE_SHARE) + JSON.stringify(share, null, 2) + '\n';
  for (const t of [mainText, shareText]) if (/__[A-Z0-9_]+__/.test(t)) throw new Error('Platzhalter in der Vorlage nicht ausgefüllt');
  return { main: mainText, share: shareText, hosts: h };
}

/**
 * Prüft eine Konfiguration, bevor sie veröffentlicht wird (Deploy-Button, scripts/button-deploy.mjs).
 * Gleiche Regeln wie tests/access.test.js: Access-Werte vollständig, genau eine E-Mail, kein Testmodus, keine Vorschau-Adressen.
 * → Liste der Fehler (leer = in Ordnung)
 */
export function checkLiveConfig(text) {
  let c;
  try { c = parseTemplate(text); } catch (e) { return ['wrangler.jsonc ist kein gültiges JSON: ' + e.message]; }
  const v = c.vars || {}, err = [];
  if (!RX.team.test(String(v.ACCESS_TEAM_DOMAIN || '').replace(/\/$/, ''))) err.push('ACCESS_TEAM_DOMAIN fehlt oder ist keine https://<team>.cloudflareaccess.com-Adresse');
  if (!RX.aud.test(String(v.ACCESS_AUD || ''))) err.push('ACCESS_AUD fehlt (64 Zeichen 0-9/a-f aus der Access-Anwendung)');
  if (!RX.email.test(String(v.ALLOWED_EMAILS || '').trim())) err.push('ALLOWED_EMAILS fehlt (genau eine E-Mail-Adresse)');
  if (v.SHARE_ORIGIN && !/^https:\/\/[a-z0-9.-]+$/.test(v.SHARE_ORIGIN)) err.push('SHARE_ORIGIN muss leer sein oder eine https-Adresse ohne Pfad');
  if ('DEV_BYPASS_ACCESS' in v) err.push('DEV_BYPASS_ACCESS darf online nicht gesetzt sein');
  if (c.preview_urls !== false) err.push('"preview_urls": false fehlt');
  return err;
}

/** Teilen-Worker-Konfiguration für eine bekannte Datenbank-ID (ohne Kopfkommentar-Pflichtfelder der Hauptkonfiguration). */
export function renderShareConfig(shareTemplate, d1Id) {
  if (!RX.d1.test(d1Id || '')) throw new Error('D1-Datenbank-ID ungültig');
  const share = parseTemplate(shareTemplate);
  share.d1_databases[0].database_id = d1Id;
  return header(TEMPLATE_SHARE) + JSON.stringify(share, null, 2) + '\n';
}

// =====================================================================
// Clon mit mehreren Personen (wrangler.clone.jsonc)
// =====================================================================
export const TEMPLATE_CLONE = 'wrangler.clone.template.jsonc';
export const RX_DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
export const RX_NAME = /^[a-z0-9][a-z0-9-]{2,40}$/;

export const parseEmails = (s) => String(s || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

/**
 * values: { name, dbName, d1Id, domain, teamDomain, aud, emails: [], operator }
 * Der Clon darf nie dieselben Namen wie der eigene Planer haben (sonst würde er ihn überschreiben).
 */
export function renderCloneConfig(template, values) {
  const v = { ...values, teamDomain: normTeamDomain(values.teamDomain), emails: [...new Set((values.emails || []).map((e) => String(e).trim().toLowerCase()))] };
  const err = [];
  if (!RX_NAME.test(v.name || '') || [MAIN_NAME, SHARE_NAME].includes(v.name)) err.push('Worker-Name ungültig oder gleich dem eigenen Planer');
  if (!RX_NAME.test(v.dbName || '') || v.dbName === 'saisonplaner') err.push('Datenbank-Name ungültig oder gleich der eigenen Datenbank');
  if (!RX.d1.test(v.d1Id || '')) err.push('D1-Datenbank-ID ungültig');
  if (!RX_DOMAIN.test(v.domain || '')) err.push('Adresse (Domain) ungültig');
  if (!RX.team.test(v.teamDomain || '')) err.push('Team-Domain ungültig');
  if (!RX.aud.test(v.aud || '')) err.push('Access-AUD ungültig');
  if (!v.emails.length || v.emails.some((e) => !RX.email.test(e))) err.push('Mindestens eine gültige E-Mail-Adresse');
  if (String(v.operator || '').length > 100 || /["<>\\]/.test(v.operator || '')) err.push('Betreiber-Name zu lang oder mit Sonderzeichen');
  if (err.length) throw new Error(err.join('; '));
  const c = parseTemplate(template);
  c.name = v.name;
  c.routes[0].pattern = v.domain;
  Object.assign(c.d1_databases[0], { database_name: v.dbName, database_id: v.d1Id });
  Object.assign(c.vars, { ACCESS_TEAM_DOMAIN: v.teamDomain, ACCESS_AUD: v.aud, ALLOWED_EMAILS: v.emails.join(','), OPERATOR_NAME: String(v.operator || '') });
  const text = `// Erzeugt von "npm run clone:einrichten" aus ${TEMPLATE_CLONE}. Persönliche Werte: nicht veröffentlichen (steht in .gitignore).\n` + JSON.stringify(c, null, 2) + '\n';
  if (/__[A-Z0-9_]+__/.test(text)) throw new Error('Platzhalter nicht ausgefüllt');
  return text;
}

/** Prüft die Clon-Konfiguration vor jedem Veröffentlichen → Liste der Fehler (leer = in Ordnung). */
export function checkCloneConfig(text) {
  let c;
  try { c = parseTemplate(text); } catch (e) { return ['wrangler.clone.jsonc ist kein gültiges JSON: ' + e.message]; }
  const v = c.vars || {}, err = [];
  if (v.MULTI_USER !== '1') err.push('MULTI_USER muss "1" sein (sonst sähen alle dieselben Daten)');
  if ([MAIN_NAME, SHARE_NAME].includes(c.name)) err.push('Worker-Name darf nicht der eigene Planer sein');
  if ((c.d1_databases || []).some((d) => d.database_name === 'saisonplaner')) err.push('Datenbank darf nicht die eigene sein');
  if (!RX.team.test(String(v.ACCESS_TEAM_DOMAIN || ''))) err.push('ACCESS_TEAM_DOMAIN fehlt');
  if (!RX.aud.test(String(v.ACCESS_AUD || ''))) err.push('ACCESS_AUD fehlt');
  const emails = parseEmails(v.ALLOWED_EMAILS);
  if (!emails.length || emails.some((e) => !RX.email.test(e))) err.push('ALLOWED_EMAILS: mindestens eine gültige Adresse');
  if ('DEV_BYPASS_ACCESS' in v) err.push('Testmodus darf nicht gesetzt sein');
  if (v.SHARE_ORIGIN || c.send_email || c.triggers) err.push('Clon ohne Teilen-Seite, Mailversand und Cron');
  if (c.preview_urls !== false) err.push('"preview_urls": false fehlt');
  if (c.assets?.run_worker_first !== true) err.push('run_worker_first muss true sein (Zugangsprüfung vor jeder Datei)');
  if (c.observability?.enabled !== false) err.push('"observability": { "enabled": false } fehlt (keine gespeicherten Protokolle mit Daten der Eingeladenen)');
  return err;
}
