/*
 * Speicher des Zeitplanrechners (zeitplan.comptools.cloud) – nur für den eigenen Planer, nicht für den Clon.
 *
 * Liegt in der Datenbank des Planers (spart eine D1-Datenbank), aber nur in der eigenen Tabelle `zeitplaene`.
 * Dieses Modul schreibt nie in items oder kv. Lesend nutzt es aus items nur Name und Datum der Events (Auswahl „Veranstaltung“).
 * Entfernen: Tabelle löschen (DROP TABLE zeitplaene) – der Planer läuft ohne sie unverändert weiter.
 */
import ZP from '../../zeitplan/public/calc.js';

export const ID_RX = /^[a-z0-9]{4,24}$/;
export const EVENT_RX = /^[A-Za-z0-9_-]{1,64}$/;
const ISO_RX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export const MAX_ROWS = 200, MAX_BYTES = 200000;

const INIT = [
  'CREATE TABLE IF NOT EXISTS zeitplaene (id TEXT PRIMARY KEY, name TEXT NOT NULL, event_id TEXT, updated TEXT NOT NULL, data TEXT NOT NULL)',
];
const ready = new WeakSet();
const changes = (r) => Number((r && (r.meta ? r.meta.changes : r.changes)) || 0);

export class ZpError extends Error {
  constructor(msg, status) { super(msg); this.status = status; }
}

/** Neuer Stand: jetzt, aber immer später als der vorige (damit jede Änderung erkennbar ist). */
function nextStamp(prev) {
  let t = Date.now();
  const p = ISO_RX.test(prev || '') ? Date.parse(prev) : 0;
  if (t <= p) t = p + 1;
  return new Date(t).toISOString();
}

export function zeitplanStore(DB) {
  if (!DB) throw new Error('Keine Datenbank');
  const q = (sql, ...a) => DB.prepare(sql).bind(...a);
  const init = async () => { if (!ready.has(DB)) { await DB.batch(INIT.map((s) => DB.prepare(s))); ready.add(DB); } };

  return {
    async list() {
      await init();
      const r = await DB.prepare('SELECT id, name, event_id, updated FROM zeitplaene ORDER BY updated DESC LIMIT ' + MAX_ROWS).all();
      return (r.results || []).map((x) => ({ id: x.id, name: x.name, eventId: x.event_id || '', updated: x.updated }));
    },
    async get(id) {
      if (!ID_RX.test(id || '')) throw new ZpError('Ungültige ID', 400);
      await init();
      const x = await q('SELECT id, name, event_id, updated, data FROM zeitplaene WHERE id = ?', id).first();
      if (!x) throw new ZpError('Zeitplan nicht gefunden', 404);
      return { id: x.id, name: x.name, eventId: x.event_id || '', updated: x.updated, zeitplan: JSON.parse(x.data) };
    },
    /**
     * Speichern. base = Stand, auf dem die Änderung beruht. Liegt auf dem Server inzwischen ein anderer Stand → 409.
     * force: trotzdem überschreiben. Der Zeitplan wird mit den Regeln des Rechners bereinigt (Unbekanntes fällt weg).
     */
    async put(id, body) {
      if (!ID_RX.test(id || '')) throw new ZpError('Ungültige ID', 400);
      if (!body || typeof body !== 'object') throw new ZpError('Ungültige Anfrage', 400);
      let z;
      try { z = ZP.sanitize(body.zeitplan); } catch (e) { throw new ZpError(e.message, 400); }
      z.id = id;
      delete z.eventId;
      const data = JSON.stringify(z);
      if (data.length > MAX_BYTES) throw new ZpError('Zeitplan zu groß (höchstens 200 KB).', 413);
      await init();
      let eventId = EVENT_RX.test(body.eventId || '') ? body.eventId : null;
      // nur Events des eigenen Planers (gelöschtes Event → Verknüpfung fällt weg, Zeitplan bleibt)
      if (eventId && !(await q("SELECT 1 AS x FROM items WHERE kind = 'event' AND id = ?", eventId).first())) eventId = null;
      const cur = await q('SELECT updated FROM zeitplaene WHERE id = ?', id).first();
      if (!cur) {
        const n = await DB.prepare('SELECT COUNT(*) AS n FROM zeitplaene').first();
        if (Number(n && n.n) >= MAX_ROWS) throw new ZpError(`Höchstens ${MAX_ROWS} Zeitpläne. Bitte alte löschen.`, 409);
      }
      const base = typeof body.base === 'string' ? body.base : null;
      const force = body.force === true;
      if (cur && !force && base !== cur.updated) throw new ZpError('Inzwischen an anderer Stelle geändert.', 409);
      const updated = nextStamp(cur ? cur.updated : '');
      // atomar: nur speichern, wenn der Stand noch der gelesene ist (zwei gleichzeitige Speicherungen → eine bekommt 409)
      const r = await q(`INSERT INTO zeitplaene (id, name, event_id, updated, data) VALUES (?1, ?2, ?3, ?4, ?5)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, event_id = excluded.event_id, updated = excluded.updated, data = excluded.data
        WHERE zeitplaene.updated = ?6`, id, z.name, eventId, updated, data, cur ? cur.updated : '').run();
      if (!changes(r)) throw new ZpError('Inzwischen an anderer Stelle geändert.', 409);
      return { updated };
    },
    async del(id) {
      if (!ID_RX.test(id || '')) throw new ZpError('Ungültige ID', 400);
      await init();
      await q('DELETE FROM zeitplaene WHERE id = ?', id).run();
    },
    /** Events des Planers zur Auswahl: nur ID, Name und Datum, ab 60 Tagen zurück, höchstens 300. */
    async events() {
      const from = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
      const r = await q(`SELECT id, json_extract(data, '$.name') AS name, json_extract(data, '$.start') AS start, json_extract(data, '$.end') AS end
        FROM items WHERE kind = 'event' AND COALESCE(json_extract(data, '$.end'), json_extract(data, '$.start')) >= ? ORDER BY start LIMIT 300`, from).all();
      return (r.results || []).filter((x) => EVENT_RX.test(x.id || '')).map((x) => ({ id: x.id, name: String(x.name || '').slice(0, 200), start: x.start || '', end: x.end || x.start || '' }));
    },
  };
}

/** Für den Planer (nur lesen): welche Zeitpläne gehören zu welchen Events. Ohne Tabelle → leere Liste. */
/** Für den Planer (nur lesen): fertig gerechneter Ablauf eines mit einem Event verknüpften Zeitplans, sonst null. */
export async function zeitplanPlan(DB, id) {
  if (!ID_RX.test(id || '')) return null;
  try {
    const x = await DB.prepare('SELECT id, name, event_id, data FROM zeitplaene WHERE id = ?').bind(id).first();
    if (!x || !EVENT_RX.test(x.event_id || '')) return null;
    const pi = ZP.toPlanItems(ZP.sanitize(JSON.parse(x.data)));
    return { id: x.id, name: x.name, eventId: x.event_id, days: pi.days };
  } catch {
    return null;
  }
}

/** Runden eines verknüpften Zeitplans mit ihren Eingaben (für den Showcaller-Generator im Planer, nur lesen). */
export async function zeitplanRounds(DB, id) {
  if (!ID_RX.test(id || '')) return null;
  try {
    const x = await DB.prepare('SELECT id, name, event_id, data FROM zeitplaene WHERE id = ?').bind(id).first();
    if (!x || !EVENT_RX.test(x.event_id || '')) return null;
    const sch = ZP.sanitize(JSON.parse(x.data)), res = ZP.compute(sch), rounds = [];
    res.days.forEach((d, i) => d.rows.forEach((r) => {
      if (r.kind !== 'round') return;
      const b = r.block;
      rounds.push({ title: r.title, date: sch.days[i].date || '', start: ZP.hhmm(r.start), fmt: b.fmt, phase: b.phase, mode: b.mode,
        cats: (b.cats || []).map((c) => ({ name: c.name, n: c.n })), p: b.p, org: b.org });
    }));
    return { id: x.id, name: x.name, eventId: x.event_id, rounds };
  } catch {
    return null;
  }
}

export async function zeitplanLinks(DB) {
  try {
    const r = await DB.prepare('SELECT id, name, event_id, updated FROM zeitplaene WHERE event_id IS NOT NULL ORDER BY updated DESC LIMIT ' + MAX_ROWS).all();
    return (r.results || []).filter((x) => ID_RX.test(x.id) && EVENT_RX.test(x.event_id || '')).map((x) => ({ id: x.id, name: x.name, eventId: x.event_id, updated: x.updated }));
  } catch {
    return [];
  }
}
