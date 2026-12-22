/* Zeitplanrechner – Verbindung zum Saisonplaner (nur gleiche Herkunft: /api/… auf zeitplan.comptools.cloud).
   Ohne Server (lokal, oder Person ohne Planer) bleibt alles nur in diesem Browser.
   UMD: Browser window.ZPSync, Node require (Tests mit nachgebautem fetch). Kein DOM. */
(function (root) {
  'use strict';

  const ID_RE = /^[a-z0-9]{4,24}$/;
  const EVENT_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const ISO_RE = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const str = (x, max) => String(typeof x === 'string' ? x : '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

  class ApiError extends Error {
    constructor(msg, status) { super(msg); this.status = status || 0; this.conflict = status === 409; }
  }

  // Antworten des Servers werden wie fremde Daten behandelt: prüfen, begrenzen, Unbekanntes weglassen
  function cleanMe(o) {
    return { planer: !!(o && o.planer === true) };
  }
  function cleanList(o) {
    const arr = o && Array.isArray(o.items) ? o.items : [];
    return arr.slice(0, 500).filter((x) => x && ID_RE.test(x.id || '')).map((x) => ({
      id: x.id,
      name: str(x.name, 80) || 'Zeitplan',
      eventId: EVENT_RE.test(x.eventId || '') ? x.eventId : '',
      updated: ISO_RE.test(x.updated || '') ? x.updated : '',
    }));
  }
  function cleanEvents(o) {
    const arr = o && Array.isArray(o.events) ? o.events : [];
    return arr.slice(0, 300).filter((x) => x && EVENT_RE.test(x.id || '')).map((x) => ({
      id: x.id,
      name: str(x.name, 100) || 'Veranstaltung',
      start: DATE_RE.test(x.start || '') ? x.start : '',
      end: DATE_RE.test(x.end || '') ? x.end : '',
    })).sort((a, b) => (a.start || '9999').localeCompare(b.start || '9999') || a.name.localeCompare(b.name));
  }
  function cleanDoc(o, ZP) {
    if (!o || !o.zeitplan) throw new ApiError('Antwort ohne Zeitplan', 0);
    const z = ZP.sanitize(o.zeitplan);
    if (!ID_RE.test(o.id || '')) throw new ApiError('Antwort mit ungültiger ID', 0);
    z.id = o.id;
    z.eventId = EVENT_RE.test(o.eventId || '') ? o.eventId : '';
    return { zeitplan: z, updated: ISO_RE.test(o.updated || '') ? o.updated : '' };
  }

  function createApi(fetchFn, ZP) {
    async function call(method, path, body) {
      let res;
      try {
        res = await fetchFn('/api' + path, {
          method,
          credentials: 'same-origin',
          cache: 'no-store',
          redirect: 'error', // abgelaufene Access-Anmeldung leitet um → als Fehler behandeln, nie fremde Seiten lesen
          headers: Object.assign({ 'X-Zeitplan': '1' }, body ? { 'Content-Type': 'application/json' } : {}),
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch (e) {
        throw new ApiError('Saisonplaner nicht erreichbar (offline oder Anmeldung abgelaufen).', 0);
      }
      if (!res.ok) {
        let msg = 'Fehler ' + res.status;
        try { const j = await res.json(); if (j && typeof j.error === 'string') msg = str(j.error, 200); } catch (e) { /* egal */ }
        throw new ApiError(msg, res.status);
      }
      if (!/application\/json/.test(res.headers.get('content-type') || '')) throw new ApiError('Unerwartete Antwort vom Server.', res.status);
      return res.json();
    }
    const idOk = (id) => { if (!ID_RE.test(id || '')) throw new ApiError('Ungültige ID', 0); return id; };
    return {
      me: async () => cleanMe(await call('GET', '/me')),
      list: async () => cleanList(await call('GET', '/zeitplaene')),
      get: async (id) => cleanDoc(await call('GET', '/zeitplaene/' + idOk(id)), ZP),
      // base = Stand, auf dem die Änderung beruht; weicht der Server ab → 409 (anderswo geändert). force: trotzdem speichern
      put: async (z, base, force) => {
        const zeitplan = Object.assign({}, z);
        const eventId = EVENT_RE.test(zeitplan.eventId || '') ? zeitplan.eventId : null;
        delete zeitplan.eventId;
        const r = await call('PUT', '/zeitplaene/' + idOk(z.id), { zeitplan, eventId, base: force ? null : base || null, force: !!force });
        return { updated: r && ISO_RE.test(r.updated || '') ? r.updated : '' };
      },
      del: async (id) => { await call('DELETE', '/zeitplaene/' + idOk(id)); },
      events: async () => cleanEvents(await call('GET', '/events')),
    };
  }

  // Welche lokalen Zeitpläne müssen hoch, welche sind anderswo gelöscht worden?
  // known = IDs, von denen wir wissen, dass sie schon einmal auf dem Server lagen.
  function reconcile(localIds, serverIds, known) {
    const srv = new Set(serverIds), kn = new Set(known);
    const upload = [], removedElsewhere = [];
    for (const id of localIds) {
      if (srv.has(id)) continue;
      if (kn.has(id)) removedElsewhere.push(id); else upload.push(id);
    }
    return { upload, removedElsewhere };
  }

  // Beispiel, das ein neuer Browser beim ersten Öffnen von selbst anlegt: nicht hochladen, wenn im Saisonplaner
  // schon Zeitpläne liegen und es unverändert ist (sonst entsteht je Gerät/Browser eine Kopie).
  function dropAutoExample(upload, autoId, untouched, serverCount) {
    const drop = !!autoId && untouched && serverCount > 0 && upload.includes(autoId);
    return { drop, upload: drop ? upload.filter((id) => id !== autoId) : upload };
  }

  const api = { createApi, cleanMe, cleanList, cleanEvents, cleanDoc, reconcile, dropAutoExample, ApiError, EVENT_RE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ZPSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
