/*
 * Briefkasten für Termin-Einladungen zwischen Personen (eigener Planer und Clon).
 *
 * Liegt in der Clon-Datenbank, aber nur in den eigenen Tabellen post_members und post_invites.
 * Dieses Modul fasst nie items oder kv an: Über den Briefkasten ist kein Planer-Bereich lesbar.
 * Der eigene Planer schreibt hier nur hinein, was beim Einladen ausdrücklich freigegeben wurde
 * (gebaut von core.invitePayload, feste Liste erlaubter Felder – nie Preise, Notizen, Rechnung).
 *
 * Konto (acct) = 'p:' (eigener Planer) oder 'c:' (Clon) + Bereich aus dem Hash der Login-E-Mail.
 * Es kommt nur aus der Anmeldung und verlässt den Server nie. Andere Personen sehen nur eine
 * zufällige öffentliche Kennung (pid) und den selbst eingetragenen Namen.
 */
const ACCT_RX = /^[pc]:t_[0-9a-f]{32}$/;
const PID_RX = /^[a-v0-9]{16}$/;
const INV_RX = /^[a-v0-9]{20}$/;
const MAX_MEMBERS = 500, MAX_INBOX = 200, MAX_DATA = 60000, MAX_PER_EVENT = 50;
// Aufräumen (Datensparsamkeit): Einladungen zu Events, die seit 30 Tagen vorbei sind, und abgelehnte/verlassene nach 1 Jahr.
// Höchstens einmal am Tag je Worker-Instanz, damit normale Anfragen schnell bleiben.
const SWEEP_EVERY = 24 * 3600000;
let lastSweep = 0;

const INIT = [
  'CREATE TABLE IF NOT EXISTS post_members (acct TEXT PRIMARY KEY, pid TEXT NOT NULL UNIQUE, name TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS post_invites (id TEXT PRIMARY KEY, from_acct TEXT NOT NULL, from_event TEXT NOT NULL, from_name TEXT NOT NULL,
    to_acct TEXT NOT NULL, to_name TEXT NOT NULL, parts TEXT NOT NULL, data TEXT NOT NULL, v INTEGER NOT NULL, state TEXT NOT NULL, updated TEXT NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS post_inv_to ON post_invites (to_acct)',
  'CREATE INDEX IF NOT EXISTS post_inv_from ON post_invites (from_acct, from_event)',
];
const ready = new WeakSet();

const rid = (n) => { const a = '0123456789abcdefghijklmnopqrstuv'; let s = ''; for (const b of crypto.getRandomValues(new Uint8Array(n))) s += a[b % 32]; return s; };
const now = () => new Date().toISOString();
const parse = (s) => { try { return JSON.parse(s); } catch { return {}; } };

/** Konto aus Instanz ('p' | 'c') und Bereich (t_…). */
export function acctOf(kind, tenant) {
  const a = kind + ':' + tenant;
  if (!ACCT_RX.test(a)) throw new Error('Ungültiges Konto');
  return a;
}

export function postBox(DB, acct) {
  if (!DB || !ACCT_RX.test(acct)) throw new Error('Ungültiges Konto');
  const q = (sql, ...a) => DB.prepare(sql).bind(...a);
  const init = async () => { if (!ready.has(DB)) { await DB.batch(INIT.map((s) => DB.prepare(s))); ready.add(DB); } };
  const mine = async (id) => (INV_RX.test(id || '') ? q('SELECT * FROM post_invites WHERE id = ? AND from_acct = ?', id, acct).first() : null);
  const toMe = async (id) => (INV_RX.test(id || '') ? q('SELECT * FROM post_invites WHERE id = ? AND to_acct = ?', id, acct).first() : null);

  return {
    /** Eigener Eintrag in der Liste: mit Namen sichtbar, ohne Namen nicht. Schreibt nur bei Änderung. */
    async me(name) {
      await init();
      name = String(name || '').trim().slice(0, 120);
      const r = await q('SELECT pid, name FROM post_members WHERE acct = ?', acct).first();
      if (!name) { if (r) await q('DELETE FROM post_members WHERE acct = ?', acct).run(); return ''; }
      if (r && r.name === name) return r.pid;
      const pid = r ? r.pid : rid(16);
      await q('INSERT OR REPLACE INTO post_members (acct, pid, name) VALUES (?, ?, ?)', acct, pid, name).run();
      // Eigener Name in offenen Einladungen mitziehen
      await q("UPDATE post_invites SET from_name = ? WHERE from_acct = ? AND state IN ('open', 'accepted')", name, acct).run();
      return pid;
    },
    /**
     * Alles für die Oberfläche in EINER Datenbank-Runde (wichtig für den eigenen Planer, dessen Briefkasten in einer
     * anderen Datenbank liegt): eigener Eintrag, Personenliste, Eingang, eigene Einladungen. Schreibt nur, wenn sich der
     * eigene Name geändert hat, und räumt höchstens einmal am Tag auf.
     */
    async view(name) {
      await init();
      name = String(name || '').trim().slice(0, 120);
      if (Date.now() - lastSweep > SWEEP_EVERY) {
        lastSweep = Date.now();
        const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
        await q("DELETE FROM post_invites WHERE json_extract(data, '$.end') < ? OR (state IN ('declined', 'left') AND updated < ?)", day(30), day(365)).run();
      }
      const [meR, memR, inR, sentR] = await DB.batch([
        q('SELECT pid, name FROM post_members WHERE acct = ?', acct),
        q('SELECT pid, name FROM post_members WHERE acct != ? ORDER BY name COLLATE NOCASE LIMIT ?', acct, MAX_MEMBERS),
        q(`SELECT i.id, i.from_name, i.parts, i.data, i.v, i.state, m.name AS live FROM post_invites i LEFT JOIN post_members m ON m.acct = i.from_acct
          WHERE i.to_acct = ? AND i.state IN ('open', 'accepted', 'cancelled') ORDER BY i.updated DESC LIMIT ?`, acct, MAX_INBOX),
        q(`SELECT i.id, i.from_event, i.to_name, i.parts, m.name AS live FROM post_invites i LEFT JOIN post_members m ON m.acct = i.to_acct
          WHERE i.from_acct = ? AND i.state != 'cancelled' LIMIT ?`, acct, MAX_INBOX * 5),
      ]);
      const cur = (meR.results || [])[0];
      const me = (!name && !cur) || (cur && cur.name === name) ? (cur ? cur.pid : '') : await this.me(name);
      const sent = {};
      for (const x of sentR.results || []) (sent[x.from_event] = sent[x.from_event] || []).push({ id: x.id, name: x.live || x.to_name, parts: parse(x.parts) });
      return {
        me,
        members: (memR.results || []).map((m) => ({ pid: m.pid, name: m.name })),
        inbox: (inR.results || []).map((x) => ({ id: x.id, from: x.live || x.from_name || 'Unbekannt', parts: parse(x.parts), data: parse(x.data), v: x.v, state: x.state })),
        sent,
      };
    },
    /** Alle anderen Personen: nur öffentliche Kennung und Name. */
    async members() {
      await init();
      const r = await q('SELECT pid, name FROM post_members WHERE acct != ? ORDER BY name COLLATE NOCASE LIMIT ?', acct, MAX_MEMBERS).all();
      return (r.results || []).map((m) => ({ pid: m.pid, name: m.name }));
    },
    /** Einladen oder Freigabe einer bestehenden Einladung ändern. data kommt fertig gesäubert aus core.invitePayload. */
    async send(eventId, pid, parts, data, fromName) {
      await init();
      if (!PID_RX.test(pid || '')) return { error: 'Person nicht gefunden' };
      const to = await q('SELECT acct, name FROM post_members WHERE pid = ?', pid).first();
      if (!to) return { error: 'Person nicht gefunden' };
      if (to.acct === acct) return { error: 'Dich selbst kannst du nicht einladen' };
      const body = JSON.stringify(data);
      if (body.length > MAX_DATA) return { error: 'Event zu groß zum Einladen' };
      const cur = await q("SELECT id, data, parts, v, state FROM post_invites WHERE from_acct = ? AND from_event = ? AND to_acct = ? AND state IN ('open', 'accepted')", acct, eventId, to.acct).first();
      if (cur) {
        if (cur.data !== body || cur.parts !== JSON.stringify(parts)) {
          await q('UPDATE post_invites SET parts = ?, data = ?, v = v + 1, from_name = ?, updated = ? WHERE id = ?', JSON.stringify(parts), body, fromName, now(), cur.id).run();
        }
        return { id: cur.id, name: to.name };
      }
      // Früher abgelehnte oder verlassene Einladung derselben Person ersetzen (kein doppelter Name)
      await q("DELETE FROM post_invites WHERE from_acct = ? AND from_event = ? AND to_acct = ? AND state IN ('declined', 'left')", acct, eventId, to.acct).run();
      const n = await q("SELECT COUNT(*) AS n FROM post_invites WHERE from_acct = ? AND from_event = ? AND state IN ('open', 'accepted')", acct, eventId).first();
      if ((n && n.n) >= MAX_PER_EVENT) return { error: `Höchstens ${MAX_PER_EVENT} Einladungen je Event` };
      const id = rid(20);
      await q('INSERT INTO post_invites (id, from_acct, from_event, from_name, to_acct, to_name, parts, data, v, state, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
        id, acct, eventId, fromName, to.acct, to.name, JSON.stringify(parts), body, 'open', now()).run();
      return { id, name: to.name };
    },
    /** Nach dem Speichern eines Events: geteilte Daten neu bauen; nur bei Änderung neue Version. */
    async refresh(eventId, build) {
      await init();
      const r = await q("SELECT id, parts, data FROM post_invites WHERE from_acct = ? AND from_event = ? AND state IN ('open', 'accepted')", acct, eventId).all();
      for (const x of r.results || []) {
        const body = JSON.stringify(build(parse(x.parts)));
        if (body !== x.data && body.length <= MAX_DATA) await q('UPDATE post_invites SET data = ?, v = v + 1, updated = ? WHERE id = ?', body, now(), x.id).run();
      }
    },
    /** Absage (Event gelöscht oder Einladung zurückgezogen): Offene verschwinden, angenommene bekommen den Hinweis. */
    async cancel(eventId, inviteId) {
      await init();
      const rows = inviteId ? [await mine(inviteId)].filter(Boolean)
        : ((await q('SELECT * FROM post_invites WHERE from_acct = ? AND from_event = ?', acct, eventId).all()).results || []);
      for (const x of rows) {
        if (x.state === 'accepted') {
          const d = parse(x.data);
          await q("UPDATE post_invites SET state = 'cancelled', data = ?, updated = ? WHERE id = ?", JSON.stringify({ name: d.name || '', start: d.start || '', end: d.end || '' }), now(), x.id).run();
        } else await q('DELETE FROM post_invites WHERE id = ?', x.id).run();
      }
      return rows.length;
    },
    /** Eine an mich gerichtete Einladung (null, wenn es sie nicht gibt oder sie nicht an mich geht). */
    async get(id) {
      await init();
      const x = INV_RX.test(id || '') ? await q('SELECT i.*, m.name AS live FROM post_invites i LEFT JOIN post_members m ON m.acct = i.from_acct WHERE i.id = ? AND i.to_acct = ?', id, acct).first() : null;
      return x ? { id: x.id, from: x.live || x.from_name || 'Unbekannt', parts: parse(x.parts), data: parse(x.data), v: x.v, state: x.state } : null;
    },
    /** Antwort auf eine an mich gerichtete Einladung. accepted | declined | left (eigene Kopie gelöscht) | done (Absage gesehen). */
    async answer(id, what) {
      await init();
      const x = await toMe(id);
      if (!x) return false;
      if (what === 'accepted' && x.state === 'open') await q("UPDATE post_invites SET state = 'accepted', updated = ? WHERE id = ?", now(), id).run();
      else if (what === 'declined' && x.state === 'open') await q("UPDATE post_invites SET state = 'declined', data = '{}', updated = ? WHERE id = ?", now(), id).run();
      else if (what === 'left' && x.state === 'accepted') await q("UPDATE post_invites SET state = 'left', data = '{}', updated = ? WHERE id = ?", now(), id).run();
      else if ((what === 'done' || what === 'left') && x.state === 'cancelled') await q('DELETE FROM post_invites WHERE id = ?', id).run();
      else return false;
      return true;
    },
  };
}
