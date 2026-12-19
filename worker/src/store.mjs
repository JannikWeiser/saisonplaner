/*
 * Speicher des Cloud-Planers in D1. Eigene Datei, damit tests/multiuser.test.js genau diesen Code
 * gegen eine echte SQLite-Datenbank prüfen kann.
 *
 * Mehrbenutzer (nur im Clon, MULTI_USER=1): Jede angemeldete Person bekommt einen eigenen Bereich.
 * Ihre Zeilen tragen ein Präfix aus dem Hash ihrer E-Mail-Adresse (in items.kind und kv.k).
 * Jede Abfrage filtert auf genau dieses Präfix – fremde Daten sind über diesen Speicher nicht erreichbar.
 * Ohne Bereich (tenant '') verhält sich alles wie bisher: Einzelnutzer, kein Präfix, kein Schemawechsel.
 */
import core from '../../core.js';

/** Bereich einer Person: 't_' + 32 Hex-Zeichen aus SHA-256 der kleingeschriebenen E-Mail. */
export async function tenantOf(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) throw new Error('Keine E-Mail für den Bereich');
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(e)));
  return 't_' + [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Event speichern, Häkchen (planDone) und Kommentare (planNotes) im Ablauf aber aus der Datenbank übernehmen: Sie ändern sich nur über planDonePatch/planNoteAdd/planNoteDel.
 * Ein gleichzeitig gespeichertes Formular (oder eine Gast-Checkliste) kann so kein Häkchen verlieren. Ein neues Event behält sein planDone.
 * Ein einziger SQL-Befehl, also atomar.
 */
export const eventPutKeepDone = (DB, kind, ev) => DB.prepare(`INSERT OR REPLACE INTO items (kind, id, data) VALUES (?1, ?2,
  json_set(?3, '$.planDone', json(COALESCE((SELECT json_extract(data, '$.planDone') FROM items WHERE kind = ?1 AND id = ?2), json_extract(?3, '$.planDone'), '{}')),
    '$.planNotes', json(COALESCE((SELECT json_extract(data, '$.planNotes') FROM items WHERE kind = ?1 AND id = ?2), json_extract(?3, '$.planNotes'), '{}'))))`)
  .bind(kind, ev.id, JSON.stringify(ev));
/** Ein Häkchen setzen (val) oder entfernen (null) – atomar, ohne das restliche Event anzufassen. */
export function planDonePatch(DB, kind, evId, itemId, val) {
  if (!/^[a-z0-9]{1,20}$/.test(itemId)) throw new Error('Ungültiger Punkt');
  const base = `json_set(data, '$.planDone', json(COALESCE(json_extract(data, '$.planDone'), '{}')))`;
  const path = `$.planDone."${itemId}"`;
  return val
    ? DB.prepare(`UPDATE items SET data = json_set(${base}, ?3, json(?4)) WHERE kind = ?1 AND id = ?2`).bind(kind, evId, path, JSON.stringify(val))
    : DB.prepare(`UPDATE items SET data = json_remove(${base}, ?3) WHERE kind = ?1 AND id = ?2`).bind(kind, evId, path);
}

/** Kommentar anhängen – atomar, nur solange der Punkt weniger als max Kommentare hat. Gibt die Anzahl geänderter Zeilen zurück (über .run()). */
export function planNoteAdd(DB, kind, evId, itemId, note, max) {
  if (!/^[a-z0-9]{1,20}$/.test(itemId)) throw new Error('Ungültiger Punkt');
  const path = `$.planNotes."${itemId}"`;
  const base = `json_set(json_set(data, '$.planNotes', json(COALESCE(json_extract(data, '$.planNotes'), '{}'))), ?3, json(COALESCE(json_extract(data, ?3), '[]')))`;
  return DB.prepare(`UPDATE items SET data = json_insert(${base}, ?4, json(?5)) WHERE kind = ?1 AND id = ?2 AND COALESCE(json_array_length(data, ?3), 0) < ?6`)
    .bind(kind, evId, path, path + '[#]', JSON.stringify(note), max);
}
/** Kommentar löschen – atomar; ohne passenden Kommentar bleibt alles unverändert. */
export function planNoteDel(DB, kind, evId, itemId, noteId) {
  if (!/^[a-z0-9]{1,20}$/.test(itemId) || !/^[a-z0-9]{1,20}$/.test(noteId)) throw new Error('Ungültiger Kommentar');
  const path = `$.planNotes."${itemId}"`;
  const sel = `(SELECT '${'$'}.planNotes."${itemId}"[' || key || ']' FROM json_each(items.data, ?3) WHERE json_extract(value, '$.id') = ?4 LIMIT 1)`;
  return DB.prepare(`UPDATE items SET data = json_remove(data, ${sel}) WHERE kind = ?1 AND id = ?2 AND EXISTS ${sel}`).bind(kind, evId, path, noteId);
}
const changes = (r) => Number((r && (r.meta ? r.meta.changes : r.changes)) || 0) > 0;

const TENANT_RX = /^t_[0-9a-f]{32}$/;

export function d1Store(DB, tenant = '') {
  if (tenant && !TENANT_RX.test(tenant)) throw new Error('Ungültiger Bereich');
  const pre = tenant ? tenant + '|' : '';
  const EV = pre + 'event', BL = pre + 'blocker';
  let cache = null;
  const kvGet = async (k) => { const r = await DB.prepare('SELECT v FROM kv WHERE k = ?').bind(pre + k).first(); return r ? JSON.parse(r.v) : null; };
  const kvPut = (k, v) => DB.prepare('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)').bind(pre + k, JSON.stringify(v));
  const itemPut = (kind, it) => DB.prepare('INSERT OR REPLACE INTO items (kind, id, data) VALUES (?, ?, ?)').bind(kind, it.id, JSON.stringify(it));
  return {
    tenant,
    async load() {
      if (cache) return cache;
      const [rows, settings] = await Promise.all([DB.prepare('SELECT kind, data FROM items WHERE kind IN (?, ?)').bind(EV, BL).all(), kvGet('settings')]);
      const events = [], blockers = [];
      for (const r of rows.results || []) (r.kind === EV ? events : blockers).push(JSON.parse(r.data));
      cache = { settings: core.normalizeSettings(settings), events, blockers };
      return cache;
    },
    async putEvent(ev) { cache = null; await eventPutKeepDone(DB, EV, ev).run(); },
    async patchPlanDone(evId, itemId, val) { cache = null; await planDonePatch(DB, EV, evId, itemId, val).run(); },
    async addPlanNote(evId, itemId, note, max) { cache = null; return changes(await planNoteAdd(DB, EV, evId, itemId, note, max).run()); },
    async delPlanNote(evId, itemId, noteId) { cache = null; return changes(await planNoteDel(DB, EV, evId, itemId, noteId).run()); },
    async delEvent(id) { cache = null; await DB.prepare('DELETE FROM items WHERE kind = ? AND id = ?').bind(EV, id).run(); },
    async putBlocker(b) { cache = null; await itemPut(BL, b).run(); },
    async delBlocker(id) { cache = null; await DB.prepare('DELETE FROM items WHERE kind = ? AND id = ?').bind(BL, id).run(); },
    async putSettings(s) { cache = null; await kvPut('settings', s).run(); },
    async replaceAll(db) {
      cache = null;
      await DB.batch([
        DB.prepare('DELETE FROM items WHERE kind IN (?, ?)').bind(EV, BL),
        kvPut('settings', db.settings),
        ...db.events.map((e) => itemPut(EV, e)),
        ...db.blockers.map((b) => itemPut(BL, b)),
      ]);
    },
    async getGoogle() { return (await kvGet('google')) || {}; },
    async putGoogle(cfg) { await kvPut('google', cfg).run(); },
    async getKv(k) { return kvGet('x:' + k); },
    async putKv(k, v) { await kvPut('x:' + k, v).run(); },
    // Fehlversuch atomar hochzählen (parallele Anfragen können sich nicht gegenseitig überschreiben)
    async incrKv(k) {
      const r = await DB.prepare(`INSERT INTO kv (k, v) VALUES (?1, '{"n":1,"until":0}')
        ON CONFLICT(k) DO UPDATE SET v = CASE WHEN json_valid(v) AND json_type(v) = 'object'
          THEN json_set(v, '$.n', COALESCE(json_extract(v, '$.n'), 0) + 1) ELSE '{"n":1,"until":0}' END
        RETURNING v`).bind(pre + 'x:' + k).first();
      return Number(JSON.parse(r.v).n) || 1;
    },
  };
}
