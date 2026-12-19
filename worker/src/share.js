/*
 * Saisonplaner – öffentlicher Teilen-Worker (eigene Adresse, ohne Cloudflare Access).
 * Liefert ausschließlich die Seiten für eingeladene Personen aus: /teilen/<link> (Seite) und /teilen/api/<link> (Daten, nur mit Passwort oder Sitzung;
 * schreiben nur: gemeinsame Liste und – falls freigegeben – Checklistenpunkte abhaken),
 * den Team-Link /teilen/team/<link> (Ablauf des Wettkampftags, eigene To-dos abhaken),
 * und das Kalender-Abo /kalender/<link>.ics (nur mit Benutzername + Passwort, ohne Preise).
 * Alles andere beantwortet core.js in diesem Modus mit 404 – Planerdaten, Preise oder Exporte sind hier nie erreichbar.
 */
import core from '../../core.js';
import { eventPutKeepDone, planDonePatch, planNoteAdd, planNoteDel } from './store.mjs';
const changes = (r) => Number((r && (r.meta ? r.meta.changes : r.changes)) || 0) > 0;

function d1ShareStore(DB) {
  const kvGet = async (k) => { const r = await DB.prepare('SELECT v FROM kv WHERE k = ?').bind(k).first(); return r ? JSON.parse(r.v) : null; };
  return {
    async load() {
      const [rows, settings] = await Promise.all([DB.prepare('SELECT kind, data FROM items').all(), kvGet('settings')]);
      const events = [], blockers = [];
      for (const r of rows.results || []) (r.kind === 'event' ? events : blockers).push(JSON.parse(r.data));
      return { settings: core.normalizeSettings(settings), events, blockers };
    },
    // Nur für das Abhaken von Checklistenpunkten durch berechtigte Personen (core.js /check); Häkchen im Ablauf bleiben unberührt
    async putEvent(ev) { await eventPutKeepDone(DB, 'event', ev).run(); },
    // Team-Link: genau ein Häkchen im Ablauf setzen/entfernen (atomar)
    async patchPlanDone(evId, itemId, val) { await planDonePatch(DB, 'event', evId, itemId, val).run(); },
    // Team-Link: Kommentar zu einem Ablauf-Punkt anhängen/löschen (atomar)
    async addPlanNote(evId, itemId, note, max) { return changes(await planNoteAdd(DB, 'event', evId, itemId, note, max).run()); },
    async delPlanNote(evId, itemId, noteId) { return changes(await planNoteDel(DB, 'event', evId, itemId, noteId).run()); },
    async getKv(k) { return kvGet('x:' + k); },
    async putKv(k, v) { await DB.prepare('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)').bind('x:' + k, JSON.stringify(v)).run(); },
    // Fehlversuch atomar hochzählen (parallele Anfragen können sich nicht gegenseitig überschreiben)
    async incrKv(k) {
      const r = await DB.prepare(`INSERT INTO kv (k, v) VALUES (?1, '{"n":1,"until":0}')
        ON CONFLICT(k) DO UPDATE SET v = CASE WHEN json_valid(v) AND json_type(v) = 'object'
          THEN json_set(v, '$.n', COALESCE(json_extract(v, '$.n'), 0) + 1) ELSE '{"n":1,"until":0}' END
        RETURNING v`).bind('x:' + k).first();
      return Number(JSON.parse(r.v).n) || 1;
    },
  };
}

export default {
  async fetch(request, env) {
    return core.handle(request, {
      store: d1ShareStore(env.DB), mode: 'cloud', public: true,
      // Nach dem Abhaken: Google-Abgleich beim nächsten Cron-Lauf anstoßen (feste Anweisung, keine Daten aus der Anfrage)
      afterChange: () => env.DB.prepare("UPDATE kv SET v = json_set(v, '$.pending', json('true')) WHERE k = 'google'").run().catch(() => {}),
      staticFile: async (p) => {
        const res = await env.ASSETS.fetch(new Request(new URL(p, request.url)));
        return res.ok ? res : null;
      },
    });
  },
};
