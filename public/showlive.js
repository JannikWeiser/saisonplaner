/*
 * Showcaller – Live-Bildschirm (gemeinsam für den Planer und den Bedien-Link auf der Teilen-Seite).
 * Zeigt den aktuellen Schritt mit Restzeit, „Als Nächstes“, Verzug und nächsten festen Punkt; Weiter / Zurück / Pause / ±30 s.
 * Kennt keine Adressen: Daten holt und sendet die einbindende Seite (opts.send). Nutzertext wird immer maskiert.
 */
(function (root) {
  'use strict';
  const L = root.Lib;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hm = (ms) => { const d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const lage = (late) => (Math.abs(late) < 15 ? 'im Plan' : late > 0 ? L.showDur(late) + ' hinter Plan' : L.showDur(-late) + ' vor Plan');
  const lageCls = (late) => (Math.abs(late) < 15 ? '' : late > 0 ? 'late' : 'early');
  const fixText = (nf) => (nf ? `🔒 ${esc(nf.fix)} ${esc(nf.text)} · ${nf.slack >= 0 ? L.showDur(nf.slack) + ' Puffer' : L.showDur(-nf.slack) + ' zu spät'}` : '');

  /**
   * Bindet den Live-Bildschirm an ein Element.
   * opts.round(id) → Runde; opts.rounds() → alle Runden; opts.send(body) → Promise<{ live, now }> (wirft bei Fehler, err.data = Antwort);
   * opts.poll() → Promise<{ live, now }>; opts.toast(msg, err); opts.pick → Runden-Auswahl anzeigen (Bedien-Link).
   */
  function mount(el, opts) {
    const M = { st: null, off: 0, busy: false, timer: 0, poller: 0, sel: '', wake: null, sig: '' };
    const now = () => Date.now() + M.off;
    const take = (j) => { if (!j) return; if (Number.isFinite(j.now)) M.off = j.now - Date.now(); M.st = j.live || null; if (M.st && M.st.round) M.sel = M.st.round; draw(true); };
    const cur = () => (M.st ? opts.round(M.st.round) : null);

    async function op(name, extra) {
      if (M.busy) return;
      M.busy = true; el.classList.add('busy');
      try {
        take(await opts.send({ op: name, from: M.st ? M.st.idx : -1, ...(extra || {}) }));
      } catch (e) {
        if (e && e.data && 'live' in e.data) take(e.data);
        opts.toast((e && e.message) || 'Nicht geklappt – bitte erneut versuchen', true);
      } finally { M.busy = false; el.classList.remove('busy'); }
    }
    function wake(on) {
      try {
        if (on && !M.wake && navigator.wakeLock) navigator.wakeLock.request('screen').then((w) => { M.wake = w; w.addEventListener('release', () => { M.wake = null; }); }).catch(() => {});
        if (!on && M.wake) { M.wake.release().catch(() => {}); M.wake = null; }
      } catch { /* ohne Bildschirmsperre-Schutz weiter */ }
    }
    function startHtml() {
      const list = opts.rounds().filter((r) => r.steps.length);
      if (!list.length) return '<div class="card pad empty">Noch keine Runde mit Schritten. Erst im Bearbeiten-Modus Schritte erzeugen.</div>';
      const sel = list.find((r) => r.id === M.sel) || list[0];
      const tm = L.showTimes(sel);
      return `<div class="sc-start card pad">
        ${list.length > 1 ? `<div class="ls-chips">${list.map((r) => `<button type="button" class="ls-chip ${r === sel ? 'on' : ''}" data-sc-sel="${esc(r.id)}">${esc(r.title)}</button>`).join('')}</div>` : ''}
        <h3>${esc(sel.title)}</h3>
        <p class="muted small">${sel.steps.length} Schritte · ${L.showDur(tm.total)}${sel.start ? ` · geplant ${esc(sel.start)}–${esc(L.addMinutes(sel.start, Math.round(tm.total / 60)))}` : ''}</p>
        <ol class="sc-preview">${sel.steps.slice(0, 4).map((s) => `<li>${esc(s.text)} <small class="muted">${L.showDur(s.sec)}</small></li>`).join('')}${sel.steps.length > 4 ? '<li class="muted">…</li>' : ''}</ol>
        <button type="button" class="btn primary sc-go" data-sc="start" data-round="${esc(sel.id)}">▶ Runde starten</button>
      </div>`;
    }
    function draw(full) {
      const r = cur();
      if (!M.st || !r) {
        wake(false);
        if (full || M.sig !== 'start') { M.sig = 'start'; el.innerHTML = startHtml(); }
        return;
      }
      const v = L.showLive(r, M.st, now());
      wake(!v.done && !v.paused);
      const sig = [M.st.v, r.id, v.idx, v.done, v.paused, r.steps.length].join('|');
      if (full || sig !== M.sig) {
        M.sig = sig;
        const s = v.step;
        el.innerHTML = `<div class="sc-live ${v.paused && !v.done ? 'paused' : ''} ${v.done ? 'done' : ''}">
          <div class="sc-top"><span class="sc-round">${esc(r.title)} · <span data-sc-pos>${v.done ? 'beendet' : `Schritt ${v.idx + 1} von ${v.n}`}</span></span>
            <b class="sc-lage" data-sc-lage></b><span class="muted small" data-sc-end></span></div>
          ${v.done ? '<div class="sc-cur">Runde beendet</div>' : `
          <div class="sc-kind">${esc(s.kind === 'item' || s.text.toLowerCase() === (L.SHOW_KIND[s.kind] || '').toLowerCase() ? '' : L.SHOW_KIND[s.kind] || '')}${s.fix ? ` · 🔒 ${esc(s.fix)}` : ''}${v.paused ? ' · <b>Pause</b>' : ''}</div>
          <div class="sc-cur">${esc(s.text)}</div>
          ${s.cue ? `<div class="sc-cue">${esc(s.cue)}</div>` : ''}
          <div class="sc-clock" data-sc-clock></div>
          <progress class="sc-bar" data-sc-bar max="1" value="0" aria-label="Fortschritt des Schritts"></progress>
          ${v.next ? `<div class="sc-next"><small>Als Nächstes · ${L.showDur(v.next.sec)}</small><span>${esc(v.next.text)}</span>${v.next.cue ? `<small class="muted">${esc(v.next.cue)}</small>` : ''}</div>` : '<div class="sc-next"><small>Als Nächstes</small><span>Ende der Runde</span></div>'}`}
          <div class="sc-fix" data-sc-fix></div>
          <div class="sc-btns">
            <button type="button" class="btn ghost" data-sc="prev" ${!v.done && v.idx === 0 ? 'disabled' : ''} title="Pfeil links">◀ Zurück</button>
            ${v.done ? '<button type="button" class="btn ghost" data-sc="stop">Beenden</button>' : `
            <button type="button" class="btn ghost" data-sc="minus" title="30 Sekunden weniger">−30 s</button>
            <button type="button" class="btn ghost" data-sc="${v.paused ? 'resume' : 'pause'}" title="Taste P">${v.paused ? '▶ Fortsetzen' : '❚❚ Pause'}</button>
            <button type="button" class="btn ghost" data-sc="plus" title="30 Sekunden mehr">+30 s</button>
            <button type="button" class="btn primary sc-go" data-sc="next" title="Leertaste oder Pfeil rechts">${v.idx === v.n - 1 ? 'Runde beenden ✓' : 'Weiter ▶'}</button>`}
          </div>
          ${v.done ? '' : '<p class="sc-stop"><button type="button" class="link-btn danger-txt" data-sc="stop">Live beenden</button></p>'}
        </div>`;
      }
      tick(v);
    }
    function tick(v) {
      const q = (k) => el.querySelector('[data-sc-' + k + ']');
      const box = el.querySelector('.sc-live');
      if (!box) return;
      const over = !v.done && v.remain < 0;
      box.classList.toggle('over', over);
      box.classList.toggle('soon', !v.done && v.remain >= 0 && v.remain <= 10);
      const c = q('clock');
      if (c) c.textContent = over ? '+' + L.showDur(-v.remain) : L.showDur(Math.ceil(v.remain));
      const b = q('bar');
      if (b) { b.max = Math.max(1, v.len); b.value = Math.min(v.len, v.elapsed); }
      const lg = q('lage');
      if (lg) { lg.textContent = lage(v.late); lg.className = 'sc-lage ' + lageCls(v.late); }
      const e = q('end');
      if (e) e.textContent = v.done ? '' : 'Ende ca. ' + hm(v.end) + (v.rel ? ' · Verzug ab Start gerechnet' : '');
      const f = q('fix');
      if (f) { f.innerHTML = fixText(v.nf); f.className = 'sc-fix ' + (v.nf && v.nf.slack < 0 ? 'late' : ''); }
    }
    el.addEventListener('click', (e) => {
      const sel = e.target.closest('[data-sc-sel]');
      if (sel) { M.sel = sel.dataset.scSel; draw(true); return; }
      const b = e.target.closest('[data-sc]');
      if (!b || b.disabled) return;
      const k = b.dataset.sc;
      if (k === 'start') {
        if (M.st && !confirm('Es läuft schon eine Runde. Neu starten?')) return;
        op('start', { round: b.dataset.round });
      } else if (k === 'stop') {
        if (!confirm('Live beenden? Der Stand wird zurückgesetzt.')) return;
        op('stop');
      } else op(k);
    });
    const onKey = (e) => {
      if (!el.isConnected || el.offsetParent === null || !M.st || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.closest && e.target.closest('input, textarea, select, button, a, dialog')) return; // Taste gehört dem Feld/Knopf
      const v = L.showLive(cur(), M.st, now());
      if (!v) return;
      const k = e.key, stop = () => { e.preventDefault(); e.stopImmediatePropagation(); }; // Tasten gehören hier dem Showcaller (z. B. nicht P = Privat-Modus)
      if (k === ' ' || k === 'ArrowRight' || k === 'Enter') { stop(); if (!v.done) op('next'); }
      else if (k === 'ArrowLeft') { stop(); op('prev'); }
      else if (k === 'p' || k === 'P') { stop(); if (!v.done) op(v.paused ? 'resume' : 'pause'); }
    };
    window.addEventListener('keydown', onKey, true); // vor den Tasten der Seite
    async function refresh() {
      if (M.busy || document.visibilityState === 'hidden') return;
      try { take(await opts.poll()); } catch { /* nächster Versuch beim nächsten Takt */ }
    }
    M.timer = setInterval(() => { if (el.isConnected && M.st) draw(false); }, 250);
    M.poller = setInterval(refresh, 3000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
    return {
      set: take,
      redraw: () => draw(true),
      refresh,
      destroy() { clearInterval(M.timer); clearInterval(M.poller); window.removeEventListener('keydown', onKey, true); wake(false); },
    };
  }
  root.ShowLive = { mount, lage };
})(typeof globalThis !== 'undefined' ? globalThis : this);
