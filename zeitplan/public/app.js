/* Zeitplanrechner – Oberfläche. Kein Netzwerk: alles bleibt in diesem Browser (localStorage, Präfix zp:).
   Rechenlogik in calc.js (window.ZP). Nutzertext wird immer mit ZP.esc maskiert. */
(function () {
  'use strict';
  const ZP = window.ZP;
  const esc = ZP.esc;
  const $ = (s, r) => (r || document).querySelector(s);
  const KEY = { list: 'zp:list', cur: 'zp:cur', theme: 'zp:theme', own: 'zp:vorgaben', srv: 'zp:srv', dirty: 'zp:dirty', sch: (id) => 'zp:s:' + id };

  // Eigene Vorgaben je Format + Runde (nur Einstellungswerte, keine Namen)
  function readOwn() {
    let o = {};
    try { o = JSON.parse(lsGet(KEY.own) || '{}'); } catch (e) { o = {}; }
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  }
  const ownFor = (fmt, phase) => { const o = readOwn()[ZP.ownKey(fmt, phase)]; return o && typeof o === 'object' ? o : null; };
  const makeRound = (fmt, phase, cats) => { const nb = ZP.newRound(fmt, phase, cats); return ZP.applyOwn(nb, ownFor(nb.fmt, nb.phase)); };

  let sch = null; // aktueller Zeitplan
  let last = null; // letztes Rechenergebnis
  const open = new Set(); // aufgeklappte Blöcke ('b:<id>') und Organisationsteile ('o:<id>')
  let saveTimer = null;
  let autoEx = null; // { id, json } des beim ersten Öffnen von selbst angelegten Beispiels

  // ---------- Speicher
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); return true; } catch (e) { toast('Speichern im Browser nicht möglich (Speicher voll oder privates Fenster). Bitte exportieren.', true); return false; } };
  const lsDel = (k) => { try { localStorage.removeItem(k); } catch (e) { /* egal */ } };

  function readList() {
    let l = [];
    try { l = JSON.parse(lsGet(KEY.list) || '[]'); } catch (e) { l = []; }
    if (!Array.isArray(l)) l = [];
    return l.filter((x) => x && typeof x.id === 'string' && /^[a-z0-9]{4,24}$/.test(x.id))
      .map((x) => ({ id: x.id, name: String(x.name || '').slice(0, ZP.LIMITS.name) || 'Zeitplan', updated: +x.updated || 0 }));
  }
  const writeList = (l) => lsSet(KEY.list, JSON.stringify(l));
  function loadSchedule(id) {
    const raw = lsGet(KEY.sch(id));
    if (!raw) return null;
    try { const s = ZP.sanitize(JSON.parse(raw)); s.id = id; return s; } catch (e) { return null; }
  }
  function saveNow() {
    clearTimeout(saveTimer); saveTimer = null;
    if (!sch) return;
    if (!lsSet(KEY.sch(sch.id), JSON.stringify(sch))) return;
    const l = readList().filter((x) => x.id !== sch.id);
    l.push({ id: sch.id, name: sch.name, updated: Date.now() });
    writeList(l);
    lsSet(KEY.cur, sch.id);
    if (remote.on) queuePush(sch.id);
  }
  const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 300); };

  function switchTo(s, noSave) {
    if (saveTimer) saveNow();
    sch = s;
    open.clear();
    if (noSave) lsSet(KEY.cur, sch.id); else saveNow();
    renderSelect();
    renderEditor();
    renderEvent();
    if (history.replaceState) history.replaceState(null, '', '#' + sch.id);
  }

  // ---------- Saisonplaner (nur wenn der Server es anbietet; sonst bleibt alles lokal)
  // zp:srv   = { id: Stand auf dem Server } – worauf unsere lokale Kopie beruht
  // zp:dirty = IDs mit lokalen Änderungen, die noch nicht im Saisonplaner sind (überlebt Neuladen/offline)
  const remote = { on: false, api: null, events: [], timer: null, busy: false };
  const readJson = (k, def) => { try { const v = JSON.parse(lsGet(k) || 'null'); return v && typeof v === 'object' ? v : def; } catch (e) { return def; } };
  const srvMap = () => { const m = readJson(KEY.srv, {}); return Array.isArray(m) ? {} : m; };
  const setSrv = (id, upd) => { const m = srvMap(); if (upd === null) delete m[id]; else m[id] = upd || ''; lsSet(KEY.srv, JSON.stringify(m)); };
  const dirtySet = () => new Set((readJson(KEY.dirty, []) || []).filter((x) => typeof x === 'string' && /^[a-z0-9]{4,24}$/.test(x)));
  const setDirty = (id, on) => { const d = dirtySet(); if (on) d.add(id); else d.delete(id); lsSet(KEY.dirty, JSON.stringify([...d])); };
  function setSync(cls, text) {
    const el = $('#sync-state');
    el.hidden = !text; el.textContent = text || '';
    el.className = 'sync-state' + (cls ? ' ' + cls : '');
  }
  function queuePush(id) {
    setDirty(id, true);
    setSync('', 'Speichert …');
    clearTimeout(remote.timer);
    remote.timer = setTimeout(flushPush, 800);
  }
  async function flushPush() {
    if (!remote.on || remote.busy) return;
    remote.busy = true;
    let failed = false;
    try {
      for (const id of dirtySet()) {
        const z = loadSchedule(id);
        if (!z) { setDirty(id, false); continue; }
        try {
          const r = await remote.api.put(z, srvMap()[id]);
          setSrv(id, r.updated); setDirty(id, false);
        } catch (e) {
          if (e.conflict) { await resolveConflict(id, z); continue; }
          failed = true;
          setSync('err', 'Nur lokal gespeichert');
          $('#sync-state').title = (e.message || '') + ' – wird beim nächsten Speichern erneut versucht.';
          break;
        }
      }
    } finally { remote.busy = false; }
    if (!failed) { setSync('ok', 'Im Saisonplaner gespeichert'); $('#sync-state').title = ''; }
  }
  async function resolveConflict(id, z) {
    const mine = window.confirm('„' + z.name + '“ wurde inzwischen an anderer Stelle geändert.\n\nOK = deine Fassung speichern (überschreibt die andere)\nAbbrechen = die andere Fassung laden');
    try {
      if (mine) { const r = await remote.api.put(z, null, true); setSrv(id, r.updated); setDirty(id, false); return; }
      const d = await remote.api.get(id);
      cacheRemote(d);
      setDirty(id, false);
      if (sch && sch.id === id) { sch = d.zeitplan; renderSelect(); renderEditor(); }
    } catch (e) { toast(e.message || 'Abgleich fehlgeschlagen.', true); }
  }
  function cacheRemote(d) {
    const z = d.zeitplan;
    lsSet(KEY.sch(z.id), JSON.stringify(z));
    setSrv(z.id, d.updated);
    const l = readList().filter((x) => x.id !== z.id);
    l.push({ id: z.id, name: z.name, updated: Date.parse(d.updated) || Date.now() });
    writeList(l);
  }
  // Beim Start: verbinden, Listen abgleichen (hochladen, was neu ist; holen, was anderswo geändert wurde)
  async function connect() {
    let me;
    try { me = await remote.api.me(); } catch (e) {
      if (e.status === 404 || e.status === 405) { setSync('', 'Nur in diesem Browser'); return; } // ohne Server (z. B. lokal)
      setSync('err', 'Saisonplaner nicht erreichbar'); $('#sync-state').title = e.message || ''; return;
    }
    if (!me.planer) { setSync('', 'Nur in diesem Browser'); return; }
    let list;
    try { list = await remote.api.list(); } catch (e) { setSync('err', 'Saisonplaner nicht erreichbar'); return; }
    remote.on = true;
    $('#store-note').textContent = 'Wird im Saisonplaner gespeichert (Kopie in diesem Browser). „Exportieren“ gibt eine Datei ohne Verknüpfung weiter.';
    try { remote.events = await remote.api.events(); } catch (e) { remote.events = []; }
    const srv = srvMap(), dirty = dirtySet();
    const byId = new Map(list.map((x) => [x.id, x]));
    const localIds = readList().map((x) => x.id);
    const rc = ZPSync.reconcile(localIds, list.map((x) => x.id), Object.keys(srv));
    for (const id of rc.removedElsewhere) {
      if (dirty.has(id) || (sch && sch.id === id)) { setSrv(id, null); setDirty(id, true); continue; } // eigene Änderung behalten → wieder hochladen
      lsDel(KEY.sch(id)); setSrv(id, null);
      writeList(readList().filter((x) => x.id !== id));
    }
    // unverändertes Start-Beispiel nicht hochladen, wenn es im Saisonplaner schon Zeitpläne gibt
    if (autoEx) {
      if (saveTimer) saveNow();
      const ae = ZPSync.dropAutoExample(rc.upload, autoEx.id, JSON.stringify(loadSchedule(autoEx.id)) === autoEx.json, list.length);
      if (ae.drop) {
        lsDel(KEY.sch(autoEx.id)); setDirty(autoEx.id, false);
        writeList(readList().filter((x) => x.id !== autoEx.id));
        if (sch && sch.id === autoEx.id) sch = null;
      }
      rc.upload = ae.upload; autoEx = null;
    }
    rc.upload.forEach((id) => setDirty(id, true));
    for (const x of list) {
      if (dirtySet().has(x.id)) continue; // lokale Änderung gewinnt nicht automatisch – Abgleich beim Hochladen (409)
      if (!localIds.includes(x.id)) { const l = readList(); l.push({ id: x.id, name: x.name, updated: Date.parse(x.updated) || 0 }); writeList(l); setSrv(x.id, x.updated); continue; }
      if (srv[x.id] !== x.updated) {
        try { const d = await remote.api.get(x.id); cacheRemote(d); if (sch && sch.id === x.id) sch = d.zeitplan; } catch (e) { /* später */ }
      }
    }
    // Link aus dem Saisonplaner: zeitplan.comptools.cloud/#<id>
    const want = (location.hash || '').slice(1);
    if (/^[a-z0-9]{4,24}$/.test(want) && byId.has(want) && (!sch || sch.id !== want)) await openSchedule(want);
    else if (!sch) await openSchedule(list.slice().sort((a, b) => (a.updated < b.updated ? 1 : -1))[0].id); // Start-Beispiel verworfen → zuletzt geänderten öffnen
    renderSelect(); renderEditor(); renderEvent();
    if (dirtySet().size) flushPush(); else setSync('ok', 'Im Saisonplaner gespeichert');
  }
  // Öffnen: im Saisonplaner-Modus frisch vom Server (außer bei ungespeicherten eigenen Änderungen)
  async function openSchedule(id) {
    if (remote.on && !dirtySet().has(id) && srvMap()[id] !== undefined) {
      try { const d = await remote.api.get(id); cacheRemote(d); switchTo(d.zeitplan, true); return true; } catch (e) { toast('Aus dem Saisonplaner nicht ladbar – lokale Kopie.', true); }
    }
    const s = loadSchedule(id);
    if (s) { switchTo(s, true); return true; }
    toast('Zeitplan konnte nicht geladen werden.', true); renderSelect();
    return false;
  }
  function renderEvent() {
    const field = $('#event-field');
    field.hidden = !remote.on;
    if (!remote.on) return;
    const sel = $('#sched-event');
    const evs = remote.events.slice();
    if (sch.eventId && !evs.some((e) => e.id === sch.eventId)) evs.unshift({ id: sch.eventId, name: '(verknüpfte Veranstaltung)', start: '' });
    const d = (x) => (x ? x.split('-').reverse().join('.') + ' · ' : '');
    sel.innerHTML = '<option value="">– keine Verknüpfung –</option>' + evs.map((e) => '<option value="' + esc(e.id) + '"' + (e.id === sch.eventId ? ' selected' : '') + '>' + esc(d(e.start) + e.name) + '</option>').join('');
  }

  // ---------- Kleine Helfer
  let toastTimer = null;
  function toast(msg, err) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('err', !!err);
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, err ? 6000 : 2800);
  }
  const slug = (s) => (String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'zeitplan');
  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
    } catch (e) { /* Ausweichweg */ }
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.className = 'offscreen';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }
  const fmtMin = (x) => ZP.num(x) + ' min';
  const findBlock = (el) => {
    const host = el.closest('[data-id]');
    if (!host) return null;
    const day = sch.days[+host.dataset.day];
    if (!day) return null;
    const bi = day.blocks.findIndex((b) => b.id === host.dataset.id);
    return bi < 0 ? null : { day, bi, b: day.blocks[bi] };
  };

  // ---------- Auswahl der gespeicherten Zeitpläne
  function renderSelect() {
    const l = readList().sort((a, b) => b.updated - a.updated);
    if (!l.some((x) => x.id === sch.id)) l.unshift({ id: sch.id, name: sch.name });
    $('#sched-select').innerHTML = l.map((x) => '<option value="' + esc(x.id) + '"' + (x.id === sch.id ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('');
    $('#btn-del').disabled = false;
  }

  // ---------- Editor
  function fieldHtml(attr, f, val, extra) {
    const hint = f.hint ? '<small>' + esc(f.hint) + '</small>' : '';
    if (f.type === 'select') {
      return '<label class="field"><span>' + esc(f.label) + '</span><select ' + attr + '="' + esc(f.k) + '">' +
        f.options.map((o) => '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(val) ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>' + hint + '</label>';
    }
    return '<label class="field"><span>' + esc(f.label) + '</span><span class="unit-wrap"><input type="number" inputmode="decimal" ' + attr + '="' + esc(f.k) + '" min="' + f.min + '" max="' + f.max + '" step="' + f.step + '" value="' + esc(val == null ? '' : val) + '"' + (extra || '') + '>' +
      (f.unit ? '<em>' + esc(f.unit) + '</em>' : '') + '</span>' + hint + '</label>';
  }
  const optList = (obj, cur, filter) => Object.keys(obj).filter(filter || (() => true)).map((k) => '<option value="' + esc(k) + '"' + (k === cur ? ' selected' : '') + '>' + esc(obj[k]) + '</option>').join('');

  function fixHtml(b) {
    const on = !!b.fix;
    return '<div class="fix-row"><label class="field fix-time"><span>Beginn</span><input type="time" data-k="fix" value="' + esc(b.fix) + '"></label>' +
      '<label class="check' + (on ? '' : ' is-off') + '" title="Fester Punkt: bleibt beim Verschieben im Planer stehen (🔒)"><input type="checkbox" data-k="fest"' + (on && !b.soft ? ' checked' : '') + (on ? '' : ' disabled') + '> fest</label>' +
      '<span class="muted small">' + (on ? (b.soft ? 'beginnt um diese Uhrzeit, rückt beim Verschieben mit' : 'bleibt beim Verschieben stehen') : 'leer = direkt im Anschluss') + '</span></div>';
  }
  const blockTools = (di, bi, n) => '<div class="blk-tools">' +
    '<button type="button" class="btn ghost sm" data-act="up"' + (bi === 0 ? ' disabled' : '') + ' aria-label="Nach oben">↑</button>' +
    '<button type="button" class="btn ghost sm" data-act="down"' + (bi === n - 1 ? ' disabled' : '') + ' aria-label="Nach unten">↓</button>' +
    '<button type="button" class="btn ghost sm" data-act="dup">Duplizieren</button>' +
    '<button type="button" class="btn danger-ghost sm" data-act="del">Entfernen</button></div>';

  function roundBody(b) {
    let h = '<div class="grid">' +
      '<label class="field wide"><span>Format</span><select data-k="fmt">' + optList(Object.fromEntries(Object.entries(ZP.FORMATS).map(([k, x]) => [k, x.label])), b.fmt) + '</select></label>' +
      '<label class="field"><span>Runde</span><select data-k="phase">' + optList(ZP.PHASES, b.phase) + '</select><small>Format/Runde setzen die Vorgaben neu.</small></label>' +
      '<label class="field wide"><span>Bezeichnung (optional)</span><input type="text" data-k="title" maxlength="' + ZP.LIMITS.title + '" value="' + esc(b.title) + '" placeholder="' + esc(ZP.PHASES[b.phase] + ' ' + ZP.DISC[ZP.FORMATS[b.fmt].disc]) + '"></label>' +
      '</div>';
    h += '<fieldset class="cats"><legend>Kategorien und Starterzahl</legend>' + b.cats.map((c, i) =>
      '<div class="cat-row"><input type="text" data-cat="' + i + '" data-ck="name" maxlength="' + ZP.LIMITS.cat + '" value="' + esc(c.name) + '" placeholder="z. B. Damen, U16 m" aria-label="Kategorie">' +
      '<input type="number" inputmode="numeric" data-cat="' + i + '" data-ck="n" min="0" max="' + ZP.LIMITS.n + '" step="1" value="' + esc(c.n) + '" aria-label="Anzahl Startende">' +
      '<button type="button" class="icon-btn" data-act="del-cat" data-i="' + i + '" aria-label="Kategorie entfernen">✕</button></div>').join('') +
      (b.cats.length < ZP.LIMITS.cats ? '<button type="button" class="btn ghost sm" data-act="add-cat">+ Kategorie</button>' : '') + '</fieldset>';
    if (b.cats.length > 1) {
      h += '<div class="grid"><label class="field"><span>Mehrere Kategorien</span><select data-k="mode" title="gleichzeitig = eigene Routen/Wände/Bahnen je Kategorie">' + optList(ZP.MODES, b.mode, (k) => k !== 'alt' || ZP.ALT_OK[b.fmt]) + '</select></label>';
      if (b.mode === 'parallel' && b.cats.length > 2 && b.fmt !== 'sf') {
        h += '<label class="field"><span>Gleichzeitig auf</span><select data-k="tracks"><option value="0"' + (+b.tracks ? '' : ' selected') + '>allen (' + b.cats.length + ' Bereiche)</option>' +
          Array.from({ length: b.cats.length - 2 }, (x, i) => i + 2).map((k) => '<option value="' + k + '"' + (+b.tracks === k ? ' selected' : '') + '>' + k + ' Bereichen</option>').join('') +
          '</select><small>Wände/Routen/Bahnen; Kategorien laufen in der Reihenfolge der Liste</small></label>';
      }
      // Besichtigung, wenn nicht alle Kategorien gleichzeitig beginnen
      const waves = b.mode === 'parallel' && +b.tracks > 1 && +b.tracks < b.cats.length;
      if ((ZP.inspOf(b.fmt, b.p) || 0) > 0 && b.fmt !== 'sf' && (b.mode === 'seq' || waves)) {
        const cur = ZP.INSP_GROUPS[b.inspGroup] && (b.inspGroup !== 'wave' || waves) ? b.inspGroup : 'cat';
        h += '<label class="field wide"><span>Besichtigung</span><select data-k="inspGroup">' + optList(ZP.INSP_GROUPS, cur, (k) => k !== 'wave' || waves) + '</select>' +
          '<small>' + (cur === 'all' ? 'Alle besichtigen am Anfang gemeinsam, spätere Kategorien starten ohne eigene Besichtigung.' : cur === 'wave' ? 'Ein Durchgang beginnt, wenn der vorige ganz fertig ist.' : 'Wer später beginnt, besichtigt direkt vor dem eigenen Start.') + '</small></label>';
      }
      if (+b.org.pres > 0 && b.fmt !== 'sf' && (b.mode === 'seq' || waves)) {
        const cp = b.presGroup === 'once' ? 'once' : 'each';
        h += '<label class="field wide"><span>Präsentation</span><select data-k="presGroup">' + optList(ZP.PRES_GROUPS, cp) + '</select>' +
          '<small>' + (cp === 'once' ? 'Eine Präsentation für alle am Anfang; spätere Kategorien starten direkt.' : 'Vor jedem späteren Start eine eigene Präsentation.') + '</small></label>';
      }
      h += '</div>';
    }
    h += '<div class="grid">' + ZP.PARAMS[b.fmt].filter((f) => !f.show || f.show(b.p, b)).map((f) => fieldHtml('data-p', f, b.p[f.k])).join('') + '</div>';
    h += fixHtml(b);
    const oOpen = open.has('o:' + b.id);
    h += '<details class="org" data-org="' + esc(b.id) + '"' + (oOpen ? ' open' : '') + '><summary>Zeiten rund um die Runde <span class="muted small">Aufwärmen, Isolation, Präsentation, Einspruch</span></summary><div class="grid">' +
      ZP.ORG.map((f) => {
        if (f.k === 'warm') return fieldHtml('data-o', Object.assign({}, f, { label: ZP.openText(b.fmt, b.phase) }), b.org.warm);
        if (f.k === 'iso') {
          if (!ZP.hasIso(b.fmt, b.phase)) return '<div class="field"><span class="muted small">Isolationszone: ' + (b.phase === 'quali' ? 'in der Qualifikation keine' : 'beim Speed keine') + '</span></div>';
          const on = b.org.iso !== null;
          return '<div class="field"><label class="check"><input type="checkbox" data-iso="1"' + (on ? ' checked' : '') + '> Isolationszone</label>' +
            (on ? fieldHtml('data-o', Object.assign({}, f, { label: 'schließt' }), b.org.iso) : '<small>keine (z. B. Flash, Speed)</small>') + '</div>';
        }
        return fieldHtml('data-o', f, b.org[f.k], f.k === 'presPause' && !(+b.org.pres > 0) ? ' disabled' : '');
      }).join('') + '</div></details>';
    const own = ownFor(b.fmt, b.phase);
    h += '<div class="own-row"><span class="muted small">' + (own ? 'Neue Runden „' + esc(ZP.FORMATS[b.fmt].label) + ' · ' + esc(ZP.PHASES[b.phase]) + '“ starten mit deiner eigenen Vorgabe.' : 'Vorgaben nach Regelwerk.') + '</span>' +
      '<button type="button" class="btn ghost sm" data-act="own-save" title="Diese Einstellungen für neue Runden mit gleichem Format und gleicher Runde verwenden">Als meine Vorgabe merken</button>' +
      (own ? '<button type="button" class="btn ghost sm" data-act="own-del">Eigene Vorgabe löschen</button>' : '') + '</div>';
    h += '<div class="calc"><h4>So gerechnet</h4><ul data-out="f"></ul></div><ul class="warns" data-out="warns"></ul>';
    return h;
  }
  function itemBody(b) {
    return '<div class="grid">' +
      '<label class="field wide"><span>Programmpunkt</span><input type="text" data-k="text" maxlength="' + ZP.LIMITS.text + '" list="dl-items" value="' + esc(b.text) + '"></label>' +
      fieldHtml('data-k', { k: 'dur', label: 'Dauer', unit: 'min', min: 0, max: 720, step: 5 }, b.dur) +
      '</div>' + fixHtml(b) + '<ul class="warns" data-out="warns"></ul>';
  }
  function blockHtml(b, di, bi, n) {
    const isOpen = open.has('b:' + b.id);
    return '<details class="blk ' + (b.kind === 'round' ? 'round' : 'item') + '" data-id="' + esc(b.id) + '" data-day="' + di + '"' + (isOpen ? ' open' : '') + '>' +
      '<summary><span class="blk-t" data-out="time"></span><span class="blk-name" data-out="name"></span><span class="blk-dur" data-out="dur"></span><span class="badge" data-out="badge" hidden></span></summary>' +
      '<div class="blk-body">' + (b.kind === 'round' ? roundBody(b) : itemBody(b)) + blockTools(di, bi, n) + '</div></details>';
  }
  function dayHtml(d, di) {
    return '<section class="card day" data-dayi="' + di + '"><div class="day-head">' +
      '<h2>Tag ' + (di + 1) + '</h2>' +
      '<label class="field"><span>Datum</span><input type="date" data-f="date" value="' + esc(d.date) + '"></label>' +
      '<label class="field"><span>Beginn</span><input type="time" data-f="start" value="' + esc(d.start) + '"></label>' +
      (sch.days.length > 1 ? '<button type="button" class="icon-btn" data-act="del-day" aria-label="Tag ' + (di + 1) + ' entfernen" title="Tag entfernen">✕</button>' : '') +
      '</div><div class="blocks">' + (d.blocks.length ? d.blocks.map((b, bi) => blockHtml(b, di, bi, d.blocks.length)).join('') : '<p class="muted small empty-day">Noch nichts geplant – Runde oder Programmpunkt hinzufügen.</p>') + '</div>' +
      '<div class="add-row">' + (d.blocks.length < ZP.LIMITS.blocks ? '<button type="button" class="btn ghost sm" data-act="add-round">+ Runde</button><button type="button" class="btn ghost sm" data-act="add-item">+ Programmpunkt</button>' : '<span class="muted small">Höchstzahl erreicht.</span>') + '</div></section>';
  }
  function renderEditor() {
    const nm = $('#sched-name');
    if (document.activeElement !== nm) nm.value = sch.name;
    $('#days').innerHTML = sch.days.map(dayHtml).join('');
    $('#btn-add-day').hidden = sch.days.length >= ZP.LIMITS.days;
    refresh();
  }

  // Ergebnis neu rechnen und nur die berechneten Teile aktualisieren (Eingaben behalten den Fokus)
  function refresh() {
    last = ZP.compute(sch);
    $('#out-title').textContent = sch.name || 'Zeitplan';
    $('#out').innerHTML = last.days.map((d, i) => ZP.dayHtml(d, i, { dismiss: true })).join('') + hiddenNote();
    last.days.forEach((d, di) => d.rows.forEach((r) => {
      const host = document.querySelector('#days details.blk[data-day="' + di + '"][data-id="' + CSS.escape(r.block.id) + '"]');
      if (!host) return;
      const set = (k, html) => { const el = host.querySelector('[data-out="' + k + '"]'); if (el) el.innerHTML = html; return el; };
      set('time', esc(ZP.timeRange(r.start, r.end)) + (r.fixed ? ' <span class="fixmark">fest</span>' : r.timed ? ' <span class="fixmark soft">Start</span>' : ''));
      set('name', esc(r.title));
      set('dur', esc(fmtMin(r.dur)));
      const nErr = r.warns.filter((w) => w.lvl === 'err').length;
      const nAll = r.warns.length;
      const badge = set('badge', nAll ? '⚠ ' + nAll : '');
      if (badge) { badge.hidden = !nAll; badge.classList.toggle('hint', !nErr); badge.title = nAll ? nAll + ' Hinweis(e) zum Regelwerk' : ''; }
      const gapInfo = r.gap > 0 ? [{ lvl: 'info', msg: 'Lücke von ' + ZP.num(r.gap) + ' min zum Punkt davor.', ref: '' }] : [];
      const nHid = r.hiddenWarns.length;
      set('warns', gapInfo.concat(r.warns).map((w) => (w.lvl === 'info' ? '<li class="w-info">' + esc(w.msg) + '</li>' : ZP.warnHtml(w, true))).join('') +
        (nHid ? '<li class="w-hidden">' + nHid + (nHid === 1 ? ' Warnung' : ' Warnungen') + ' ausgeblendet <button type="button" class="btn ghost sm" data-unhide="' + esc(r.block.id) + '">Wieder anzeigen</button></li>' : ''));
      set('f', r.f.map((x) => '<li>' + esc(x) + '</li>').join(''));
    }));
  }

  // Weggeklickte Warnungen (gehören zum Zeitplan, werden mit ihm gespeichert)
  function hiddenNote() {
    const n = last.days.reduce((a, d) => a + d.hiddenWarns.length + d.rows.reduce((b, r) => b + r.hiddenWarns.length, 0), 0);
    return n ? '<p class="muted small hidden-note no-print">' + n + (n === 1 ? ' Warnung' : ' Warnungen') + ' ausgeblendet. <button type="button" class="btn ghost sm" data-unhide="*">Alle wieder anzeigen</button></p>' : '';
  }
  function onHideClick(e) {
    const h = e.target.closest('[data-hide],[data-unhide]');
    if (!h) return;
    e.preventDefault();
    if (h.dataset.hide) {
      const k = h.dataset.hide;
      const list = (sch.hide || []).filter((x) => x !== k);
      list.push(k);
      sch.hide = list.slice(-ZP.LIMITS.hide);
      toast('Warnung ausgeblendet. Unter dem Punkt wieder anzeigbar.');
    } else {
      const id = h.dataset.unhide;
      const keep = (sch.hide || []).filter((x) => id !== '*' && x.split(':')[0] !== id);
      if (keep.length) sch.hide = keep; else delete sch.hide;
    }
    save(); refresh();
  }

  // ---------- Eingaben
  function clampTo(val, f) {
    let n = Number(val);
    if (!Number.isFinite(n)) return null;
    n = Math.min(f.max, Math.max(f.min, n));
    if (f.step >= 1) n = Math.round(n);
    return n;
  }
  const paramDef = (b, k) => ZP.PARAMS[b.fmt].find((f) => f.k === k);
  const orgDef = (k) => ZP.ORG.find((f) => f.k === k);
  const ITEM_DUR = { k: 'dur', min: 0, max: 720, step: 1 };

  function onInput(e) {
    const el = e.target;
    const isChange = e.type === 'change';
    if (el.dataset.f) { // Tag
      const day = sch.days[+el.closest('[data-dayi]').dataset.dayi];
      if (el.dataset.f === 'date') day.date = /^\d{4}-\d{2}-\d{2}$/.test(el.value) ? el.value : '';
      else if (/^\d{2}:\d{2}$/.test(el.value)) day.start = el.value;
      else if (isChange) el.value = day.start;
      save(); refresh(); return;
    }
    const ctx = findBlock(el);
    if (!ctx) return;
    const b = ctx.b;
    let rebuild = false;
    if (el.dataset.k) {
      const k = el.dataset.k;
      if (k === 'fmt' || k === 'phase') {
        if (!isChange) return;
        const fmt = k === 'fmt' ? el.value : b.fmt;
        const phase = k === 'phase' ? el.value : (k === 'fmt' ? null : b.phase);
        const nb = makeRound(fmt, phase, b.cats);
        nb.id = b.id; nb.fix = b.fix; if (b.soft) nb.soft = true; if (b.inspGroup) nb.inspGroup = b.inspGroup; if (b.presGroup) nb.presGroup = b.presGroup; nb.title = b.title;
        if (b.cats.length > 1 && (b.mode !== 'alt' || ZP.ALT_OK[fmt])) nb.mode = k === 'fmt' ? nb.mode : b.mode;
        ctx.day.blocks[ctx.bi] = nb;
        rebuild = true;
      } else if (k === 'mode') { if (ZP.MODES[el.value]) b.mode = el.value; rebuild = true; }
      else if (k === 'presGroup') { if (el.value === 'once') b.presGroup = 'once'; else delete b.presGroup; rebuild = true; }
      else if (k === 'inspGroup') { if (el.value === 'cat') delete b.inspGroup; else if (ZP.INSP_GROUPS[el.value]) b.inspGroup = el.value; rebuild = true; }
      else if (k === 'tracks') { const n = clampTo(el.value, { min: 0, max: ZP.LIMITS.cats, step: 1 }); if (n !== null) b.tracks = n; rebuild = true; }
      else if (k === 'title') b.title = el.value.slice(0, ZP.LIMITS.title);
      else if (k === 'text') b.text = el.value.slice(0, ZP.LIMITS.text);
      else if (k === 'dur') { const n = clampTo(el.value, ITEM_DUR); if (n !== null) b.dur = n; if (isChange) el.value = b.dur; }
      else if (k === 'fest') { if (!b.fix) return; if (el.checked) delete b.soft; else b.soft = true; rebuild = true; }
      else if (k === 'fix') {
        // Startzeit: neu eingetragen = nicht fest; leer (beim Verlassen) = wieder direkt im Anschluss.
        // Kein Neuaufbau (Fokus im Zeitfeld bleibt), nur Haken und Hinweis daneben anpassen.
        if (/^\d{2}:\d{2}$/.test(el.value)) { if (!b.fix) b.soft = true; b.fix = el.value; }
        else if (!el.value && isChange) { b.fix = ''; delete b.soft; }
        else return;
        const row = el.closest('.fix-row');
        if (row) {
          const tmp = document.createElement('div');
          tmp.innerHTML = fixHtml(b);
          const fresh = tmp.firstChild;
          row.querySelector('.check').replaceWith(fresh.querySelector('.check'));
          row.querySelector('.muted').replaceWith(fresh.querySelector('.muted'));
        }
      }
    } else if (el.dataset.p) {
      const f = paramDef(b, el.dataset.p);
      if (!f) return;
      if (f.type === 'select') {
        const opt = f.options.find((o) => String(o[0]) === el.value);
        if (!opt) return;
        const prev = b.p[f.k];
        b.p[f.k] = opt[0];
        if (b.fmt === 'sq' && f.k === 'lanes' && +b.p.runs === +prev) b.p.runs = +opt[0]; // je ein Lauf auf jeder Bahn
        rebuild = true;
      } else {
        const n = clampTo(el.value, f);
        if (n !== null) b.p[f.k] = n;
        if (isChange) { el.value = b.p[f.k]; if (/^insp/.test(f.k)) rebuild = true; } // Besichtigung an/aus → Auswahl ein-/ausblenden
      }
    } else if (el.dataset.o) {
      const f = orgDef(el.dataset.o);
      const n = clampTo(el.value, f);
      if (n !== null) b.org[f.k] = n;
      if (isChange) { el.value = b.org[f.k]; if (f.k === 'pres') rebuild = true; }
    } else if (el.dataset.iso) {
      b.org.iso = el.checked ? 30 : null;
      rebuild = true;
    } else if (el.dataset.ck) {
      const c = b.cats[+el.dataset.cat];
      if (!c) return;
      if (el.dataset.ck === 'name') c.name = el.value.slice(0, ZP.LIMITS.cat);
      else { const n = clampTo(el.value, { min: 0, max: ZP.LIMITS.n, step: 1 }); if (n !== null) c.n = n; if (isChange) el.value = c.n; }
    } else return;
    save();
    if (rebuild) renderEditor(); else refresh();
  }

  function onClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    const dayEl = btn.closest('[data-dayi]');
    const day = dayEl ? sch.days[+dayEl.dataset.dayi] : null;
    if (act === 'del-day') {
      if (day.blocks.length && !window.confirm('Tag ' + (+dayEl.dataset.dayi + 1) + ' mit ' + day.blocks.length + ' Punkt(en) entfernen?')) return;
      sch.days.splice(+dayEl.dataset.dayi, 1);
    } else if (act === 'add-round' || act === 'add-item') {
      const prevRound = day.blocks.slice().reverse().find((x) => x.kind === 'round');
      const nb = act === 'add-round'
        ? makeRound('lead', 'quali', prevRound ? prevRound.cats.map((c) => ({ name: c.name, n: c.n })) : undefined)
        : ZP.newItem('', 30);
      if (act === 'add-item') nb.text = '';
      day.blocks.push(nb);
      open.add('b:' + nb.id);
      save(); renderEditor();
      const host = document.querySelector('details.blk[data-id="' + CSS.escape(nb.id) + '"]');
      if (host) { host.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); const first = host.querySelector(act === 'add-item' ? '[data-k="text"]' : '[data-k="fmt"]'); if (first) first.focus({ preventScroll: true }); }
      return;
    } else {
      const ctx = findBlock(btn);
      if (!ctx) return;
      const bl = ctx.day.blocks;
      if (act === 'up' && ctx.bi > 0) bl.splice(ctx.bi - 1, 0, bl.splice(ctx.bi, 1)[0]);
      else if (act === 'down' && ctx.bi < bl.length - 1) bl.splice(ctx.bi + 1, 0, bl.splice(ctx.bi, 1)[0]);
      else if (act === 'dup' && bl.length < ZP.LIMITS.blocks) { const c = JSON.parse(JSON.stringify(ctx.b)); c.id = ZP.uid(); c.fix = ''; delete c.soft; bl.splice(ctx.bi + 1, 0, c); open.add('b:' + c.id); }
      else if (act === 'del') { bl.splice(ctx.bi, 1); toast('Punkt entfernt.'); }
      else if (act === 'own-save' || act === 'own-del') {
        const o = readOwn();
        const key = ZP.ownKey(ctx.b.fmt, ctx.b.phase);
        if (act === 'own-save') o[key] = { p: Object.assign({}, ctx.b.p), org: Object.assign({}, ctx.b.org) }; else delete o[key];
        if (lsSet(KEY.own, JSON.stringify(o))) toast(act === 'own-save' ? 'Gemerkt: neue Runden dieser Art starten mit diesen Werten.' : 'Eigene Vorgabe gelöscht – wieder Regelwerk.');
      }
      else if (act === 'add-cat' && ctx.b.cats.length < ZP.LIMITS.cats) ctx.b.cats.push({ name: '', n: 8 });
      else if (act === 'del-cat') { ctx.b.cats.splice(+btn.dataset.i, 1); if (ctx.b.cats.length < 2 && ctx.b.mode === 'alt') ctx.b.mode = ZP.defMode(ctx.b.fmt); }
      else return;
    }
    save(); renderEditor();
  }

  function onToggle(e) {
    const d = e.target;
    if (d.matches && d.matches('details.blk')) { if (d.open) open.add('b:' + d.dataset.id); else open.delete('b:' + d.dataset.id); }
    else if (d.matches && d.matches('details.org')) { if (d.open) open.add('o:' + d.dataset.org); else open.delete('o:' + d.dataset.org); }
  }

  // ---------- Kopfzeile
  const closeMenu = () => { $('#more-menu').open = false; };
  function themeLabel() {
    const t = lsGet(KEY.theme);
    $('#btn-theme').textContent = 'Darstellung: ' + (t === 'light' ? 'hell' : t === 'dark' ? 'dunkel' : 'automatisch');
  }
  function bindTop() {
    $('#sched-select').addEventListener('change', (e) => { openSchedule(e.target.value); });
    $('#sched-event').addEventListener('change', (e) => {
      if (ZPSync.EVENT_RE.test(e.target.value)) sch.eventId = e.target.value; else delete sch.eventId;
      saveNow();
      toast(sch.eventId ? 'Mit der Veranstaltung verknüpft.' : 'Verknüpfung entfernt.');
    });
    $('#sched-name').addEventListener('input', (e) => { sch.name = e.target.value.slice(0, ZP.LIMITS.name); save(); refresh(); clearTimeout(bindTop.t); bindTop.t = setTimeout(() => { saveNow(); renderSelect(); }, 400); });
    $('#sched-name').addEventListener('change', (e) => { if (!sch.name.trim()) { sch.name = 'Zeitplan'; e.target.value = sch.name; } saveNow(); renderSelect(); refresh(); });
    $('#btn-new').addEventListener('click', () => { switchTo(ZP.newSchedule('Neuer Zeitplan')); const n = $('#sched-name'); n.focus(); n.select(); });
    $('#btn-copy').addEventListener('click', async () => { toast((await copyText(ZP.toText(sch, ZP.compute(sch)))) ? 'Zeitplan als Text kopiert.' : 'Kopieren nicht möglich.', false); });
    const doPrint = () => { closeMenu(); setView('out'); window.print(); };
    $('#btn-print').addEventListener('click', doPrint);
    $('#btn-print2').addEventListener('click', doPrint);
    $('#btn-dup').addEventListener('click', () => {
      closeMenu();
      const c = ZP.sanitize(JSON.parse(JSON.stringify(sch)));
      c.id = ZP.uid(); c.name = (sch.name + ' (Kopie)').slice(0, ZP.LIMITS.name); delete c.eventId;
      switchTo(c); toast('Kopie angelegt.');
    });
    $('#btn-export').addEventListener('click', () => { closeMenu(); saveNow(); download('zeitplan-' + slug(sch.name) + '.json', ZP.exportJson(sch)); });
    $('#btn-planer').addEventListener('click', () => { closeMenu(); download('planer-zeitplan-' + slug(sch.name) + '.json', JSON.stringify(ZP.toPlanItems(sch), null, 2)); toast('Datei für den Planer gespeichert.'); });
    $('#btn-import').addEventListener('click', () => { closeMenu(); $('#file-import').click(); });
    $('#file-import').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      if (file.size > ZP.LIMITS.bytes) { toast('Datei zu groß (höchstens 200 KB).', true); return; }
      const rd = new FileReader();
      rd.addEventListener('load', () => {
        try {
          const s = ZP.parseImport(String(rd.result));
          s.id = ZP.uid(); delete s.eventId; // nie einen vorhandenen Zeitplan überschreiben, keine fremde Verknüpfung
          switchTo(s); toast('„' + s.name + '“ importiert.');
        } catch (err) { toast(err.message || 'Import fehlgeschlagen.', true); }
      });
      rd.addEventListener('error', () => toast('Datei konnte nicht gelesen werden.', true));
      rd.readAsText(file);
    });
    $('#btn-example').addEventListener('click', () => { closeMenu(); switchTo(ZP.example()); });
    $('#btn-theme').addEventListener('click', () => {
      const t = lsGet(KEY.theme);
      const next = t === 'light' ? 'dark' : t === 'dark' ? '' : 'light';
      if (next) { lsSet(KEY.theme, next); document.documentElement.setAttribute('data-theme', next); } else { lsDel(KEY.theme); document.documentElement.removeAttribute('data-theme'); }
      themeLabel();
    });
    $('#btn-del').addEventListener('click', async () => {
      closeMenu();
      if (!window.confirm('Zeitplan „' + sch.name + '“ wirklich löschen?' + (remote.on ? ' Er wird auch im Saisonplaner gelöscht.' : '') + ' Das lässt sich nicht rückgängig machen.')) return;
      clearTimeout(saveTimer); saveTimer = null;
      if (remote.on && srvMap()[sch.id] !== undefined) {
        try { await remote.api.del(sch.id); } catch (e) { if (e.status !== 404) { toast('Löschen im Saisonplaner nicht möglich: ' + (e.message || '') + ' Bitte später erneut.', true); return; } }
      }
      setSrv(sch.id, null); setDirty(sch.id, false);
      lsDel(KEY.sch(sch.id));
      const rest = readList().filter((x) => x.id !== sch.id);
      writeList(rest);
      const nextId = rest.sort((a, b) => b.updated - a.updated).map((x) => x.id)[0];
      sch = null;
      if (!nextId || !(await openSchedule(nextId))) switchTo(ZP.newSchedule('Neuer Zeitplan'));
      toast('Zeitplan gelöscht.');
    });
    document.addEventListener('click', (e) => { const m = $('#more-menu'); if (m.open && !m.contains(e.target)) m.open = false; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
    document.querySelectorAll('.view-seg button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
    $('#btn-add-day').addEventListener('click', () => {
      if (sch.days.length >= ZP.LIMITS.days) return;
      const prev = sch.days[sch.days.length - 1];
      let date = '';
      if (prev && /^\d{4}-\d{2}-\d{2}$/.test(prev.date)) { const d = new Date(prev.date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); date = d.toISOString().slice(0, 10); }
      sch.days.push(ZP.newDay(date, prev ? prev.start : '09:00'));
      save(); renderEditor();
    });
  }
  function setView(v) {
    $('#layout').dataset.view = v;
    document.querySelectorAll('.view-seg button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
  }

  // ---------- Start
  function init() {
    const days = $('#days');
    days.addEventListener('input', onInput);
    days.addEventListener('change', onInput);
    days.addEventListener('click', onClick);
    days.addEventListener('click', onHideClick);
    $('#out').addEventListener('click', onHideClick);
    days.addEventListener('toggle', onToggle, true);
    bindTop();
    themeLabel();
    const hashId = (location.hash || '').slice(1);
    const cur = /^[a-z0-9]{4,24}$/.test(hashId) && loadSchedule(hashId) ? hashId : lsGet(KEY.cur);
    const list = readList().sort((a, b) => b.updated - a.updated);
    sch = (cur && loadSchedule(cur)) || list.map((x) => loadSchedule(x.id)).find(Boolean) || null;
    if (sch) lsSet(KEY.cur, sch.id); else { sch = ZP.example(); saveNow(); autoEx = { id: sch.id, json: JSON.stringify(loadSchedule(sch.id)) }; } // von selbst angelegt
    renderSelect();
    renderEditor();
    remote.api = ZPSync.createApi(window.fetch.bind(window), ZP);
    connect();
    window.addEventListener('online', () => { if (remote.on && dirtySet().size) flushPush(); });
    window.addEventListener('pagehide', () => { if (saveTimer) saveNow(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && saveTimer) saveNow(); });
    window.addEventListener('storage', (e) => { if (e.key === KEY.list) renderSelect(); });
  }
  init();
})();
