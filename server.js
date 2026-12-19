'use strict';
/*
 * Saisonplaner – lokale Version.
 * Läuft nur auf 127.0.0.1 (nicht im Netzwerk erreichbar), keine npm-Abhängigkeiten.
 * Daten: data/planer.json · Google-Zugang: data/google.json · Backups: data/backups/
 * Die eigentliche Logik steckt in core.js (gemeinsam mit der Cloud-Version in worker/).
 */
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const core = require('./core.js');

const PORT = Number(process.env.PLANER_PORT) || 4827;
const HOST = '127.0.0.1';
const ROOT = __dirname;
const PUB = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'planer.json');
const GOOGLE_FILE = path.join(DATA_DIR, 'google.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const DEFAULT_EXPORT_DIR = path.join(ROOT, 'exports');
const AUTOSTOP = !process.argv.includes('--no-autostop');
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
].find((p) => fs.existsSync(p));

const log = (...a) => console.log(new Date().toISOString().slice(0, 19), ...a);

// =====================================================================
// Speicher: JSON-Datei
// =====================================================================
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });

let db;
function writeData() {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, ...db }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, DATA_FILE);
}
function loadData() {
  db = core.normalizeDb(fs.existsSync(DATA_FILE) ? JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) : null);
  writeData();
}
function backup() {
  if (!fs.existsSync(DATA_FILE)) return;
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  fs.copyFileSync(DATA_FILE, path.join(BACKUP_DIR, `planer-${stamp}.json`));
  const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('planer-')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - 40))) fs.unlinkSync(path.join(BACKUP_DIR, f));
}
const kvMem = new Map();
const upsert = (list, item) => { const i = list.findIndex((x) => x.id === item.id); if (i >= 0) list[i] = item; else list.push(item); };

const store = {
  async load() { return db; },
  async putEvent(ev) { upsert(db.events, ev); writeData(); },
  async delEvent(id) { db.events = db.events.filter((e) => e.id !== id); writeData(); },
  async putBlocker(b) { upsert(db.blockers, b); writeData(); },
  async delBlocker(id) { db.blockers = db.blockers.filter((b) => b.id !== id); writeData(); },
  async putSettings(s) { db.settings = s; writeData(); },
  async replaceAll(next) { backup(); db = next; writeData(); },
  async getGoogle() { try { return JSON.parse(fs.readFileSync(GOOGLE_FILE, 'utf8')); } catch { return {}; } },
  async putGoogle(cfg) { fs.writeFileSync(GOOGLE_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 }); fs.chmodSync(GOOGLE_FILE, 0o600); },
  // kleine Zähler (Fehlversuche beim Teilen) – nur im Speicher
  async getKv(k) { return kvMem.get(k) || null; },
  async putKv(k, v) { kvMem.set(k, v); },
};

// =====================================================================
// Google-Sync: beim Start, kurz nach Änderungen, beim Beenden
// =====================================================================
let syncTimer = null, dirty = false;
function scheduleSync(delay = 4000) {
  dirty = true;
  if (!db.settings.googleAutoSync) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => { syncTimer = null; dirty = false; await core.runGoogleSync(store, 'Änderung', Infinity, log); }, delay);
}

// =====================================================================
// PDF über Headless-Chrome, Exportordner
// =====================================================================
function makePdf(year, prices, kind) {
  return new Promise((resolve, reject) => {
    if (!CHROME) return reject(new Error('Kein Chrome gefunden'));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'saisonplaner-'));
    const out = path.join(tmp, 'plan.pdf');
    execFile(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
      '--no-pdf-header-footer', `--user-data-dir=${path.join(tmp, 'profile')}`, '--virtual-time-budget=4000',
      `--print-to-pdf=${out}`, `${BASE_URL}/print?year=${year}&prices=${prices ? 1 : 0}${kind === 'steuer' ? '&kind=steuer' : ''}`], { timeout: 60000 }, (err) => {
      try {
        if (!fs.existsSync(out)) throw err || new Error('PDF wurde nicht erzeugt');
        resolve(fs.readFileSync(out));
      } catch (e) { reject(e); } finally { fs.rm(tmp, { recursive: true, force: true }, () => {}); }
    });
  });
}
function exportDir() {
  const d = db.settings.exportDir ? db.settings.exportDir.replace(/^~(?=\/|$)/, os.homedir()) : DEFAULT_EXPORT_DIR;
  return path.isAbsolute(d) ? d : DEFAULT_EXPORT_DIR;
}
async function saveExport(name, content) {
  try {
    const dir = exportDir();
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, name), content);
  } catch (e) { log('Export speichern fehlgeschlagen:', e.message); }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
async function staticFile(p) {
  let rel;
  try { rel = decodeURIComponent(p); } catch { return null; }
  const f = path.normalize(path.join(PUB, rel));
  if (!f.startsWith(PUB + path.sep) || !MIME[path.extname(f)]) return null;
  try { return new Response(await fsp.readFile(f), { headers: { 'Content-Type': MIME[path.extname(f)] } }); } catch { return null; }
}

// =====================================================================
// HTTP (Node -> Web-Request -> core.handle -> Node)
// =====================================================================
let lastPing = Date.now(), byeAt = 0;
const ctx = {
  store, mode: 'local', user: '',
  afterChange: (reason) => scheduleSync(reason === 'verbunden' ? 100 : 4000),
  syncNow: () => core.runGoogleSync(store, 'manuell', Infinity, log),
  staticFile,
  template: () => fsp.readFile(path.join(PUB, 'print.html'), 'utf8'),
  pdf: CHROME ? async (y, p, k) => makePdf(y, p, k) : null,
  saveExport,
  get exportDir() { return exportDir(); },
  onPing: () => { lastPing = Date.now(); byeAt = 0; },
  onBye: () => { byeAt = Date.now(); },
};

const server = http.createServer(async (req, res) => {
  // Schutz gegen DNS-Rebinding: nur Aufrufe an 127.0.0.1/localhost
  const host = req.headers.host || '';
  if (!ALLOWED_HOSTS.has(host)) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('Host nicht erlaubt'); }
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 3e6) { res.writeHead(413); return res.end(); } chunks.push(c); }
  const body = chunks.length && req.method !== 'GET' && req.method !== 'HEAD' ? Buffer.concat(chunks) : undefined;
  const request = new Request(`http://${host}${req.url}`, { method: req.method, headers: req.headers, body });
  const response = await core.handle(request, ctx);
  const headers = {};
  response.headers.forEach((v, k) => (headers[k] = v));
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
});

// =====================================================================
// Start / automatisches Beenden, wenn kein Browserfenster mehr offen ist
// =====================================================================
let shuttingDown = false;
async function shutdown(why) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('Beende:', why);
  if (dirty || syncTimer) { clearTimeout(syncTimer); await core.runGoogleSync(store, 'beim Beenden', Infinity, log); }
  server.close();
  process.exit(0);
}

loadData();
backup();
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { log(`Port ${PORT} ist belegt – läuft der Saisonplaner schon? ${BASE_URL}`); process.exit(2); }
  throw e;
});
server.listen(PORT, HOST, async () => {
  log(`Saisonplaner läuft: ${BASE_URL}`);
  const g = await store.getGoogle();
  if (g.refreshToken) { g.syncingSince = 0; await store.putGoogle(g); core.runGoogleSync(store, 'Start', Infinity, log); }
});

if (AUTOSTOP) {
  setInterval(() => {
    const now = Date.now();
    if (byeAt && now - byeAt > 15000 && lastPing < byeAt) shutdown('Browserfenster geschlossen');
    else if (now - lastPing > 4 * 60000) shutdown('kein Browserfenster mehr offen');
  }, 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
