/*
 * Showcaller im Planer: sekundengenauer Feinablauf je Runde (getrennt vom Tagesablauf), Generator, Live-Bildschirm, Bedien-Link.
 * Nutzt die Hilfen aus app.js ($, esc, api, toast, setData, findEvent, S, L). Adresse: #show?e=<Event>
 */
'use strict';

const SC_COMMON = [['pres', 'Präsentation', 'min'], ['presPause', 'Pause nach Präsentation', 'min'], ['appeal', 'Ergebnis & Einspruchsfrist', 'min']];
const SC_FIELDS = {
  lead: [['climb', 'Kletterzeit', 'min'], ['change', 'Wechsel', 'min'], ['intro', 'Vorstellung je Athlet:in', 's'], ['insp', 'Besichtigung', 'min'], ...SC_COMMON],
  bws: [['boulders', 'Boulder', ''], ['max', 'Zeit je Versuch (max.)', 'min'], ['change', 'Wechsel', 'min'], ['intro', 'Vorstellung je Athlet:in (vor Boulder 1)', 's'],
    ['inspMode', 'Besichtigung', [['per', 'je Boulder'], ['all', 'alle Boulder gleichzeitig']]], ['inspPer', 'Besichtigung je Boulder', 'min'], ['inspAll', 'Besichtigung gesamt', 'min'], ...SC_COMMON],
  bcl: [['boulders', 'Boulder', ''], ['interval', 'Intervall', 'min'], ['pauseSec', 'Pause nach jedem Intervall', 's'], ['rest', 'Ruheintervalle nach jedem Boulder', ''], ['insp', 'Besichtigung', 'min'], ...SC_COMMON],
  sf: [['lanes', 'Bahnen', [[2, 'Speed 2'], [4, 'Speed 4']]], ['intro', 'Vorstellung je Lauf', 's'], ['run', 'Lauf', 's'], ['result', 'Ergebnis', 's'], ['changeSec', 'Wechsel', 's'],
    ['stagePause', 'Pause zwischen den Phasen', 'min'], ['presAt', 'Präsentation', [['medal', 'vor den Medal Races'], ['semi', 'vor dem Halbfinale'], ['start', 'vor Rundenbeginn']]], ...SC_COMMON],
};
const SC_MODES = {
  lead: [['parallel', 'gleichzeitig (jede Kategorie eigene Route)'], ['alt', 'abwechselnd an einer Route'], ['seq', 'nacheinander']],
  bws: [['alt', 'abwechselnd an einer Wand'], ['parallel', 'gleichzeitig (eigene Wände)'], ['seq', 'nacheinander']],
  bcl: [['parallel', 'gleichzeitig (eigene Boulder)'], ['seq', 'nacheinander']],
  sf: [['alt', 'abwechselnd (Medal Races gemeinsam am Schluss)'], ['seq', 'nacheinander']],
};
const SC_HINT = {
  lead: 'Je Startplatz: Klettern, dann Wechsel. Kletterzeit ist der Höchstwert (Lead 2.1: 6 min).',
  bws: 'Je Boulder alle Athlet:innen nacheinander (World Series, 4 min max., Boulder 4.9).',
  bcl: 'Rotationen: Person i ist an Boulder b in Rotation i + (b − 1) × (1 + Ruheintervalle). Der Hinweis zeigt, wer wo klettert.',
  sf: 'K.-o.-Baum nach Quote 4/8/16 (Speed 4 auch 32). Mit Namen in Quali-Reihenfolge stehen im ersten Durchgang die Paarungen (1–16, 8–9 …).',
};

S.sc = { evId: '', round: '', mode: 'edit', draft: null, rev: 0, dirty: false, timer: 0, saving: false, live: null, key: '', zp: null };

function scParseDur(v) {
  v = String(v || '').trim().toLowerCase().replace(',', '.');
  let m;
  if ((m = /^(\d+):([0-5]?\d):([0-5]\d)$/.exec(v))) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  if ((m = /^(\d+):([0-5]?\d)$/.exec(v))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = /^(\d+(?:\.\d+)?)\s*(m|min)$/.exec(v))) return Math.round(Number(m[1]) * 60);
  if ((m = /^(\d+)\s*(s|sek)?$/.exec(v))) return Number(m[1]);
  return null;
}
const scCopy = (x) => JSON.parse(JSON.stringify(x));
function scEvent() { return S.data && findEvent(S.sc.evId); }
function scSaved(ev) { return L.showClean(ev && ev.show) || { rev: 0, rounds: [] }; }
function scRound() { const d = S.sc.draft; return d ? d.rounds.find((r) => r.id === S.sc.round) || d.rounds[0] || null : null; }
function scNewRound(ev, n) {
  return { id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4), title: 'Finale' + (n ? ' ' + (n + 1) : ''), date: ev.start, start: '',
    gen: L.showGenClean({ fmt: 'lead', cats: [{ name: 'Damen', n: 8 }, { name: 'Herren', n: 8 }] }), steps: [] };
}

/** Aufruf aus render(): zeichnet nur neu, wenn sich Event, Runde, Modus oder der gespeicherte Stand von außen geändert haben. */
function renderShow(force) {
  const body = $('#sc-body'), ev = findEvent(S.showEv);
  if (!ev) { scStopLive(); body.innerHTML = '<div class="card empty">Event nicht gefunden. <a href="#woche">Zur Woche</a></div>'; S.sc.key = ''; return; }
  const saved = scSaved(ev);
  if (S.sc.evId !== ev.id || (!S.sc.dirty && saved.rev !== S.sc.rev)) {
    if (S.sc.evId !== ev.id) { scStopLive(); S.sc.mode = S.showLive ? 'live' : 'edit'; }
    S.sc.evId = ev.id; S.sc.draft = scCopy(saved); S.sc.rev = saved.rev; S.sc.dirty = false; force = true;
  }
  if (S.sc.draft.rounds.length && !S.sc.draft.rounds.some((r) => r.id === S.sc.round)) S.sc.round = S.sc.draft.rounds[0].id;
  const key = [ev.id, S.sc.round, S.sc.mode].join('|');
  if (!force && key === S.sc.key && body.firstChild) { scStatus(); if (S.sc.live) S.sc.live.redraw(); return; }
  S.sc.key = key;
  const d = S.sc.draft, r = scRound();
  const tabs = d.rounds.map((x) => `<button type="button" class="ls-chip ${r && x.id === r.id ? 'on' : ''}" data-sc-round="${esc(x.id)}">${esc(x.title)}<small>${x.steps.length ? L.showDur(L.showTimes(x).total) : 'leer'}</small></button>`).join('');
  body.innerHTML = `<div class="day-head">
      <span class="btn-row ls-top"><a class="link-btn" href="#leitstand?e=${esc(ev.id)}">← Tagesübersicht</a>
        <span class="sc-modes" role="group" aria-label="Modus"><button type="button" class="btn sm ${S.sc.mode === 'edit' ? 'primary' : 'ghost'}" data-sc-mode="edit">Bearbeiten</button><button type="button" class="btn sm ${S.sc.mode === 'live' ? 'primary' : 'ghost'}" data-sc-mode="live">▶ Live</button></span></span>
      <h2>${esc(ev.name)}</h2>
      <p class="muted small">Showcaller · sekundengenauer Ablauf je Runde, getrennt vom Tagesablauf <span class="sc-status" id="sc-status"></span></p>
    </div>
    ${S.sc.mode === 'live' ? '<div id="sc-live"></div>' : `
    ${d.rounds.length ? `<div class="ls-chips sc-tabs">${tabs}<button type="button" class="ls-chip sc-add" data-sc-add>+ Runde</button></div>` : ''}
    ${r ? scRoundHtml(ev, r) : '<div class="card pad empty">Noch keine Runde. Leg eine an – der Generator erzeugt die Schritte für Lead-, Boulder- oder Speed-Finale.<div class="btn-row"><button type="button" class="btn primary sm" data-sc-add>+ Runde anlegen</button></div></div>'}
    ${S.data.multiUser ? '' : '<section class="card pad sc-link" id="sc-link"></section>'}`}`;
  if (S.sc.mode === 'live') scStartLive(ev); else { scStopLive(); scLinkCard(ev); scPaintTimes(); }
  scStatus();
}

function scRoundHtml(ev, r) {
  const days = L.calendarDays(ev, S.data.settings).map((x) => x.date);
  if (r.date && !days.includes(r.date)) days.push(r.date);
  const g = r.gen || L.showGenClean({ fmt: 'free' });
  const fmtOpts = Object.entries(L.SHOW_FMT).map(([k, v]) => `<option value="${k}" ${g.fmt === k ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const field = ([k, label, unit]) => {
    if ((k === 'inspPer' && g.inspMode === 'all') || (k === 'inspAll' && g.inspMode !== 'all')) return '';
    if (Array.isArray(unit)) return `<label class="sc-f"><span>${esc(label)}</span><select data-sc-g="${k}">${unit.map(([v, t]) => `<option value="${v}" ${String(g[k]) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
    return `<label class="sc-f"><span>${esc(label)}</span><span class="sc-unit"><input type="number" inputmode="decimal" min="0" step="any" data-sc-g="${k}" value="${esc(g[k])}">${unit ? `<small>${esc(unit)}</small>` : ''}</span></label>`;
  };
  const zp = !S.data.multiUser && ((S.zp && S.zp.byEvent[ev.id]) || []).length;
  const gen = g.fmt === 'free' ? '' : `
      <div class="sc-cats">${g.cats.map((c, i) => `<div class="sc-cat">
        <label class="sc-f"><span>Kategorie</span><input data-sc-c="name" data-i="${i}" maxlength="30" placeholder="z. B. Damen" value="${esc(c.name)}"></label>
        <label class="sc-f sc-n"><span>Anzahl</span><input type="number" min="1" max="${L.SHOW_LIM.n}" data-sc-c="n" data-i="${i}" value="${c.n}"></label>
        <label class="sc-f sc-names"><span>Namen in Startreihenfolge <small class="muted">(optional, eine Zeile je Person)</small></span><textarea rows="2" data-sc-c="names" data-i="${i}" placeholder="leer = Athlet:in 1, 2, …">${esc(c.names.join('\n'))}</textarea></label>
        ${g.cats.length > 1 ? `<button type="button" class="link-btn danger-txt" data-sc-catdel="${i}" aria-label="Kategorie entfernen">✕</button>` : ''}</div>`).join('')}
        ${g.cats.length < L.SHOW_LIM.cats ? '<button type="button" class="link-btn" data-sc-catadd>+ Kategorie</button>' : ''}</div>
      ${g.cats.length > 1 ? `<label class="sc-f"><span>Mehrere Kategorien</span><select data-sc-g="mode">${SC_MODES[g.fmt].map(([v, t]) => `<option value="${v}" ${g.mode === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>` : ''}
      <div class="sc-fields">${SC_FIELDS[g.fmt].map(field).join('')}</div>
      <p class="muted small">${esc(SC_HINT[g.fmt])}</p>
      <div class="btn-row"><button type="button" class="btn primary sm" data-sc-gen>${r.steps.length ? 'Schritte neu erzeugen' : 'Schritte erzeugen'}</button></div>`;
  return `<section class="card pad sc-round">
    <div class="sc-head">
      <label class="sc-f sc-title"><span>Runde</span><input data-sc-r="title" maxlength="80" value="${esc(r.title)}"></label>
      <label class="sc-f"><span>Tag</span><select data-sc-r="date"><option value="">–</option>${days.sort().map((x) => `<option value="${x}" ${r.date === x ? 'selected' : ''}>${esc(L.fmtWd(x))}</option>`).join('')}</select></label>
      <label class="sc-f"><span>Beginn</span><input type="time" data-sc-r="start" value="${esc(r.start)}"></label>
      <button type="button" class="link-btn danger-txt" data-sc-del>Runde löschen</button>
    </div>
    <details class="sc-gen" ${r.steps.length ? '' : 'open'}><summary>Generator${r.steps.length ? ' – Schritte neu erzeugen' : ''}</summary>
      <div class="sc-genrow"><label class="sc-f"><span>Format</span><select data-sc-g="fmt">${fmtOpts}</select></label>
        ${zp ? '<button type="button" class="btn ghost sm" data-sc-zp>Aus Zeitplanrechner …</button>' : ''}</div>
      <div id="sc-zp"></div>
      ${gen}
    </details>
  </section>
  <section class="card sc-steps">
    <div class="sc-sum" id="sc-sum"></div>
    ${r.steps.length ? `<div class="sc-table" role="table" aria-label="Schritte">
      <div class="sc-tr sc-th" role="row"><span>#</span><span>Plan</span><span>Thema</span><span>Schritt</span><span>Dauer</span><span>🔒 fest um</span><span>Hinweis</span><span></span></div>
      ${r.steps.map((s, i) => `<div class="sc-tr" role="row" data-i="${i}">
        <span class="muted sc-no">${i + 1}</span><span class="sc-at" data-sc-at="${i}"></span>
        <select class="sc-kindsel sc-k-${esc(s.kind)}" data-sc-s="kind" data-i="${i}" aria-label="Thema">${Object.entries(L.SHOW_KIND).map(([k, v]) => `<option value="${k}" ${s.kind === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
        <input data-sc-s="text" data-i="${i}" maxlength="${L.SHOW_LIM.text}" value="${esc(s.text)}" aria-label="Schritt ${i + 1}">
        <input class="sc-dur" data-sc-s="sec" data-i="${i}" value="${L.showDur(s.sec)}" inputmode="numeric" aria-label="Dauer (m:ss)">
        <input type="time" class="sc-fixin ${s.fix ? '' : 'sc-nofix'}" data-sc-s="fix" data-i="${i}" value="${esc(s.fix || '')}" aria-label="Fest um (Uhrzeit)">
        <input data-sc-s="cue" data-i="${i}" maxlength="${L.SHOW_LIM.cue}" value="${esc(s.cue || '')}" placeholder="Ansage, wer wo …" aria-label="Hinweis">
        <span class="sc-rowbtns"><button type="button" class="link-btn" data-sc-ins="${i}" title="Schritt darunter einfügen" aria-label="Schritt darunter einfügen">+</button><button type="button" class="link-btn danger-txt" data-sc-sdel="${i}" title="Schritt löschen" aria-label="Schritt löschen">✕</button></span>
      </div>`).join('')}</div>` : ''}
    <div class="btn-row sc-foot"><button type="button" class="btn ghost sm" data-sc-ins="${r.steps.length - 1}">+ Schritt</button>${r.steps.length ? '<button type="button" class="btn ghost sm" data-sc-print>Drucken</button>' : ''}</div>
  </section>`;
}

/** Geplante Uhrzeiten und Summe neu schreiben, ohne die Eingabefelder anzufassen. */
function scPaintTimes() {
  const r = scRound(), sum = $('#sc-sum');
  if (!r || !sum) return;
  const tm = L.showTimes(r), base = /^\d{2}:\d{2}$/.test(r.start) ? Number(r.start.slice(0, 2)) * 3600 + Number(r.start.slice(3)) * 60 : null;
  const clock = (sec) => { const t = ((Math.round(sec) % 86400) + 86400) % 86400; return String(Math.floor(t / 3600)).padStart(2, '0') + ':' + String(Math.floor((t % 3600) / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); };
  $$('[data-sc-at]').forEach((el) => { const i = Number(el.dataset.scAt); el.textContent = base !== null ? clock(base + tm.at[i]) : '+' + L.showDur(tm.at[i]); });
  const late = r.steps.map((s, i) => (s.fix && base !== null && tm.at[i] > (Number(s.fix.slice(0, 2)) * 3600 + Number(s.fix.slice(3)) * 60) - base ? s : null)).filter(Boolean);
  sum.innerHTML = r.steps.length ? `<b>${r.steps.length} Schritte · ${L.showDur(tm.total)}</b>${base !== null ? ` · ${esc(r.start)}–${clock(base + tm.total).slice(0, 5)}` : ' · ohne Beginn: Zeiten ab Rundenstart'}${late.length ? ` <span class="warn-txt">· ⚠ ${esc(late[0].text)} schafft die feste Zeit ${esc(late[0].fix)} nicht</span>` : ''}`
    : '<span class="muted">Noch keine Schritte – oben im Generator erzeugen oder „+ Schritt“.</span>';
  const tab = $(`[data-sc-round="${r.id}"] small`);
  if (tab) tab.textContent = r.steps.length ? L.showDur(tm.total) : 'leer';
}
function scStatus() {
  const el = $('#sc-status');
  if (el) el.textContent = S.sc.saving ? '· speichert …' : S.sc.dirty ? '· nicht gespeichert' : S.sc.rev ? '· gespeichert' : '';
}
function scChanged(redraw) {
  S.sc.dirty = true;
  clearTimeout(S.sc.timer);
  S.sc.timer = setTimeout(scSave, 1200);
  if (redraw) renderShow(true); else { scPaintTimes(); scStatus(); }
}
async function scSave() {
  clearTimeout(S.sc.timer);
  if (!S.sc.dirty || S.sc.saving || !S.sc.draft) return true;
  const id = S.sc.evId, draft = S.sc.draft;
  S.sc.saving = true; scStatus();
  try {
    const j = await api('PUT', `/api/events/${id}/show`, { show: draft, baseRev: S.sc.rev });
    const ev = j.events.find((e) => e.id === id);
    S.sc.rev = scSaved(ev).rev;
    if (S.sc.draft === draft) S.sc.dirty = false; // während des Speicherns weiter getippt → bleibt ungespeichert
    S.sc.saving = false;
    setData(j);
    if (S.sc.dirty) scChanged(false);
    return true;
  } catch (e) {
    S.sc.saving = false;
    if (e.status === 409) {
      toast('Der Showcaller wurde woanders geändert – deine letzten Änderungen sind nicht gespeichert.', true, { label: 'Neu laden', fn: () => { S.sc.dirty = false; S.sc.rev = -1; location.reload(); } });
    } else toast(e.message, true);
    scStatus();
    return false;
  }
}

// ---------- Live
function scStartLive(ev) {
  const el = $('#sc-live');
  if (S.sc.live) S.sc.live.destroy();
  const rounds = () => scSaved(findEvent(S.sc.evId)).rounds;
  S.sc.live = ShowLive.mount(el, {
    rounds, round: (id) => rounds().find((r) => r.id === id) || null,
    send: (b) => scLiveFetch('POST', b), poll: () => scLiveFetch('GET'), toast,
  });
  S.sc.live.refresh();
  S.sc.live.redraw();
}
function scStopLive() { if (S.sc.live) { S.sc.live.destroy(); S.sc.live = null; } }
async function scLiveFetch(method, body) {
  const res = await fetch(`/api/events/${S.sc.evId}/show/live`, {
    method, credentials: 'same-origin', redirect: 'manual', cache: 'no-store',
    headers: { 'X-Planer': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 302) { sessionExpired(true); throw new Error('Abgemeldet – bitte neu anmelden.'); }
  const j = /json/i.test(res.headers.get('content-type') || '') ? await res.json() : null;
  if (!res.ok || !j) { const e = new Error((j && j.error) || 'Fehler ' + res.status); e.data = j; throw e; }
  return j;
}

// ---------- Bedien-Link (wie Team-Link: Link + Passwort, nur als Hash; sieht nur den Showcaller)
function scLinkCard(ev) {
  const box = $('#sc-link');
  if (!box) return;
  if (S.data.mode === 'cloud' && !S.data.shareOrigin) { box.innerHTML = '<p class="muted small"><b>Bedien-Link:</b> Die Teilen-Seite ist in dieser Installation noch nicht eingerichtet.</p>'; return; }
  const origin = S.data.shareOrigin || location.origin, sl = ev.showLink, until = L.teamLinkUntil(ev), over = L.todayIso() > until;
  const np = S.newShowPw && S.newShowPw.id === ev.id ? S.newShowPw.pw : '';
  const what = 'Eine andere Person (z. B. Moderation oder Wettkampfleitung) bedient den Showcaller über einen eigenen Link mit Passwort: Weiter, Zurück, Pause und ±30 s. Sie sieht nur den Eventnamen und den Feinablauf – keine Preise, Notizen, Kontakte, Team, Hotel oder den Tagesablauf – und kann am Ablauf nichts ändern. Du siehst denselben Stand.';
  const local = S.data.mode === 'cloud' ? '' : '<p class="small warn-txt">Lokale Version: Der Link funktioniert nur auf diesem Mac.</p>';
  if (!sl) {
    box.innerHTML = `<div class="tl-line"><span><b>Bedien-Link</b> <span class="muted small">· aus</span></span>${over ? '<span class="muted small">Event ist vorbei</span>' : '<button type="button" class="btn ghost sm" data-sl="on">Freischalten</button>'}</div>
      <details class="tl-more"><summary>Was sieht die Person?</summary><p class="muted small">${what} ${over ? '' : `Schaltet sich am ${esc(L.fmtWd(until))} automatisch ab.`}</p></details>${local}`;
    return;
  }
  if (over) { box.innerHTML = `<div class="tl-line"><span><b>Bedien-Link</b> <span class="muted small">· am ${esc(L.fmtWd(until))} abgelaufen</span></span><button type="button" class="link-btn danger-txt" data-sl="off">Link löschen</button></div>`; return; }
  box.innerHTML = `<div class="tl-line"><span><b>Bedien-Link</b> <span class="tl-on">an</span> <span class="muted small">bis ${esc(L.fmtWd(until))}</span></span></div>${local}
    <div class="btn-row"><button type="button" class="btn ghost sm" data-sl="copy" data-link="${esc(origin + '/teilen/show/' + sl.token)}">Link kopieren</button>
      <button type="button" class="btn ghost sm" data-sl="pw">Neues Passwort</button>
      <button type="button" class="link-btn danger-txt" data-sl="off">Ausschalten</button></div>
    ${np ? `<div class="cl-add share-newpw"><input readonly value="${esc(np)}" aria-label="Passwort für den Bedien-Link"><button type="button" class="btn ghost sm" data-sl="copypw">Passwort kopieren</button></div>
    <p class="small">Passwort – wird nur jetzt angezeigt. Link und Passwort am besten getrennt schicken.</p>` : ''}
    <details class="tl-more"><summary>Was sieht die Person?</summary><p class="muted small">${what}</p></details>`;
}
async function scLinkAction(b) {
  const id = S.sc.evId, k = b.dataset.sl;
  try {
    if (k === 'copy' || k === 'copypw') {
      try { await copyText(k === 'copy' ? b.dataset.link : b.previousElementSibling.value); } catch { toast('Kopieren nicht möglich', true); return; }
      toast(k === 'copy' ? 'Link kopiert – das Passwort schickst du am besten getrennt' : 'Passwort kopiert');
      return;
    }
    if (k === 'off') {
      if (!confirm('Bedien-Link ausschalten? Der Link funktioniert dann sofort nicht mehr.')) return;
      setData(await api('DELETE', `/api/events/${id}/showlink`));
      S.newShowPw = null; toast('Bedien-Link ist aus');
    } else if (k === 'on' || k === 'pw') {
      if (k === 'pw' && !confirm('Neues Passwort setzen? Das alte gilt sofort nicht mehr. Der Link bleibt gleich.')) return;
      const pw = randomPassword();
      setData(await api('POST', `/api/events/${id}/showlink`, { password: pw }));
      S.newShowPw = { id, pw };
      toast(k === 'on' ? 'Bedien-Link ist an – Link und Passwort jetzt kopieren' : 'Neues Passwort gesetzt');
    }
  } catch (err) { toast(err.message, true); }
  const ev = findEvent(id);
  if (ev) scLinkCard(ev);
}

// ---------- Aus dem Zeitplanrechner (nur eigener Planer): Runde wählen → Generator vorbelegen
async function scZpOpen() {
  const box = $('#sc-zp'), ev = scEvent();
  if (!box || !ev) return;
  box.innerHTML = '<p class="muted small">Zeitplan wird geladen …</p>';
  try {
    const list = [];
    for (const z of (S.zp.byEvent[ev.id] || []).slice(0, 3)) {
      const res = await fetch('/api/zeitplan-rounds/' + z.id, { credentials: 'same-origin', redirect: 'manual', cache: 'no-store', headers: { 'X-Planer': '1' } });
      if (!res.ok || !/json/i.test(res.headers.get('content-type') || '')) throw new Error('Zeitplan nicht erreichbar');
      const j = await res.json();
      for (const r of (Array.isArray(j.rounds) ? j.rounds : []).slice(0, 60)) { const m = L.showFromZp(r); if (m) list.push(m); }
    }
    S.sc.zp = list;
    if (!list.length) { box.innerHTML = '<p class="small">Im verknüpften Zeitplan gibt es keine passende Runde (Lead, Boulder World Series/Classic/Intervall, Speed-Finale).</p>'; return; }
    box.innerHTML = `<div class="sc-genrow"><label class="sc-f"><span>Runde aus dem Zeitplan</span><select id="sc-zp-sel">${list.map((m, i) => `<option value="${i}">${esc(m.title)}${m.date ? ' · ' + esc(L.fmtWd(m.date)) : ''}${m.start ? ' · ' + esc(m.start) : ''}</option>`).join('')}</select></label>
      <button type="button" class="btn ghost sm" data-sc-zptake>Übernehmen</button></div>
      <p class="muted small">Übernimmt Format, Kategorien mit Anzahl, Zeiten, Tag und Beginn. Danach kannst du Namen und Sekunden ergänzen und die Schritte erzeugen.</p>`;
  } catch (e) { box.innerHTML = `<p class="small warn-txt">${esc(e.message || 'Zeitplan nicht erreichbar')}</p>`; }
}

function scPrint() {
  const r = scRound(), ev = scEvent();
  if (!r || !ev) return;
  const tm = L.showTimes(r), base = /^\d{2}:\d{2}$/.test(r.start) ? Number(r.start.slice(0, 2)) * 3600 + Number(r.start.slice(3)) * 60 : null;
  const clock = (sec) => { const t = ((Math.round(sec) % 86400) + 86400) % 86400; return String(Math.floor(t / 3600)).padStart(2, '0') + ':' + String(Math.floor((t % 3600) / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); };
  let box = $('#day-print');
  if (!box) { box = document.createElement('div'); box.id = 'day-print'; document.body.append(box); }
  box.innerHTML = `<header><h1>${esc(ev.name)} – ${esc(r.title)}</h1><p>${r.date ? esc(L.fmtWd(r.date)) + ' · ' : ''}Showcaller · ${r.steps.length} Schritte · ${L.showDur(tm.total)}</p></header>
    <table class="dp-plan sc-print"><thead><tr><th>Zeit</th><th>Dauer</th><th>Schritt</th><th>Hinweis</th></tr></thead><tbody>${r.steps.map((s, i) => `<tr><td>${base !== null ? clock(base + tm.at[i]) : '+' + L.showDur(tm.at[i])}${s.fix ? ' 🔒' : ''}</td><td>${L.showDur(s.sec)}</td><td>${esc(s.text)}</td><td>${esc(s.cue || '')}</td></tr>`).join('')}</tbody></table>`;
  document.body.classList.add('print-day');
  const done = () => { document.body.classList.remove('print-day'); box.innerHTML = ''; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

// ---------- Ereignisse
function scBind() {
  const body = $('#sc-body');
  body.addEventListener('click', async (e) => {
    const t = e.target, d = S.sc.draft, r = scRound(), ev = scEvent();
    let b;
    if ((b = t.closest('[data-sc-mode]'))) {
      const m = b.dataset.scMode;
      if (m === S.sc.mode) return;
      if (m === 'live' && S.sc.dirty && !(await scSave())) return;
      S.sc.mode = m; S.showLive = m === 'live';
      history.replaceState(null, '', '#show?e=' + S.sc.evId + (m === 'live' ? '&live=1' : ''));
      renderShow(true);
    } else if ((b = t.closest('[data-sc-round]'))) { S.sc.round = b.dataset.scRound; renderShow(true); }
    else if (t.closest('[data-sc-add]')) {
      if (!ev || d.rounds.length >= L.SHOW_LIM.rounds) { toast(`Höchstens ${L.SHOW_LIM.rounds} Runden`, true); return; }
      const nr = scNewRound(ev, d.rounds.length); d.rounds.push(nr); S.sc.round = nr.id; scChanged(true);
    } else if (t.closest('[data-sc-del]') && r) {
      if (!confirm(`Runde „${r.title}“ mit ${r.steps.length} Schritten löschen?`)) return;
      d.rounds = d.rounds.filter((x) => x !== r); S.sc.round = d.rounds[0] ? d.rounds[0].id : ''; scChanged(true);
    } else if (t.closest('[data-sc-catadd]') && r) { r.gen.cats.push({ name: '', n: 8, names: [] }); scChanged(true); }
    else if ((b = t.closest('[data-sc-catdel]')) && r) { r.gen.cats.splice(Number(b.dataset.scCatdel), 1); scChanged(true); }
    else if (t.closest('[data-sc-gen]') && r) {
      const steps = L.showGen(r.gen);
      if (!steps.length) { toast('Mit diesen Angaben entstehen keine Schritte (Speed braucht mindestens 4 Athlet:innen).', true); return; }
      if (r.steps.length && !confirm(`Die ${r.steps.length} vorhandenen Schritte werden ersetzt (auch eigene Änderungen). Weiter?`)) return;
      const total = d.rounds.reduce((a, x) => a + (x === r ? 0 : x.steps.length), 0);
      if (steps.length > L.SHOW_LIM.steps || total + steps.length > L.SHOW_LIM.total) { toast(`Zu viele Schritte (${steps.length}) – höchstens ${L.SHOW_LIM.steps} je Runde und ${L.SHOW_LIM.total} insgesamt.`, true); return; }
      r.steps = steps; scChanged(true); toast(`${steps.length} Schritte erzeugt · ${L.showDur(L.showTimes(r).total)}`);
    } else if ((b = t.closest('[data-sc-ins]')) && r) {
      if (r.steps.length >= L.SHOW_LIM.steps) { toast(`Höchstens ${L.SHOW_LIM.steps} Schritte je Runde`, true); return; }
      const i = Number(b.dataset.scIns) + 1;
      r.steps.splice(i, 0, { id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4), kind: 'item', text: 'Neuer Schritt', sec: 60 });
      scChanged(true);
      const inp = $(`[data-sc-s="text"][data-i="${i}"]`); if (inp) { inp.focus(); inp.select(); }
    } else if ((b = t.closest('[data-sc-sdel]')) && r) { r.steps.splice(Number(b.dataset.scSdel), 1); scChanged(true); }
    else if (t.closest('[data-sc-zp]')) scZpOpen();
    else if (t.closest('[data-sc-zptake]') && r) {
      const m = S.sc.zp && S.sc.zp[Number($('#sc-zp-sel').value)];
      if (!m) return;
      Object.assign(r, { title: m.title || r.title, date: m.date || r.date, start: m.start || r.start, gen: m.gen });
      scChanged(true); toast('Aus dem Zeitplan übernommen – jetzt Namen ergänzen und Schritte erzeugen');
    } else if (t.closest('[data-sc-print]')) scPrint();
    else if ((b = t.closest('[data-sl]'))) scLinkAction(b);
  });
  body.addEventListener('change', (e) => {
    const t = e.target, r = scRound();
    if (!r) return;
    if (t.dataset.scR) { r[t.dataset.scR] = t.value; if (t.dataset.scR === 'title') r.title = t.value.trim().slice(0, 80) || 'Runde'; scChanged(t.dataset.scR === 'title'); return; }
    if (t.dataset.scG) {
      const k = t.dataset.scG;
      if (k === 'fmt') { r.gen = L.showGenClean({ fmt: t.value, cats: (r.gen && r.gen.cats) || [] }); scChanged(true); return; }
      r.gen[k] = k === 'mode' || k === 'inspMode' || k === 'presAt' ? t.value : Number(String(t.value).replace(',', '.'));
      r.gen = L.showGenClean(r.gen);
      scChanged(k === 'inspMode' || k === 'lanes');
      return;
    }
    if (t.dataset.scC) {
      const c = r.gen.cats[Number(t.dataset.i)]; if (!c) return;
      if (t.dataset.scC === 'names') { c.names = t.value.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, L.SHOW_LIM.n); if (c.names.length > c.n) { c.n = c.names.length; } }
      else c[t.dataset.scC] = t.dataset.scC === 'n' ? Number(t.value) : t.value;
      r.gen = L.showGenClean(r.gen);
      scChanged(t.dataset.scC === 'names');
      return;
    }
    if (t.dataset.scS) {
      const s = r.steps[Number(t.dataset.i)]; if (!s) return;
      const k = t.dataset.scS;
      if (k === 'sec') {
        const v = scParseDur(t.value);
        if (v === null || v > L.SHOW_LIM.sec) { toast('Dauer als m:ss eingeben, z. B. 1:30 (höchstens 2 Stunden)', true); t.value = L.showDur(s.sec); return; }
        s.sec = v; t.value = L.showDur(v);
      } else if (k === 'fix') { if (t.value) s.fix = t.value; else delete s.fix; t.classList.toggle('sc-nofix', !t.value); }
      else if (k === 'cue') { if (t.value.trim()) s.cue = t.value.trim(); else delete s.cue; }
      else if (k === 'kind') {
        // Text war nur der Name des alten Themas (oder neu) → neuen Namen übernehmen
        const old = L.SHOW_KIND[s.kind] || '';
        if (!s.text || s.text === old || s.text === 'Neuer Schritt' || s.text === 'Punkt') { s.text = L.SHOW_KIND[t.value] || s.text; const ti = t.parentNode.querySelector('[data-sc-s="text"]'); if (ti) ti.value = s.text; }
        s.kind = L.SHOW_KIND[t.value] ? t.value : 'item';
        t.className = 'sc-kindsel sc-k-' + s.kind;
      }
      else s.text = t.value.trim() || 'Punkt';
      scChanged(false);
    }
  });
  // Ungespeichertes beim Verlassen der Seite sichern
  window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#show')) { scStopLive(); S.sc.key = ''; if (S.sc.dirty) scSave(); } });
  window.addEventListener('beforeunload', (e) => { if (S.sc.dirty) { e.preventDefault(); e.returnValue = ''; } });
}
document.addEventListener('DOMContentLoaded', scBind);
