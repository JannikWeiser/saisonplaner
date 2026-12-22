'use strict';
/* Saisonplaner – Oberfläche */
const L = window.Lib;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');
const isHttps = (u) => /^https:\/\/\S+$/i.test(String(u || '').trim());
/** Anbieter eines Ordner-Links als Knopf-Text. */
function folderName(u) {
  let h = '';
  try { h = new URL(u.trim()).hostname.toLowerCase(); } catch { return 'Ordner'; }
  if (/(^|\.)(1drv\.ms|onedrive\.live\.com|sharepoint\.com)$/.test(h)) return 'OneDrive';
  if (/(^|\.)drive\.google\.com$/.test(h)) return 'Google Drive';
  if (/(^|\.)dropbox\.com$/.test(h)) return 'Dropbox';
  return 'Ordner';
}
/** Ordner + Dokumente eines Events als Buttons (nur https). */
function docButtons(ev, cls = 'btn ghost sm') {
  const d = ev.docs || {}, a = (u, t) => `<a class="${cls}" href="${esc(u.trim())}" target="_blank" rel="noopener noreferrer">${esc(t)} ↗</a>`;
  const fs = [d.folder, d.folder2].filter(isHttps), names = fs.map(folderName);
  return fs.map((u, i) => a(u, names[i] + (names.indexOf(names[i]) !== i ? ' 2' : ''))).join('') + (d.links || []).filter((x) => isHttps(x.url)).map((x) => a(x.url, x.name || 'Dokument')).join('');
}

const S = {
  data: null, conf: null, year: null, view: 'jahr', filter: 'all', search: '',
  form: null, blForm: null, popDate: null,
  todoEvent: 'all', todoDone: false, tpl: null, tplKey: 'delegate', tplDirty: false,
};

// ---------------------------------------------------------------- API
async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method, credentials: 'same-origin', redirect: 'manual',
      headers: { 'X-Planer': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(navigator.onLine === false ? 'Offline – nichts gespeichert. Bitte mit Netz erneut versuchen.' : 'Keine Verbindung zum Planer – bitte erneut versuchen.');
  }
  // Cloudflare Access leitet nach Ablauf der Anmeldung um: dann neu laden statt kryptischer Fehler
  // (403 als HTML-Seite = Token vom Worker abgelehnt, z. B. gerade abgelaufen; eigene Fehler kommen immer als JSON)
  if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 302
    || (res.status === 403 && !/json/i.test(res.headers.get('content-type') || ''))) {
    sessionExpired(url !== '/api/ping');
    const e = new Error('Abgemeldet – bitte neu anmelden.'); e.status = 401; throw e;
  }
  const j = await res.json().catch(() => null);
  if (!res.ok) { const e = new Error((j && j.error) || 'Fehler ' + res.status); e.status = res.status; throw e; }
  if (!j) throw new Error('Unerwartete Antwort – Seite neu laden.');
  // Eigene Änderungen am gerade geöffneten Event (Abhaken, Material …) zählen nicht als fremde Änderung
  if (method !== 'GET' && S.form && S.form.id && url.startsWith('/api/events/' + S.form.id)) {
    const ev = j.event || (j.events || []).find((e) => e.id === S.form.id);
    if (ev && Number(ev.rev) === (Number(S.form.rev) || 0) + 1) S.form.rev = ev.rev;
  }
  return j;
}

// ---------------------------------------------------------------- Anmeldung abgelaufen
const DRAFT_KEY = 'planer:draft';
/** Hinweis „Du wurdest abgemeldet“. Beim ersten Mal immer, danach nur bei eigenen Aktionen (nicht beim Hintergrund-Ping). */
function sessionExpired(byUser) {
  const d = $('#dlg-session');
  if (d.open || (S.expired && !byUser)) return;
  S.expired = true;
  const ev = $('#dlg-event').open && S.form;
  $('#session-note').textContent = [
    ev ? 'Deine Eingaben im offenen Event werden mitgenommen und nach der Anmeldung wieder geöffnet – dann nur noch speichern.' : '',
    S.setDirty || S.tplDirty ? 'Ungespeicherte Einstellungen gehen beim Neuladen verloren.' : '',
  ].filter(Boolean).join(' ');
  d.showModal();
  $('#session-relogin').focus();
}
/** Offenes Event nur in diesem Tab zwischenspeichern (sessionStorage), dann neu laden → Cloudflare-Anmeldung. */
function relogin() {
  try { if ($('#dlg-event').open && S.form) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ at: Date.now(), ev: readEventForm() })); } catch { /* privat */ }
  location.reload();
}
/** Nach dem Neuladen: zwischengespeichertes Event wieder öffnen (einmalig, höchstens 24 h alt). */
function restoreDraft() {
  let d = null;
  try { d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null'); sessionStorage.removeItem(DRAFT_KEY); } catch { return; }
  if (!d || !d.ev || typeof d.ev !== 'object' || !(Date.now() - d.at < 86400000)) return;
  if (d.ev.id && !findEvent(d.ev.id)) { toast('Das Event wurde inzwischen gelöscht – Entwurf verworfen', true); return; }
  openEvent(d.ev, 'Wiederhergestellt – bitte speichern');
  S.formSig = 'wiederhergestellt'; // gilt als ungespeichert → Schließen fragt nach
}

// ---------- Zeitplanrechner (zeitplan.comptools.cloud): Links zu verknüpften Zeitplänen, nur lesen. Ohne Rechner (lokal, Clon) bleibt alles leer.
S.zp = { origin: '', byEvent: {} };
async function loadZeitplanLinks() {
  try {
    const res = await fetch('/api/zeitplan-links', { credentials: 'same-origin', redirect: 'manual', cache: 'no-store', headers: { 'X-Planer': '1' } });
    if (!res.ok || !/json/i.test(res.headers.get('content-type') || '')) return;
    const j = await res.json();
    const origin = typeof j.origin === 'string' && /^https:\/\/[a-z0-9.-]+$/.test(j.origin) ? j.origin : '';
    const byEvent = {};
    for (const x of (origin && Array.isArray(j.items) ? j.items : []).slice(0, 200)) {
      if (!x || !/^[a-z0-9]{4,24}$/.test(x.id || '') || !/^[A-Za-z0-9_-]{1,64}$/.test(x.eventId || '')) continue;
      (byEvent[x.eventId] = byEvent[x.eventId] || []).push({ id: x.id, name: String(x.name || 'Zeitplan').slice(0, 80), updated: String(x.updated || '') });
    }
    const sig = JSON.stringify([origin, byEvent]);
    if (sig === S.zp.sig) return;
    S.zp = { origin, byEvent, sig };
    if (S.data) render();
  } catch { /* kein Rechner – nichts anzeigen */ }
}
/** Links „⏱ Zeitplan ↗“ zu den Zeitplänen eines Events (höchstens 3). */
function zeitplanLinks(evId, cls) {
  const list = (evId && S.zp.byEvent[evId]) || [];
  return list.slice(0, 3).map((z) => ` <a class="${cls}" href="${esc(S.zp.origin + '/#' + z.id)}" target="_blank" rel="noopener noreferrer" title="Im Zeitplanrechner öffnen: ${esc(z.name)}">⏱ ${list.length > 1 ? esc(z.name) : 'Zeitplan'} ↗</a>`).join('');
}

/** Fertig gerechneter Ablauf eines verknüpften Zeitplans vom eigenen Planer-Server (nur lesen). */
async function fetchZpPlan(id) {
  if (!/^[a-z0-9]{4,24}$/.test(id || '')) throw new Error('Ungültiger Zeitplan');
  const res = await fetch('/api/zeitplan-plan/' + id, { credentials: 'same-origin', redirect: 'manual', cache: 'no-store', headers: { 'X-Planer': '1' } });
  if (!res.ok || !/json/i.test(res.headers.get('content-type') || '')) throw new Error('Zeitplan nicht erreichbar');
  const p = L.zpPlanClean(await res.json());
  if (!p) throw new Error('Zeitplan nicht lesbar');
  return p;
}
async function fetchZpPlans(evId) {
  return Promise.all(((evId && S.zp.byEvent[evId]) || []).slice(0, 3).map((z) => fetchZpPlan(z.id)));
}
/** Vorschau im Event: Tage mit Uhrzeit und Punkt, 🔒 = fest. */
function zpPreviewHtml(plans) {
  const n = plans.reduce((a, p) => a + p.days.reduce((b, d) => b + d.items.length, 0), 0);
  if (!n) return '<p class="muted small">Der Zeitplan ist noch leer.</p>';
  return plans.map((p) => (plans.length > 1 ? `<p class="small"><b>${esc(p.name)}</b></p>` : '') + p.days.map((d, i) => !d.items.length ? '' :
    `<p class="small zp-day"><b>${d.date ? esc(L.fmtWd(d.date)) : 'Tag ' + (i + 1)}</b></p><ul class="zp-list">${d.items.map((x) =>
      `<li><span class="zp-t">${esc(x.t)}${x.dur ? '–' + esc(L.addMinutes(x.t, x.dur)) : ''}</span><span>${esc(x.text)}${x.fix ? ' <small class="zp-fix">🔒 fest</small>' : ''}</span></li>`).join('')}</ul>`).join('')).join('')
    + '<div class="btn-row"><button type="button" class="btn ghost sm" id="ev-zp-take">In Ablauf übernehmen …</button></div>';
}
async function loadZpPreview(evId) {
  const body = $('#ev-zp-body');
  body.innerHTML = '<p class="muted small">Wird geladen …</p>';
  try {
    const plans = await fetchZpPlans(evId);
    if (!S.form || S.form.id !== evId) return;
    body.innerHTML = zpPreviewHtml(plans);
  } catch (e) { body.innerHTML = `<p class="small warn-txt">${esc(e.message || 'Zeitplan nicht erreichbar')}</p>`; }
}
/** „In Ablauf übernehmen“: Auswahl wie beim Zeitplan aus der Ausschreibung, mit Dauer und 🔒 fest. */
async function openZpSched(evId) {
  S.sched = null; S.schedSrc = 'zp';
  $('#sched-title').textContent = 'Zeitplan aus dem Zeitplanrechner';
  $('#sched-pdf').hidden = true;
  $('#sched-out').innerHTML = '<p class="muted small">Zeitplan wird geladen …</p>'; $('#sched-take').disabled = true; $('#sched-take').textContent = 'Übernehmen';
  $('#dlg-sched').showModal();
  try {
    const plans = await fetchZpPlans(evId);
    if (!S.mail || S.mail.id !== evId) return;
    const have = new Set(S.mail.plan.map((x) => x.d + '|' + x.t + '|' + x.text.toLowerCase()));
    S.sched = L.zpSchedGroups(plans, mailEvent());
    for (const g of S.sched) for (const x of g.items) if (have.has(g.target + '|' + x.t + '|' + x.text.toLowerCase())) { x.on = false; x.dup = true; }
    if (!S.sched.length) { $('#sched-out').innerHTML = '<p class="small">Der Zeitplan ist noch leer.</p>'; return; }
    renderSched();
  } catch (e) { $('#sched-out').innerHTML = `<p class="small warn-txt">${esc(e.message || 'Zeitplan nicht erreichbar')}</p>`; }
}

function setData(d) {
  L.setTimeZone(d.settings.timeZone);
  S.data = d;
  S.conf = L.conflicts(d.events, d.blockers, null, d.settings);
  render();
}

/** Kurze Meldung unten; optional mit Knopf (z. B. „Rückgängig“), dann bleibt sie länger stehen. */
function toast(msg, err, action) {
  const t = $('#toast');
  t.textContent = msg;
  if (action) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-btn'; b.textContent = action.label;
    b.onclick = () => { t.className = 'toast'; action.fn(); };
    t.append(' ', b);
  }
  t.className = 'toast show' + (err ? ' err' : '') + (action ? ' act' : '');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.className = 'toast'), action ? 9000 : err ? 6000 : 3200);
}

// ---------------------------------------------------------------- Rendering
const THEME_KEY = 'planer:theme';
function getTheme() { try { const t = localStorage.getItem(THEME_KEY); return t === 'light' || t === 'dark' ? t : 'auto'; } catch { return 'auto'; } }
function setTheme(t) {
  try { localStorage.setItem(THEME_KEY, t); } catch { /* privat */ }
  if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
  $$('#theme-seg button').forEach((b) => b.classList.toggle('on', b.dataset.themeV === t));
}

function render() {
  if (!S.data) return;
  $('#year-label').textContent = S.year;
  document.body.classList.toggle('no-travel', !L.featureOn(S.data.settings, 'travel'));
  document.body.classList.toggle('no-material', !L.featureOn(S.data.settings, 'material'));
  $('.year-switch').classList.toggle('idle', ['woche', 'tag', 'leitstand', 'show', 'todos', 'team', 'einstellungen', 'mehr'].includes(S.view));
  const inMehr = ['team', 'finanzen', 'einstellungen', 'mehr'].includes(S.view);
  $$('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.view === S.view || (a.dataset.view === 'mehr' && inMehr) || (a.dataset.view === 'woche' && (S.view === 'tag' || S.view === 'leitstand' || S.view === 'show'))));
  $$('.view').forEach((v) => (v.hidden = v.id !== 'view-' + S.view));
  renderGooglePill();
  renderTodoBadge();
  renderInboxBtn();
  const showTop = !['todos', 'woche', 'tag', 'leitstand', 'show', 'team', 'einstellungen', 'mehr'].includes(S.view);
  $('#stats').hidden = !showTop; $('#warnings').hidden = !showTop;
  renderStats();
  renderWarnings();
  renderWeekBadge();
  if (S.view === 'woche') renderWeek();
  if (S.view === 'tag') renderDay();
  if (S.view === 'leitstand') renderLeitstand();
  if (S.view === 'show') renderShow();
  if (S.view === 'jahr') (isMobile() ? renderYearAgenda : renderYear)();
  if (S.view === 'liste') renderList();
  if (S.view === 'todos') { renderTodos(); paintBars($('#todo-body')); }
  if (S.view === 'team') renderTeamView();
  if (S.view === 'finanzen') renderMoney();
  if (S.view === 'einstellungen') renderSettings();
}

const isMobile = () => window.matchMedia('(max-width: 700px)').matches;

// ---------- Woche: was jetzt ansteht (Startseite auf dem Handy)
function weekData() {
  const st = S.data.settings, today = L.todayIso(), in7 = L.addDays(today, 7), in14 = L.addDays(today, 14);
  const start = (e) => L.addDays(L.firstDay(e), e.anreise ? -1 : 0);
  let next = L.sortEvents(S.data.events.filter((e) => L.isActive(e) && L.lastDay(e) >= today && start(e) <= in14));
  if (next.filter((e) => e.status === 'zusage').length < 2) {
    const more = L.sortEvents(S.data.events.filter((e) => e.status === 'zusage' && start(e) > in14)).slice(0, 2);
    next = next.concat(more);
  }
  const tasks = [];
  for (const ev of S.data.events.filter((e) => e.status === 'zusage')) {
    for (const r of L.checklistRows(ev, st)) if (!r.it.done && r.due && r.due <= in7 && !L.terminOpen(r.it)) tasks.push({ ev, ...r });
  }
  tasks.sort((a, b) => (a.due < b.due ? -1 : 1));
  const extra = S.data.events.filter((e) => L.packDue(e, st, today) || L.backDue(e, st, today) || L.invoiceDue(e, st, today) || L.reportDue(e, today)).length + L.loansDue(st, today).length;
  return { today, next, tasks, extra };
}
const backupMissing = () => !!(S.data.backup && (!S.data.backup.configured || S.data.backup.lastError || (S.data.backup.last && Date.now() - Date.parse(S.data.backup.last) > 9 * 864e5)));
function renderWeekBadge() {
  const w = weekData(), n = w.tasks.length + w.extra + (backupMissing() ? 1 : 0);
  const b = $('#week-badge'); b.hidden = !n; b.textContent = n;
}
function renderWeek() {
  const st = S.data.settings, { today, next, tasks, extra } = weekData();
  const navBtn = (url, label) => url ? `<a class="link-chip" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label} ↗</a>` : '';
  const card = (ev) => {
    const days = L.calendarDays(ev, st), first = days[0].date, soon = first <= L.addDays(today, 7);
    const now = days.find((d) => d.date === today);
    const cs = L.checklistSummary(ev, st, today), mat = L.eventMaterial(ev, st), packed = mat.filter((x) => x.packed).length;
    const warn = (S.conf.byEvent[ev.id] || []);
    const until = L.diffDays(today, first);
    const when = now ? `Heute ${now.from}–${now.to} Uhr` : until === 1 ? 'Morgen' : until > 0 ? `in ${until} Tagen` : 'läuft';
    const hotel = ev.hotel || {}, hotelMaps = hotel.link || (hotel.address ? L.mapsLink([hotel.name, hotel.address].filter(Boolean).join(', ')) : '');
    return `<article class="week-card s-${ev.status} ${soon ? 'soon' : ''}">
      <header><span class="when">${esc(when)}</span><span class="tag s-${ev.status}">${L.STATUS[ev.status].label}</span></header>
      <h3>${esc(ev.name)}</h3>
      <p class="muted small">${esc(L.fmtRange(ev.start, L.lastDay(ev)))}${ev.anreise ? ' · Anreise ' + esc(L.fmtWd(days[0].date)) : ''}${ev.aufbauDays ? ' · Aufbau ab ' + esc(L.fmtWd(L.firstDay(ev))) : ''} · ${esc(L.roleName(ev, st) || 'Rolle offen')}</p>
      ${ev.venue && (ev.venue.name || ev.venue.address) ? `<p class="week-line"><b>Halle</b> ${esc(L.venueText(ev))}</p>` : ev.location ? `<p class="week-line"><b>Ort</b> ${esc(ev.location)}</p>` : ''}
      ${hotel.status !== 'none' && ev.status !== 'info' ? `<p class="week-line"><b>Hotel</b> ${hotel.name || hotel.address ? esc([hotel.name, hotel.address].filter(Boolean).join(', ')) : hotel.status === 'open' ? `<span class="warn-txt">${esc(L.HOTEL[hotel.status])}</span>` : esc(L.HOTEL[hotel.status])}</p>` : ''}
      ${cs.total ? `<p class="week-line"><b>Checkliste</b> ${cs.done} von ${cs.total}${cs.overdue ? ` · <span class="danger-txt">${cs.overdue} überfällig</span>` : ''}</p>` : ''}
      ${mat.length ? `<p class="week-line"><b>Material</b> ${packed} von ${mat.length} eingepackt</p>` : ''}
      ${warn.length ? `<p class="week-line danger-txt">⚠ ${esc(warn[0].text)}${warn.length > 1 ? ` (+${warn.length - 1})` : ''}</p>` : ''}
      ${(() => { const links = navBtn(L.venueMaps(ev) || (ev.location ? L.mapsLink(ev.location) : ''), 'Navigation') + navBtn(hotelMaps, 'Hotel') + navBtn(safeUrl(ev.vlLink), 'Vertical Life') + docButtons(ev, 'link-chip'); return links ? `<div class="link-row">${links}</div>` : ''; })()}
      <div class="btn-row week-actions"><a class="btn ${first <= today ? 'primary' : 'ghost'} sm" href="#tag?e=${ev.id}">Tagesansicht</a><button type="button" class="btn ghost sm" data-open="${ev.id}">Bearbeiten</button></div></article>`;
  };
  const tkHtml = tasks.slice(0, 8).map((r) => todoRow(r.ev, r, true)).join('');
  const bk = S.data.backup;
  const bkHint = !backupMissing() ? '' : !bk.configured ? `<section class="card pad week-remind"><h3>Backup-Passwort fehlt noch</h3>
      <p class="small">Ohne Passwort wird keine wöchentliche Sicherung verschickt. Einmal setzen und im Passwortmanager speichern.</p>
      <a class="btn primary sm" href="#einstellungen" data-goto="backup-box">Jetzt setzen</a></section>`
    : `<section class="card pad week-remind"><h3>Sicherung hat nicht geklappt</h3>
      <p class="small">${bk.lastError ? 'Fehler: ' + esc(bk.lastError) : 'Seit über 9 Tagen kam keine Sicherung.'} Der Planer versucht es täglich erneut.</p>
      <a class="btn primary sm" href="#einstellungen" data-goto="backup-box">Ansehen</a></section>`;
  const running = next.filter((e) => e.status === 'zusage' && L.calendarDays(e, st)[0].date <= today && L.lastDay(e) >= today);
  const fbDue = L.sortEvents(S.data.events.filter((e) => e.status === 'zusage' && L.lastDay(e) < today && L.lastDay(e) >= L.addDays(today, -21)
    && !(e.feedback && (e.feedback.skip || e.feedback.rating || e.feedback.good || e.feedback.better)))).slice(0, 2);
  const fbHtml = fbDue.map((e) => `<section class="card pad week-remind fb-remind"><h3>Wie war ${esc(e.name)}?</h3>
      <p class="small muted">Zwei Sätze reichen – fürs nächste Jahr.</p>
      <div class="btn-row"><button type="button" class="btn primary sm" data-fb="${e.id}">Rückblick eintragen</button><button type="button" class="btn ghost sm" data-fb-skip="${e.id}">Überspringen</button></div></section>`).join('');
  const nowHtml = running.map((e) => `<div class="card pad day-now"><a class="day-now-main" href="#tag?e=${e.id}"><small>Heute</small><b>${esc(e.name)}</b></a><span class="btn-row">${(e.plan || []).some((x) => x.d === today) ? `<a class="btn ghost sm" href="#leitstand?e=${e.id}">Tagesübersicht</a>` : ''}<a class="btn primary sm" href="#tag?e=${e.id}">Tagesansicht →</a></span></div>`).join('');
  $('#week-body').innerHTML = nowHtml + bkHint + fbHtml + `<h2 class="week-title">${esc(L.fmtWd(today))}${new Date().getFullYear()} <span class="muted">· KW ${L.isoWeek(today)}</span></h2>
    ${tasks.length || extra ? `<section class="card pad week-todos"><h3>Diese Woche erledigen <span class="muted">${tasks.length + extra}</span></h3>
      ${tasks.length ? `<ul class="cl-list">${tkHtml}</ul>${tasks.length > 8 ? `<p class="muted small">… und ${tasks.length - 8} weitere</p>` : ''}` : ''}
      ${extra ? `<p class="small muted">+ ${extra} ${extra === 1 ? 'Punkt' : 'Punkte'} nach Events (${L.featureOn(st, 'material') ? 'Packen, Material zurück, ' : ''}Rechnung, Einsatzübersicht)</p>` : ''}
      <a class="btn ghost sm" href="#todos">Alle To-dos</a></section>`
    : '<section class="card pad week-todos"><h3>Diese Woche ist nichts fällig ✓</h3></section>'}
    <h2 class="section-title">Als Nächstes</h2>
    ${next.length ? `<div class="week-cards">${next.map(card).join('')}</div>` : '<div class="card empty">Keine anstehenden Einsätze.</div>'}`;
}

// ---------- Tagesansicht: alles für einen Event-Tag auf einen Blick
const telHref = (p) => { const n = String(p || '').replace(/[^\d+]/g, ''); return n.length >= 5 ? 'tel:' + n : ''; };
function renderDay() {
  const st = S.data.settings, ev = findEvent(S.dayEv), body = $('#day-body'), today = L.todayIso();
  if (!ev) { body.innerHTML = '<div class="card empty">Event nicht gefunden. <a href="#woche">Zur Woche</a></div>'; return; }
  const days = L.calendarDays(ev, st);
  const date = days.some((d) => d.date === S.dayDate) ? S.dayDate
    : (days.find((d) => d.date === today) || (today < days[0].date ? days[0] : days[days.length - 1])).date;
  const day = days.find((d) => d.date === date);
  const until = L.diffDays(today, date);
  const rel = until === 0 ? 'Heute' : until === 1 ? 'Morgen' : until === -1 ? 'Gestern' : until > 0 ? `in ${until} Tagen` : `vor ${-until} Tagen`;
  const a = (url, label, cls = 'ghost') => url ? `<a class="btn ${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>` : '';
  const hotel = ev.hotel || {}, hotelOn = hotel.status !== 'none' && (hotel.name || hotel.address);
  const hotelMaps = hotel.link || (hotel.address ? L.mapsLink([hotel.name, hotel.address].filter(Boolean).join(', ')) : '');
  const venueMaps = L.venueMaps(ev) || (ev.location ? L.mapsLink(ev.location) : '');
  const ways = day.kind === 'anreise'
    ? a(hotelMaps, 'Zum Hotel', 'primary') + a(venueMaps, 'Zur Halle')
    : a(venueMaps, 'Zur Halle', 'primary') + a(hotelMaps, 'Zum Hotel');
  // Ablauf des Tages
  const plan = L.planDayItems(ev, date);
  // Team an diesem Tag, Telefon aus der Personenliste
  const phones = new Map((st.people || []).map((p) => [p.name.toLowerCase(), p.phone]));
  const team = (ev.team || []).filter((m) => (!m.from || m.from <= date) && (!m.to || m.to >= date));
  const person = (name, sub, phone, email) => {
    const tel = telHref(phone);
    return `<li class="day-person"><span><b>${esc(name || '–')}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>
      <span class="btn-row">${tel ? `<a class="btn ghost sm" href="${esc(tel)}">Anrufen</a>` : ''}${email ? `<a class="btn ghost sm" href="mailto:${esc(email)}">Mail</a>` : ''}</span></li>`;
  };
  const c = ev.contact || {};
  const people = team.map((m) => person(m.name || m.pos, [m.name ? m.pos : '', m.task].filter(Boolean).join(' · '), phones.get((m.name || '').toLowerCase()), m.email)).join('')
    + (c.name || c.phone ? person(c.name || 'Veranstalter', 'Ansprechpartner Veranstalter', c.phone, c.email) : '');
  // offene To-dos bis zu diesem Tag
  const todos = ev.status === 'zusage' ? L.checklistRows(ev, st).filter((r) => !r.it.done && r.due && r.due <= date) : [];
  const mat = L.eventMaterial(ev, st), packed = mat.filter((x) => x.packed).length;
  const sec = (title, inner) => inner ? `<section class="card pad day-sec"><h3>${title}</h3>${inner}</section>` : '';
  body.innerHTML = `<div class="day-head">
      <a class="link-btn" href="#woche">← Woche</a>
      <h2>${esc(ev.name)}</h2>
      <p class="muted small">${esc(L.roleName(ev, st) || 'Rolle offen')}${ev.status !== 'zusage' ? ' · ' + esc(L.STATUS[ev.status].label) : ''}</p>
    </div>
    ${days.length > 1 ? `<div class="day-chips">${days.map((d) => `<button type="button" class="day-chip ${d.date === date ? 'on' : ''} ${d.date === today ? 'today' : ''}" data-day="${d.date}">${esc(L.fmtWd(d.date))}<small>${KIND_LABEL[d.kind]}${d.n ? ' ' + d.n : ''}</small></button>`).join('')}</div>` : ''}
    <section class="card pad day-main">
      <p class="day-when"><span class="tag">${esc(rel)}</span> ${esc(L.fmtWd(date))} · <b>${esc(day.from)}–${esc(day.to)} Uhr</b> · ${KIND_LABEL[day.kind]}${day.n ? ' ' + day.n : ''}</p>
      ${L.venueText(ev) ? `<p class="week-line"><b>Halle</b> ${esc(L.venueText(ev))}</p>` : ''}
      ${hotelOn ? `<p class="week-line"><b>Hotel</b> ${esc([hotel.name, hotel.address].filter(Boolean).join(', '))}</p>` : hotel.status === 'open' ? '<p class="week-line warn-txt"><b>Hotel</b> noch offen</p>' : ''}
      <div class="btn-row day-ways">${ways}${a(safeUrl(ev.vlLink), 'Vertical Life')}${docButtons(ev, 'btn ghost')}</div>
    </section>
    ${sec(`Ablauf${plan.some((x) => x.todo) ? ` <a class="btn ghost sm sec-link" href="#leitstand?e=${ev.id}&d=${date}">Tagesübersicht →</a>` : ''}`, plan.length ? `<ul class="day-plan">${plan.map((x) => `<li class="${x.todo ? 'todo' : ''} ${x.todo && L.planDone(ev, x.id) ? 'done' : ''}"><b>${esc(x.t || '')}</b><span>${x.todo ? (L.planDone(ev, x.id) ? '✓ ' : '☐ ') : ''}${esc(x.text)}${x.who ? ` <small class="muted">· ${esc(L.planWho(ev, x.who))}</small>` : ''}</span></li>`).join('')}</ul>` : '')}
    ${sec(`Team ${team.length ? `<span class="muted">${team.length}</span>` : ''}`, people ? `<ul class="day-people">${people}</ul>` : '')}
    ${sec(`Offen <span class="muted">${todos.length}</span>`, todos.length ? `<ul class="cl-list">${todos.slice(0, 12).map((r) => todoRow(ev, r, false)).join('')}</ul>` : '')}
    ${mat.length ? sec('Material', `<p class="small">${packed} von ${mat.length} eingepackt</p><button type="button" class="btn ghost sm" data-open-sec="fs-material">Packliste</button>`) : ''}
    ${sec('Notizen', ev.notes ? `<p class="day-notes">${esc(ev.notes)}</p>` : '')}
    <div class="btn-row"><button type="button" class="btn ghost" data-open-sec="">Event öffnen</button></div>`;
}

// ---------- Leitstand: der Wettkampftag am Handy – jetzt/als Nächstes, To-dos abhaken, Stand pro Person
function nowHm() {
  try { return new Intl.DateTimeFormat('de-DE', { timeZone: S.data.settings.timeZone || undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()); }
  catch { const d = new Date(); return L.pad(d.getHours()) + ':' + L.pad(d.getMinutes()); }
}
const hmText = (iso) => { try { return new Intl.DateTimeFormat('de-DE', { timeZone: S.data.settings.timeZone || undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)); } catch { return ''; } };
function untilText(from, to) {
  const m = (Number(to.slice(0, 2)) * 60 + Number(to.slice(3))) - (Number(from.slice(0, 2)) * 60 + Number(from.slice(3)));
  return m <= 0 ? 'jetzt' : m < 60 ? `in ${m} min` : `in ${Math.floor(m / 60)} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}`;
}
/** Wer gehört zu einem Filter: Person (direkt oder über ihre Position) bzw. Position (direkt oder Personen mit dieser Position). */
const lsMatch = (ev, x, f) => L.planMatch(ev, x, f);
function renderLeitstand() {
  const st = S.data.settings, ev = findEvent(S.dayEv), body = $('#ls-body'), today = L.todayIso();
  if (!ev) { body.innerHTML = '<div class="card empty">Event nicht gefunden. <a href="#woche">Zur Woche</a></div>'; return; }
  const evDays = L.calendarDays(ev, st).map((d) => d.date);
  const days = [...new Set([...evDays, ...(ev.plan || []).map((x) => x.d)])].sort();
  const date = days.includes(S.dayDate) ? S.dayDate : days.includes(today) ? today : (days.find((d) => (ev.plan || []).some((x) => x.d === d && x.todo)) || days[0]);
  S.dayDate = date;
  const items = L.planDayItems(ev, date), todos = items.filter((x) => x.todo);
  const isToday = date === today, now = nowHm();
  const done = (x) => L.planDone(ev, x.id);
  const late = (x) => x.todo && !done(x) && (date < today || (isToday && x.t && !x.after && x.t < now));
  const f = S.lsFilter || '', onlyOpen = !!S.lsOpen;
  // Zuständige mit offenen Punkten (Personen aus dem Team und Positionen aus dem Ablauf)
  const who = [];
  if (todos.some((x) => x.who === 'me')) who.push({ f: 'me', label: 'Ich', sub: L.roleName(ev, st) });
  for (const m of ev.team || []) if (todos.some((x) => L.planFor(x, m))) who.push({ f: 'p:' + m.id, label: m.name || m.pos, sub: m.name ? m.pos : '' });
  for (const p of [...new Set(todos.map((x) => x.who || '').filter((w) => w.startsWith('pos:')).map((w) => w.slice(4)))]) who.push({ f: 'pos:' + p, label: p, sub: 'Position' });
  if (todos.some((x) => !x.who)) who.push({ f: '-', label: 'ohne Zuständige' });
  const openOf = (flt) => todos.filter((x) => !done(x) && lsMatch(ev, x, flt)).length;
  const shown = items.filter((x) => lsMatch(ev, x, f) && (!onlyOpen || (x.todo && !done(x))));
  const nDone = todos.filter(done).length, nLate = todos.filter(late).length;
  // jetzt / als Nächstes (nur am heutigen Tag)
  const timed = items.filter((x) => x.t && !x.after && !x.before);
  const cur = isToday ? timed.filter((x) => x.t <= now).pop() : null, nxt = isToday ? timed.find((x) => x.t > now && !(x.todo && done(x))) : null;
  // nächster fester Punkt (Countdown), wenn er nicht ohnehin „als Nächstes“ steht
  const fixNext = isToday ? timed.find((x) => x.fix && x.t > now && x !== nxt) : null;
  const curEnd = cur && L.planEnd(cur), curOver = curEnd && curEnd <= now;
  // Verzug: Punkt jetzt/als Nächstes, sonst der größte Verzug des Tages
  const shifted = timed.filter((x) => L.planDelay(x));
  const refD = [nxt, cur].find((x) => x && L.planDelay(x)), delay = refD ? L.planDelay(refD) : shifted.reduce((m, x) => (Math.abs(L.planDelay(x)) > Math.abs(m) ? L.planDelay(x) : m), 0);
  const row = (x) => {
    const d = done(x), pd = (ev.planDone || {})[x.id];
    return `<li class="ls-item ${x.todo ? 'todo' : 'prog'} ${d ? 'done' : ''} ${late(x) ? 'late' : ''}">
      ${x.todo ? `<label class="ls-check"><input type="checkbox" data-ls-done="${x.id}" ${d ? 'checked' : ''} aria-label="${esc(x.text)} erledigt"></label>` : '<span class="ls-dot" aria-hidden="true">◷</span>'}
      ${x.t && !x.after && !x.before ? `<span class="ls-time-box"><button type="button" class="ls-time ls-shift ${x.fix ? 'fix' : ''}" data-ls-shift="${x.id}" aria-label="${x.fix ? 'Fester Punkt, ' : ''}Ab ${esc(x.t)} verschieben (Verspätung)">${esc(x.t)}</button>${L.planEnd(x) ? `<small class="ls-end">bis ${esc(L.planEnd(x))}</small>` : ''}${x.fix ? '<small class="ls-end ls-fixed">🔒 fest</small>' : ''}${L.planDelay(x) ? `<s class="ls-t0" title="Ursprünglich geplant">${esc(x.t0)}</s>` : ''}</span>` : `<span class="ls-time ${x.after || x.before ? 'after' : ''}">${esc(L.planTime(x))}</span>`}
      <span class="ls-text"><span class="ls-t">${esc(x.text)}</span>${x.who ? `<small class="ls-who ${x.who === 'me' ? 'me' : ''}">${esc(L.planWho(ev, x.who))}</small>` : ''}${d && pd ? `<small class="ls-meta">✓ ${esc(hmText(pd.at))}${pd.by ? ' · ' + esc(pd.by) : ''}</small>` : late(x) ? '<small class="ls-meta late">überfällig</small>' : ''}
        ${noteBlock(((ev.planNotes || {})[x.id] || []).map((n) => ({ id: n.id, at: n.at, text: n.text, name: n.by === 'me' ? 'Ich' : n.name || 'Team', del: true })), x.id, true)}</span></li>`;
  };
  // Ablauf je Person: mit aktivem Filter nur dieses Blatt, sonst alle (je Person eine Seite)
  const sheets = L.planSheetList(ev, date, L.meLabel(ev, st)), fw = who.find((w) => w.f === f);
  const sheetOne = f && f !== '-' && fw, sheetBtn = sheetOne || sheets.length
    ? `<button type="button" class="btn ghost sm" data-ls-sheets="${sheetOne ? esc(f) : ''}">${sheetOne ? `Für ${esc(fw.label)} drucken` : `Je Person drucken (${sheets.length})`}</button>` : '';
  const chip = (flt, label, n, sub) => `<button type="button" class="ls-chip ${f === flt ? 'on' : ''}" data-ls-f="${esc(flt)}">${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}<b class="${n ? '' : 'zero'}">${n ? n : '✓'}</b></button>`;
  body.innerHTML = `<div class="day-head">
      <span class="btn-row ls-top"><a class="link-btn" href="#tag?e=${ev.id}&d=${date}">← Tagesansicht</a><button type="button" class="btn ghost sm" data-ls-edit>Ablauf bearbeiten</button><a class="btn ghost sm" href="#show?e=${ev.id}">Showcaller</a></span>
      <h2>${esc(ev.name)}</h2>
      <p class="muted small">Tagesübersicht · ${esc(L.fmtWd(date))}${(ev.dayStart || {})[date] ? ` · Beginn ${esc(ev.dayStart[date])}` : ''}</p>
      ${items.length ? `<div class="btn-row ls-actions"><button type="button" class="btn ghost sm" data-ls-text>Tag als Text kopieren</button><button type="button" class="btn ghost sm" data-ls-print>Tag drucken</button>${sheetBtn}</div>` : ''}
    </div>
    ${days.length > 1 ? `<div class="day-chips">${days.map((d) => { const n = (ev.plan || []).filter((x) => x.d === d && x.todo && !done(x)).length; return `<button type="button" class="day-chip ${d === date ? 'on' : ''} ${d === today ? 'today' : ''}" data-ls-day="${d}">${esc(L.fmtWd(d))}<small>${n ? n + ' offen' : (ev.plan || []).some((x) => x.d === d && x.todo) ? 'alles erledigt' : (ev.plan || []).some((x) => x.d === d) ? 'kein To-do' : '–'}</small></button>`; }).join('')}</div>` : ''}
    ${!items.length ? `<div class="card pad empty">Für diesen Tag gibt es noch keinen Ablauf.<div class="btn-row"><button type="button" class="btn primary sm" data-ls-edit>Ablauf anlegen</button></div></div>` : `
    ${shifted.length ? `<section class="card pad ls-delay ${delay > 0 ? 'late' : delay < 0 ? 'early' : ''}"><p><b>${esc(L.delayText(delay))}</b><span class="muted small">${shifted.length} ${shifted.length === 1 ? 'Punkt' : 'Punkte'} verschoben · durchgestrichen = ursprünglich geplant</span></p><button type="button" class="btn ghost sm" data-ls-rebase>Plan neu festlegen</button></section>` : ''}
    ${cur || nxt || fixNext ? `<section class="card pad ls-now">${cur ? `<p><small>Jetzt${curEnd ? (curOver ? ` · sollte ${esc(curEnd)} enden` : ` · bis ${esc(curEnd)}, ${esc(untilText(now, curEnd).replace(/^in /, 'noch '))}`) : ''}</small><b>${esc(cur.t)}</b><span>${esc(cur.text)}</span></p>` : ''}${nxt ? `<p><small>Als Nächstes${nxt.fix ? ' · 🔒 fest' : ''} · ${esc(untilText(now, nxt.t))}</small><b>${esc(nxt.t)}</b><span>${esc(nxt.text)}${nxt.who ? `<small class="ls-who">${esc(L.planWho(ev, nxt.who))}</small>` : ''}</span></p>` : ''}${fixNext ? `<p class="ls-fixnext"><small>🔒 Fester Punkt · ${esc(untilText(now, fixNext.t))}</small><b>${esc(fixNext.t)}</b><span>${esc(fixNext.text)}</span></p>` : ''}</section>` : ''}
    ${todos.length ? `<section class="card pad ls-progress"><p><b>${nDone} von ${todos.length}</b> To-dos erledigt${nLate ? ` · <span class="danger-txt">${nLate} überfällig</span>` : ''}</p>
      <progress class="ls-bar" value="${nDone}" max="${todos.length}" aria-label="Erledigt"></progress>
      <div class="ls-chips">${chip('', 'Alle', openOf(''))}${who.map((w) => chip(w.f, w.label, openOf(w.f), w.sub)).join('')}</div>
      <label class="check small"><input type="checkbox" data-ls-open ${onlyOpen ? 'checked' : ''}> Nur offene To-dos</label></section>` : ''}
    <ul class="ls-list card">${shown.map(row).join('') || '<li class="ls-empty muted">Nichts offen für diese Auswahl ✓</li>'}</ul>`}`;
}
/** „Ab hier verschieben“: Verspätung (oder früher) für einen Punkt und alle späteren Punkte des Tages. */
function openShift(id) {
  const ev = findEvent(S.dayEv); if (!ev) return;
  const x = L.planDayItems(ev, S.dayDate).find((y) => y.id === id); if (!x) return;
  S.shift = { ev: ev.id, d: S.dayDate, id };
  $('#shift-info').textContent = `Ab ${x.t} „${x.text}“ rücken alle späteren Punkte dieses Tages mit – bis zum nächsten festen Punkt (🔒), der bleibt stehen.${x.fix ? ' Dieser Punkt ist selbst fest und rückt mit, weil du ihn angetippt hast.' : ''} Punkte davor und danach bleiben an ihrer Runde, Häkchen und Kommentare bleiben erhalten.`;
  $('#shift-min').value = '';
  shiftPreview();
  $('#dlg-shift').showModal();
  if (!isMobile()) $('#shift-min').focus();
}
function shiftPreview() {
  const ev = S.shift && findEvent(S.shift.ev), raw = $('#shift-min').value, min = Number(raw);
  $$('#shift-quick button').forEach((b) => b.classList.toggle('on', raw !== '' && Number(b.dataset.min) === min));
  const r = ev && min ? L.planShift(ev.plan, S.shift.d, S.shift.id, min) : null;
  let text = 'Minuten wählen oder eintragen.';
  if (min && !r) text = 'So geht es nicht: Eine Uhrzeit würde über Mitternacht rutschen.';
  else if (r) {
    const timed = (plan) => L.planDayItems({ plan }, S.shift.d).filter((y) => y.t && !y.after && !y.before);
    const oldT = new Map(timed(ev.plan).map((y) => [y.id, y.t])), now = timed(r.plan);
    const first = now.find((y) => y.id === S.shift.id), last = now[now.length - 1];
    const moved = now.filter((y) => oldT.get(y.id) !== y.t), lastM = moved[moved.length - 1];
    text = `${r.n} ${r.n === 1 ? 'Punkt' : 'Punkte'}: ${oldT.get(first.id)} → ${first.t}${lastM && lastM.id !== first.id ? ` … ${oldT.get(lastM.id)} → ${lastM.t}` : ''}`;
    if (r.stop) text += `\n🔒 ${r.stop.t} ${r.stop.text} bleibt fest, alles danach auch.`;
    for (const c of r.clash.slice(0, 3)) text += `\n⚠ ${c.text} ${c.t > r.stop.t ? `beginnt erst ${c.t}` : `endet erst ${c.end}`} – nach dem festen Punkt ${r.stop.t}.`;
  }
  $('#shift-preview').textContent = text;
  $('#shift-preview').classList.toggle('warn-txt', !!(r && r.clash.length));
  $('#shift-go').disabled = !r;
}
async function doShift(min, undo) {
  const ev = S.shift && findEvent(S.shift.ev); if (!ev) return;
  const r = L.planShift(ev.plan, S.shift.d, S.shift.id, min); if (!r) { toast('Verschieben nicht möglich', true); return; }
  try {
    const res = await api('PUT', '/api/events/' + ev.id, { plan: r.plan, dayStart: ev.dayStart, baseRev: ev.rev || 0 });
    setData(res);
    const back = { ...S.shift }, saved = res.events.find((e) => e.id === ev.id);
    const msg = undo ? 'Verschiebung rückgängig gemacht'
      : `${r.n} ${r.n === 1 ? 'Punkt' : 'Punkte'} um ${Math.abs(min)} Min. ${min > 0 ? 'später' : 'früher'}${r.clash.length ? ` – Achtung: ${r.clash[0].text} überschneidet sich mit dem festen Punkt ${r.stop.t}` : saved && L.teamLinkActive(saved) ? ' – das Team sieht es im Team-Link' : ''}`;
    toast(msg, !undo && r.clash.length > 0, undo ? null : { label: 'Rückgängig', fn: () => { S.shift = back; doShift(-min, true); } });
  } catch (err) {
    if (err.status !== 409) { toast(err.message, true); return; }
    // inzwischen woanders geändert: neuen Stand laden, nichts überschreiben
    try { setData(await api('GET', '/api/data')); } catch { /* Meldung unten reicht */ }
    toast('Der Ablauf wurde inzwischen woanders geändert – neu geladen. Bitte nochmal verschieben.', true);
  }
}
/** „Plan neu festlegen“: aktuelle Zeiten werden der Plan, der Verzug steht wieder auf null. */
async function rebaseDay() {
  const ev = findEvent(S.dayEv); if (!ev) return;
  if (!confirm('Die jetzigen Uhrzeiten werden der neue Plan. Die durchgestrichenen ursprünglichen Zeiten und die Anzeige „hinter Plan“ verschwinden.')) return;
  try { setData(await api('PUT', '/api/events/' + ev.id, { plan: L.planRebase(ev.plan, S.dayDate), dayStart: ev.dayStart, baseRev: ev.rev || 0 })); toast('Plan neu festgelegt'); }
  catch (err) {
    if (err.status !== 409) { toast(err.message, true); return; }
    try { setData(await api('GET', '/api/data')); } catch { /* Meldung reicht */ }
    toast('Der Ablauf wurde inzwischen woanders geändert – neu geladen. Bitte nochmal.', true);
  }
}
/** Tag als Text für WhatsApp/Mail, mit Team-Link (ohne Passwort), solange er an ist. */
async function copyDayText() {
  const ev = findEvent(S.dayEv); if (!ev) return;
  const link = L.teamLinkActive(ev) && (S.data.shareOrigin || S.data.mode !== 'cloud') ? (S.data.shareOrigin || location.origin) + '/teilen/team/' + ev.teamLink.token : '';
  const text = L.planDayText(ev, S.dayDate, link, L.meLabel(ev, S.data.settings));
  try { await copyText(text); } catch { toast('Kopieren nicht möglich', true); return; }
  toast(link ? 'Text mit Team-Link kopiert – das Passwort schickst du separat' : 'Text kopiert – z. B. in WhatsApp einfügen');
}
/** Tag als A4-Ausdruck: eigener Druckbereich, der Rest der Seite wird beim Drucken ausgeblendet. */
function printDay(only) {
  const ev = findEvent(S.dayEv); if (!ev) return;
  let box = $('#day-print');
  if (!box) { box = document.createElement('div'); box.id = 'day-print'; document.body.append(box); }
  const me = L.meLabel(ev, S.data.settings);
  box.innerHTML = only === undefined ? L.planDayPrint(ev, S.dayDate, me) : L.planSheetsPrint(ev, S.dayDate, me, only);
  if (!box.innerHTML) { toast('Für diesen Tag hat niemand eigene Punkte', true); return; }
  document.body.classList.add('print-day');
  const done = () => { document.body.classList.remove('print-day'); box.innerHTML = ''; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}
/** Kommentare unter einem Ablauf-Punkt (Tagesübersicht und Team-Seite gleich aufgebaut). */
function noteBlock(notes, itemId, canWrite) {
  const open = S.noteOpen === itemId;
  return `${notes.length ? `<ul class="ls-notes">${notes.map((n) => `<li><b>${esc(n.name)}</b> <span class="muted">${esc(hmText(n.at))}</span>${n.del ? ` <button type="button" class="link-btn ls-note-del" data-note-del="${esc(n.id)}" data-note-item="${esc(itemId)}" aria-label="Kommentar löschen" title="Kommentar löschen">✕</button>` : ''}<span class="ls-note-t">${esc(n.text)}</span></li>`).join('')}</ul>` : ''}
    ${canWrite ? (open ? `<form class="ls-note-form" data-note-form="${esc(itemId)}"><input type="text" maxlength="500" placeholder="Kommentar …" aria-label="Kommentar" required><button type="submit" class="btn sm">Senden</button><button type="button" class="link-btn" data-note-close>Abbrechen</button></form>`
      : `<button type="button" class="link-btn ls-note-add" data-note-open="${esc(itemId)}">+ Kommentar</button>`) : ''}`;
}
async function lsNote(evId, body, el) {
  if (el) el.disabled = true;
  try { const res = await api('POST', `/api/events/${evId}/plan-note`, body); if (!body.op) S.noteOpen = ''; setData(res); return true; }
  catch (err) { if (el) el.disabled = false; toast(err.message, true); return false; }
}
async function lsToggle(evId, item, on, box) {
  box.disabled = true;
  try { setData(await api('POST', `/api/events/${evId}/plan-done`, { item, done: on })); }
  catch (err) { box.checked = !on; box.disabled = false; toast(err.message, true); }
}

// ---------- Jahr auf dem Handy: Monat für Monat
function renderYearAgenda() {
  const y = S.year, st = S.data.settings, today = L.todayIso();
  const items = [...yearEvents().map((ev) => ({ ev, d: L.firstDay(ev) })), ...yearBlockers().map((b) => ({ b, d: b.start }))].sort((a, b) => (a.d < b.d ? -1 : 1));
  let html = `<div class="btn-row agenda-actions"><button type="button" class="btn ghost sm" data-agenda="block">+ Blocker</button><button type="button" class="btn ghost sm" data-agenda="free">Wochenende frei halten</button></div>`;
  for (let m = 1; m <= 12; m++) {
    const key = y + '-' + L.pad(m), list = items.filter((x) => x.d.slice(0, 7) === key);
    html += `<section class="agenda-month ${key === today.slice(0, 7) ? 'now' : ''}"><h3>${L.MONTHS[m - 1]} <span class="muted">${list.filter((x) => x.ev && x.ev.status === 'zusage').length || ''}</span></h3>`;
    html += list.length ? list.map((x) => {
      if (x.b) return `<button class="agenda-item blocker ${x.b.free ? 'free' : x.b.soft ? 'soft' : ''}" data-bl="${x.b.id}"><span class="ad">${esc(L.fmtRange(x.b.start, x.b.end))}</span><span class="an">${esc(x.b.reason)}</span><span class="tag ${x.b.free ? 'free' : x.b.soft ? 'warn' : 'danger'}">${x.b.free ? 'frei' : x.b.soft ? 'unsicher' : 'geblockt'}</span></button>`;
      const ev = x.ev, warn = L.isActive(ev) && (S.conf.byEvent[ev.id] || []).length;
      return `<button class="agenda-item s-${ev.status} ${L.lastDay(ev) < today ? 'past' : ''}" data-ev="${ev.id}"><span class="ad">${esc(L.fmtRange(ev.start, L.lastDay(ev)))}</span><span class="an">${esc(ev.name)}<small>${esc([ev.location, L.roleName(ev, st)].filter(Boolean).join(' · '))}</small></span>${warn ? '<span class="tag danger">⚠</span>' : `<span class="dot s-${ev.status}"></span>`}</button>`;
    }).join('') : '<p class="muted small agenda-empty">–</p>';
    html += '</section>';
  }
  $('#year-agenda').innerHTML = html;
}

const yearEvents = () => L.sortEvents(L.eventsInYear(S.data.events, S.year));
const yearBlockers = () => S.data.blockers.filter((b) => b.end >= S.year + '-01-01' && b.start <= S.year + '-12-31')
  .sort((a, b) => (a.start < b.start ? -1 : 1));

// Privat-Modus: Kennzahlen und Warnungen weg, Beträge unscharf – für den Blick über die Schulter. Gilt pro Gerät.
function setPriv(on) {
  document.body.classList.toggle('privat', on);
  try { localStorage.setItem('privat', on ? '1' : '0'); } catch {}
  const b = $('#priv-btn');
  b.setAttribute('aria-pressed', String(on));
  b.title = on ? 'Privat-Modus aus: Übersicht und Beträge wieder zeigen (Taste P)' : 'Privat-Modus: Übersicht und Beträge ausblenden (Taste P)';
  $('#fs-role').classList.remove('reveal');
  syncPriv();
}
// Unscharfe Felder sind auch per Tab-Taste nicht erreichbar – nichts wird „blind“ geändert.
const PRIV_BLOCKS = '#view-finanzen .card, #price-table, #set-anreise, #fs-role .pay-grid, #ev-extras, #ev-extra-add, #fs-role .pay-total';
function syncPriv() {
  const on = document.body.classList.contains('privat'), shown = $('#fs-role').classList.contains('reveal');
  $$(PRIV_BLOCKS).forEach((el) => { el.inert = on && !(shown && el.closest('#fs-role')); });
}

function renderStats() {
  const st = S.data.settings, evs = yearEvents();
  const z = evs.filter((e) => e.status === 'zusage'), a = evs.filter((e) => e.status === 'angefragt');
  const sum = (arr) => arr.reduce((s, e) => s + L.money(e, st).total, 0);
  const days = z.reduce((s, e) => s + L.eventDays(e).length, 0);
  const warnEvents = evs.filter((e) => L.isActive(e) && (S.conf.byEvent[e.id] || []).length);
  const today = L.todayIso();
  const openInv = z.filter((e) => e.invoice === 'offen' && L.lastDay(e) < today);
  const gestellt = z.filter((e) => e.invoice === 'gestellt');
  const blockDays = yearBlockers().filter((b) => !b.soft && !b.free).reduce((s, b) => s + L.rangeDays(b.start, b.end).filter((d) => d.startsWith(S.year)).length, 0);
  $('#stats').innerHTML = `
    <div class="stat zusage"><div class="k">Zusagen</div><div class="v">${z.length}</div><div class="s">${days} Einsatztage inkl. Aufbau</div></div>
    <div class="stat angefragt"><div class="k">Angefragt</div><div class="v">${a.length}</div><div class="s">${L.euro(sum(a))} möglich</div></div>
    <div class="stat"><div class="k">Einnahmen (Zusagen)</div><div class="v">${L.euro(sum(z))}</div><div class="s">mit Anfragen ${L.euro(sum(z) + sum(a))}</div></div>
    <div class="stat ${openInv.length ? 'bad' : ''}"><div class="k">Rechnung noch offen</div><div class="v">${openInv.length}</div><div class="s">${gestellt.length} gestellt, noch nicht bezahlt</div></div>
    <div class="stat ${warnEvents.length ? 'bad' : ''}"><div class="k">Warnungen</div><div class="v">${warnEvents.length}</div><div class="s">${blockDays} geblockte Tage</div></div>`;
}

function renderWarnings() {
  const y = String(S.year);
  const seen = new Set(), items = [];
  for (const c of S.conf.list) {
    if (!L.eventDays(c.ev).some((d) => d.date.startsWith(y))) continue;
    const key = c.other ? [c.ev.id, c.other].sort().join('|') + c.kind : c.ev.id + c.text;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(c);
  }
  const box = $('#warnings');
  const nIgn = yearEvents().reduce((n, e) => n + (L.isActive(e) ? (S.conf.ignored[e.id] || []).length : 0), 0);
  if (!items.length) { box.innerHTML = ''; return; }
  const hasDanger = items.some((c) => c.level === 'danger');
  const open = localStorage.getItem('warnOpen') !== '0';
  box.innerHTML = `<details class="warn-card ${hasDanger ? '' : 'only-warn'}" ${open ? 'open' : ''}>
    <summary>${items.length} ${items.length === 1 ? 'Warnung' : 'Warnungen'} in ${S.year}${nIgn ? ` <span class="muted small">· ${nIgn} ignoriert</span>` : ''}</summary>
    <ul class="warn-list">${items.map((c) => `<li><span class="dot ${c.level}"></span>
      <button data-ev="${c.ev.id}">${esc(c.ev.name)}</button><span class="muted">${esc(c.text)}</span>
      <button class="link-btn" data-ignore="${c.ev.id}" data-key="${c.key}" title="Diese Warnung nicht mehr anzeigen">Ignorieren</button></li>`).join('')}</ul></details>`;
  $('details', box).addEventListener('toggle', (e) => localStorage.setItem('warnOpen', e.target.open ? '1' : '0'));
}

// ---------- Jahresansicht
function renderYear() {
  const y = S.year, st = S.data.settings, hol = L.holidays(y, st.state), today = L.todayIso();
  const perDay = {};
  const put = (d, it) => (perDay[d] = perDay[d] || []).push(it);
  const evs = yearEvents();
  const monthCount = Array(12).fill(0);
  for (const ev of evs) {
    L.eventDays(ev).forEach((d, i) => put(d.date, { ev, kind: d.kind, first: i === 0 }));
    if (L.isActive(ev) && ev.start.startsWith(y)) monthCount[Number(ev.start.slice(5, 7)) - 1]++;
  }
  const blk = {};
  for (const b of yearBlockers()) {
    L.rangeDays(b.start, b.end).forEach((d, i) => {
      put(d, { b, first: i === 0 });
      if (b.free) { if (!blk[d]) blk[d] = 'free'; } else if (!b.soft) blk[d] = 'hard'; else if (blk[d] !== 'hard') blk[d] = 'soft';
    });
  }
  const order = { zusage: 1, angefragt: 2, info: 3 };
  let html = '<thead><tr>' + L.MONTHS.map((m, i) =>
    `<th>${m}<small>${monthCount[i] ? monthCount[i] + (monthCount[i] === 1 ? ' Einsatz' : ' Einsätze') : '&nbsp;'}</small></th>`).join('') + '</tr></thead><tbody>';
  for (let d = 1; d <= 31; d++) {
    html += '<tr>';
    for (let m = 1; m <= 12; m++) {
      if (d > L.daysInMonth(y, m)) { html += '<td class="nx"></td>'; continue; }
      const date = L.iso(y, m, d), w = L.dow(date), h = hol[date];
      const cls = [];
      if (w === 0 || w === 6) cls.push('we');
      if (date === today) cls.push('today');
      if (blk[date] === 'hard') cls.push('blk'); else if (blk[date] === 'soft') cls.push('blk-soft'); else if (blk[date] === 'free') cls.push('blk-free');
      const cl = S.conf.byDate[date];
      if (cl) cls.push('c-' + cl);
      const items = (perDay[date] || []).sort((p, q) => (p.b ? 0 : order[p.ev.status]) - (q.b ? 0 : order[q.ev.status]));
      let inner = '';
      if (h) inner += `<span class="hol hint">${esc(h.name)}</span>`;
      for (const it of items) {
        if (it.b) {
          inner += `<button class="chip blocker ${it.b.free ? 'free' : it.b.soft ? 'soft' : ''}" data-bl="${it.b.id}" title="${esc((it.b.free ? 'Frei halten: ' : it.b.soft ? 'Evtl. belegt: ' : 'Geblockt: ') + it.b.reason)}">${esc(it.b.reason)}</button>`;
          continue;
        }
        const ev = it.ev, warn = L.isActive(ev) && (S.conf.byEvent[ev.id] || []).length;
        const label = (it.kind === 'aufbau' ? 'Aufbau · ' : '') + ev.name;
        const cs = it.first ? L.checklistSummary(ev, st, today) : null;
        const tip = [ev.name, L.fmtRange(L.firstDay(ev), L.lastDay(ev)), ev.location, L.roleName(ev, st), L.STATUS[ev.status].label]
          .filter(Boolean).join(' · ') + (warn ? '\n⚠ ' + S.conf.byEvent[ev.id].map((c) => c.text).join('\n⚠ ') : '') +
          (cs && cs.total ? `\nCheckliste: ${cs.done} von ${cs.total} erledigt${cs.overdue ? `, ${cs.overdue} überfällig` : ''}` : '');
        inner += `<button class="chip ${ev.status} ${it.kind === 'aufbau' ? 'aufbau' : ''} ${it.first ? '' : 'cont'}" data-ev="${ev.id}" title="${esc(tip)}">${warn ? '<span class="w">⚠</span>' : ''}${cs && cs.overdue ? `<span class="td-mark">${cs.overdue}</span>` : ''}${esc(label)}</button>`;
      }
      html += `<td class="${cls.join(' ')}" data-date="${date}"><div class="cell"><span class="dn">${d}</span><span class="wd">${L.WD[w]}</span><div class="items">${inner}</div>${w === 1 ? `<span class="kw">KW ${L.isoWeek(date)}</span>` : ''}</div></td>`;
    }
    html += '</tr>';
  }
  $('#year-grid').innerHTML = html + '</tbody>';
}

// ---------- Liste
function options(map, cur) { return Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(v)}</option>`).join(''); }

const HOTEL_SHORT = { none: 'Kein Hotel', open: 'Hotel offen', organizer: 'Veranstalter', self: 'Selbst gebucht' };
function todoTags(ev) {
  const tags = [];
  const today = L.todayIso();
  for (const c of S.conf.byEvent[ev.id] || []) tags.push(`<span class="tag ${c.level}" title="${esc(c.text)}">${c.kind === 'blocker' ? 'Blocker' : c.kind === 'day' ? 'Gleicher Tag' : 'Gleiches WE'}</span>`);
  const nIgn = (S.conf.ignored[ev.id] || []).length;
  if (nIgn) tags.push(`<span class="tag" title="${esc(S.conf.ignored[ev.id].map((c) => c.text).join('\n'))}">${nIgn} ignoriert</span>`);
  const upcoming = L.lastDay(ev) >= today;
  if (L.isActive(ev) && upcoming && !ev.role) tags.push('<span class="tag warn">Rolle fehlt</span>');
  if (L.isActive(ev) && upcoming && ev.hotel.status === 'open') tags.push('<span class="tag warn">Hotel offen</span>');
  if (ev.status === 'zusage' && ev.invoice === 'offen' && L.lastDay(ev) < today) tags.push('<span class="tag warn">Rechnung stellen</span>');
  const cs = L.checklistSummary(ev, S.data.settings, today);
  if (cs.total && L.isActive(ev)) tags.push(`<span class="tag ${cs.overdue ? 'danger' : ''}" title="Checkliste">${cs.overdue ? cs.overdue + ' überfällig · ' : ''}${cs.done}/${cs.total} To-dos</span>`);
  if (ev.notes) tags.push(`<span class="tag" title="${esc(ev.notes)}">Notiz</span>`);
  return tags.join('');
}

function renderList() {
  const st = S.data.settings, q = S.search.trim().toLowerCase(), today = L.todayIso();
  $$('#list-filter button').forEach((b) => b.classList.toggle('on', b.dataset.f === S.filter));
  let evs = yearEvents().filter((ev) => {
    if (S.filter === 'zusage' || S.filter === 'angefragt' || S.filter === 'info') return ev.status === S.filter;
    if (S.filter === 'warn') return L.isActive(ev) && (S.conf.byEvent[ev.id] || []).length;
    if (S.filter === 'todo') return L.isActive(ev) && ((L.lastDay(ev) >= today && (!ev.role || ev.hotel.status === 'open')) || (ev.status === 'zusage' && ev.invoice === 'offen' && L.lastDay(ev) < today));
    return true;
  });
  if (q) evs = evs.filter((ev) => [ev.name, ev.location, ev.contact.name, ev.contact.email, ev.hotel.name, ev.notes, L.roleName(ev, st)].join(' ').toLowerCase().includes(q));
  let html = `<thead><tr><th>Datum</th><th>Event</th><th>Rolle</th><th>Status</th><th>Hotel</th><th>Rechnung</th><th class="num">Betrag</th><th>Hinweise</th></tr></thead><tbody>`;
  let lastMonth = '';
  for (const ev of evs) {
    const mon = L.firstDay(ev).slice(0, 7);
    if (mon !== lastMonth) { lastMonth = mon; html += `<tr class="month-row"><td colspan="8">${L.MONTHS[Number(mon.slice(5)) - 1]} ${mon.slice(0, 4)}</td></tr>`; }
    const m = L.money(ev, st), active = L.isActive(ev);
    const dateTxt = L.fmtRange(ev.start, L.lastDay(ev)) + (ev.aufbauDays ? `<div class="sub">Aufbau ab ${L.fmtWd(L.firstDay(ev))}</div>` : '');
    html += `<tr data-ev="${ev.id}" class="${L.lastDay(ev) < today ? 'past' : ''}">
      <td class="date">${dateTxt}</td>
      <td><div class="ev-name">${esc(ev.name)}${safeUrl(ev.vlLink) ? ` <a class="vl-link" href="${esc(ev.vlLink)}" target="_blank" rel="noopener noreferrer" title="In Vertical Life öffnen">VL ↗</a>` : ''}${isHttps(ev.docs && ev.docs.folder) ? ` <a class="vl-link" href="${esc(ev.docs.folder.trim())}" target="_blank" rel="noopener noreferrer" title="Ordner öffnen">${folderName(ev.docs.folder)} ↗</a>` : ''}${zeitplanLinks(ev.id, 'vl-link')}</div><div class="sub">${esc(ev.location)}${ev.contact.name ? ' · ' + esc(ev.contact.name) : ''}</div></td>
      <td>${active ? esc(L.roleName(ev, st)) || '<span class="muted">–</span>' : ''}</td>
      <td><select class="inline s-${ev.status}" data-field="status" aria-label="Status ${esc(ev.name)}">${options({ zusage: 'Zusage', angefragt: 'Angefragt', info: 'Kalenderinfo' }, ev.status)}</select></td>
      <td>${active ? `<select class="inline h-${ev.hotel.status}" data-field="hotel" aria-label="Hotel">${options(HOTEL_SHORT, ev.hotel.status)}</select>` : ''}</td>
      <td>${ev.status === 'zusage' ? `<select class="inline i-${ev.invoice}${ev.invoice === 'offen' && L.lastDay(ev) >= today ? '-later' : ''}" data-field="invoice" aria-label="Rechnung ${esc(ev.name)}">${options({ offen: 'Offen', gestellt: 'Gestellt', bezahlt: 'Bezahlt' }, ev.invoice)}</select>` : ''}</td>
      <td class="num priv">${active ? (m.roleMissing && !m.rateOverridden ? '<span class="muted">–</span>' : L.euro(m.total)) : ''}</td>
      <td>${todoTags(ev)}</td></tr>`;
  }
  if (!evs.length) html += `<tr><td colspan="8" class="empty">Keine Events gefunden.</td></tr>`;
  $('#event-table').innerHTML = html + '</tbody>';

  const bl = yearBlockers();
  $('#blocker-table').innerHTML = `<thead><tr><th>Zeitraum</th><th>Grund</th><th>Art</th><th class="num">Tage</th></tr></thead><tbody>` +
    (bl.length ? bl.map((b) => `<tr data-bl="${b.id}"><td class="date">${L.fmtRange(b.start, b.end)}</td><td class="ev-name">${esc(b.reason)}</td>
      <td>${b.free ? '<span class="tag free">frei halten</span>' : b.soft ? '<span class="tag warn">unsicher</span>' : '<span class="tag danger">geblockt</span>'}</td><td class="num">${L.diffDays(b.start, b.end) + 1}</td></tr>`).join('')
      : `<tr><td colspan="4" class="empty">Keine Blocker in ${S.year}.</td></tr>`) + '</tbody>';
}

// ---------- Finanzen
function renderSeason() {
  const st = S.data.settings, years = [...new Set(S.data.events.filter((e) => e.status === 'zusage').map((e) => Number(e.start.slice(0, 4)))
    .concat((st.extraIncome || []).filter((x) => x.status === 'fest').map((x) => Number(x.date.slice(0, 4)))))].sort();
  if (!years.length) { $('#season-table').innerHTML = '<tbody><tr><td class="muted">Noch keine Zusagen.</td></tr></tbody>'; return; }
  const ss = years.map((y) => L.seasonStats(S.data.events, S.data.blockers, st, y));
  const delta = (i, k, fmt) => {
    if (!i) return '';
    const a = ss[i - 1][k], b = ss[i][k], d = b - a;
    return d ? ` <small class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${fmt ? fmt(Math.abs(d)) : Math.abs(d)}</small>` : '';
  };
  const row = (label, k, fmt) => `<tr><th>${label}</th>${ss.map((s, i) => `<td class="num">${fmt ? fmt(s[k]) : s[k]}${delta(i, k, fmt)}</td>`).join('')}</tr>`;
  const mix = (label, k) => {
    const keys = [...new Set(ss.flatMap((s) => Object.keys(s[k])))].sort((a, b) => ss.reduce((n, s) => n + (s[k][b] || 0), 0) - ss.reduce((n, s) => n + (s[k][a] || 0), 0));
    return keys.length ? `<tr class="grp"><th colspan="${ss.length + 1}">${label}</th></tr>` + keys.map((x) => `<tr><th class="sub">${esc(x)}</th>${ss.map((s) => `<td class="num">${s[k][x] || '–'}</td>`).join('')}</tr>`).join('') : '';
  };
  $('#season-table').innerHTML = `<thead><tr><th></th>${ss.map((s) => `<th class="num">${s.year}${s.year === new Date().getFullYear() ? ' <small>(läuft)</small>' : s.year > new Date().getFullYear() ? ' <small>(Planung)</small>' : ''}</th>`).join('')}</tr></thead><tbody>
    ${row('Einsätze', 'count')}${row('Einsatztage', 'days')}${row('davon Wettkampftage', 'compDays')}${row('Anreisen am Vortag', 'travel')}
    ${row('Wochenenden mit Einsatz', 'weekendsUsed')}${row('Freie Wochenenden', 'weekendsFree')}${row('davon bewusst frei gehalten', 'protectedFree')}
    ${row('Einnahmen', 'income', L.euro)}${ss.some((s) => s.extra) ? row('davon weitere Einnahmen', 'extra', L.euro) : ''}${row('Ø pro Einsatztag <small>(nur Events)</small>', 'perDay', L.euro)}
    ${mix('Rollen', 'byRole')}${mix('Ebene', 'byLevel')}${mix('Disziplin', 'byDisc')}</tbody>`;
}

const RATES = () => S.data.settings.taxRates;
const FOREIGN = () => S.data.settings.foreignRates;
/** Fahrtstrecke für ein Event berechnen (Server fragt OpenStreetMap). Liefert km einfach. */
async function fetchRouteKm(ev) {
  const to = L.routeTarget(ev);
  if (!to) throw new Error('Im Event fehlt der Ort oder die Halle.');
  return (await api('GET', '/api/route?to=' + encodeURIComponent(to))).km;
}
function renderTax() {
  const { rows, totals, rates } = L.taxSummary(S.data.events, S.year, RATES(), FOREIGN());
  const R = rates[0];
  const e2 = (n) => (Number(n) || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
  $('#tax-title').textContent = `Reisekosten ${S.year}`;
  const infoSub = (t) => [t.bahn && `Bahn ${e2(t.bahn)}`, t.flug && `Flug ${e2(t.flug)}`, t.other && `Sonst. ${e2(t.other)}`].filter(Boolean).join(' · ');
  const missing = rows.filter(({ t }) => !t.km && !t.ticket).length;
  $('#tax-routes').hidden = !missing;
  const auto = rows.filter(({ t }) => t.kmAuto && t.km === t.kmAuto * 2).length;
  $('#tax-reset').hidden = !auto;
  $('#tax-routes').textContent = `${missing} fehlende ${missing === 1 ? 'Strecke' : 'Strecken'} berechnen`;
  $('#tax-table').innerHTML = `<thead><tr><th>Reise</th><th>Event</th><th class="num">Tage</th><th class="num">Verpflegung</th><th class="num">km-Pauschale</th><th class="num">Erstattet</th><th class="num">Summe</th><th class="num">Tickets <small>nachr.</small></th></tr></thead><tbody>` +
    (rows.map(({ ev, t }) => `<tr data-tax="${ev.id}" class="${t.km || t.ticket ? '' : 'tax-miss'}"><td class="date">${L.fmtRange(t.from, t.to)}</td><td><b>${esc(ev.name)}</b><small class="muted"> ${esc(ev.location || '')}</small><small class="tax-kind">${t.daily ? `${t.nDays === 1 ? 'Tagesreise' : t.nDays + ' Tagesreisen'}${t.under8 ? ' · unter 8 Std.' : ''}` : 'mit Übernachtung'}${t.abroad ? ' · ' + esc(t.country) : ''}${L.travelFlag(t) ? ` · <span class="warn-txt">${esc(L.travelFlag(t))}</span>` : ''}</small></td>
      <td class="num">${t.nDays}</td><td class="num">${e2(t.vma)}${t.manual ? '<small class="muted"> eigener Betrag</small>' : t.cuts.length ? `<small class="muted"> gekürzt</small>` : ''}</td>
      <td class="num">${t.ticket ? '<small class="muted">durch Ticket ersetzt</small>' : t.km ? e2(t.fahrt) + `<small class="muted">${t.trips > 1 ? `${t.trips} × ${t.km} km` : `${t.km} km`}</small>` : '<span class="tax-add">fehlt</span>'}</td>
      <td class="num">${t.refund ? '−' + e2(t.refund) : ''}</td><td class="num"><b>${e2(t.total)}</b></td>
      <td class="num muted">${t.info ? e2(t.info) + `<small>${esc(infoSub(t))}</small>` : ''}</td></tr>`).join('') || `<tr><td colspan="8" class="muted">Keine Zusagen in ${S.year}.</td></tr>`) +
    `</tbody>${rows.length ? `<tfoot><tr><td>Summe</td><td></td><td class="num">${totals.nDays}</td><td class="num">${e2(totals.vma)}</td><td class="num">${e2(totals.fahrt)}</td><td class="num">${totals.refund ? '−' + e2(totals.refund) : ''}</td><td class="num">${e2(totals.total)}</td><td class="num muted">${totals.info ? e2(totals.info) : ''}</td></tr></tfoot>` : ''}`;
  $('#tax-note').textContent = `Alle Zusagen mit Abfahrt in ${S.year}. Verpflegung automatisch: ${rates.length > 1 ? 'Sätze je Datum laut Einstellungen → Pauschalen' : `${e2(R.partial)} An- und Abreisetag (bzw. eintägig), ${e2(R.full)} je vollem Tag`}, gekürzt um gestellte Mahlzeiten; im Ausland der Satz des Ziellands (Einstellungen → Auslandspauschalen). Pkw ${rates.length > 1 ? 'je km' : e2(R.km) + ' je km'}, kürzeste Autostrecke ab Heimatadresse hin und zurück. Bahn- oder Flugticket ersetzt die km-Pauschale; Tickets stehen nur nachrichtlich da (Ausgaben im Buchhaltungstool) und zählen nicht zur Summe. ` +
    (missing ? `${missing} Reise(n) ohne Strecke – „fehlende Strecken berechnen“ oder antippen. ` : '') + 'Keine Steuerberatung.';
}

function renderMoney() {
  renderSeason();
  if (L.featureOn(S.data.settings, 'travel')) renderTax();
  const st = S.data.settings;
  const rows = L.MONTHS.map(() => ({ days: 0, z: 0, x: 0, a: 0, offen: 0, gestellt: 0, bezahlt: 0, n: 0 }));
  let noRole = 0;
  for (const ev of yearEvents()) {
    if (!L.isActive(ev) || !ev.start.startsWith(S.year)) continue;
    const r = rows[Number(ev.start.slice(5, 7)) - 1], m = L.money(ev, st);
    if (m.roleMissing && !m.rateOverridden) noRole++;
    if (ev.status === 'zusage') { r.z += m.total; r.days += m.days + m.aufbauDays; r[ev.invoice] += m.total; r.n++; }
    else r.a += m.total;
  }
  const extras = L.extraIn(st, S.year);
  for (const x of extras) {
    const r = rows[Number(x.date.slice(5, 7)) - 1];
    if (x.status === 'fest') { r.z += x.amount; r.x += x.amount; } else r.a += x.amount;
  }
  const max = Math.max(1, ...rows.map((r) => r.z + r.a));
  const tot = rows.reduce((t, r) => { for (const k in r) t[k] = (t[k] || 0) + r[k]; return t; }, {});
  $('#money-table').innerHTML = `<thead><tr><th>Monat</th><th class="num">Zusagen</th><th class="num">Tage</th><th class="num">Einnahmen</th><th class="num">davon weitere</th><th class="num">Angefragt</th>
    <th class="num">Offen</th><th class="num">Gestellt</th><th class="num">Bezahlt</th><th></th></tr></thead><tbody>` +
    rows.map((r, i) => `<tr data-month="${i}"><td>${L.MONTHS[i]}</td><td class="num">${r.n || ''}</td><td class="num">${r.days || ''}</td>
      <td class="num"><b>${r.z ? L.euro(r.z) : ''}</b></td><td class="num">${r.x ? L.euro(r.x) : ''}</td><td class="num muted">${r.a ? L.euro(r.a) : ''}</td>
      <td class="num">${r.offen ? L.euro(r.offen) : ''}</td><td class="num">${r.gestellt ? L.euro(r.gestellt) : ''}</td><td class="num">${r.bezahlt ? L.euro(r.bezahlt) : ''}</td>
      <td class="bar-cell"><div class="bar"><i class="z" data-w="${(r.z / max) * 100}"></i><i class="a" data-w="${(r.a / max) * 100}"></i></div></td></tr>`).join('') +
    `</tbody><tfoot><tr><td>Summe ${S.year}</td><td class="num">${tot.n}</td><td class="num">${tot.days}</td><td class="num">${L.euro(tot.z)}</td><td class="num">${L.euro(tot.x)}</td><td class="num">${L.euro(tot.a)}</td>
      <td class="num">${L.euro(tot.offen)}</td><td class="num">${L.euro(tot.gestellt)}</td><td class="num">${L.euro(tot.bezahlt)}</td><td></td></tr></tfoot>`;
  $$('#money-table [data-w]').forEach((i) => (i.style.width = i.dataset.w + '%'));
  $('#money-note').textContent = 'Beträge sind brutto und werden dem Monat des ersten Wettkampftags zugeordnet (weitere Einnahmen ihrem Datum). Grün: Zusagen und feste weitere Einnahmen, Orange: Anfragen und mögliche.' +
    (noRole ? ` ${noRole} Event(s) ohne Rolle werden mit 0 € gerechnet.` : '');
  renderExtra(extras);
}
function renderExtra(extras) {
  $('#extra-title').textContent = `Weitere Einnahmen ${S.year}`;
  // Beim Tippen nicht neu zeichnen (sonst springt der Cursor); nur wenn sich Zeilen, Datum oder Status geändert haben.
  const tbl = $('#extra-table'), act = document.activeElement, sig = S.year + extras.map((x) => x.id + x.date + x.status).join('|');
  const inside = act && tbl.contains(act), keep = inside && act.closest('tr') && { id: act.closest('tr').dataset.xid, k: act.dataset.k };
  if (inside && tbl.dataset.sig === sig) return;
  tbl.dataset.sig = sig;
  tbl.innerHTML = extras.length ? '<thead><tr><th>Datum</th><th>Bezeichnung</th><th class="num">Betrag (€)</th><th>Status</th><th></th></tr></thead><tbody>' + extras.map((x) => `<tr data-xid="${esc(x.id)}">
    <td><input type="date" data-k="date" value="${esc(x.date)}" aria-label="Datum"></td>
    <td><input data-k="name" value="${esc(x.name)}" maxlength="200" placeholder="z. B. Kursleitung" aria-label="Bezeichnung"></td>
    <td class="num"><input type="number" data-k="amount" min="0" step="0.01" value="${x.amount}" aria-label="Betrag in Euro"></td>
    <td><select data-k="status" aria-label="Status">${Object.entries(L.EXTRA_STATUS).map(([k, v]) => `<option value="${k}" ${k === x.status ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
    <td><button type="button" class="link-btn danger-txt" data-xdel="${esc(x.id)}">Löschen</button></td></tr>`).join('') + '</tbody>'
    : `<tbody><tr><td class="muted small">Keine weiteren Einnahmen in ${S.year}.</td></tr></tbody>`;
  if (keep) { const el = tbl.querySelector(`tr[data-xid="${CSS.escape(keep.id || '')}"] [data-k="${keep.k}"]`); if (el) el.focus(); }
}
let extraTimer = 0;
/** Speichert die Zeilen des angezeigten Jahres; andere Jahre bleiben unverändert. */
async function saveExtra(list) {
  clearTimeout(extraTimer);
  const st = S.data.settings;
  if (!list) {
    const shown = [...$$('#extra-table tr[data-xid]')].map((tr) => {
      const v = (k) => tr.querySelector(`[data-k=${k}]`).value;
      // Halb ausgefülltes oder geleertes Datum: bisheriges Datum behalten – die Zeile darf nie still verschwinden
      const prev = (st.extraIncome || []).find((x) => x.id === tr.dataset.xid);
      const date = L.isValidIso(v('date')) ? v('date') : prev ? prev.date : '';
      return { id: tr.dataset.xid, date, name: v('name').trim(), amount: Number(v('amount')) || 0, status: v('status') };
    }).filter((x) => L.isValidIso(x.date));
    const ids = new Set([...$$('#extra-table tr[data-xid]')].map((tr) => tr.dataset.xid));
    list = (st.extraIncome || []).filter((x) => !ids.has(x.id)).concat(shown);
  }
  try { setData(await api('PUT', '/api/settings', { extraIncome: list })); }
  catch (err) { toast(err.message, true); }
}

// ---------- Einstellungen
// ---------- Verschlüsselte Sicherung
const BK_ITER = 600000;
const b64 = (bytes) => { let s = ''; for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function deriveKey(pw, salt, iter) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, 256);
}
async function decryptBackup(file, pw) {
  const raw = await deriveKey(pw, unb64(file.salt), file.iter);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  try { return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, key, unb64(file.data)))); }
  catch { throw new Error('Falsches Passwort oder beschädigte Datei'); }
}
function askPassword(name) {
  return new Promise((resolve) => {
    const d = $('#dlg-pw');
    $('#pw-file').textContent = `„${name}“ ist verschlüsselt.`;
    $('#pw-input').value = '';
    const done = (v) => { d.close(); $('#pw-input').value = ''; $('#pw-form').onsubmit = null; $('#pw-cancel').onclick = null; resolve(v); };
    $('#pw-form').onsubmit = (e) => { e.preventDefault(); done($('#pw-input').value); };
    $('#pw-cancel').onclick = () => done(null);
    d.oncancel = () => done(null);
    d.showModal(); $('#pw-input').focus();
  });
}
function renderBackup() {
  const b = S.data.backup;
  $('#backup-box').hidden = !b;
  if (!b) return;
  const fmt = (t) => new Date(t).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  $('#backup-status').innerHTML = !b.configured ? '<span class="warn-txt">Noch kein Backup-Passwort gesetzt – es wird nichts verschickt.</span>'
    : `Aktiv (Passwort gesetzt ${fmt(b.set)}). ${b.last ? `Letzte Sicherung: ${fmt(b.last)}.` : 'Die erste Sicherung kommt mit dem nächsten Lauf.'}${b.lastError ? ` <span class="danger-txt">Fehler: ${esc(b.lastError)}</span>` : ''}`;
  $('#bk-set').textContent = b.configured ? 'Passwort ändern' : 'Passwort setzen';
  $('#bk-send').hidden = !b.configured;
}
async function setBackupPassword(e) {
  e.preventDefault();
  const p1 = $('#bk-pw1').value, p2 = $('#bk-pw2').value;
  if (p1.length < 12) return toast('Mindestens 12 Zeichen', true);
  if (p1 !== p2) return toast('Passwörter stimmen nicht überein', true);
  if (S.data.backup.configured && !confirm('Neues Backup-Passwort setzen? Ältere Sicherungen bleiben mit dem alten Passwort verschlüsselt.')) return;
  const btn = $('#bk-set'); btn.disabled = true; btn.textContent = 'Schlüssel wird erzeugt …';
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveKey(p1, salt, BK_ITER);
    setData(await api('POST', '/api/backup/key', { key: b64(key), salt: b64(salt), iter: BK_ITER }));
    $('#bk-pw1').value = ''; $('#bk-pw2').value = '';
    toast('Backup-Passwort gesetzt');
  } catch (err) { toast(err.message, true); } finally { btn.disabled = false; renderBackup(); }
}

const SET_FIELDS = '#price-table input, #rate-table input, #foreign-table input, #set-tz, #set-anreise, #set-state, [id^="set-cal-"], #set-exportdir, #set-reportlink, [id^="set-mail-"], #set-myname, #set-home';
const MAILTPL_KEYS = ['subject', 'rules', 'startlists', 'food', 'closing'];
function markSettingsDirty(on) {
  S.setDirty = on;
  $('#settings-bar').classList.toggle('dirty', on || S.tplDirty);
}
function renderSettings() {
  const st = S.data.settings;
  $('#settings-bar').classList.toggle('dirty', !!(S.setDirty || S.tplDirty));
  // Ungespeicherte Eingaben nicht überschreiben (z. B. wenn im Hintergrund ein Sync fertig wird)
  if (!S.setDirty) fillSettingsForm(st);
  renderMaterialSettings();
  const cloud = S.data.mode === 'cloud';
  $('#exportdir-wrap').hidden = cloud;
  $('#exportdir-hint').hidden = cloud;
  $('#exportdir-hint').innerHTML = 'Aktuell: <code>' + esc(S.data.exportDir) + '</code>. Tipp: einen Ordner in iCloud Drive wählen, dann liegt das PDF automatisch auch auf dem Handy.';
  $('#data-hint').innerHTML = cloud
    ? 'Die Daten liegen in deiner Cloudflare-Datenbank (D1) und sind nur nach Anmeldung über Cloudflare Access erreichbar. Zusätzlich kommt (mit Backup-Passwort) jede Woche eine verschlüsselte Sicherung per Mail.'
    : 'Alles liegt lokal in <code>data/planer.json</code>. Bei jedem Start wird automatisch eine Sicherung in <code>data/backups/</code> angelegt (die letzten 40 bleiben).';
  renderTemplates();
  renderBackup();
  $('#user-line').innerHTML = cloud && S.data.user ? `Angemeldet als <b>${esc(S.data.user)}</b> · <a href="/cdn-cgi/access/logout">Abmelden</a>` : '';
  renderGoogleCard();
  renderFeeds();
  // Handy: Einstellungen als aufklappbare Karten
  if (isMobile() && !S.setFoldInit) {
    S.setFoldInit = true;
    $$('#view-einstellungen .settings-grid > .card').forEach((c) => c.classList.add('m-fold', 'm-folded'));
  }
}

// ---------- Kalender-Abo (Apple Kalender)
const FEED_INFO = {
  kompakt: ['Nur Name & Ort', 'ein mehrtägiger Ganztagstermin je Event, vom Anreisetag bis zum letzten Tag (mit Hotel bis zum Check-out-Tag), ohne Uhrzeiten, sonst nichts – gut auch zum Teilen mit Familie'],
  voll: ['Ausführlich', 'jeder Tag mit Uhrzeit, Halle und Hotel (wie Google), ohne Namen'],
};
function renderFeeds() {
  const box = $('#feed-box'), f = S.data.calfeed;
  if (!f) {
    box.innerHTML = `<h3 class="sub-title">Apple Kalender</h3><p class="muted small">Kalenderdatei laden und auf dem Mac oder iPhone öffnen („Alle hinzufügen“). Erneutes Importieren erzeugt keine Duplikate. Ein Abo, das sich selbst aktualisiert, gibt es in der Cloud-Version.</p>
      <div class="btn-row"><button type="button" class="btn ghost sm" data-export="icsk">Nur Name &amp; Ort</button><button type="button" class="btn ghost sm" data-export="ics">Ausführlich</button></div>`;
    return;
  }
  const sec = S.feedSecret;
  const when = (iso) => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  box.innerHTML = `<h3 class="sub-title">Apple Kalender (Abo)</h3>
    <p class="muted small">Für iPhone, iPad und Mac. Der Kalender aktualisiert sich selbst, etwa alle paar Stunden. Abrufbar nur mit Adresse <b>und</b> Passwort; Preise und Notizen sind nie enthalten.</p>` +
    ['kompakt', 'voll'].map((v) => {
      const cur = f[v], [name, desc] = FEED_INFO[v];
      let h = `<div class="feed-row"><div><b>${name}</b><small class="muted">${desc}</small>` +
        (cur ? `<small class="${cur.lastFetch ? 'feed-ok' : 'muted'}">${cur.lastFetch ? 'Aktiv · zuletzt abgerufen ' + when(cur.lastFetch) : 'Eingerichtet ' + when(cur.created) + ' · noch nicht abgerufen'}</small>` : '') + '</div>' +
        `<div class="btn-row">${cur ? `<button type="button" class="btn ghost sm" data-feed-new="${v}">Neues Passwort</button><button type="button" class="link-btn" data-feed-off="${v}">Abschalten</button>`
          : `<button type="button" class="btn ghost sm" data-feed-on="${v}">Einrichten</button>`}</div></div>`;
      if (cur && sec && sec.variant === v) {
        h += `<div class="feed-secret">
          <div class="feed-cred"><span>Adresse</span><code>${esc(cur.url)}</code><button type="button" class="btn ghost sm" data-copy="${esc(cur.url)}">Kopieren</button></div>
          <div class="feed-cred"><span>Benutzername</span><code>${esc(cur.user)}</code><button type="button" class="btn ghost sm" data-copy="${esc(cur.user)}">Kopieren</button></div>
          <div class="feed-cred"><span>Passwort</span><code>${esc(sec.password)}</code><button type="button" class="btn ghost sm" data-copy="${esc(sec.password)}">Kopieren</button></div>
          <p class="small"><b>Das Passwort wird nur jetzt angezeigt.</b> Am besten gleich einrichten:</p>
          <ol class="steps small">
            <li><b>iPhone/iPad:</b> Einstellungen → Apps → Kalender → Kalenderaccounts → Account hinzufügen → Andere → <b>Kalenderabo hinzufügen</b>. Adresse einfügen → Weiter. Bei Benutzername und Passwort die Werte oben eintragen → Sichern.</li>
            <li><b>Mac:</b> Kalender-App → Ablage → <b>Neues Kalenderabonnement …</b> → Adresse einfügen → Abonnieren. Bei der Nachfrage Benutzername und Passwort eingeben. Ort „Auf meinem Mac“ wählen.</li>
          </ol>
          <button type="button" class="btn ghost sm" id="feed-done">Fertig, Passwort ausblenden</button></div>`;
      }
      return h;
    }).join('');
}
async function feedAction(e) {
  const b = e.target.closest('[data-feed-on],[data-feed-new],[data-feed-off],[data-copy],#feed-done');
  if (!b) return;
  if (b.id === 'feed-done') { S.feedSecret = null; renderFeeds(); return; }
  if (b.dataset.copy) { try { await copyText(b.dataset.copy); toast('Kopiert'); } catch { toast('Kopieren nicht möglich – bitte markieren', true); } return; }
  const v = b.dataset.feedOn || b.dataset.feedNew || b.dataset.feedOff;
  try {
    if (b.dataset.feedOff) {
      if (!confirm(`Abo „${FEED_INFO[v][0]}“ abschalten? Geräte, die es abonniert haben, bekommen keine Termine mehr.`)) return;
      S.feedSecret = null;
      setData(await api('DELETE', '/api/calfeed/' + v));
      toast('Abo abgeschaltet');
      return;
    }
    if (b.dataset.feedNew && !confirm('Neues Passwort erzeugen? Das alte gilt sofort nicht mehr – auf deinen Geräten musst du es dann ersetzen.')) return;
    const res = await api('POST', '/api/calfeed/' + v, { keepLink: !!b.dataset.feedNew });
    S.feedSecret = res.feedSecret;
    setData(res);
  } catch (err) { toast(err.message, true); }
}

// ---------- Rollen (Preistabelle): eingebaute fest, eigene mit Namen, umbenennbar und löschbar ----------
function roleRow(r) {
  const name = r.custom
    ? `<input data-k="name" value="${esc(r.name)}" maxlength="60" placeholder="Name der Rolle" aria-label="Name der Rolle">`
    : esc(r.name);
  return `<tr data-role-row="${r.id}" ${r.custom ? 'data-custom' : ''}><td>${name}</td>
      <td><span class="euro-input"><input type="number" min="0" step="1" data-role="${r.id}" data-k="rate" value="${r.rate}" aria-label="Tagessatz ${esc(r.name || 'neue Rolle')}"><i>€</i></span></td>
      <td><span class="euro-input"><input type="number" min="0" step="1" data-role="${r.id}" data-k="aufbauRate" value="${r.aufbauRate}" aria-label="Aufbautag ${esc(r.name || 'neue Rolle')}"><i>€</i></span></td>
      <td>${r.custom ? `<button type="button" class="icon-btn" data-role-del="${r.id}" title="Rolle löschen" aria-label="Rolle löschen">✕</button>` : ''}</td></tr>`;
}
function renderRoleTable(roles) {
  $('#price-table').innerHTML = '<thead><tr><th>Rolle</th><th>Tagessatz</th><th>Aufbau-Tagessatz</th><th></th></tr></thead><tbody>' + roles.map(roleRow).join('') + '</tbody>';
}
/** Rollen so, wie sie gerade in der Preistabelle stehen (auch noch nicht gespeicherte eigene). */
function readRoles() {
  const rows = $$('#price-table tr[data-role-row]');
  if (!rows.length) return S.data.settings.roles;
  return rows.map((tr) => {
    const id = tr.dataset.roleRow, base = S.data.settings.roles.find((r) => r.id === id) || { id, custom: true };
    const g = (k) => $(`[data-k="${k}"]`, tr);
    return { ...base, ...(tr.hasAttribute('data-custom') ? { name: g('name').value.trim(), custom: true } : {}),
      rate: Number(g('rate').value) || 0, aufbauRate: Number(g('aufbauRate').value) || 0 };
  });
}
function newRoleId() { const a = '0123456789abcdefghijklmnopqrstuv'; let s = 'c'; for (const b of crypto.getRandomValues(new Uint8Array(10))) s += a[b % 32]; return s; }

function fillSettingsForm(st) {
  renderRoleTable(st.roles);
  $('#set-anreise').value = st.anreiseFee;
  renderRates(st.taxRates);
  renderForeign(st.foreignRates);
  $('#set-state').innerHTML = options(L.STATES, st.state);
  $('#set-cal-angefragt').checked = st.calendar.angefragt;
  $('#set-cal-info').checked = st.calendar.info;
  $('#set-cal-blocker').checked = st.calendar.blocker;
  for (const k of ['dayFrom', 'dayTo', 'arrFrom', 'arrTo']) $('#set-cal-' + k).value = st.calendar[k] || L.CAL_DEFAULTS[k];
  $('#set-exportdir').value = st.exportDir;
  $('#set-reportlink').value = st.reportLink || '';
  for (const k of MAILTPL_KEYS) $('#set-mail-' + k).value = (st.mailTpl || L.MAIL_DEFAULTS)[k] ?? L.MAIL_DEFAULTS[k];
  $('#set-myname').value = st.myName || '';
  $('#post-hint').hidden = !postOn();
  $('#feat-travel').checked = L.featureOn(st, 'travel');
  $('#set-home').value = st.homeAddress || '';
  fillTimeZones(st.timeZone);
  $('#feat-material').checked = L.featureOn(st, 'material');
}

// ---------- Zeitzone
function fillTimeZones(cur) {
  let zones = [];
  try { zones = Intl.supportedValuesOf('timeZone'); } catch { zones = ['Europe/Berlin', 'Europe/Vienna', 'Europe/Zurich', 'Europe/London', 'UTC']; }
  if (cur && !zones.includes(cur)) zones = [cur, ...zones];
  $('#set-tz').innerHTML = `<option value="">Automatisch – Systemzeit (${esc(L.deviceTimeZone() || 'Gerät')})</option>` +
    zones.map((z) => `<option value="${esc(z)}"${z === cur ? ' selected' : ''}>${esc(z.replace(/_/g, ' '))}</option>`).join('');
  $('#set-tz').value = cur || '';
}

// ---------- Pauschalen mit „gültig ab“
const RATE_COLS = [['full', 'Voller Tag', '€', 1], ['partial', 'An-/Abreise', '€', 1], ['km', 'je km', '€', 0.01], ['breakfast', 'Frühstück', '%', 1], ['meal', 'Mittag/Abend', '%', 1]];
function renderRates(rates) {
  const one = rates.length === 1;
  $('#rate-table').innerHTML = '<thead><tr><th>gültig ab</th>' + RATE_COLS.map((c) => `<th>${c[1]}</th>`).join('') + '<th></th></tr></thead><tbody>' +
    rates.map((r, i) => `<tr data-rate="${i}"><td><input type="date" data-k="from" value="${esc(r.from)}" required></td>` +
      RATE_COLS.map(([k, , u, step]) => `<td><span class="euro-input"><input type="number" min="0" step="${step}" data-k="${k}" value="${r[k]}"><i>${u}</i></span></td>`).join('') +
      `<td>${one ? '' : `<button type="button" class="icon-btn" data-rate-del="${i}" title="Zeile löschen" aria-label="Zeile löschen">×</button>`}</td></tr>`).join('') + '</tbody>';
}
function readRates() {
  return [...document.querySelectorAll('#rate-table tbody tr')].map((tr) => {
    const o = { from: tr.querySelector('[data-k="from"]').value };
    for (const [k] of RATE_COLS) o[k] = Number(tr.querySelector(`[data-k="${k}"]`).value);
    return o;
  });
}
/** Prüft die Tabelle vor dem Speichern; liefert eine Fehlermeldung oder ''. */
function ratesError(rates) {
  const seen = new Set();
  for (const r of rates) {
    if (!L.isValidIso(r.from)) return 'Pauschalen: Bei jeder Zeile ein „gültig ab“-Datum eintragen.';
    if (seen.has(r.from)) return `Pauschalen: Das Datum ${L.fmtY(r.from)} steht doppelt.`;
    seen.add(r.from);
    if (RATE_COLS.some(([k]) => !Number.isFinite(r[k]) || r[k] < 0) || r.breakfast > 100 || r.meal > 100) return `Pauschalen ab ${L.fmtY(r.from)}: Bitte nur Zahlen ≥ 0 eintragen (Prozent höchstens 100).`;
  }
  return '';
}

// ---------- Auslandspauschalen
function renderForeign(list) {
  $('#foreign-table').innerHTML = '<thead><tr><th>Land / Ort</th><th>gültig ab</th><th>Voller Tag</th><th>An-/Abreise, &gt; 8 Std.</th><th></th></tr></thead><tbody>' +
    list.map((r, i) => `<tr data-foreign="${i}"><td><input data-k="name" maxlength="80" value="${esc(r.name)}" placeholder="z. B. Spanien – Madrid"></td>
      <td><input type="date" data-k="from" value="${esc(r.from)}"></td>
      <td><span class="euro-input"><input type="number" min="0" step="1" data-k="full" value="${r.full}"><i>€</i></span></td>
      <td><span class="euro-input"><input type="number" min="0" step="1" data-k="partial" value="${r.partial}"><i>€</i></span></td>
      <td><button type="button" class="icon-btn" data-foreign-del="${i}" title="Zeile löschen" aria-label="Zeile löschen">×</button></td></tr>`).join('') +
    (list.length ? '' : '<tr><td colspan="5" class="muted small">Keine Auslandspauschalen – Reisen gelten als Inland.</td></tr>') + '</tbody>';
}
function readForeign() {
  return [...document.querySelectorAll('#foreign-table tbody tr[data-foreign]')].map((tr) => ({
    name: tr.querySelector('[data-k="name"]').value.trim(), from: tr.querySelector('[data-k="from"]').value,
    full: Number(tr.querySelector('[data-k="full"]').value), partial: Number(tr.querySelector('[data-k="partial"]').value),
  }));
}
function foreignError(list) {
  const seen = new Set();
  for (const r of list) {
    if (!r.name) return 'Auslandspauschalen: Bei jeder Zeile Land bzw. Ort eintragen.';
    if (!L.isValidIso(r.from)) return `Auslandspauschalen „${r.name}“: „gültig ab“-Datum fehlt.`;
    if (seen.has(r.name + '|' + r.from)) return `Auslandspauschalen: „${r.name}“ ab ${L.fmtY(r.from)} steht doppelt.`;
    seen.add(r.name + '|' + r.from);
    if (!Number.isFinite(r.full) || !Number.isFinite(r.partial) || r.full < 0 || r.partial < 0) return `Auslandspauschalen „${r.name}“: Bitte nur Zahlen ≥ 0 eintragen.`;
  }
  return '';
}

function renderGoogleCard() {
  const g = S.data.google, st = S.data.settings;
  $('#google-card').hidden = !!g.disabled; // Clon mit mehreren Personen: ohne Google
  if (g.disabled) return;
  let h = '';
  if (!g.configured || S.showGoogleForm) {
    h = `<p class="muted small">Der Planer legt in deinem Google-Konto einen eigenen Kalender „Saisonplanung“ an und hält ihn aktuell: ${S.data.mode === 'cloud' ? 'nach jeder Änderung und regelmäßig im Hintergrund' : 'beim Start, nach jeder Änderung und beim Beenden'}. Er darf nur diesen einen Kalender ändern, deine anderen Termine sieht er nicht. Preise und Notizen werden nie übertragen.</p>
      <p><b>Einmalig einrichten (ca. 10 Minuten, kostenlos):</b></p>
      <ol class="steps small">
        <li>Öffne <code>console.cloud.google.com</code> und lege ein neues Projekt an, z. B. „Saisonplaner“.</li>
        <li>„APIs &amp; Dienste“ → „Bibliothek“ → <b>Google Calendar API</b> aktivieren.</li>
        <li>„Google Auth Platform“ (OAuth-Zustimmungsbildschirm) einrichten: Zielgruppe <b>Extern</b>, App-Name „Saisonplaner“, deine E-Mail.</li>
        <li>Unter „Zielgruppe“ auf <b>App veröffentlichen</b> klicken. Sonst läuft die Verbindung im Testmodus alle 7 Tage ab.</li>
        ${S.data.mode === 'cloud'
          ? `<li>„Clients“ → „Client erstellen“ → Typ <b>Webanwendung</b>. Bei „Autorisierte Weiterleitungs-URIs“ eintragen: <code>${esc(g.redirect)}</code>. Client-ID und Clientschlüssel hier eintragen.</li>`
          : '<li>„Clients“ → „Client erstellen“ → Typ <b>Desktop-App</b>. Client-ID und Clientschlüssel hier eintragen.</li>'}
      </ol>
      <label class="field"><span>Client-ID</span><input id="g-id" placeholder="….apps.googleusercontent.com"></label>
      <label class="field"><span>Clientschlüssel</span><input id="g-secret" type="password"></label>
      <button class="btn primary" id="g-save">Speichern</button>`;
  } else if (!g.connected) {
    h = `<div class="google-status"><span class="dot warn"></span>Zugangsdaten gespeichert, noch nicht verbunden</div>
      ${g.lastError ? `<p class="small g-err">${esc(g.lastError)}</p>` : ''}
      <p class="muted small">Beim Verbinden zeigt Google eventuell „Google hat diese App nicht überprüft“. Das ist bei eigenen Apps normal: „Erweitert“ → „Weiter zu Saisonplaner“.</p>
      <div class="btn-row"><a class="btn primary" href="/api/google/connect">Mit Google verbinden</a>
      <button class="btn ghost" id="g-reset">Andere Zugangsdaten</button></div>`;
  } else {
    h = `<div class="google-status"><span class="dot ${g.lastError ? 'danger' : ''}" ${g.lastError ? '' : 'data-ok'}></span>${g.syncing ? 'Synchronisiere …' : g.lastError ? 'Fehler beim letzten Sync' : 'Verbunden'}</div>
      <p class="small">${g.lastSync ? 'Letzter Sync: ' + new Date(g.lastSync).toLocaleString('de-DE') + (g.lastResult ? ' (' + esc(g.lastResult) + ')' : '') : 'Noch nicht synchronisiert.'}</p>
      ${g.lastError ? `<p class="small g-err">${esc(g.lastError)}</p>` : ''}
      <label class="check"><input type="checkbox" id="g-auto" ${st.googleAutoSync ? 'checked' : ''}> Automatisch synchronisieren</label>
      <p class="muted small">Am Handy: In der Google-Kalender-App erscheint der Kalender „Saisonplanung“ automatisch.</p>
      <label class="check"><input type="checkbox" id="g-kompakt" ${st.googleKompakt ? 'checked' : ''}> Nur Name &amp; Ort (ein durchgehender Termin je Event, Anreise bis Heimreise, ohne Hotel und Kontakte)</label>
      <label class="check"><input type="checkbox" id="g-tasks" ${st.googleTasks ? 'checked' : ''}> To-dos als Google Aufgaben</label>
      <p class="muted small">Eigene Aufgabenliste „Saisonplaner“ (in Kalender und Google-Tasks-App): offene Checklistenpunkte, „Rechnung schreiben“ und „Einsatzübersicht eintragen“ mit Fälligkeitsdatum, ohne Preise. Abhaken geht in beide Richtungen.</p>
      ${st.googleTasks && !g.tasksScope ? `<div class="g-tasks-hint"><p class="small"><b>Noch ein Schritt:</b> In der Google Cloud Console die <b>Google Tasks API</b> aktivieren, dann neu verbinden, damit Google den Zugriff auf Aufgaben erlaubt.</p>
        <a class="btn primary sm" href="/api/google/connect">Neu verbinden</a></div>` : ''}
      <div class="btn-row"><button class="btn primary" id="g-sync" ${g.syncing ? 'disabled' : ''}>Jetzt synchronisieren</button>
      <button class="btn ghost" id="g-disconnect">Verbindung trennen</button></div>`;
  }
  $('#google-body').innerHTML = h;
  $$('#google-body [data-ok]').forEach((d) => (d.style.background = 'var(--zusage)'));
  $$('#google-body .g-err').forEach((d) => (d.style.color = 'var(--danger)'));
}

function renderGooglePill() {
  const g = S.data.google, p = $('#google-pill');
  p.hidden = !!g.disabled;
  if (g.disabled) return;
  p.className = 'pill';
  if (!g.configured || !g.connected) { p.textContent = 'Google: nicht verbunden'; return; }
  if (g.syncing) { p.classList.add('busy'); p.textContent = 'Google: synchronisiere …'; return; }
  if (g.lastError) { p.classList.add('err'); p.textContent = 'Google: Fehler'; p.title = g.lastError; return; }
  p.classList.add('ok');
  p.textContent = g.lastSync ? 'Google: ' + new Date(g.lastSync).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : 'Google: verbunden';
  p.title = g.lastResult || '';
}

// ---------------------------------------------------------------- Checklisten
const TODO_RANGE = 7; // abgeschlossene Events bleiben noch eine Woche unter „Anstehend“
/** Eine bearbeitbare Kopie der Checkliste (aus der Vorlage, falls noch nicht gespeichert). */
function materialize(ev) {
  const cl = L.checklistOf(ev, S.data.settings);
  return cl ? { template: cl.template, items: cl.items.map((it) => ({ ...it })) } : null;
}
function checklistEvents() {
  return L.sortEvents(S.data.events.filter((e) => L.checklistOf(e, S.data.settings)));
}
function overdueCount() {
  const today = L.todayIso(), st = S.data.settings;
  return S.data.events.filter((e) => e.status === 'zusage').reduce((n, e) => n + L.checklistSummary(e, st, today).overdue + (L.reportDue(e, today) ? 1 : 0)
    + (L.invoiceDue(e, st, today) ? 1 : 0) + (L.packDue(e, st, today) ? 1 : 0) + (L.backDue(e, st, today) ? 1 : 0), 0) + L.loansDue(st, today).length;
}
/** Kopiert die Zeile für die Einsatzübersicht in die Zwischenablage. */
async function copyReportRow(ev) {
  const text = L.reportTsv(L.reportRow(ev, S.data.settings));
  try { await copyText(text); } catch { toast('Kopieren nicht möglich', true); return; }
  toast('Zeile kopiert – in deinem Blatt in Spalte A der ersten freien Zeile einfügen');
}
async function setReportDone(evId, done) {
  const ev = findEvent(evId);
  try { setData(await api('PUT', '/api/events/' + evId, { report: { ...(ev.report || {}), done } })); toast(done ? 'Als eingetragen markiert ✓' : 'Wieder offen'); }
  catch (err) { toast(err.message, true); }
}
function renderTodoBadge() {
  const n = overdueCount(), b = $('#todo-badge');
  b.hidden = !n; b.textContent = n; b.title = n + ' überfällige To-dos';
}

function dueHtml(due, it) {
  const over = !it.done && due && due < L.todayIso();
  if (L.terminOpen(it)) {
    return `<span class="cl-due"><b class="${over ? '' : 'warn-txt'}">Termin offen</b><small>${due ? 'Zeitraum ab ' + esc(L.fmtWd(due)) : 'ohne Datum (kein Meldeschluss)'}${over ? ' · noch festlegen' : ''}</small></span>`;
  }
  const when = due ? L.fmtWd(due) + due.slice(0, 4) + (it.termin ? ' · ' + it.time + ' Uhr' : '') : 'Ohne Datum';
  return `<span class="cl-due"><b>${esc(when)}</b><small>${it.termin ? 'Termin steht' : it.date ? 'festes Datum' : esc(L.offsetLabel(it))}${over ? ' · überfällig' : ''}</small></span>`;
}

function evOption(e, st, today) {
  const cs = L.checklistSummary(e, st, today);
  return `<option value="${e.id}">${L.fmt(e.start)}${e.start.slice(0, 4)} · ${esc(e.name)} (${cs.done}/${cs.total}${cs.overdue ? ', ' + cs.overdue + ' überfällig' : ''})${e.status === 'angefragt' ? ' – angefragt' : ''}</option>`;
}
function progressHtml(cs) {
  return `<div class="cl-progress"><div class="cl-bar"><i data-w="${cs.total ? (cs.done / cs.total) * 100 : 0}"></i></div><span>${cs.done} von ${cs.total} erledigt${cs.overdue ? ` · <b class="over-txt">${cs.overdue} überfällig</b>` : ''}</span></div>`;
}
function todoRow(ev, { it, due }, withEvent) {
  const over = !it.done && due && due < L.todayIso();
  return `<li class="cl-item ${it.done ? 'done' : ''} ${over ? 'over' : ''}">
    <label class="cl-check"><input type="checkbox" data-tick="${ev.id}" data-item="${it.id}" ${it.done ? 'checked' : ''}><span class="cl-text">${esc(it.text)}${it.termin ? ' <span class="tag">Termin</span>' : ''}${withEvent ? `<button type="button" class="link-btn cl-ev" data-open="${ev.id}">${esc(ev.name)}</button>` : ''}</span></label>
    ${dueHtml(due, it)}</li>`;
}
function paintBars(root) { $$('[data-w]', root).forEach((i) => (i.style.width = i.dataset.w + '%')); }

function renderTodos() {
  const st = S.data.settings, today = L.todayIso(), evs = checklistEvents();
  if (S.todoEvent !== 'all' && !evs.some((e) => e.id === S.todoEvent)) S.todoEvent = 'all';
  const upcoming = evs.filter((e) => L.lastDay(e) >= L.addDays(today, -TODO_RANGE));
  const past = evs.filter((e) => !upcoming.includes(e)).reverse();
  $('#todo-event').innerHTML = '<option value="all">Alle anstehenden Zusagen</option>' +
    (upcoming.length ? `<optgroup label="Anstehend">${upcoming.map((e) => evOption(e, st, today)).join('')}</optgroup>` : '') +
    (past.length ? `<optgroup label="Vergangen">${past.map((e) => evOption(e, st, today)).join('')}</optgroup>` : '');
  $('#todo-event').value = S.todoEvent;
  $('#todo-done').checked = S.todoDone;
  const body = $('#todo-body');

  if (S.todoEvent !== 'all') {
    const ev = findEvent(S.todoEvent), cs = L.checklistSummary(ev, st, today);
    const rows = L.checklistRows(ev, st).filter((r) => S.todoDone || !r.it.done);
    const meta = [L.fmtRange(ev.start, L.lastDay(ev)) + ' ' + ev.start.slice(0, 4), ev.location, L.roleName(ev, st),
      ev.meldeschluss ? 'Meldeschluss ' + L.fmtWd(ev.meldeschluss) : '', L.STATUS[ev.status].label].filter(Boolean).join(' · ');
    $('#todo-hint').textContent = '';
    body.innerHTML = `<div class="card pad todo-head"><div><h2>${esc(ev.name)}</h2><p class="muted small">${esc(meta)}</p>${progressHtml(cs)}</div>
        <div class="btn-row">${safeUrl(ev.vlLink) ? `<a class="btn ghost" href="${esc(ev.vlLink)}" target="_blank" rel="noopener noreferrer">Vertical Life ↗</a>` : ''}<button type="button" class="btn ghost" data-open="${ev.id}">Event öffnen</button></div></div>
      <div class="card pad"><ul class="cl-list">${rows.map((r) => todoRow(ev, r, false)).join('') || `<li class="empty">${cs.total ? 'Alles erledigt.' : 'Keine Punkte.'}</li>`}</ul></div>`;
    return;
  }

  const rows = [];
  for (const ev of upcoming.filter((e) => e.status === 'zusage')) {
    for (const r of L.checklistRows(ev, st)) if (S.todoDone || !r.it.done) rows.push({ ev, ...r });
  }
  rows.sort((a, b) => (a.due === b.due ? (a.ev.start < b.ev.start ? -1 : a.ev.start > b.ev.start ? 1 : a.i - b.i) : !a.due ? 1 : !b.due ? -1 : a.due < b.due ? -1 : 1));
  const groups = [
    ['Überfällig', (r) => !r.it.done && r.due && r.due < today, 'over'],
    ['Diese Woche', (r) => r.due && r.due <= L.addDays(today, 7)],
    ['Nächste 4 Wochen', (r) => r.due && r.due <= L.addDays(today, 28)],
    ['Später', (r) => r.due],
    ['Ohne Datum', () => true],
  ];
  const used = new Set();
  let html = '';
  const rep = S.data.events.filter((e) => L.reportDue(e, today)).sort((a, b) => (a.start < b.start ? -1 : 1));
  if (rep.length) {
    const link = safeUrl(st.reportLink);
    html += `<h2 class="section-title">In Einsatzübersicht eintragen <span class="muted">${rep.length}</span>${link ? ` <a class="link-btn" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Excel öffnen ↗</a>` : ''}</h2>
      <div class="card pad"><ul class="cl-list">${rep.map((e) => `<li class="cl-item">
        <label class="cl-check"><input type="checkbox" data-report="${e.id}"><span class="cl-text">${esc(L.reportRow(e, st).date)} · ${esc(e.name)}<button type="button" class="link-btn cl-ev" data-open="${e.id}">Event öffnen (Ebene, Disziplin …)</button></span></label>
        <button type="button" class="btn ghost" data-copy="${e.id}">Zeile kopieren</button></li>`).join('')}</ul></div>`;
  }
  html += afterEventTodos(st, today);
  for (const [title, test, cls] of groups) {
    const g = rows.filter((r) => !used.has(r) && test(r));
    g.forEach((r) => used.add(r));
    if (g.length) html += `<h2 class="section-title ${cls || ''}">${title} <span class="muted">${g.length}</span></h2><div class="card pad"><ul class="cl-list">${g.map((r) => todoRow(r.ev, r, true)).join('')}</ul></div>`;
  }
  $('#todo-hint').textContent = 'Alle offenen Punkte deiner anstehenden Zusagen, sortiert nach Frist (Spätestens-Termine). Angefragte Events wählst du oben einzeln aus.';
  body.innerHTML = html || `<div class="card empty">${upcoming.length || rep.length || S.data.events.length ? 'Alles erledigt – nichts offen.' : 'Noch keine anstehende Zusage als Event Delegate oder Jurypräsident.'}</div>`;
}

/** Zusätzliche To-dos rund um Events: Packen, Material zurück, Verleih zurück, Rechnung schreiben. */
function afterEventTodos(st, today) {
  const evs = S.data.events.slice().sort((a, b) => (a.start < b.start ? -1 : 1));
  const matNames = (ev, test) => L.eventMaterial(ev, st).filter(test).map((x) => x.m.name + (x.qty > 1 ? ' ×' + x.qty : '')).join(', ');
  const item = (check, text, ev, extra = '') => `<li class="cl-item"><label class="cl-check"><input type="checkbox" ${check}><span class="cl-text">${text}${ev ? `<button type="button" class="link-btn cl-ev" data-open="${ev.id}">Event öffnen</button>` : ''}</span></label>${extra}</li>`;
  let html = '';
  const pack = evs.filter((e) => L.packDue(e, st, today));
  if (pack.length) html += `<h2 class="section-title">Material packen <span class="muted">${pack.length}</span></h2><div class="card pad"><ul class="cl-list">${pack.map((e) =>
    item(`data-pack="${e.id}" aria-label="Alles eingepackt"`, `${esc(L.fmtWd(L.materialWindow(e, st).start))} · ${esc(e.name)}<small class="muted"> – noch einpacken: ${esc(matNames(e, (x) => !x.packed))}</small>`, e)).join('')}</ul></div>`;
  const back = evs.filter((e) => L.backDue(e, st, today));
  const loans = L.loansDue(st, today);
  if (back.length || loans.length) {
    const mats = new Map((st.materials || []).map((m) => [m.id, m.name]));
    html += `<h2 class="section-title">Material zurück? <span class="muted">${back.length + loans.length}</span></h2><div class="card pad"><ul class="cl-list">${
      back.map((e) => item(`data-back="${e.id}" aria-label="Alles zurück"`, `${esc(e.name)}<small class="muted"> – fehlt noch: ${esc(matNames(e, (x) => !x.back))}</small>`, e)).join('') +
      loans.map((l) => item(`data-loanback="${l.id}" aria-label="Zurück"`, `Verleih an ${esc(l.to || '?')}<small class="muted"> – ${esc(mats.get(l.mid) || '')}${l.qty > 1 ? ' ×' + l.qty : ''}, bis ${esc(L.fmtWd(l.end || l.start))}</small>`)).join('')}</ul></div>`;
  }
  const inv = evs.filter((e) => L.invoiceDue(e, st, today));
  if (inv.length) html += `<h2 class="section-title">Rechnung schreiben <span class="muted">${inv.length}</span></h2><div class="card pad"><ul class="cl-list">${inv.map((e) =>
    item(`data-invoice="${e.id}" aria-label="Rechnung gestellt"`, `${esc(L.fmtRange(e.start, L.lastDay(e)))} · ${esc(e.name)}<small class="muted priv"> – ${esc(L.euro(L.money(e, st).total))}</small>`, e)).join('')}</ul></div>`;
  return html;
}
async function quickUpdate(evId, patch, msg) {
  try { setData(await api('PUT', '/api/events/' + evId, patch)); if (msg) toast(msg); } catch (err) { toast(err.message, true); }
}

/** Speichert die Checkliste eines Events sofort (aus To-do-Ansicht und Event-Dialog). */
async function saveChecklist(evId, cl) {
  const res = await api('PUT', '/api/events/' + evId, { checklist: cl });
  setData(res);
  return res.event;
}
async function tickItem(evId, itemId, done) {
  const ev = findEvent(evId), cl = materialize(ev);
  const it = cl && cl.items.find((x) => x.id === itemId);
  if (!it) return;
  it.done = done;
  if (done) it.doneAt = new Date().toISOString(); else delete it.doneAt;
  try {
    const saved = await saveChecklist(evId, cl);
    if (S.form && S.form.id === evId && $('#dlg-event').open) { S.form.checklist = saved.checklist; renderEventChecklist(); }
    if (done) toast('Erledigt ✓');
  } catch (err) { toast(err.message, true); }
}

// ---------- Checkliste im Event-Dialog
function formProbe() {
  const o = S.form;
  return { ...o, start: L.isValidIso(o.start) ? o.start : L.todayIso() };
}
function renderEventChecklist() {
  const o = S.form, st = S.data.settings, box = $('#ev-cl');
  const fs = $('#fs-checklist');
  fs.hidden = o.status === 'info';
  if (fs.hidden) return;
  const probe = formProbe();
  const cl = L.checklistOf(probe, st);
  if (!cl) {
    const tpls = st.roles.map((r) => r.id).filter((k) => (st.checklists[k] || []).length);
    box.innerHTML = `<p class="muted small">Für diese Rolle gibt es keine automatische Checkliste (Vorlagen in den Einstellungen). Bei Bedarf eine anlegen:</p>
      <div class="btn-row">${tpls.map((k) => `<button type="button" class="btn ghost" data-cl-new="${k}">Vorlage ${esc(L.checklistName(st, k))}</button>`).join('')}
      <button type="button" class="btn ghost" data-cl-new="">Leere Liste</button></div>`;
    return;
  }
  const today = L.todayIso();
  const rows = L.checklistRows(probe, st);
  const cs = { total: rows.length, done: rows.filter((r) => r.it.done).length, overdue: rows.filter((r) => !r.it.done && r.due && r.due < today).length };
  const mismatch = cl.template && L.hasTemplate(st, o.role) && cl.template !== o.role && (st.checklists[o.role] || []).length > 0;
  box.innerHTML = `${progressHtml(cs)}
    ${mismatch ? `<div class="conf-box only-warn"><div class="conf-row"><span>Diese Checkliste stammt aus der Vorlage ${esc(L.checklistName(st, cl.template) || 'einer gelöschten Rolle')}.</span><button type="button" class="link-btn" data-cl-new="${esc(o.role)}">Durch Vorlage ${esc(L.checklistName(st, o.role))} ersetzen</button></div></div>` : ''}
    ${!o.meldeschluss && rows.some((r) => r.it.anchor === 'ms' && !r.it.date) ? '<p class="small muted">Punkte, die am Meldeschluss hängen, haben ohne Meldeschluss kein Datum. Gibt es keinen, kannst du sie löschen oder ihnen ein festes Datum geben.</p>' : ''}
    <p class="muted small">Alle Daten sind Spätestens-Termine. Datum ändern, um einen Punkt früher oder später zu legen. Er bleibt an den Wettkampf bzw. Meldeschluss gekoppelt.</p>
    <ul class="cl-list edit">${rows.map(({ it, due }) => `<li class="cl-item ${it.done ? 'done' : ''} ${!it.done && due && due < today ? 'over' : ''}" data-id="${it.id}">
      <input type="checkbox" class="cl-done" ${it.done ? 'checked' : ''} aria-label="Erledigt">
      <input class="cl-text-in" value="${esc(it.text)}" maxlength="300" aria-label="Aufgabe">
      <span class="cl-when">
        ${it.termin
          ? `<span class="cl-when-in"><input type="date" class="cl-tdate" value="${esc(it.date || '')}" aria-label="Termin">${it.date ? `<input type="time" class="cl-time" value="${esc(it.time)}" aria-label="Uhrzeit">` : ''}</span>
             <small>${it.date ? 'Termin steht · im Kalender · <button type="button" class="link-btn cl-topen">Termin offen</button>' : `<b class="warn-txt">Termin offen</b> · Zeitraum ab ${due ? esc(L.fmtWd(due)) : '?'}`}</small>`
          : `<span class="cl-when-in"><input type="date" class="cl-date" value="${due || ''}" aria-label="Spätestens bis"></span>
             <small>${it.date ? 'festes Datum' : esc(L.offsetLabel(it))}</small>`}
      </span>
      <button type="button" class="icon-btn cl-del" title="Punkt entfernen" aria-label="Punkt entfernen">✕</button></li>`).join('')}</ul>
    <div class="cl-add"><input id="cl-new-text" maxlength="300" placeholder="Eigene Aufgabe hinzufügen …"><input type="date" id="cl-new-date" title="Spätestens bis (leer = 7 Tage vor dem Wettkampf)" aria-label="Spätestens bis">
      <button type="button" class="btn ghost" id="cl-new-add">Hinzufügen</button></div>
    ${cl.virtual ? '' : '<div class="btn-row"><button type="button" class="link-btn" data-cl-reset>Checkliste auf Vorlage zurücksetzen</button></div>'}`;
  paintBars(box);
}

/** Änderung an der Checkliste im Dialog: lokal übernehmen und bei bestehenden Events sofort speichern. */
async function changeChecklist(fn) {
  const o = S.form, probe = formProbe();
  const cl = o.checklist && Array.isArray(o.checklist.items) ? JSON.parse(JSON.stringify(o.checklist)) : materialize(probe) || { template: '', items: [] };
  if (fn(cl, probe) === false) { renderEventChecklist(); return; }
  o.checklist = cl;
  renderEventChecklist();
  if (!o.id) return; // neues Event: wird mit „Speichern“ angelegt
  try {
    const saved = await saveChecklist(o.id, cl);
    o.checklist = saved.checklist;
    renderEventChecklist();
  } catch (err) { toast(err.message, true); }
}

/** Neues Datum für einen Punkt: bleibt relativ zum Anker (verschiebt sich also mit dem Wettkampf). */
function setItemDate(it, date, ev) {
  if (!L.isValidIso(date)) return;
  it.date = '';
  if (it.anchor === 'ms' && ev.meldeschluss) it.offset = L.diffDays(ev.meldeschluss, date);
  else { it.anchor = 'wk'; it.offset = L.diffDays(ev.start, date); }
}

// ---------- Termin-Einladungen zwischen Personen (Briefkasten): Termin in den eigenen Planer der anderen Person
const INVITE_PARTS = [
  ['hotel', 'Hotel', 'Name und Adresse'],
  ['team', 'Team', 'Name, Position, Aufgabe, Zimmer'],
  ['plan', 'Ablauf und Dokumente', 'Zeitplan; Dokumente nur mit „Für Eingeladene“'],
  ['contacts', 'Kontakte', 'E-Mails im Team und Ansprechpartner des Veranstalters'],
];
const PART_NAMES = { basics: 'Eckdaten', hotel: 'Hotel', team: 'Team', plan: 'Ablauf und Dokumente', contacts: 'Kontakte' };
const postOn = () => !!(S.data && S.data.post && !S.data.post.error);
const partList = (parts) => ['basics', ...parts.filter((k) => k !== 'basics')].map((k) => PART_NAMES[k]).filter(Boolean).join(', ');
const formDirty = () => !!(S.form && S.formSig && formSig() !== S.formSig);

function renderInboxBtn() {
  const p = S.data.post, n = postOn() ? p.invites.length + p.updates.length + p.cancels.length : 0;
  $('#inbox-btn').hidden = !n;
  $('#inbox-badge').textContent = n;
  $('#inbox-btn').title = n + (n === 1 ? ' Einladung oder Änderung' : ' Einladungen oder Änderungen');
  if ($('#dlg-inbox').open) renderInbox();
}
function inviteWhere(d) { return [d.venue && d.venue.name, d.location].filter(Boolean).join(', '); }
function renderInbox() {
  const p = S.data.post, box = $('#inbox-body');
  if (!postOn() || (!p.invites.length && !p.updates.length && !p.cancels.length)) { box.innerHTML = '<p class="muted">Keine offenen Einladungen.</p>'; return; }
  const roles = S.data.settings.roles;
  const clash = (d) => S.data.events.filter((e) => e.status !== 'info' && e.start <= d.end && L.lastDay(e) >= d.start).map((e) => e.name);
  box.innerHTML = (p.invites.length ? '<h3 class="sub-title">Neue Einladungen</h3>' + p.invites.map((x) => {
    const c = clash(x.data);
    return `<div class="guest-row inbox-row" data-inv="${esc(x.id)}">
      <div><b>${esc(x.data.name)}</b> <span class="muted small">von ${esc(x.from)}</span></div>
      <div class="small">${esc(L.fmtRange(x.data.start, x.data.end))}${inviteWhere(x.data) ? ' · ' + esc(inviteWhere(x.data)) : ''}</div>
      <div class="small muted">Wird übernommen: ${esc(partList(x.parts))}. Rolle, Tagessatz und Checkliste kommen aus deinem Planer.</div>
      ${c.length ? `<div class="small warn-txt">Überschneidet sich mit: ${esc(c.join(', '))}</div>` : ''}
      <div class="inbox-pick">
        <label class="small">Deine Rolle <select data-inv-role><option value="">– noch offen –</option>${roles.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')}</select></label>
        <label class="small">Status <select data-inv-status><option value="zusage">Zusage</option><option value="angefragt">Angefragt</option></select></label>
      </div>
      <div class="btn-row"><button type="button" class="btn primary sm" data-inv-act="accept">In meinen Planer übernehmen</button><button type="button" class="btn ghost sm" data-inv-act="decline">Ablehnen</button></div>
    </div>`;
  }).join('') : '')
  + (p.updates.length ? '<h3 class="sub-title">Änderungen</h3>' + p.updates.map((u) => `<div class="guest-row inbox-row">
      <div><b>${esc((findEvent(u.event) || {}).name || u.data.name)}</b> <span class="muted small">geändert von ${esc(u.from)}</span></div>
      <div class="small muted">Geändert: ${esc(u.parts.map((k) => PART_NAMES[k]).join(', '))}</div>
      <div class="btn-row"><button type="button" class="btn ghost sm" data-inv-open="${esc(u.event)}">Ansehen und übernehmen</button></div></div>`).join('') : '')
  + (p.cancels.length ? '<h3 class="sub-title">Abgesagt</h3>' + p.cancels.map((c) => `<div class="guest-row inbox-row" data-inv="${esc(c.id)}" data-ev="${esc(c.event)}">
      <div><b>${esc(c.name)}</b> <span class="muted small">abgesagt von ${esc(c.from)}</span></div>
      <div class="btn-row"><button type="button" class="btn ghost sm danger-txt" data-inv-act="delete">Termin löschen</button><button type="button" class="btn ghost sm" data-inv-act="keep">Behalten</button></div></div>`).join('') : '');
}
async function inboxAction(e) {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.invOpen) { $('#dlg-inbox').close(); const ev = findEvent(b.dataset.invOpen); if (ev) openEvent(ev); return; }
  const row = b.closest('[data-inv]'); if (!row) return;
  const id = row.dataset.inv, act = b.dataset.invAct;
  try {
    if (act === 'accept') {
      const res = await api('POST', '/api/post/accept', { id, role: $('[data-inv-role]', row).value, status: $('[data-inv-status]', row).value });
      setData(res);
      toast('Übernommen: ' + res.event.name, false, { label: 'Öffnen', fn: () => { $('#dlg-inbox').close(); const ev = findEvent(res.event.id); if (ev) openEvent(ev); } });
    } else if (act === 'decline') {
      if (!confirm('Einladung ablehnen? Die einladende Person bekommt keine Nachricht.')) return;
      setData(await api('POST', '/api/post/decline', { id })); toast('Abgelehnt');
    } else if (act === 'delete') {
      if (!confirm('Termin aus deinem Planer löschen?')) return;
      setData(await api('DELETE', '/api/events/' + row.dataset.ev)); toast('Gelöscht');
    } else if (act === 'keep') { setData(await api('POST', '/api/post/dismiss', { id })); toast('Termin bleibt in deinem Planer'); }
  } catch (err) { toast(err.message, true); }
  renderInbox();
}

/** Im Event: woher ein übernommener Termin kommt, Änderungen und Absagen zum Bestätigen. */
function renderSyncBanner() {
  const o = S.form, box = $('#ev-sync');
  if (!o || !o.id || !o.sync || !postOn()) { box.innerHTML = ''; return; }
  const p = S.data.post, upd = p.updates.find((u) => u.event === o.id), can = p.cancels.find((c) => c.event === o.id);
  box.innerHTML = `<div class="conf-box ${upd || can ? 'only-warn' : 'only-ignored'} sync-box">
    <div>Übernommen von <b>${esc(o.sync.from || 'einer anderen Person')}</b>. ${upd || can ? '' : 'Änderungen kommen hier zur Bestätigung an.'}</div>
    ${upd ? `<div class="sync-upd" data-inv="${esc(upd.id)}"><div>${esc(upd.from)} hat geändert – übernehmen?</div>
      <div class="sync-parts">${upd.parts.map((k) => `<label class="check small"><input type="checkbox" data-sync-part="${k}" checked> ${esc(PART_NAMES[k])}${syncPreview(upd.data, k)}</label>`).join('')}</div>
      <div class="btn-row"><button type="button" class="btn primary sm" data-sync="apply">Übernehmen</button><button type="button" class="btn ghost sm" data-sync="ignore">Ignorieren</button></div>
      <div class="small muted">Rolle, Status, Tagessatz, Notizen und Checkliste bleiben, wie du sie hast.</div></div>` : ''}
    ${can ? `<div class="sync-upd" data-inv="${esc(can.id)}"><div><b>Abgesagt von ${esc(can.from)}.</b></div>
      <div class="btn-row"><button type="button" class="btn ghost sm danger-txt" data-sync="delete">Termin löschen</button><button type="button" class="btn ghost sm" data-sync="keep">Behalten</button></div></div>` : ''}
  </div>`;
}
function syncPreview(d, k) {
  const t = k === 'basics' ? `${L.fmtRange(d.start, d.end)}${inviteWhere(d) ? ', ' + inviteWhere(d) : ''}`
    : k === 'hotel' ? [d.hotel && d.hotel.name, d.hotel && d.hotel.address].filter(Boolean).join(', ')
      : k === 'team' ? (d.team || []).map((m) => m.name).filter(Boolean).join(', ')
        : k === 'plan' ? `${(d.plan || []).length} ${(d.plan || []).length === 1 ? 'Ablauf-Punkt' : 'Ablauf-Punkte'}, ${(d.docs || []).length} ${(d.docs || []).length === 1 ? 'Dokument' : 'Dokumente'}`
          : k === 'contacts' ? (d.contact && d.contact.name) || '' : '';
  return t ? ` <span class="muted">– ${esc(t)}</span>` : '';
}
async function syncAction(e) {
  const b = e.target.closest('[data-sync]'); if (!b) return;
  const row = b.closest('[data-inv]'), id = row.dataset.inv, act = b.dataset.sync, evId = S.form.id;
  if (formDirty() && act !== 'keep' && !confirm('Ungespeicherte Änderungen im Formular gehen dabei verloren. Weiter?')) return;
  try {
    if (act === 'apply' || act === 'ignore') {
      const parts = act === 'ignore' ? [] : $$('[data-sync-part]', row).filter((x) => x.checked).map((x) => x.dataset.syncPart);
      const res = await api('POST', '/api/post/apply', { id, parts });
      setData(res); openEvent(findEvent(evId)); toast(act === 'ignore' ? 'Ignoriert' : 'Übernommen');
    } else if (act === 'delete') {
      if (!confirm('Termin aus deinem Planer löschen?')) return;
      setData(await api('DELETE', '/api/events/' + evId)); $('#dlg-event').close(); toast('Gelöscht');
    } else if (act === 'keep') { setData(await api('POST', '/api/post/dismiss', { id })); S.form.sync = null; renderSyncBanner(); toast('Termin bleibt in deinem Planer'); }
  } catch (err) { toast(err.message, true); }
}

/** Im Event: Kolleg:innen einladen (eigene Einladungen, Freigabe je Einladung). */
function renderInvite() {
  const fs = $('#fs-invite'), box = $('#ev-invite');
  fs.hidden = !postOn();
  if (!postOn()) return;
  const o = S.form, p = S.data.post;
  if (!o.id) { box.innerHTML = '<p class="muted small">Einladen geht, sobald das Event gespeichert ist.</p>'; return; }
  if (!S.data.settings.myName) { box.innerHTML = '<p class="small warn-txt">Trag zuerst unter Einstellungen → Deine Angaben deinen Namen ein. Den sehen die Eingeladenen.</p>'; return; }
  const sent = p.sent[o.id] || [], sentNames = new Set(sent.map((x) => x.name));
  box.innerHTML = `<p class="muted small">Die Person bekommt den Termin in ihren eigenen Saisonplaner und übernimmt ihn mit eigener Rolle und eigenem Tagessatz. Immer dabei: Name, Datum, Halle, Ort, Meldeschluss, Vertical-Life-Link. Nie: Preise, Vergütung, Rechnung, Notizen, Reisekosten, Checkliste, Rückblick. Spätere Änderungen sieht sie nach deinem Speichern und übernimmt sie per Klick. Eingeladene stehen gleich in deinem Team.</p>
    ${sent.length ? `<ul class="guest-list">${sent.map((x) => `<li class="guest-row"><b>${esc(x.name)}</b> <span class="muted small">${esc(partList(x.parts))}</span>
      <button type="button" class="link-btn danger-txt" data-inv-del="${esc(x.id)}" data-name="${esc(x.name)}">Zurückziehen</button></li>`).join('')}</ul>` : ''}
    ${p.members.length ? `<div class="invite-people">${p.members.map((m) => `<label class="check"><input type="checkbox" data-inv-to="${esc(m.pid)}"> ${esc(m.name)}${sentNames.has(m.name) ? ' <span class="muted small">(eingeladen – erneut senden ändert die Freigabe)</span>' : ''}</label>`).join('')}</div>
    <p class="small"><b>Was geht mit?</b></p>
    <div class="invite-parts">${INVITE_PARTS.map(([k, l, h]) => `<label class="check small"><input type="checkbox" data-inv-part="${k}" ${k !== 'contacts' ? 'checked' : ''}> <b>${esc(l)}</b> <span class="muted">${esc(h)}</span></label>`).join('')}</div>
    <div class="btn-row"><button type="button" class="btn ghost" id="inv-send">Einladen</button></div>`
    : '<p class="muted small">Noch niemand sonst hat unter „Deine Angaben“ einen Namen eingetragen – erst dann kann man die Person einladen.</p>'}`;
}
async function inviteAction(e) {
  const b = e.target.closest('button'); if (!b) return;
  const id = S.form.id;
  if (b.id === 'inv-send') {
    const to = $$('[data-inv-to]').filter((x) => x.checked).map((x) => x.dataset.invTo);
    const parts = $$('[data-inv-part]').filter((x) => x.checked).map((x) => x.dataset.invPart);
    if (!to.length) { toast('Bitte mindestens eine Person auswählen.', true); return; }
    if (formDirty()) { toast('Bitte zuerst speichern – eingeladen wird der gespeicherte Stand.', true); return; }
    try {
      setData(await api('POST', `/api/events/${id}/invite`, { to, parts }));
      openEvent(findEvent(id), undefined, 'fs-invite'); toast(to.length === 1 ? 'Eingeladen' : `${to.length} Personen eingeladen`);
    } catch (err) { toast(err.message, true); }
  } else if (b.dataset.invDel) {
    if (!confirm(`Einladung an ${b.dataset.name} zurückziehen? Hat die Person den Termin schon übernommen, bekommt sie einen Hinweis „Abgesagt“.`)) return;
    try { setData(await api('DELETE', `/api/events/${id}/invite/${b.dataset.invDel}`)); renderInvite(); toast('Zurückgezogen'); }
    catch (err) { toast(err.message, true); }
  }
}

// ---------- Mit Personen teilen: je Person eigener Link + Passwort, gemeinsame Liste
function renderGuests() {
  const o = S.form, box = $('#ev-guests');
  if (!o.id) { box.innerHTML = '<p class="muted small">Teilen geht, sobald das Event gespeichert ist.</p>'; return; }
  if (S.data.multiUser) { box.innerHTML = '<p class="muted small">In dieser Installation gibt es kein Teilen mit anderen Personen.</p>'; return; }
  if (S.data.mode === 'cloud' && !S.data.shareOrigin) {
    box.innerHTML = '<p class="muted small">In dieser Installation ist die Teilen-Seite noch nicht eingerichtet. Wie man sie nachrüstet, steht in INSTALL.md unter „Teilen-Seite nachrüsten“.</p>';
    return;
  }
  const ev = findEvent(o.id), guests = (ev && ev.guests) || [], origin = S.data.shareOrigin || location.origin;
  const note = S.data.mode === 'cloud' ? '' : '<p class="small warn-txt">Lokale Version: Links funktionieren nur auf diesem Mac. Zum Teilen die Cloud-Version nutzen.</p>';
  const np = S.newGuestPw;
  const todos = S.guestTodos && S.guestTodos.id === o.id ? S.guestTodos.items : null;
  box.innerHTML = `<p class="muted small">Jede Person bekommt einen eigenen Link mit eigenem Passwort und sieht: Event mit Datum und Ort, die Checkliste (je Person: nicht zeigen, nur lesen oder abhaken erlaubt), die gemeinsame Liste (ihr könnt beide eintragen), Halle, unter „Dokumente &amp; Ordner“ nur die mit „Für Eingeladene“ angehakten Links und – nur wenn angehakt – das Hotel. Nie: Preise, Notizen, Kontakte, Rechnung, Reisekosten. Änderungen am Event sehen sie nach dem Speichern.</p>${note}${S.data.settings.myName ? '' : '<p class="small warn-txt">Trag unter Einstellungen → Deine Angaben deinen Namen ein: Er steht als Verantwortlicher im Datenschutzhinweis der geteilten Seite.</p>'}
    ${guests.length ? `<ul class="guest-list">${guests.map((g) => `<li class="guest-row" data-gid="${esc(g.id)}">
      <div class="guest-main"><b>${esc(g.name)}</b> <span class="muted small">seit ${esc(new Date(g.created).toLocaleDateString('de-DE'))}</span>
        <label class="check small"><input type="checkbox" data-g="hotel" ${g.hotel ? 'checked' : ''}> Hotel zeigen</label>
        <label class="small guest-cl">Checkliste <select data-g="checklist" aria-label="Checkliste für ${esc(g.name)}">${[['off', 'nicht zeigen'], ['read', 'nur lesen'], ['edit', 'abhaken erlaubt']].map(([k, v]) => `<option value="${k}" ${(g.checklist || 'read') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
      <div class="btn-row"><button type="button" class="btn ghost sm" data-g="copy" data-link="${esc(origin + '/teilen/' + g.token)}">Link kopieren</button>
        <button type="button" class="btn ghost sm" data-g="pw">Neues Passwort</button>
        <button type="button" class="link-btn danger-txt" data-g="del">Entfernen</button></div>
      ${np && np.gid === g.id ? `<div class="cl-add share-newpw"><input readonly value="${esc(np.pw)}" aria-label="Passwort für ${esc(g.name)}"><button type="button" class="btn ghost sm" data-g="copypw">Passwort kopieren</button></div>
      <p class="small">Passwort für ${esc(g.name)} – wird nur jetzt angezeigt. Link und Passwort am besten getrennt schicken.</p>` : ''}</li>`).join('')}</ul>` : ''}
    <div class="cl-add"><input id="guest-name" maxlength="80" placeholder="Name der Person" aria-label="Name der Person"><label class="check small"><input type="checkbox" id="guest-hotel"> Hotel zeigen</label><button type="button" class="btn ghost" id="guest-add">Einladen</button></div>
    ${guests.length || (todos && todos.length) ? `<h4 class="guest-h">Gemeinsame Liste</h4>
    ${todos === null ? '<p class="muted small">Wird geladen …</p>' : `<ul class="cl-list">${todos.map((t) => `<li class="cl-item ${t.done ? 'done' : ''}" data-tid="${esc(t.id)}">
      <input type="checkbox" data-t="toggle" ${t.done ? 'checked' : ''} aria-label="Erledigt"><span class="cl-text">${esc(t.text)}</span>
      <span class="cl-due"><small>${esc(t.by === 'owner' ? 'Ich' : t.name || 'Entfernte Person')}</small></span>
      <button type="button" class="icon-btn" data-t="del" title="Eintrag löschen" aria-label="Eintrag löschen">✕</button></li>`).join('') || '<li class="empty muted small">Noch keine Einträge.</li>'}</ul>
    <div class="cl-add"><input id="gtodo-text" maxlength="300" placeholder="Eintrag für alle …" aria-label="Eintrag für alle"><button type="button" class="btn ghost" id="gtodo-add">Eintragen</button></div>`}` : ''}`;
}
async function loadGuestTodos() {
  const id = S.form && S.form.id;
  if (!id || !(findEvent(id) || {}).guests || !findEvent(id).guests.length) { S.guestTodos = { id, items: [] }; return; }
  try { S.guestTodos = { id, items: (await api('GET', `/api/events/${id}/guesttodos`)).items }; }
  catch { S.guestTodos = { id, items: [] }; }
  if (S.form && S.form.id === id) renderGuests();
}
async function guestTodoAction(body) {
  const id = S.form.id;
  S.guestTodos = { id, items: (await api('POST', `/api/events/${id}/guesttodos`, body)).items };
  renderGuests();
}
async function guestAction(e) {
  const o = S.form, b = e.target.closest('button, input[type=checkbox], select');
  if (!b || !o.id) return;
  const row = b.closest('[data-gid]'), gid = row && row.dataset.gid, base = `/api/events/${o.id}/guests`;
  try {
    if (b.id === 'guest-add') {
      const name = $('#guest-name').value.trim();
      if (!name) { toast('Bitte einen Namen eingeben', true); $('#guest-name').focus(); return; }
      const pw = randomPassword(), before = new Set(((findEvent(o.id) || {}).guests || []).map((g) => g.id));
      setData(await api('POST', base, { name, password: pw, hotel: $('#guest-hotel').checked }));
      const g = ((findEvent(o.id) || {}).guests || []).find((x) => !before.has(x.id));
      S.newGuestPw = g ? { gid: g.id, pw } : null;
      toast(`${name} eingeladen – Link und Passwort jetzt kopieren`);
      if (!S.guestTodos || S.guestTodos.id !== o.id) S.guestTodos = { id: o.id, items: [] };
    } else if (b.id === 'gtodo-add') {
      const inp = $('#gtodo-text'), text = inp.value.trim();
      if (!text) return;
      await guestTodoAction({ op: 'add', text }); $('#gtodo-text').focus(); return;
    } else if (b.dataset.t) {
      const tid = b.closest('[data-tid]').dataset.tid;
      if (b.dataset.t === 'del' && !confirm('Eintrag für alle löschen?')) return;
      await guestTodoAction({ op: b.dataset.t, id: tid }); return;
    } else if (b.dataset.g === 'copy' || b.dataset.g === 'copypw') {
      const v = b.dataset.g === 'copy' ? b.dataset.link : b.previousElementSibling.value;
      try { await copyText(v); } catch { toast('Kopieren nicht möglich', true); return; }
      toast(b.dataset.g === 'copy' ? 'Link kopiert – das Passwort schickst du am besten getrennt' : 'Passwort kopiert');
      return;
    } else if (b.dataset.g === 'hotel') {
      setData(await api('PUT', `${base}/${gid}`, { hotel: b.checked }));
      toast(b.checked ? 'Hotel wird angezeigt' : 'Hotel wird nicht mehr angezeigt');
    } else if (b.dataset.g === 'checklist') {
      setData(await api('PUT', `${base}/${gid}`, { checklist: b.value }));
      toast({ off: 'Checkliste wird nicht gezeigt', read: 'Checkliste nur lesen', edit: 'Checkliste: Abhaken erlaubt' }[b.value]);
    } else if (b.dataset.g === 'pw') {
      if (!confirm('Neues Passwort erzeugen? Das alte funktioniert danach nicht mehr, offene Sitzungen enden.')) return;
      const pw = randomPassword();
      setData(await api('PUT', `${base}/${gid}`, { password: pw }));
      S.newGuestPw = { gid, pw };
    } else if (b.dataset.g === 'del') {
      const g = ((findEvent(o.id) || {}).guests || []).find((x) => x.id === gid);
      if (!confirm(`${g ? g.name : 'Person'} entfernen? Link und Passwort funktionieren danach nicht mehr. Ihre Einträge in der gemeinsamen Liste bleiben, aber ohne ihren Namen.`)) return;
      setData(await api('DELETE', `${base}/${gid}`));
      toast('Entfernt');
    } else return;
    renderGuests();
  } catch (err) { toast(err.message, true); }
}

/** Gut lesbares Zufallspasswort ohne verwechselbare Zeichen, z. B. „h7kq-2mxp-wd9r“. */
function randomPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789', r = crypto.getRandomValues(new Uint32Array(12));
  return [0, 4, 8].map((s) => Array.from(r.slice(s, s + 4), (n) => abc[n % abc.length]).join('')).join('-');
}
// ---------- Vorlagen in den Einstellungen
const ANCHORS = { 'wk-': 'vor dem Wettkampf', 'wk+': 'nach WK-Beginn', 'ms-': 'vor Meldeschluss', 'ms+': 'nach Meldeschluss' };
function renderTemplates() {
  if (!S.tpl || !S.tplDirty) S.tpl = JSON.parse(JSON.stringify(S.data.settings.checklists));
  if (!S.dtpl || !S.tplDirty) S.dtpl = JSON.parse(JSON.stringify(S.data.settings.dayTpls || {}));
  const roles = readRoles();
  if (!roles.some((r) => r.id === S.tplKey)) S.tplKey = roles[0].id;
  $('#tpl-seg').innerHTML = roles.map((r) => `<button type="button" data-t="${r.id}" class="${r.id === S.tplKey ? 'on' : ''}">${esc(r.name || 'Neue Rolle')}</button>`).join('');
  $('#settings-bar').classList.toggle('dirty', !!(S.setDirty || S.tplDirty));
  const pk = ptKey();
  if (!Array.isArray(S.tpl[pk])) S.tpl[pk] = JSON.parse(JSON.stringify(S.dtplDisc ? L.prepTplOf(S.tpl, pk) : []));
  const list = S.tpl[pk];
  renderDiscSeg();
  $('#tpl-empty').textContent = S.dtplDisc ? 'Noch keine Punkte für diese Disziplin.' : 'Noch keine Punkte für diese Rolle. Mit „+ Punkt“ anlegen, z. B. „Fahrkarte buchen – 21 Tage vor dem Wettkampf“.';
  $('#tpl-reset').hidden = !!S.dtplDisc;
  $('#ptpl-disc-hint').hidden = !S.dtplDisc;
  $('#tpl-empty').hidden = list.length > 0;
  $('#tpl-table').hidden = !list.length;
  $('#tpl-table').innerHTML = '<thead><tr><th>Aufgabe</th><th>Spätestens / Zeitraum ab</th><th>Termin (Uhrzeit)</th><th></th></tr></thead><tbody>' +
    list.map((it, i) => {
      const dir = (it.anchor === 'ms' ? 'ms' : 'wk') + (it.offset > 0 ? '+' : '-');
      return `<tr data-i="${i}"><td><input data-k="text" value="${esc(it.text)}" maxlength="300" aria-label="Aufgabe"></td>
        <td class="tpl-when"><input type="number" min="0" max="400" data-k="days" value="${Math.abs(it.offset)}" aria-label="Tage"> <span>Tage</span>
          <select data-k="dir" aria-label="Bezug">${Object.entries(ANCHORS).map(([k, v]) => `<option value="${k}" ${k === dir ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
        <td><span class="tpl-termin"><input type="checkbox" data-k="termin" ${it.termin ? 'checked' : ''} aria-label="Als Termin in den Kalender"><input type="time" data-k="time" value="${esc(it.time || '19:00')}" ${it.termin ? '' : 'disabled'} aria-label="Uhrzeit"></span></td>
        <td class="tpl-move"><button type="button" class="icon-btn" data-mv="-1" title="Nach oben" aria-label="Nach oben">↑</button><button type="button" class="icon-btn" data-mv="1" title="Nach unten" aria-label="Nach unten">↓</button><button type="button" class="icon-btn" data-del title="Entfernen" aria-label="Entfernen">✕</button></td></tr>`;
    }).join('') + '</tbody>';
}
/** Gewählte Vorlage: Disziplin (für Vorbereitung und Wettkampftag gemeinsam) oder sonst die Rolle. */
const dtKey = () => S.dtplDisc || S.tplKey;
const ptKey = () => S.dtplDisc || S.tplKey;
function renderDiscSeg() {
  $('#dtpl-disc').innerHTML = [['', 'Je Rolle'], ...L.DAY_DISC].map(([v, n]) => `<button type="button" data-dd="${v}" class="${(S.dtplDisc || '') === v ? 'on' : ''}">${esc(n)}</button>`).join('');
  $('#tpl-seg').hidden = !!S.dtplDisc;
}
function renderDayTpl() {
  const k = dtKey();
  if (!(k in S.dtpl)) S.dtpl[k] = JSON.parse(JSON.stringify(L.dayTplOf(S.dtpl, k)));
  const list = S.dtpl[k];
  renderDiscSeg();
  $('#dtpl-empty').textContent = S.dtplDisc ? 'Noch keine Punkte für diese Disziplin.' : 'Noch keine Punkte für den Wettkampftag dieser Rolle.';
  $('#dtpl-empty').hidden = list.length > 0;
  $('#dl-pos-tpl').innerHTML = [...new Set(['Ich', ...L.TEAM_POSITIONS, ...S.data.events.flatMap((e) => (e.team || []).map((m) => m.pos)).filter(Boolean)])].map((p) => `<option value="${esc(p)}">`).join('');
  $('#dtpl-list').innerHTML = list.map((it, i) => {
    const rel = it.mode === 'rel', round = ['round', 'before', 'final'].includes(it.mode);
    return `<div class="pl-row dtpl-row ${it.todo ? 'todo' : ''}" data-i="${i}">
      <button type="button" class="pl-kind" data-kind aria-pressed="${it.todo ? 'true' : 'false'}" title="${it.todo ? 'To-do – antippen für Programmpunkt' : 'Programmpunkt – antippen für To-do'}" aria-label="${it.todo ? 'To-do' : 'Programmpunkt'}">${it.todo ? '☐' : '◷'}</button>
      <span class="pl-time"><select data-k="mode" aria-label="Zeitangabe"><option value="fix">Uhrzeit</option><option value="rel" ${rel ? 'selected' : ''}>± Beginn</option><option value="before" ${it.mode === 'before' ? 'selected' : ''}>vor jeder Runde</option><option value="round" ${it.mode === 'round' ? 'selected' : ''}>nach jeder Runde</option><option value="final" ${it.mode === 'final' ? 'selected' : ''}>nach jedem Finale</option></select>
        ${round ? '' : rel ? `<input type="number" data-k="off" value="${Number(it.off) || 0}" step="5" min="-720" max="720" aria-label="Minuten zum Beginn"><small class="pl-calc">${esc(L.offText(it.off))}</small>` : `<input type="time" data-k="t" value="${esc(it.t || '')}" aria-label="Uhrzeit (leer = ohne)">`}</span>
      <input data-k="text" value="${esc(it.text)}" maxlength="300" placeholder="${it.todo ? 'Was ist zu tun?' : 'Was passiert?'}" aria-label="Text">
      <input data-k="pos" class="pl-who" list="dl-pos-tpl" value="${esc(it.pos || '')}" maxlength="80" placeholder="Position oder „Ich“ (optional)" aria-label="Zuständige Position oder Ich">
      <span class="tpl-move"><button type="button" class="icon-btn" data-mv="-1" aria-label="Nach oben">↑</button><button type="button" class="icon-btn" data-mv="1" aria-label="Nach unten">↓</button><button type="button" class="icon-btn" data-del aria-label="Entfernen">✕</button></span></div>`;
  }).join('');
}
function setTplKind(k) {
  S.tplKind = k;
  $$('#tpl-kind button').forEach((b) => b.classList.toggle('on', b.dataset.k === k));
  $('#dtpl-pane').hidden = k !== 'day'; $('#ptpl-pane').hidden = k === 'day';
  if (k === 'day') renderDayTpl(); else renderTemplates();
}
function readTplRow(tr) {
  const it = S.tpl[ptKey()][Number(tr.dataset.i)];
  const g = (k) => $(`[data-k="${k}"]`, tr);
  it.text = g('text').value;
  const days = Math.max(0, Math.min(400, Math.round(Number(g('days').value) || 0)));
  const dir = g('dir').value;
  it.anchor = dir.slice(0, 2);
  it.offset = dir.endsWith('+') ? days : -days;
  it.termin = g('termin').checked;
  g('time').disabled = !it.termin;
  if (it.termin) it.time = g('time').value || '19:00'; else { delete it.termin; delete it.time; }
  S.tplDirty = true;
  markSettingsDirty(!!S.setDirty);
}

// ---------------------------------------------------------------- Event-Dialog
const blankEvent = (start) => ({
  id: null, name: '', location: '', start: start || L.todayIso(), end: start || L.todayIso(), aufbauDays: 0, status: 'zusage',
  role: '', roleOther: '', dayRate: null, aufbauRate: null, anreise: false, anreiseFee: null, extras: [],
  venue: { name: '', address: '', mapsUrl: '' }, times: {},
  hotel: { status: 'none', name: '', address: '', link: '', room: '', from: '', to: '' }, contact: { name: '', phone: '', email: '' }, invoice: 'offen', notes: '', ignoredWarnings: [],
  meldeschluss: '', checklist: null, vlLink: '', travel: {}, docs: { folder: '', folder2: '', links: [] }, feedback: { rating: 0, good: '', better: '' },
  report: { level: '', place: '', discipline: '', role: '', comment: '', days: null, done: false },
});

const TRAVEL_NUM = ['km', 'kmAuto', 'bahn', 'flug', 'other', 'refund'];
/** Reisekosten für eine Kopie: Strecke und Mahlzeiten bleiben, Tickets und Daten nicht. */
const travelCopy = (t) => ({ country: (t && t.country) || '', km: (t && t.km) || 0, kmAuto: (t && t.kmAuto) || 0, under8: !!(t && t.under8), breakfast: !!(t && t.breakfast), lunch: !!(t && t.lunch), dinner: !!(t && t.dinner) });
function setFold(fs, open) {
  fs.classList.toggle('folded', !open);
  const lg = fs.querySelector('legend');
  lg.setAttribute('aria-expanded', String(open)); lg.setAttribute('role', 'button'); lg.tabIndex = 0;
}
function openEvent(ev, title, openSection) {
  $('#fs-role').classList.remove('reveal'); syncPriv();
  S.newGuestPw = null; S.guestTodos = null;
  S.form = JSON.parse(JSON.stringify(ev));
  if (!Array.isArray(S.form.ignoredWarnings)) S.form.ignoredWarnings = [];
  S.form.report = { ...blankEvent().report, ...(S.form.report || {}) };
  S.form.venue = { ...blankEvent().venue, ...(S.form.venue || {}) };
  S.form.hotel = { ...blankEvent().hotel, ...(S.form.hotel || {}) };
  if (!S.form.times || typeof S.form.times !== 'object') S.form.times = {};
  S.form.travel = { ...(S.form.travel || {}) };
  S.form.docs = { folder: '', folder2: '', folderName: '', folder2Name: '', folderGuest: false, folder2Guest: false, ...(S.form.docs || {}) };
  S.form.feedback = { rating: 0, good: '', better: '', ...(S.form.feedback || {}) };
  S.form.docs.links = Array.isArray(S.form.docs.links) ? S.form.docs.links : [];
  S.form.extras = Array.isArray(S.form.extras) ? S.form.extras.map((x) => ({ ...x })) : [];
  renderEventDocs(); renderEventExtras();
  { const zl = zeitplanLinks(ev.id, 'btn ghost sm'); $('#ev-zeitplan').hidden = !zl; $('#ev-zeitplan').innerHTML = zl ? 'Zeitplanrechner:' + zl : '';
    const pv = $('#ev-zp-preview'); pv.hidden = !zl; pv.open = false; $('#ev-zp-body').innerHTML = '<p class="muted small">Wird geladen …</p>'; }
  renderGuests(); loadGuestTodos(); renderInvite(); renderSyncBanner();
  $$('#event-form [data-fold]').forEach((fs) => setFold(fs, fs.id === openSection || (fs.id === 'fs-checklist' && !!(S.form.checklist && S.form.checklist.items && S.form.checklist.items.length))));
  S.timesSig = '';
  if (!Array.isArray(S.form.material)) S.form.material = [];
  renderEventMaterial();
  $('#ev-venue-q').value = ''; $('#ev-venue-res').hidden = true;
  const f = $('#event-form');
  $('#event-title').textContent = title || (ev.id ? 'Event bearbeiten' : 'Neues Event');
  $('#ev-role').innerHTML = '<option value="">– noch offen –</option>' + S.data.settings.roles.map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join('');
  {
    const names = L.foreignNames(FOREIGN()), cur = (S.form.travel && S.form.travel.country) || '';
    $('#ev-country').innerHTML = '<option value="">Deutschland (Inland)</option>' + names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('')
      + (cur && !names.includes(cur) ? `<option value="${esc(cur)}">${esc(cur)} (kein Satz hinterlegt)</option>` : '');
  }
  for (const el of f.elements) {
    if (!el.name) continue;
    const v = el.name.split('.').reduce((o, k) => (o ? o[k] : undefined), S.form);
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = v === null || v === undefined || (el.name.startsWith('travel.') && v === 0) ? '' : v;
  }
  if (!S.form.aufbauDays) f.elements.aufbauDays.value = '0';
  $('#ev-delete').hidden = !ev.id;
  $('#ev-duplicate').hidden = !ev.id;
  $('#ev-nextyear').hidden = !ev.id;
  syncEventForm();
  S.formSig = formSig();
  $('#dlg-event').showModal();
  if (!ev.id) f.elements.name.focus();
  else if (openSection) setTimeout(() => $('#' + openSection).scrollIntoView({ block: 'start', behavior: 'smooth' }), 50);
}

// ---------- Team & Nachrichten (eigener Dialog, wird sofort gespeichert)
const MAIL_FIELDS = {
  intro: [['greeting', 'Anrede', 'input'], ['intro', 'Einleitung (frei, mehrere Absätze mit Leerzeile)', 'textarea'], ['venueUrl', 'Website der Halle (optional, sonst Maps-Link)', 'url']],
  athletes: [['resultsLink', 'Link zur Athletenliste (dav.results.info)', 'url']],
  helper: [['helper', 'Wer koordiniert vor Ort? (Name, Mail)', 'textarea']],
  hotel: [['hotelTransit', 'ÖPNV-Haltestelle am Hotel', 'input']],
  route: [['routeNote', 'Hinweis (z. B. „zu Fuß ca. 3 km, Mitfahrt möglich“)', 'textarea'], ['routeUrl', 'Eigener Routen-Link (leer = automatisch Hotel → Halle)', 'url']],
  venue: [['venueTransit', 'ÖPNV-Haltestelle an der Halle', 'input']],
};
const MAIL_FIXED = { startlists: 'Text aus den Einstellungen', food: 'Text aus den Einstellungen, „am Wettkampftag“ / „an beiden Wettkampftagen“ automatisch', closing: 'Gruß und Signatur aus den Einstellungen', team: 'Tabelle aus „Team“', rooms: 'Tabelle aus „Team“' };
const PLAN_SUGGEST = ['Teambriefing', 'Halle offen (Warm-up)', 'Technical Meeting', 'Qualifikation', 'Halbfinale', 'Finale', 'Siegerehrung', 'Abbau', 'Abendessen', 'Abfahrt Hotel'];
const rid = () => Math.random().toString(36).slice(2, 10);

function teamStats(ev) {
  const team = ev.team || [];
  return { n: team.length, rooms: team.filter((m) => m.room).length, noTask: team.filter((m) => m.name && !m.task).length,
    badRoom: team.filter((m) => m.room && L.nights(m) < 1).length, plan: (ev.plan || []).length };
}
function renderMailSummary() {
  const o = S.form; if (!o) return;
  const t = teamStats(o);
  $('#ev-mail-sum').textContent = t.n ? `${t.n} Personen im Team, ${t.rooms} Zimmer, ${t.plan} Zeiten im Ablauf.` : 'Officialteam, Zimmer und Ablauf pflegen und daraus Officialmail oder WhatsApp-Text erzeugen.';
  $('#ev-mail-open').disabled = !o.id;
  $('#ev-mail-open').title = o.id ? '' : 'Erst das Event speichern';
}
/** Personen aus Verzeichnis (vorrangig) und früheren Teams. */
function knownPeople() {
  const map = new Map();
  for (const e of S.data.events) for (const m of e.team || []) if (m.name) { const k = m.name.toLowerCase(); const cur = map.get(k) || {}; map.set(k, { name: m.name, email: m.email || cur.email || '', pos: m.pos || cur.pos || '' }); }
  for (const p of S.data.settings.people || []) { const k = p.name.toLowerCase(); const cur = map.get(k) || {}; map.set(k, { name: p.name, email: p.email || cur.email || '', pos: p.pos || cur.pos || '' }); }
  return map;
}
function msgTypes() {
  return [{ id: 'official', name: 'Officialmail', channel: 'mail' }, { id: 'hotel', name: 'Zimmerliste ans Hotel', channel: 'mail' },
    ...(S.data.settings.msgTpls || []).map((t) => ({ ...t, custom: true }))];
}
function openTeam(id) {
  S.newTeamPw = null; // Passwort des Team-Links nur direkt nach dem Setzen zeigen
  const fromForm = S.form && S.form.id === id && $('#dlg-event').open;
  const src = fromForm ? { ...readEventForm(), id, rev: S.form.rev, team: S.form.team, mail: S.form.mail, plan: S.form.plan, dayStart: S.form.dayStart } : findEvent(id);
  if (!src) return toast('Bitte das Event zuerst speichern', true);
  S.mail = { id, base: src, team: JSON.parse(JSON.stringify(src.team || [])), plan: JSON.parse(JSON.stringify(src.plan || [])), dayStart: { ...(src.dayStart || {}) }, mail: JSON.parse(JSON.stringify(src.mail || {})), tab: 'team' };
  S.mail.mail.sections = L.mailSections(src);
  S.mail.mail.custom = S.mail.mail.custom || {};
  const ppl = knownPeople();
  $('#dl-people').innerHTML = [...ppl.values()].map((p) => `<option value="${esc(p.name)}">${esc([p.pos, p.email].filter(Boolean).join(' · '))}</option>`).join('');
  $('#dl-pos').innerHTML = [...new Set([...L.TEAM_POSITIONS, ...S.data.events.flatMap((e) => (e.team || []).map((m) => m.pos)).filter(Boolean)])].map((p) => `<option value="${esc(p)}">`).join('');
  $('#dl-plan').innerHTML = [...new Set([...PLAN_SUGGEST, ...S.data.events.flatMap((e) => (e.plan || []).map((x) => x.text))])].slice(0, 80).map((p) => `<option value="${esc(p)}">`).join('');
  const others = S.data.events.filter((e) => e.id !== id && (e.team || []).length).sort((a, b) => (a.start < b.start ? 1 : -1));
  $('#mail-copyteam').innerHTML = '<option value="">Team aus anderem Event übernehmen …</option>' + others.map((e) => `<option value="${e.id}">${esc(e.name)} (${e.start.slice(0, 4)}, ${e.team.length})</option>`).join('');
  $('#mail-copyteam').hidden = !others.length;
  $('#mail-title').textContent = src.name;
  $('#mail-subject').value = S.mail.mail.subject || '';
  $('#plan-meet').value = S.mail.mail.meet || '';
  $('#mail-saved').textContent = '';
  const types = msgTypes();
  const want = localStorage.getItem('msgType');
  S.mail.type = types.some((t) => t.id === want) ? want : (L.guessDiscipline(src.name) || /delegate/i.test(L.roleName(src, S.data.settings)) ? 'official' : types[0].id);
  if (!types.some((t) => t.id === S.mail.type)) S.mail.type = 'official';
  $('#msg-type').innerHTML = types.map((t) => `<option value="${esc(t.id)}">${esc(t.name)} (${t.channel === 'mail' ? 'Mail' : 'WhatsApp'})</option>`).join('');
  $('#plan-zp').hidden = !((S.zp.byEvent[id] || []).length);
  renderMailTeam(); renderPlan(); renderMailSections(); setMailTab('team'); setMailType(S.mail.type);
  $('#dlg-mail').showModal();
}
function setMailTab(t) {
  S.mail.tab = t;
  $$('#mail-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  $('#mail-team-pane').hidden = t !== 'team';
  $('#mail-plan-pane').hidden = t !== 'plan';
  $('#mail-content-pane').hidden = t !== 'content';
  $('#dlg-mail').dataset.tab = t;
}
function curType() { return msgTypes().find((t) => t.id === S.mail.type) || msgTypes()[0]; }
function setMailType(id) {
  S.mail.type = id; localStorage.setItem('msgType', id);
  const t = curType();
  $('#msg-type').value = t.id;
  $('#msg-official').hidden = t.id !== 'official';
  $('#msg-hotel').hidden = t.id !== 'hotel';
  $('#msg-custom').hidden = !t.custom;
  if (t.custom) {
    $('#msg-body').value = S.mail.mail.custom[t.id] ?? t.body;
    $('#msg-vars').innerHTML = L.MSG_VARS.map(([k, lab]) => `<button type="button" class="tchip" data-var="${k}" title="${esc(lab)}">{${k}}</button>`).join('');
  }
  const wa = t.channel !== 'mail';
  $('#mail-copy').textContent = wa ? 'Text kopieren' : 'Mail kopieren';
  $('#mail-copy-subj').hidden = wa; $('#mail-copy-to').hidden = wa || t.id === 'hotel'; $('#mail-open').hidden = wa || t.id === 'hotel';
  $('#mail-side-type').textContent = `Vorschau: ${t.name}${wa ? ' – zum Einfügen in WhatsApp' : ''}`;
  renderMailPreview();
}
function mailEvent() {
  const mail = { ...S.mail.mail, subject: $('#mail-subject').value.trim(), meet: $('#plan-meet').value.trim() };
  return { ...S.mail.base, id: S.mail.id, team: S.mail.team, plan: S.mail.plan, dayStart: S.mail.dayStart, mail };
}
function renderMailTeam() {
  const ev = mailEvent();
  const rows = S.mail.team.map((m, i) => {
    const n = L.nights(m);
    return `<div class="mt-row" data-i="${i}">
      <input class="mt-pos" list="dl-pos" data-k="pos" value="${esc(m.pos)}" placeholder="Position" aria-label="Position">
      <input class="mt-name" list="dl-people" data-k="name" value="${esc(m.name)}" placeholder="Name" aria-label="Name">
      <select class="mt-room" data-k="room" aria-label="Zimmer"><option value="">kein Zimmer</option><option ${m.room === 'EZ' ? 'selected' : ''}>EZ</option><option ${m.room === 'DZ' ? 'selected' : ''}>DZ</option></select>
      <button type="button" class="icon-btn mt-del" data-del="${i}" aria-label="Entfernen">✕</button>
      <input class="mt-task" data-k="task" value="${esc(m.task || '')}" placeholder="Aufgabe (optional)" aria-label="Aufgabe" maxlength="300">
      <input class="mt-mail" type="email" data-k="email" value="${esc(m.email)}" placeholder="E-Mail (optional)" aria-label="E-Mail">
      <span class="mt-dates" ${m.room ? '' : 'hidden'}><input type="date" data-k="from" value="${esc(m.from || '')}" aria-label="Anreise"><span>–</span><input type="date" data-k="to" value="${esc(m.to || '')}" aria-label="Abreise"><small class="${m.room && n < 1 ? 'danger-txt' : 'muted'}">${n ? n + (n === 1 ? ' Nacht' : ' Nächte') : '?'}</small></span></div>`;
  }).join('');
  $('#mail-team').innerHTML = rows || `<p class="muted small">Noch niemand im Team. Wettkampf: ${esc(L.fmtRange(ev.start, L.lastDay(ev)))}.</p>`;
  renderMailPreview();
}
function planDays() {
  const ev = mailEvent(), out = [];
  for (let d = L.addDays(L.firstDay(ev), -1); d <= L.lastDay(ev); d = L.addDays(d, 1)) out.push(d);
  for (const x of S.mail.plan) if (x.d && !out.includes(x.d)) out.push(x.d);
  return out.sort();
}
/** Tagesbezeichnung im Ablauf: Vortag, Aufbau, Wettkampftag n. */
function planDayLabel(ev, d) {
  const last = L.lastDay(ev);
  if (d < L.firstDay(ev)) return 'Vortag';
  if (d < ev.start) return 'Aufbau';
  if (d <= last) return last === ev.start ? 'Wettkampftag' : 'Wettkampftag ' + (L.diffDays(ev.start, d) + 1);
  return 'nach dem Event';
}
const isRel = (x) => x.off !== null && x.off !== undefined && x.off !== '';
const minDiff = (a, b) => (Number(b.slice(0, 2)) * 60 + Number(b.slice(3))) - (Number(a.slice(0, 2)) * 60 + Number(a.slice(3)));
/** Relative Zeiten aus dem Beginn des Tages neu berechnen (wie der Server). */
function planCalc() {
  for (const x of S.mail.plan) if (isRel(x)) x.t = S.mail.dayStart[x.d] ? L.addMinutes(S.mail.dayStart[x.d], x.off) : '';
  for (const x of S.mail.plan) for (const rel of ['after', 'before']) if (x[rel]) { const r = S.mail.plan.find((y) => y.id === x[rel]); if (r) x.t = r.t; else delete x[rel]; }
}
/** Wettkampftag-Vorlage der Rolle des Events. */
/** Wettkampftag-Vorlage des Events: Rolle + alle Disziplinen + eigene Disziplin(en). „Nach jeder Runde“-Punkte kommen extra (addRounds). */
function dayTemplate(ev) {
  const st = S.data.settings, discs = L.planDiscs(ev);
  const items = L.dayTplKeys(ev).flatMap((k) => L.dayTplOf(st.dayTpls, k)).filter((it) => !['round', 'before', 'final'].includes(it.mode));
  const role = L.checklistName(st, ev.role) || L.roleName(ev, st);
  const dn = discs.map((d) => (L.DAY_DISC.find(([k]) => k === 'disc-' + d) || [])[1]).filter(Boolean);
  return { name: [role, ...dn].join(' + '), items };
}
/** Punkte „nach jeder Runde“ hinter Runden setzen (nur die genannten oder alle); meldet, wie viele dazukamen. */
function addRounds(ids) {
  const r = L.addRoundFollowers(S.mail.plan, mailEvent(), S.data.settings.dayTpls, rid, ids);
  S.mail.plan = r.plan;
  return r.n;
}
function whoOptions(cur) {
  const team = S.mail.team.filter((m) => m.name || m.pos);
  const pos = [...new Set([...S.mail.team.map((m) => m.pos), ...S.mail.plan.map((x) => (x.who || '').startsWith('pos:') ? x.who.slice(4) : '')].filter(Boolean))];
  const o = (v, label) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(label)}</option>`;
  const me = mailEvent();
  return '<option value="">Zuständig: –</option>' + o('me', 'Ich (' + (L.roleName(me, S.data.settings) || 'meine Rolle') + ')')
    + (team.length ? `<optgroup label="Personen">${team.map((m) => o('p:' + m.id, (m.name || m.pos) + (m.name && m.pos ? ` (${m.pos})` : ''))).join('')}</optgroup>` : '')
    + (pos.length ? `<optgroup label="Positionen (alle mit dieser Position)">${pos.map((p) => o('pos:' + p, p)).join('')}</optgroup>` : '');
}
function sortPlan() { S.mail.plan = L.planOrder(S.mail.plan); }
function planRow(x, i) {
  const rel = isRel(x);
  return `<div class="pl-row ${x.todo ? 'todo' : ''}" data-i="${i}">
    <button type="button" class="pl-kind" data-kind aria-pressed="${x.todo ? 'true' : 'false'}" title="${x.todo ? 'To-do (abhakbar) – antippen für Programmpunkt' : 'Programmpunkt – antippen für To-do (abhakbar)'}" aria-label="${x.todo ? 'To-do' : 'Programmpunkt'}">${x.todo ? '☐' : '◷'}</button>
    ${x.after || x.before ? `<span class="pl-time"><small class="pl-calc pl-round ${x.before ? 'pre' : ''}" title="${x.before ? 'Steht immer direkt vor der Runde danach' : 'Steht immer direkt hinter der Runde davor'}">${x.before ? 'davor' : 'danach'}</small></span>` : `<span class="pl-time">
      <select data-p="mode" class="pl-mode" aria-label="Zeitangabe" title="Feste Uhrzeit oder Minuten relativ zum Beginn"><option value="fix">Uhrzeit</option><option value="rel" ${rel ? 'selected' : ''}>± Beginn</option></select>
      ${rel ? `<input type="number" data-p="off" value="${esc(String(x.off))}" step="5" min="-720" max="720" aria-label="Minuten relativ zum Beginn" title="Minuten zum Wettkampfbeginn: −60 = eine Stunde vorher"><small class="pl-calc ${x.t ? '' : 'warn-txt'}">${x.t ? esc(x.t) : 'Beginn?'}</small>`
        : `<input type="time" data-p="t" value="${esc(x.t)}" aria-label="Uhrzeit (leer = ohne)">`}
      ${x.t ? `<input type="time" data-p="e" class="pl-end ${L.planEnd(x) ? '' : 'empty'}" value="${esc(L.planEnd(x))}" aria-label="bis (Ende, leer = ohne)" title="Ende (bis), z. B. für eine Runde – leer = ohne">
      <button type="button" class="icon-btn pl-fix" data-fixtg aria-pressed="${x.fix ? 'true' : 'false'}" aria-label="Fester Punkt" title="${x.fix ? 'Fester Punkt: bleibt beim Verschieben stehen – antippen zum Lösen' : 'Als festen Punkt markieren (z. B. Siegerehrung, Livestream): bleibt beim Verschieben stehen'}">${x.fix ? '🔒 fest' : '🔓'}</button>` : ''}
    </span>`}
    <input data-p="text" list="dl-plan" value="${esc(x.text)}" placeholder="${x.todo ? 'Was ist zu tun?' : 'Was passiert?'}" aria-label="${x.todo ? 'To-do' : 'Programmpunkt'}" maxlength="300">
    <select data-p="who" class="pl-who ${x.who ? 'set' : ''} ${x.who === 'me' ? 'me' : ''}" aria-label="Zuständig">${whoOptions(x.who || '')}</select>
    <button type="button" class="icon-btn pl-del" data-pdel="${i}" aria-label="Entfernen" title="Punkt entfernen">✕</button></div>`;
}
// ---------- Zeitplan aus der Ausschreibung: PDF (Link über den Planer-Server oder Datei) wird hier im Browser mit pdf.js gelesen
let pdfjsLib = null;
async function loadPdfjs() {
  if (!pdfjsLib) pdfjsLib = import('/vendor/pdfjs/pdf.min.mjs').then((m) => { m.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs'; return m; });
  try { return await pdfjsLib; } catch (e) { pdfjsLib = null; throw e; }
}
async function pdfTextLines(buf) {
  const lib = await loadPdfjs();
  const task = lib.getDocument({ data: buf, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, enableXfa: false });
  const doc = await task.promise;
  try {
    const items = [];
    for (let p = 1; p <= Math.min(doc.numPages, 20); p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      for (const it of tc.items) if (it.str) items.push({ s: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height, p });
    }
    return L.pdfLines(items);
  } finally { task.destroy(); }
}
function openSched() {
  const ev = mailEvent();
  S.sched = null; S.schedSrc = 'pdf';
  $('#sched-title').textContent = 'Zeitplan aus der Ausschreibung';
  $('#sched-pdf').hidden = false;
  $('#sched-url').value = ''; $('#sched-file').value = '';
  $('#sched-out').innerHTML = ''; $('#sched-take').disabled = true; $('#sched-take').textContent = 'Übernehmen';
  const vl = /^https:\/\/\S+$/i.test(ev.vlLink || '') ? ev.vlLink : '';
  $('#sched-vl').hidden = !vl;
  if (vl) $('#sched-vl').innerHTML = `<a href="${esc(vl)}" target="_blank" rel="noopener noreferrer">Event in dav.results.info öffnen ↗</a> – dort unter Infos den Link des Infosheets kopieren.`;
  $('#dlg-sched').showModal();
  $('#sched-url').focus();
}
async function readSched(getBuf) {
  const out = $('#sched-out');
  out.innerHTML = '<p class="muted small">PDF wird gelesen …</p>'; $('#sched-take').disabled = true;
  try {
    const buf = await getBuf();
    if (buf.byteLength > 10 * 1024 * 1024) throw new Error('Das PDF ist größer als 10 MB.');
    const u = new Uint8Array(buf);
    if (!(u[0] === 0x25 && u[1] === 0x50 && u[2] === 0x44 && u[3] === 0x46)) throw new Error('Das ist kein PDF.');
    const ev = mailEvent(), entries = L.parseSchedule(await pdfTextLines(u), Number(ev.start.slice(0, 4)));
    if (!entries.length) { out.innerHTML = '<p class="small warn-txt">Kein Zeitplan erkannt. Gesucht wird eine Zeile „Zeitplan“ mit Uhrzeiten darunter. Du kannst die Punkte im Ablauf auch von Hand eintragen.</p>'; return; }
    const have = new Set(S.mail.plan.map((x) => x.d + '|' + x.t + '|' + x.text.toLowerCase()));
    S.sched = L.scheduleDays(entries, ev).map((g) => ({ ...g, items: g.items.map((x) => ({ ...x, on: true })) }));
    for (const g of S.sched) for (const x of g.items) if (have.has(g.target + '|' + x.t + '|' + x.text.toLowerCase())) { x.on = false; x.dup = true; }
    renderSched();
  } catch (e) { out.innerHTML = `<p class="small warn-txt">${esc(e.message || 'Das PDF ließ sich nicht lesen.')}</p>`; }
}
function renderSched() {
  const ev = mailEvent(), days = planDays(), n = S.sched.reduce((a, g) => a + (g.target ? g.items.filter((x) => x.on).length : 0), 0);
  const all = S.sched.reduce((a, g) => a + g.items.length, 0);
  const zp = S.schedSrc === 'zp';
  $('#sched-out').innerHTML = `<p class="small">${all} Punkte ${zp ? 'im Zeitplan' : 'erkannt'}. Haken weg bei allem, was nicht in den Ablauf soll – Uhrzeiten und Texte kannst du danach im Ablauf ändern.${zp ? ' 🔒 = fest: bleibt beim Verschieben stehen.' : ''}</p>`
    + S.sched.map((g, gi) => `<section class="sc-day">
      <div class="sc-head"><b>${g.label ? esc(g.label) : g.d ? esc(L.fmtWd(g.d)) : 'Ohne Tagesangabe'}</b><label class="small">→ in den Ablauf am <select data-sc-target="${gi}" aria-label="Tag im Ablauf">
        <option value="">nicht übernehmen</option>${days.map((d) => `<option value="${d}" ${d === g.target ? 'selected' : ''}>${esc(planDayLabel(ev, d))}</option>`).join('')}</select></label>
        ${!g.target ? '<span class="small warn-txt">' + (g.d ? 'Tag liegt nicht im Event' : 'Kein passender Tag') + ' – bitte wählen</span>' : ''}</div>
      <ul class="sc-list">${g.items.map((x, i) => `<li><label class="check"><input type="checkbox" data-sc="${gi}:${i}" ${x.on ? 'checked' : ''}><span class="sc-t">${esc(x.t)}${x.dur ? '–' + esc(L.addMinutes(x.t, x.dur)) : ''}</span><span>${esc(x.text)}${x.fix ? ' <small class="zp-fix">🔒 fest</small>' : ''}${x.dup ? ' <small class="muted">(schon im Ablauf)</small>' : ''}</span></label></li>`).join('')}</ul></section>`).join('');
  $('#sched-take').disabled = !n;
  $('#sched-take').textContent = n ? `${n} Punkte übernehmen` : 'Übernehmen';
}
function takeSched() {
  let n = 0;
  const ids = [];
  for (const g of S.sched || []) if (g.target) for (const x of g.items) if (x.on) {
    const id = rid(); ids.push(id);
    const sp = x.zp ? { text: x.text, dur: x.dur } : L.schedSplit(x.t, x.text); // aus dem Zeitplanrechner: Dauer und „fest“ kommen mit
    S.mail.plan.push({ id, d: g.target, t: x.t, text: sp.text, todo: false, who: '', ...(sp.dur ? { dur: sp.dur } : {}), ...(x.zp && x.fix ? { fix: true } : {}) });
    n++;
  }
  if (!n) return;
  sortPlan(); n += addRounds(ids);
  $('#dlg-sched').close();
  renderPlan(); renderMailPreview(); saveMailSoon();
  toast(`${n} Punkte in den Ablauf übernommen`);
}

// ---------- Team-Link: ein Link + Passwort fürs ganze Team, Ablauf ansehen und eigene To-dos abhaken
function renderTeamLink() {
  const box = $('#team-link'), ev = S.mail && findEvent(S.mail.id);
  if (!box) return;
  if (!ev || S.data.multiUser) { box.hidden = true; return; }
  box.hidden = false;
  if (S.data.mode === 'cloud' && !S.data.shareOrigin) { box.innerHTML = '<p class="muted small"><b>Team-Link:</b> Die Teilen-Seite ist in dieser Installation noch nicht eingerichtet.</p>'; return; }
  const origin = S.data.shareOrigin || location.origin, tl = ev.teamLink, until = L.teamLinkUntil(ev), over = L.todayIso() > until;
  const np = S.newTeamPw && S.newTeamPw.id === ev.id ? S.newTeamPw.pw : '';
  const local = S.data.mode === 'cloud' ? '' : '<p class="small warn-txt">Lokale Version: Der Link funktioniert nur auf diesem Mac.</p>';
  const what = 'Ein Link mit Passwort fürs ganze Team: Alle sehen den Ablauf, wählen ihren Namen und haken ihre To-dos ab (direkt zugewiesen oder über die Position). Sichtbar sind nur Namen, Positionen und die Halle – keine Preise, Notizen, Kontaktdaten, Zimmer oder Hotel. Wer was abgehakt hat, siehst nur du in der Tagesübersicht.';
  if (!tl) {
    box.innerHTML = `<div class="tl-line"><span><b>Team-Link</b> <span class="muted small">· aus</span></span>${over ? '<span class="muted small">Event ist vorbei</span>' : '<button type="button" class="btn ghost sm" data-tl="on">Freischalten</button>'}</div>
      <details class="tl-more"><summary>Was sieht das Team?</summary><p class="muted small">${what} ${over ? '' : `Schaltet sich am ${esc(L.fmtWd(until))} automatisch ab.`}</p></details>${local}`;
    return;
  }
  if (over) {
    box.innerHTML = `<div class="tl-line"><span><b>Team-Link</b> <span class="muted small">· am ${esc(L.fmtWd(until))} abgelaufen</span></span><button type="button" class="link-btn danger-txt" data-tl="off">Link löschen</button></div>`;
    return;
  }
  box.innerHTML = `<div class="tl-line"><span><b>Team-Link</b> <span class="tl-on">an</span> <span class="muted small">bis ${esc(L.fmtWd(until))}</span></span></div>${local}
    <div class="btn-row"><button type="button" class="btn ghost sm" data-tl="copy" data-link="${esc(origin + '/teilen/team/' + tl.token)}">Link kopieren</button>
      <button type="button" class="btn ghost sm" data-tl="pw">Neues Passwort</button>
      <button type="button" class="link-btn danger-txt" data-tl="off">Ausschalten</button></div>
    ${np ? `<div class="cl-add share-newpw"><input readonly value="${esc(np)}" aria-label="Passwort für den Team-Link"><button type="button" class="btn ghost sm" data-tl="copypw">Passwort kopieren</button></div>
    <p class="small">Passwort – wird nur jetzt angezeigt. Link und Passwort am besten getrennt schicken.</p>` : ''}
    <details class="tl-more"><summary>Was sieht das Team?</summary><p class="muted small">${what}</p></details>`;
}
async function teamLinkAction(e) {
  const b = e.target.closest('[data-tl]'), id = S.mail && S.mail.id;
  if (!b || !id) return;
  const k = b.dataset.tl;
  try {
    if (k === 'copy' || k === 'copypw') {
      const v = k === 'copy' ? b.dataset.link : b.previousElementSibling.value;
      try { await copyText(v); } catch { toast('Kopieren nicht möglich', true); return; }
      toast(k === 'copy' ? 'Link kopiert – das Passwort schickst du am besten getrennt' : 'Passwort kopiert');
      return;
    }
    if (k === 'off') {
      if (!confirm('Team-Link ausschalten? Der Link funktioniert dann sofort nicht mehr. Abgehakte Punkte bleiben erhalten.')) return;
      setData(await api('DELETE', `/api/events/${id}/teamlink`));
      S.newTeamPw = null; toast('Team-Link ist aus');
    } else if (k === 'on' || k === 'pw') {
      if (k === 'pw' && !confirm('Neues Passwort setzen? Das alte gilt sofort nicht mehr, wer angemeldet ist, muss das neue eingeben. Der Link bleibt gleich.')) return;
      const pw = randomPassword();
      setData(await api('POST', `/api/events/${id}/teamlink`, { password: pw }));
      S.newTeamPw = { id, pw };
      toast(k === 'on' ? 'Team-Link ist an – Link und Passwort jetzt kopieren' : 'Neues Passwort gesetzt');
    }
  } catch (err) { toast(err.message, true); }
  renderTeamLink();
}
function renderPlan() {
  planCalc(); sortPlan();
  const ev = mailEvent(), days = planDays(), ds = S.mail.dayStart, tpl = dayTemplate(ev);
  const todos = S.mail.plan.filter((x) => x.todo).length;
  $('#plan-summary').textContent = S.mail.plan.length ? `${S.mail.plan.length - todos} Programmpunkte, ${todos} To-dos` : '';
  renderTeamLink();
  $('#plan-list').innerHTML = days.map((d) => {
    const items = S.mail.plan.map((x, i) => [x, i]).filter(([x]) => x.d === d);
    const needStart = items.some(([x]) => isRel(x)) && !ds[d];
    const others = days.filter((x) => x !== d);
    const tplBtn = d === ev.start && tpl.items.length ? `<button type="button" class="link-btn" data-tpl-ins="${d}" title="Punkte aus Einstellungen → Checklisten-Vorlagen → Wettkampftag">Vorlage ${esc(tpl.name)} einfügen (${tpl.items.length})</button>` : '';
    if (!items.length) {
      return `<section class="pd-day empty" data-d="${d}"><header class="pd-head">
        <span class="pd-title"><b>${esc(L.fmtWd(d))}</b> <small class="muted">${esc(planDayLabel(ev, d))}</small></span>
        ${tplBtn}<button type="button" class="link-btn" data-add="${d}">+ Punkt</button></header></section>`;
    }
    return `<section class="pd-day" data-d="${d}">
      <header class="pd-head">
        <span class="pd-title"><b>${esc(L.fmtWd(d))}</b> <small class="muted">${esc(planDayLabel(ev, d))} · ${items.length} ${items.length === 1 ? 'Punkt' : 'Punkte'}</small></span>
        <label class="pd-start ${needStart ? 'need' : ''}" title="Wettkampfbeginn – Bezug für Zeiten „± Beginn“">Beginn <input type="time" data-ds="${d}" value="${esc(ds[d] || '')}"></label>
      </header>
      ${needStart ? '<p class="small warn-txt pd-note">Beginn eintragen – dann stehen die Zeiten „± Beginn“ fest.</p>' : ''}
      <div class="pd-list">${items.map(([x, i]) => planRow(x, i)).join('')}</div>
      <footer class="pd-foot"><button type="button" class="pd-add" data-add="${d}">+ Punkt</button>
        ${tplBtn}
        ${others.length ? `<select class="pd-copy" data-copy="${d}" aria-label="Tag kopieren"><option value="">Tag kopieren nach …</option>${others.map((x) => `<option value="${x}">${esc(L.fmtWd(x))}</option>`).join('')}</select>` : ''}</footer>
    </section>`;
  }).join('');
}
function copyPlanDay(from, to) {
  const src = S.mail.plan.filter((x) => x.d === from);
  if (!to || !src.length) return;
  const ids = new Map(src.map((x) => [x.id, rid()]));
  S.mail.plan.push(...src.map((x) => ({ ...x, id: ids.get(x.id), d: to, ...(x.after ? { after: ids.get(x.after) } : {}), ...(x.before ? { before: ids.get(x.before) } : {}) })));
  if (!S.mail.dayStart[to] && S.mail.dayStart[from]) S.mail.dayStart[to] = S.mail.dayStart[from];
  renderPlan(); renderMailPreview(); saveMailSoon();
  toast(`${src.length} ${src.length === 1 ? 'Punkt' : 'Punkte'} nach ${L.fmtWd(to)} kopiert (ohne Häkchen) – bitte anpassen`);
}
function insertDayTemplate(d) {
  const tpl = dayTemplate(mailEvent());
  if (S.mail.plan.some((x) => x.d === d) && !confirm(`Die Vorlage ${tpl.name} zusätzlich zu den vorhandenen Punkten am ${L.fmtWd(d)} einfügen?`)) return;
  S.mail.plan.push(...tpl.items.map((it) => ({ id: rid(), d, text: it.text, todo: !!it.todo, who: /^ich$/i.test(it.pos || '') ? 'me' : it.pos ? 'pos:' + it.pos : '',
    off: it.mode === 'rel' ? Number(it.off) || 0 : null, t: it.mode === 'fix' ? it.t || '' : '' })));
  planCalc(); sortPlan();
  const n = tpl.items.length + addRounds();
  renderPlan(); renderMailPreview(); saveMailSoon();
  toast(`${n} Punkte eingefügt${S.mail.dayStart[d] ? '' : ' – jetzt den Beginn eintragen'}`);
}
function renderMailSections() {
  const secs = S.mail.mail.sections, mm = S.mail.mail;
  $('#mail-sections').innerHTML = secs.map((s, i) => {
    const label = (L.MAIL_SECTIONS.find(([k]) => k === s.k) || [])[1];
    const fields = (MAIL_FIELDS[s.k] || []).map(([k, lab, type]) => {
      const val = esc(k === 'greeting' ? mm.greeting || L.mailDefaults(S.mail.base).greeting : mm[k] || '');
      return `<label class="field"><span>${esc(lab)}</span>${type === 'textarea' ? `<textarea data-mk="${k}" rows="${k === 'intro' ? 5 : 2}">${val}</textarea>` : `<input data-mk="${k}" ${type === 'url' ? 'type="url" placeholder="https://…"' : ''} value="${val}">`}</label>`;
    }).join('');
    return `<li class="ms-item ${s.on ? '' : 'off'}" data-i="${i}">
      <div class="ms-head"><label class="check"><input type="checkbox" data-on="${i}" ${s.on ? 'checked' : ''}> <b>${esc(label)}</b></label>
        <span class="ms-move"><button type="button" class="icon-btn" data-mv="-1" aria-label="Nach oben">↑</button><button type="button" class="icon-btn" data-mv="1" aria-label="Nach unten">↓</button></span></div>
      ${s.on ? fields || (MAIL_FIXED[s.k] ? `<p class="muted small">${esc(MAIL_FIXED[s.k])}</p>` : '') : ''}</li>`;
  }).join('');
}
function renderMailPreview() {
  const ev = mailEvent(), t = curType();
  const r = t.custom ? L.templateMsg(ev, t, S.mail.mail.custom[t.id], S.data.events) : L.officialMail(ev, S.data.settings, t.id, S.data.events);
  S.mail.out = r;
  const icon = { danger: '⛔', warn: '⚠', info: 'ℹ' };
  $('#mail-warn').innerHTML = r.warnings.map((w) => `<li class="${w.level}">${icon[w.level] || ''} ${esc(w.text)}</li>`).join('') || '<li class="ok">✓ Alles Wichtige ist ausgefüllt</li>';
  $('#mail-subj-preview').innerHTML = r.subject ? `<b>Betreff:</b> ${esc(r.subject)}` : '';
  const pv = $('#mail-preview');
  pv.classList.toggle('wa', t.channel !== 'mail');
  if (t.channel !== 'mail') pv.innerHTML = esc(r.text).replace(/\*([^*\n]+)\*/g, '<b>$1</b>'); // WhatsApp-Darstellung
  // vom Generator vollständig maskiert; Inline-Styles nur für die kopierte Mail – in der Vorschau übernimmt app.css (CSP erlaubt keine style-Attribute)
  else pv.innerHTML = r.html.replace(/ style="[^"]*"/g, '');
  $('#mail-copy-to').textContent = `Empfänger kopieren (${r.recipients.length})`;
  $('#mail-copy-to').disabled = !r.recipients.length;
  $('#mail-open').href = 'mailto:?' + (r.recipients.length ? 'bcc=' + encodeURIComponent(r.recipients.join(',')) + '&' : '') + 'subject=' + encodeURIComponent(r.subject || '');
  if (t.id === 'official') $('#mail-subject').placeholder = L.officialMail({ ...ev, mail: { ...ev.mail, subject: '' } }, S.data.settings, 'official').subject;
}
let mailTimer = null;
function saveMailSoon() {
  $('#mail-saved').textContent = 'Wird gespeichert …';
  clearTimeout(mailTimer);
  mailTimer = setTimeout(saveMailNow, 700);
}
/** Neue Namen und fehlende Angaben aus dem Team ins Personenverzeichnis übernehmen. */
function peopleFromTeam(team) {
  const list = (S.data.settings.people || []).map((p) => ({ ...p }));
  let changed = false;
  for (const m of team) {
    if (!m.name) continue;
    const p = list.find((x) => x.name.toLowerCase() === m.name.toLowerCase());
    if (!p) { list.push({ id: rid(), name: m.name, pos: m.pos || '', email: m.email || '', phone: '', note: '' }); changed = true; continue; }
    if (!p.email && m.email) { p.email = m.email; changed = true; }
    if (!p.pos && m.pos) { p.pos = m.pos; changed = true; }
  }
  return changed ? list : null;
}
async function saveMailNow() {
  clearTimeout(mailTimer); mailTimer = null;
  if (!S.mail) return;
  const ev = mailEvent(), id = S.mail.id;
  try {
    const res = await api('PUT', '/api/events/' + id, { team: ev.team, mail: ev.mail, plan: ev.plan, dayStart: ev.dayStart });
    const saved = res.event;
    if (S.form && S.form.id === id) { S.form.team = saved.team; S.form.mail = saved.mail; S.form.plan = saved.plan; S.form.dayStart = saved.dayStart; S.form.planDone = saved.planDone; S.form.planNotes = saved.planNotes; }
    S.data = res; S.conf = L.conflicts(res.events, res.blockers, null, res.settings);
    const ppl = peopleFromTeam(saved.team.filter((m) => m.name.length >= 3));
    if (ppl) { const r2 = await api('PUT', '/api/settings', { people: ppl }); S.data = r2; S.conf = L.conflicts(r2.events, r2.blockers, null, r2.settings); }
    $('#mail-saved').textContent = 'Gespeichert ✓';
    renderMailSummary();
  } catch (err) { $('#mail-saved').textContent = 'Nicht gespeichert'; toast(err.message, true); }
}
/** Text in die Zwischenablage; wenn der Browser die Zwischenablage verweigert (z. B. Safari), über eine Textauswahl. Wirft, wenn beides scheitert. */
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* Ausweichweg unten */ }
  const t = document.createElement('textarea');
  t.value = text; t.className = 'copy-buffer';
  document.body.append(t); t.select(); t.setSelectionRange(0, text.length); // iOS braucht die Auswahl ausdrücklich
  const ok = document.execCommand('copy'); t.remove();
  if (!ok) throw new Error('Kopieren nicht möglich');
}
/** Mail mit Tabellen (HTML) kopieren; sonst als reiner Text. */
async function copyRich(html, text) {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
  } catch { await copyText(text); }
}
function wireMailDialog() {
  $('#ev-mail-open').onclick = () => openTeam(S.form.id);
  const close = async () => { if (mailTimer) await saveMailNow(); $('#dlg-mail').close(); S.mail = null; render(); };
  $('#mail-close').onclick = close;
  $('#dlg-mail').addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  $('#mail-tabs').onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) setMailTab(b.dataset.tab); };
  $('#msg-type').onchange = (e) => setMailType(e.target.value);
  $('#mail-add').onclick = () => { S.mail.team.push({ id: rid(), pos: '', name: '', email: '', task: '', room: '', from: '', to: '' }); renderMailTeam(); $$('#mail-team .mt-pos').pop()?.focus(); };
  $('#mail-copyteam').onchange = (e) => {
    const src = findEvent(e.target.value); e.target.value = '';
    if (!src) return;
    const ev = mailEvent(), shift = L.diffDays(src.start, ev.start);
    const have = new Set(S.mail.team.map((m) => m.name.toLowerCase()));
    const add = src.team.filter((m) => !have.has(m.name.toLowerCase())).map((m) => ({ ...m, id: rid(), task: '', from: m.from ? L.addDays(m.from, shift) : '', to: m.to ? L.addDays(m.to, shift) : '' }));
    S.mail.team.push(...add);
    renderMailTeam(); saveMailSoon(); toast(`${add.length} Personen übernommen – bitte Positionen, Aufgaben und Zimmer prüfen`);
  };
  const box = $('#mail-team');
  box.addEventListener('input', (e) => {
    const row = e.target.closest('.mt-row'), k = e.target.dataset.k; if (!row || !k) return;
    const m = S.mail.team[Number(row.dataset.i)];
    m[k] = e.target.value;
    if (k === 'name') { const p = knownPeople().get(m.name.toLowerCase()); if (p) { if (!m.email) { m.email = p.email; row.querySelector('[data-k="email"]').value = p.email; } if (!m.pos) { m.pos = p.pos; row.querySelector('[data-k="pos"]').value = p.pos; } } }
    renderMailPreview(); saveMailSoon();
  });
  box.addEventListener('change', (e) => {
    const row = e.target.closest('.mt-row'), k = e.target.dataset.k; if (!row || !k) return;
    const m = S.mail.team[Number(row.dataset.i)];
    m[k] = e.target.value;
    if (k === 'room' && m.room && !m.from) { const ev = mailEvent(); m.from = L.addDays(L.firstDay(ev), -1); m.to = L.lastDay(ev); }
    if (k === 'from' && m.to && m.to < m.from) m.to = m.from;
    if (['room', 'from', 'to'].includes(k)) renderMailTeam(); else renderMailPreview();
    saveMailSoon();
  });
  box.addEventListener('click', (e) => { const d = e.target.closest('[data-del]'); if (d) { S.mail.team.splice(Number(d.dataset.del), 1); renderMailTeam(); saveMailSoon(); } });
  // Ablauf (pro Tag: Beginn, Punkte, To-dos mit Zuständigen)
  const pl = $('#plan-list');
  pl.addEventListener('input', (e) => {
    const row = e.target.closest('.pl-row');
    if (!row || e.target.dataset.p !== 'text') return;
    S.mail.plan[Number(row.dataset.i)].text = e.target.value; renderMailPreview(); saveMailSoon();
  });
  pl.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.ds) { if (L.TIME_RE.test(t.value)) S.mail.dayStart[t.dataset.ds] = t.value; else delete S.mail.dayStart[t.dataset.ds]; renderPlan(); renderMailPreview(); saveMailSoon(); return; }
    if (t.dataset.copy) { const to = t.value; t.value = ''; copyPlanDay(t.dataset.copy, to); return; }
    const row = t.closest('.pl-row'), k = t.dataset.p;
    if (row && k === 'text') { const x = S.mail.plan[Number(row.dataset.i)]; if (L.isRound(x) && addRounds([x.id])) { renderPlan(); renderMailPreview(); saveMailSoon(); } return; }
    if (!row || !k) return;
    const x = S.mail.plan[Number(row.dataset.i)];
    if (k === 'mode') {
      if (t.value === 'rel') { const ds = S.mail.dayStart[x.d]; x.off = ds && x.t ? Math.max(-720, Math.min(720, minDiff(ds, x.t))) : 0; } else x.off = null;
      delete x.t0;
    } else if (k === 'off') { x.off = Math.max(-720, Math.min(720, Math.round(Number(t.value) || 0))); delete x.t0; }
    else if (k === 't') { x.t = L.TIME_RE.test(t.value) ? t.value : ''; delete x.t0; }
    else if (k === 'e') {
      const dur = L.TIME_RE.test(t.value) && x.t ? minDiff(x.t, t.value) : 0;
      if (dur > 0 && dur <= 720) x.dur = dur; else { delete x.dur; if (t.value) toast('Das Ende muss nach dem Beginn liegen (am selben Tag).', true); }
    } else if (k === 'who') x.who = t.value;
    renderPlan(); renderMailPreview(); saveMailSoon();
  });
  pl.addEventListener('click', (e) => {
    const del = e.target.closest('[data-pdel]');
    if (del) {
      // mit der Runde gehen auch ihre „danach“-Punkte
      const gone = S.mail.plan[Number(del.dataset.pdel)];
      S.mail.plan = S.mail.plan.filter((x) => x !== gone && x.after !== gone.id && x.before !== gone.id);
      renderPlan(); renderMailPreview(); saveMailSoon(); return;
    }
    const fx = e.target.closest('[data-fixtg]');
    if (fx) { const x = S.mail.plan[Number(fx.closest('.pl-row').dataset.i)]; if (x.fix) delete x.fix; else x.fix = true; renderPlan(); renderMailPreview(); saveMailSoon(); return; }
    const kind = e.target.closest('[data-kind]');
    if (kind) { const x = S.mail.plan[Number(kind.closest('.pl-row').dataset.i)]; x.todo = !x.todo; if (L.isRound(x)) addRounds([x.id]); renderPlan(); renderMailPreview(); saveMailSoon(); return; }
    const add = e.target.closest('[data-add]');
    if (add) {
      const d = add.dataset.add;
      // neue Zeile am Ende des Tages: Uhrzeit des letzten Punkts vorbelegen
      const last = S.mail.plan.filter((x) => x.d === d && x.t).sort(L.planSort).pop();
      const nid = rid();
      S.mail.plan.push({ id: nid, d, t: last ? last.t : '', text: '', todo: false, who: '' });
      renderPlan();
      $(`#plan-list .pl-row[data-i="${S.mail.plan.findIndex((x) => x.id === nid)}"] [data-p="text"]`)?.focus(); return;
    }
    const ins = e.target.closest('[data-tpl-ins]');
    if (ins) insertDayTemplate(ins.dataset.tplIns);
  });
  $('#team-link').addEventListener('click', teamLinkAction);
  $('#plan-sched').onclick = openSched;
  $('#plan-zp').onclick = () => { if (S.mail) openZpSched(S.mail.id); };
  $('#ev-zp-preview').addEventListener('toggle', (e) => { if (e.target.open && S.form && S.form.id) loadZpPreview(S.form.id); });
  $('#ev-zp-body').addEventListener('click', (e) => {
    if (!e.target.closest('#ev-zp-take') || !S.form || !S.form.id) return;
    const id = S.form.id;
    openTeam(id);
    if (S.mail && S.mail.id === id) { setMailTab('plan'); openZpSched(id); }
  });
  $('#sched-load').onclick = () => {
    const url = $('#sched-url').value.trim();
    if (!url) { toast('Bitte den Link zum PDF einfügen', true); $('#sched-url').focus(); return; }
    readSched(async () => {
      const res = await fetch('/api/pdf-fetch', { method: 'POST', credentials: 'same-origin', redirect: 'manual', headers: { 'X-Planer': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Das PDF ließ sich nicht laden.');
      return res.arrayBuffer();
    });
  };
  $('#sched-url').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#sched-load').click(); } });
  $('#sched-file').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) readSched(() => f.arrayBuffer()); });
  $('#sched-out').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.scTarget != null) { S.sched[Number(t.dataset.scTarget)].target = t.value; renderSched(); return; }
    if (t.dataset.sc) { const [g, i] = t.dataset.sc.split(':').map(Number); S.sched[g].items[i].on = t.checked; renderSched(); }
  });
  $('#sched-take').onclick = takeSched;
  $('#plan-leitstand').onclick = async () => { const id = S.mail.id; await close(); if ($('#dlg-event').open) closeEventDialog?.(); location.hash = 'leitstand?e=' + id; };
  $('#plan-show').onclick = async () => { const id = S.mail.id; await close(); if ($('#dlg-event').open) closeEventDialog?.(); location.hash = 'show?e=' + id; };
  $('#plan-meet').addEventListener('input', () => { renderMailPreview(); saveMailSoon(); });
  // Officialmail-Abschnitte
  const secs = $('#mail-sections');
  secs.addEventListener('input', (e) => { const k = e.target.dataset.mk; if (!k) return; S.mail.mail[k] = e.target.value; renderMailPreview(); saveMailSoon(); });
  secs.addEventListener('change', (e) => { const i = e.target.dataset.on; if (i == null) return; S.mail.mail.sections[Number(i)].on = e.target.checked; renderMailSections(); renderMailPreview(); saveMailSoon(); });
  secs.addEventListener('click', (e) => {
    const mv = e.target.closest('[data-mv]'); if (!mv) return;
    const list = S.mail.mail.sections, i = Number(mv.closest('.ms-item').dataset.i), j = i + Number(mv.dataset.mv);
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]]; renderMailSections(); renderMailPreview(); saveMailSoon();
  });
  $('#mail-subject').addEventListener('input', () => { renderMailPreview(); saveMailSoon(); });
  // eigene Vorlagen: Text pro Event
  const setBody = (v) => { const t = curType(); if (v === t.body) delete S.mail.mail.custom[t.id]; else S.mail.mail.custom[t.id] = v; renderMailPreview(); saveMailSoon(); };
  $('#msg-body').addEventListener('input', (e) => setBody(e.target.value));
  $('#msg-vars').onclick = (e) => {
    const b = e.target.closest('[data-var]'); if (!b) return;
    const ta = $('#msg-body'), p = ta.selectionStart ?? ta.value.length;
    const block = ['ablauf', 'aufgaben', 'team', 'zimmer'].includes(b.dataset.var) && p > 0 && ta.value[p - 1] !== '\n';
    const ins = (block ? '\n' : '') + '{' + b.dataset.var + '}';
    ta.value = ta.value.slice(0, p) + ins + ta.value.slice(ta.selectionEnd ?? p);
    ta.focus(); ta.selectionStart = ta.selectionEnd = p + ins.length; setBody(ta.value);
  };
  $('#msg-reset').onclick = () => { const t = curType(); $('#msg-body').value = t.body; setBody(t.body); };
  // Kopieren
  $('#mail-copy').onclick = async () => {
    const r = S.mail.out, bad = r.warnings.filter((w) => w.level === 'danger');
    if (bad.length && !confirm(`Noch ${bad.length} wichtige(r) Hinweis(e):\n${bad.map((w) => '• ' + w.text).join('\n')}\n\nTrotzdem kopieren?`)) return;
    try {
      if (r.channel === 'whatsapp') { await copyText(r.text); toast('Text kopiert – in WhatsApp einfügen'); }
      else { await copyRich(r.html, r.text); toast('Mail kopiert – in Outlook/Gmail einfügen (Tabellen bleiben erhalten)'); }
    } catch { toast('Kopieren nicht möglich', true); }
  };
  $('#mail-copy-subj').onclick = async () => { try { await copyText(S.mail.out.subject); toast('Betreff kopiert'); } catch { toast('Kopieren nicht möglich', true); } };
  $('#mail-copy-to').onclick = async () => { try { await copyText(S.mail.out.recipients.join('; ')); toast(`${S.mail.out.recipients.length} Adressen kopiert (für BCC)`); } catch { toast('Kopieren nicht möglich', true); } };
}

// ---------- Reiter „Team“: anstehende Einsätze, Personen, Vorlagen
function renderTeamView() {
  const today = L.todayIso(), f = S.teamFilter || 'all';
  $$('#team-filter button').forEach((b) => b.classList.toggle('on', b.dataset.f === f));
  const evs = L.sortEvents(S.data.events.filter((e) => e.status !== 'info' && L.lastDay(e) >= today && (f === 'all' || (e.team || []).length)));
  const max = S.teamAll ? 60 : 10;
  $('#team-events').innerHTML = evs.slice(0, max).map((e) => {
    const t = teamStats(e), chips = [];
    if (!t.n && !t.plan) chips.push('<span class="tchip muted">noch nichts eingetragen</span>');
    else if (!t.n) chips.push('<span class="tchip muted">kein Team</span>');
    else {
      chips.push(`<span class="tchip">${t.n} Personen</span>`);
      if (t.noTask) chips.push(`<span class="tchip warn">${t.noTask} ohne Aufgabe</span>`);
      if (t.badRoom) chips.push(`<span class="tchip danger">${t.badRoom} Zimmer ohne Daten</span>`);
      else if (t.rooms) chips.push(`<span class="tchip">${t.rooms} Zimmer</span>`);
    }
    if (t.plan) chips.push(`<span class="tchip">${t.plan} Zeiten</span>`); else if (t.n) chips.push('<span class="tchip muted">kein Ablauf</span>');
    if (e.status === 'angefragt') chips.unshift('<span class="tchip angefragt">angefragt</span>');
    return `<button type="button" class="te-row" data-team="${e.id}"><span class="te-date">${esc(L.fmtRange(e.start, L.lastDay(e)))}</span>
      <span class="te-main"><b>${esc(e.name)}</b> <span class="muted small">${esc(L.roleName(e, S.data.settings) || '')}</span><span class="te-chips">${chips.join('')}</span></span><span class="te-go" aria-hidden="true">›</span></button>`;
  }).join('') + (evs.length > max ? `<button type="button" class="te-row te-more" id="team-more">${evs.length - max} weitere anzeigen</button>` : '') || `<p class="muted small pad">${f === 'team' ? 'Noch kein kommender Einsatz mit Team.' : 'Keine kommenden Einsätze.'}</p>`;
  renderPeople(); renderTpls();
}
function personEvents(name) {
  const k = name.toLowerCase();
  return L.sortEvents(S.data.events.filter((e) => (e.team || []).some((m) => m.name.toLowerCase() === k)));
}
function renderPeople() {
  const q = ($('#people-q').value || '').trim().toLowerCase();
  const list = (S.data.settings.people || []).filter((p) => !q || [p.name, p.pos, p.email, p.note].join(' ').toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  $('#people-table').innerHTML = list.length ? '<tr><th>Name</th><th>Position</th><th class="hide-m">E-Mail</th><th class="hide-m">Telefon</th><th>Einsätze</th></tr>' + list.map((p) => {
    const evs = personEvents(p.name), last = evs[evs.length - 1];
    return `<tr data-person="${p.id}"><td><b>${esc(p.name)}</b>${p.note ? `<div class="muted small">${esc(p.note)}</div>` : ''}</td><td>${esc(p.pos)}</td><td class="hide-m">${esc(p.email)}</td><td class="hide-m">${esc(p.phone)}</td>
      <td>${evs.length}${last ? `<div class="muted small">${esc(last.name)}</div>` : ''}</td></tr>`;
  }).join('') : `<tr><td class="muted small">${q ? 'Niemand gefunden.' : 'Noch keine Personen. Sie kommen automatisch dazu, sobald du ein Team einträgst.'}</td></tr>`;
}
function openPerson(id) {
  const p = (S.data.settings.people || []).find((x) => x.id === id) || { id: null, name: '', pos: '', email: '', phone: '', note: '' };
  S.person = p;
  const f = $('#person-form');
  for (const k of ['name', 'pos', 'email', 'phone', 'note']) f.elements[k].value = p[k] || '';
  $('#person-title').textContent = p.id ? 'Person bearbeiten' : 'Neue Person';
  $('#person-delete').hidden = !p.id;
  const evs = p.id ? personEvents(p.name) : [];
  $('#person-events').textContent = evs.length ? 'Im Team bei: ' + evs.map((e) => `${e.name} (${e.start.slice(0, 4)})`).join(', ') : '';
  $('#dl-pos').innerHTML = L.TEAM_POSITIONS.map((x) => `<option value="${esc(x)}">`).join('');
  $('#dlg-person').showModal();
}
async function savePeople(list, msg) { setData(await api('PUT', '/api/settings', { people: list })); if (msg) toast(msg); }
let tplTimer = null;
function renderTpls() {
  const list = S.data.settings.msgTpls || [];
  if ($('#msg-tpls').contains(document.activeElement)) return; // nicht beim Tippen neu zeichnen
  $('#msg-tpls').innerHTML = list.map((t) => `<div class="card pad tpl-card" data-tpl="${t.id}">
    <div class="tpl-head"><input data-t="name" value="${esc(t.name)}" aria-label="Name der Vorlage" maxlength="80">
      <select data-t="channel" aria-label="Kanal"><option value="whatsapp" ${t.channel !== 'mail' ? 'selected' : ''}>WhatsApp</option><option value="mail" ${t.channel === 'mail' ? 'selected' : ''}>Mail</option></select>
      <button type="button" class="icon-btn" data-tdel aria-label="Vorlage löschen">✕</button></div>
    ${t.channel === 'mail' ? `<label class="field"><span>Betreff</span><input data-t="subject" value="${esc(t.subject)}" placeholder="{event} – Infos" maxlength="300"></label>` : ''}
    <textarea data-t="body" rows="6" maxlength="8000" aria-label="Text">${esc(t.body)}</textarea></div>`).join('')
    + `<p class="muted small">Platzhalter: ${L.MSG_VARS.map(([k, lab]) => `<span title="${esc(lab)}">{${k}}</span>`).join(' ')} · <button type="button" class="linkbtn" id="tpl-defaults">Mitgelieferte Vorlagen wiederherstellen</button></p>`;
}
function readTpls() {
  return $$('#msg-tpls .tpl-card').map((c) => {
    const old = (S.data.settings.msgTpls || []).find((t) => t.id === c.dataset.tpl) || {};
    const v = (k) => { const el = c.querySelector(`[data-t="${k}"]`); return el ? el.value : old[k] || ''; };
    return { id: c.dataset.tpl, name: v('name'), channel: v('channel'), subject: v('subject'), body: v('body') };
  });
}
async function saveTpls(list, rerender) {
  clearTimeout(tplTimer); tplTimer = null;
  try {
    const res = await api('PUT', '/api/settings', { msgTpls: list });
    S.data = res; S.conf = L.conflicts(res.events, res.blockers, null, res.settings);
    if (rerender) { document.activeElement?.blur(); renderTpls(); }
  } catch (err) { toast(err.message, true); }
}
function wireTeamView() {
  $('#team-filter').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { S.teamFilter = b.dataset.f; renderTeamView(); } };
  $('#team-events').onclick = (e) => { if (e.target.closest('#team-more')) { S.teamAll = true; return renderTeamView(); } const b = e.target.closest('[data-team]'); if (b) openTeam(b.dataset.team); };
  $('#people-q').addEventListener('input', renderPeople);
  $('#people-add').onclick = () => openPerson(null);
  $('#people-table').onclick = (e) => { const tr = e.target.closest('[data-person]'); if (tr) openPerson(tr.dataset.person); };
  $('#person-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, p = { ...S.person, id: S.person.id || rid() };
    for (const k of ['name', 'pos', 'email', 'phone', 'note']) p[k] = f.elements[k].value.trim();
    if (!p.name) return;
    const list = (S.data.settings.people || []).filter((x) => x.id !== p.id);
    if (list.some((x) => x.name.toLowerCase() === p.name.toLowerCase())) return toast('Diese Person gibt es schon', true);
    if (p.email && !f.elements.email.checkValidity()) return toast('E-Mail-Adresse prüfen', true);
    try { await savePeople([...list, p], 'Gespeichert'); $('#dlg-person').close(); } catch (err) { toast(err.message, true); }
  });
  $('#person-delete').onclick = async () => {
    const p = S.person; if (!p || !p.id) return;
    if (!confirm(`„${p.name}“ aus dem Verzeichnis löschen? In bestehenden Teams bleibt der Name stehen.`)) return;
    const before = S.data.settings.people;
    try {
      await savePeople(before.filter((x) => x.id !== p.id));
      $('#dlg-person').close();
      toast('Person gelöscht', false, { label: 'Rückgängig', fn: () => savePeople(before) });
    } catch (err) { toast(err.message, true); }
  };
  $('#msgtpl-add').onclick = () => { saveTpls([...readTpls(), { id: rid(), name: 'Neue Vorlage', channel: 'whatsapp', subject: '', body: 'Hallo zusammen,\n\n{ablauf}' }], true); };
  const box = $('#msg-tpls');
  box.addEventListener('input', () => { clearTimeout(tplTimer); tplTimer = setTimeout(() => saveTpls(readTpls()), 800); });
  box.addEventListener('change', (e) => { if (e.target.dataset.t === 'channel') saveTpls(readTpls(), true); });
  box.addEventListener('focusout', () => { if (tplTimer) saveTpls(readTpls()); });
  box.addEventListener('click', async (e) => {
    if (e.target.closest('[data-tdel]')) {
      const c = e.target.closest('.tpl-card'), before = S.data.settings.msgTpls;
      if (!confirm('Vorlage löschen?')) return;
      await saveTpls(readTpls().filter((t) => t.id !== c.dataset.tpl), true);
      toast('Vorlage gelöscht', false, { label: 'Rückgängig', fn: () => saveTpls(before, true) });
    }
    if (e.target.id === 'tpl-defaults') {
      const have = readTpls(), add = L.MSG_DEFAULTS.filter((d) => !have.some((t) => t.id === d.id));
      if (!add.length && !confirm('Die mitgelieferten Vorlagen auf den Originaltext zurücksetzen?')) return;
      saveTpls(add.length ? [...have, ...add] : have.map((t) => L.MSG_DEFAULTS.find((d) => d.id === t.id) || t), true);
    }
  });
}

// ---------- Material: Einstellungen (sofort gespeichert)
const newMid = () => Math.random().toString(36).slice(2, 10);
function renderMaterialSettings() {
  const st = S.data.settings, mats = st.materials || [];
  $('#mat-buffer').value = st.materialBuffer ?? 1;
  $('#mat-table').innerHTML = mats.length ? '<thead><tr><th>Material</th><th>Anzahl</th><th></th></tr></thead><tbody>' + mats.map((m) => `<tr data-mid="${m.id}">
    <td><input data-k="name" value="${esc(m.name)}" maxlength="100" aria-label="Material"></td><td><input type="number" min="1" max="999" data-k="qty" value="${m.qty}" aria-label="Anzahl ${esc(m.name)}"></td>
    <td><button type="button" class="link-btn danger-txt" data-del="${m.id}">Löschen</button></td></tr>`).join('') + '</tbody>'
    : '<tbody><tr><td class="muted small">Noch kein Material angelegt.</td></tr></tbody>';
  const loans = st.loans || [];
  $('#loan-add').hidden = !mats.length;
  $('#loan-table').innerHTML = loans.length ? '<thead><tr><th>Material</th><th>Anzahl</th><th>An wen</th><th>Von</th><th>Bis</th><th>Zurück</th><th></th></tr></thead><tbody>' + loans.map((l) => `<tr data-lid="${l.id}">
    <td><select data-k="mid">${mats.map((m) => `<option value="${m.id}" ${m.id === l.mid ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></td>
    <td><input type="number" min="1" max="999" data-k="qty" value="${l.qty}" aria-label="Anzahl"></td><td><input data-k="to" value="${esc(l.to)}" maxlength="200" placeholder="z. B. LV Bayern" aria-label="An wen"></td>
    <td><input type="date" data-k="start" value="${l.start}" aria-label="Von"></td><td><input type="date" data-k="end" value="${l.end}" aria-label="Bis"></td>
    <td><input type="checkbox" data-k="back" ${l.back ? 'checked' : ''}></td>
    <td><button type="button" class="link-btn danger-txt" data-ldel="${l.id}">Löschen</button></td></tr>`).join('') + '</tbody>'
    : `<tbody><tr><td class="muted small">${mats.length ? 'Nichts verliehen.' : 'Erst Material anlegen.'}</td></tr></tbody>`;
}
let matTimer = 0;
async function saveMaterialSettings(rerender) {
  clearTimeout(matTimer);
  const materials = [...$$('#mat-table tr[data-mid]')].map((tr) => ({ id: tr.dataset.mid, name: tr.querySelector('[data-k=name]').value.trim() || 'Material', qty: Number(tr.querySelector('[data-k=qty]').value) || 1 }));
  const loans = [...$$('#loan-table tr[data-lid]')].map((tr) => {
    const v = (k) => tr.querySelector(`[data-k=${k}]`);
    // Halb ausgefülltes oder geleertes Datum: bisheriges Datum behalten – ein Verleih darf nie still verschwinden
    const prev = (S.data.settings.loans || []).find((x) => x.id === tr.dataset.lid) || {};
    const start = L.isValidIso(v('start').value) ? v('start').value : prev.start || '';
    const end = L.isValidIso(v('end').value) ? v('end').value : v('end').validity.badInput ? prev.end || start : start;
    return { id: tr.dataset.lid, mid: v('mid').value, qty: Number(v('qty').value) || 1, to: v('to').value.trim(), start, end, back: v('back').checked };
  }).filter((l) => l.start);
  try {
    setData(await api('PUT', '/api/settings', { materials, loans, materialBuffer: Number($('#mat-buffer').value) || 0 }));
    if (rerender) renderMaterialSettings();
  } catch (err) { toast(err.message, true); }
}
async function addMaterial() {
  const st = S.data.settings;
  setData(await api('PUT', '/api/settings', { materials: [...(st.materials || []), { id: newMid(), name: 'Neues Material', qty: 1 }] }));
  renderMaterialSettings();
  const inp = [...$$('#mat-table [data-k=name]')].pop(); if (inp) { inp.focus(); inp.select(); }
}
async function addLoan() {
  const st = S.data.settings, t = L.todayIso();
  setData(await api('PUT', '/api/settings', { loans: [...(st.loans || []), { id: newMid(), mid: st.materials[0].id, qty: 1, to: '', start: t, end: t, back: false }] }));
  renderMaterialSettings();
}

// ---------- Material im Event (Auswahl + Packliste)
function renderEventMaterial() {
  const o = S.form, mats = S.data.settings.materials || [], box = $('#ev-material');
  if (!mats.length) { box.innerHTML = '<p class="muted small">Lege dein Material unter Einstellungen → Material &amp; Technik an, dann kannst du es hier auswählen.</p>'; return; }
  const use = new Map((o.material || []).map((x) => [x.mid, x]));
  const sel = (o.material || []).length, packed = (o.material || []).filter((x) => x.packed).length, back = (o.material || []).filter((x) => x.back).length;
  const past = L.lastDay(o) < L.todayIso();
  box.innerHTML = `<table class="mat-pick"><thead><tr><th>Mit</th><th>Material</th><th>Anzahl</th><th>Eingepackt</th><th>Zurück</th></tr></thead><tbody>${mats.map((m) => {
    const u = use.get(m.id);
    return `<tr class="${u ? 'on' : ''}" data-mid="${m.id}"><td><input type="checkbox" data-k="use" ${u ? 'checked' : ''} aria-label="${esc(m.name)} mitnehmen"></td>
      <td>${esc(m.name)} <span class="muted small">(${m.qty} vorhanden)</span></td>
      <td>${u ? `<input type="number" min="1" max="999" data-k="qty" value="${u.qty}" aria-label="Anzahl ${esc(m.name)}">` : ''}</td>
      <td>${u ? `<input type="checkbox" data-k="packed" ${u.packed ? 'checked' : ''} aria-label="eingepackt">` : ''}</td>
      <td>${u ? `<input type="checkbox" data-k="back" ${u.back ? 'checked' : ''} aria-label="zurück">` : ''}</td></tr>`;
  }).join('')}</tbody></table>
  ${sel ? `<p class="muted small">${packed} von ${sel} eingepackt${past || back ? ` · ${back} von ${sel} zurück` : ''}</p>` : ''}`;
}
function changeEventMaterial(e) {
  const tr = e.target.closest('tr[data-mid]'); if (!tr) return;
  const mid = tr.dataset.mid, k = e.target.dataset.k, list = S.form.material = S.form.material || [];
  let u = list.find((x) => x.mid === mid);
  if (k === 'use') {
    if (e.target.checked && !u) list.push({ mid, qty: 1, packed: false, back: false });
    if (!e.target.checked) S.form.material = list.filter((x) => x.mid !== mid);
  } else if (u) {
    if (k === 'qty') u.qty = Math.max(1, Math.min(999, Math.round(Number(e.target.value) || 1)));
    else u[k] = e.target.checked;
  }
  renderEventMaterial();
  syncEventForm(); // Warnungen neu berechnen
}

// ---------- Kalenderzeiten je Tag
const KIND_LABEL = { anreise: 'Anreise', aufbau: 'Aufbau', event: 'Wettkampf' };
function renderTimes() {
  const o = S.form, days = L.calendarDays(o, S.data.settings);
  const sig = JSON.stringify(days.map((d) => [d.key, d.kind, d.from, d.to, d.custom]));
  if (sig === S.timesSig) return; // nicht beim Tippen neu aufbauen
  S.timesSig = sig;
  $('#ev-times').innerHTML = `<table class="times-table">${days.map((d) => `<tr class="${d.custom ? 'custom' : ''}">
    <td>${esc(L.fmtWd(d.date))}</td><td class="muted">${KIND_LABEL[d.kind]}${d.n ? ' ' + d.n : ''}</td>
    <td><input type="time" value="${esc(d.from)}" data-tkey="${esc(d.key)}" data-part="from" aria-label="Von"> – <input type="time" value="${esc(d.to)}" data-tkey="${esc(d.key)}" data-part="to" aria-label="Bis"></td>
    <td>${d.custom ? `<button type="button" class="link-btn" data-treset="${d.key}">Standard (${d.defFrom}–${d.defTo})</button>` : '<span class="muted small">Standard</span>'}</td></tr>`).join('')}</table>`;
}
function setTime(key, part, val) {
  const d = L.calendarDays(S.form, S.data.settings).find((x) => x.key === key);
  if (!d) return;
  const t = { from: d.from, to: d.to, [part]: val };
  if (!L.TIME_RE.test(t.from) || !L.TIME_RE.test(t.to)) return;
  if (t.to <= t.from) { toast('Ende muss nach dem Beginn liegen', true); S.timesSig = ''; renderTimes(); return; }
  if (t.from === d.defFrom && t.to === d.defTo) delete S.form.times[key]; else S.form.times[key] = t;
  S.timesSig = ''; renderTimes();
}

// ---------- Ortssuche (OpenStreetMap oder Google-Maps-Link)
let venueTimer = 0, venueSeq = 0;
function venueSearch(q, now) {
  clearTimeout(venueTimer);
  const box = $('#ev-venue-res');
  if (q.trim().length < 3) { box.hidden = true; return; }
  if (!now && !/^https:/.test(q.trim())) return; // gesucht wird per Enter/Knopf oder beim Einfügen eines Links
  venueTimer = setTimeout(async () => {
    const seq = ++venueSeq;
    box.hidden = false; box.innerHTML = '<li class="muted">Suche …</li>';
    try {
      const r = await api('GET', '/api/places?q=' + encodeURIComponent(q.trim()));
      if (seq !== venueSeq) return;
      S.venueResults = r.results;
      box.innerHTML = r.results.length ? r.results.map((x, i) => `<li><button type="button" data-vi="${i}"><b>${esc(x.name || 'Ort aus Google Maps')}</b><small>${esc(x.address)}</small></button></li>`).join('')
        : '<li class="muted">Nichts gefunden – anders schreiben oder Google-Maps-Link einfügen.</li>';
    } catch (err) { if (seq === venueSeq) box.innerHTML = `<li class="muted">${esc(err.message)}</li>`; }
  }, 50);
}
function pickVenue(x) {
  const f = $('#event-form');
  f.elements['venue.name'].value = x.name || f.elements['venue.name'].value;
  f.elements['venue.address'].value = x.address || f.elements['venue.address'].value;
  f.elements['venue.mapsUrl'].value = x.mapsUrl || '';
  if (!f.elements.location.value && x.city) f.elements.location.value = x.city;
  $('#ev-venue-q').value = ''; $('#ev-venue-res').hidden = true;
  syncEventForm();
}

/** Weitere Einnahmen des Events (Name + Betrag), zählen in die Summe. */
function renderEventExtras() {
  $('#ev-extras').innerHTML = S.form.extras.map((x, i) => `<div class="pay-row extra-row" data-i="${i}">
      <input data-k="name" maxlength="80" placeholder="z. B. Materialpauschale" value="${esc(x.name || '')}" aria-label="Bezeichnung">
      <span class="euro-input"><input type="number" min="0" step="1" data-k="amount" value="${x.amount === '' || x.amount === null || x.amount === undefined ? '' : esc(String(x.amount))}" aria-label="Betrag"><i>€</i></span>
      <button type="button" class="link-btn" data-xdel="${i}" aria-label="Einnahme entfernen">Entfernen</button></div>`).join('');
}

function renderEventDocs() {
  const links = S.form.docs.links;
  $('#ev-docs').innerHTML = links.map((x, i) => `<div class="doc-row" data-i="${i}">
      <input data-k="name" list="dl-docs" maxlength="80" placeholder="Name, z. B. Zeitplan" value="${esc(x.name || '')}" aria-label="Name">
      <input data-k="url" type="url" maxlength="2000" placeholder="https://…" value="${esc(x.url || '')}" aria-label="Link">
      <label class="check small doc-guest" title="Für eingeladene Personen sichtbar"><input type="checkbox" data-k="guest" ${x.guest ? 'checked' : ''}> Für Eingeladene</label>
      ${isHttps(x.url) ? `<a class="btn ghost sm" href="${esc(x.url.trim())}" target="_blank" rel="noopener noreferrer" aria-label="Öffnen">↗</a>` : '<span class="btn ghost sm disabled" aria-hidden="true">↗</span>'}
      <button type="button" class="btn ghost sm" data-del="${i}" aria-label="Entfernen">✕</button></div>`).join('');
}

/** Was im Event-Formular geändert werden kann (ohne sofort gespeicherte Teile wie Checkliste). */
function formSig() {
  const f = $('#event-form'), o = S.form;
  return JSON.stringify([[...f.elements].filter((el) => el.name).map((el) => (el.type === 'checkbox' ? el.checked : el.value)),
    o.status, o.hotel && o.hotel.status, o.invoice, o.times, o.docs && o.docs.links, o.feedback && o.feedback.rating,
    (o.material || []).map((x) => [x.mid, x.qty]), (o.extras || []).map((x) => [x.name, String(x.amount)])]);
}
function closeEventDialog() {
  const dirty = S.form && S.formSig && (formSig() !== S.formSig || (!S.form.id && S.form.name));
  if (dirty && !confirm(S.form.id ? 'Ungespeicherte Änderungen verwerfen?' : 'Event wurde noch nicht gespeichert. Verwerfen?')) return;
  $('#dlg-event').close();
}

function readEventForm() {
  const f = $('#event-form'), o = S.form;
  for (const el of f.elements) {
    if (!el.name) continue;
    const path = el.name.split('.');
    let val = el.type === 'checkbox' ? el.checked : el.value;
    if (['dayRate', 'aufbauRate', 'anreiseFee'].includes(el.name)) val = val === '' ? null : Number(val);
    if (el.name === 'aufbauDays') val = Math.max(0, Math.min(10, Number(val) || 0));
    if (path[0] === 'travel' && TRAVEL_NUM.includes(path[1])) val = val === '' ? 0 : Math.max(0, Number(val) || 0);
    if (el.name === 'travel.vma') val = val === '' ? null : Math.max(0, Number(val) || 0);
    if (el.name === 'report.days') val = val === '' ? null : Math.max(0, Math.min(60, Math.round(Number(val) || 0)));
    if (path.length === 2) o[path[0]][path[1]] = val; else o[path[0]] = val;
  }
  if (!o.end || o.end < o.start) o.end = o.start;
  return o;
}

function syncEventForm() {
  const o = readEventForm(), st = S.data.settings, f = $('#event-form');
  renderMailSummary();
  $$('#ev-status button').forEach((b) => b.classList.toggle('on', b.dataset.v === o.status));
  $$('#ev-hotel button').forEach((b) => b.classList.toggle('on', b.dataset.v === o.hotel.status));
  $$('#ev-invoice button').forEach((b) => b.classList.toggle('on', b.dataset.v === o.invoice));
  const info = o.status === 'info';
  $('#fs-role').hidden = info;
  $('#fs-hotel').hidden = info;
  $('#fs-invoice').hidden = o.status !== 'zusage';
  $('#hotel-fields').hidden = o.hotel.status === 'none';
  $('#hotel-me').hidden = o.hotel.status === 'none';
  {
    const note = $('#hotel-me-note'), h = o.hotel, n = L.nights(h);
    note.hidden = o.hotel.status === 'none' || !h.room;
    note.classList.toggle('danger-txt', !!h.room && n < 1);
    note.textContent = !h.room ? '' : n < 1 ? 'Check-out muss nach dem Check-in liegen.'
      : `${n} ${n === 1 ? 'Nacht' : 'Nächte'}${(() => { const f = L.travelFlag(L.travelRange({ ...o, travel: {} })); return f ? ' · ⚠ ' + f + ' – steuerlich nur, wenn beruflich veranlasst' : ''; })()} · steht in der Zimmerübersicht der Officialmail${S.data.settings.myName ? '' : ' (Namen unter Einstellungen → Deine Angaben eintragen)'}.`;
  }
  $('#role-other-wrap').hidden = o.role !== 'other';
  $('#aufbau-rate-row').hidden = !o.aufbauDays;
  // Halle: Karten-Link, Kalenderzeiten je Tag
  const mp = safeUrl(L.venueMaps(o));
  $('#ev-venue-map').hidden = !mp; if (mp) $('#ev-venue-map').href = mp;
  $('#ev-venue-clear').hidden = !(o.venue.name || o.venue.address);
  $('#ev-ms-clear').hidden = !(f.elements.meldeschluss.value || f.elements.meldeschluss.validity.badInput);
  renderTimes();
  $('#fs-material').hidden = o.status === 'info';
  // Einsatzübersicht: Vorschläge als Platzhalter, Vorschau der Zeile
  $('#fs-report').hidden = o.status !== 'zusage';
  const sug = L.reportRow({ ...o, report: {} }, st), row = L.reportRow(o, st);
  for (const k of ['level', 'place', 'discipline', 'role', 'comment', 'days']) f.elements['report.' + k].placeholder = sug[k] === '' ? '–' : sug[k];
  $('#ev-report-preview').innerHTML = '<table><tr>' + ['Datum', 'Veranstaltung', 'Ebene', 'Land / Ort', 'Disziplin', 'Rolle', 'Kommentar', 'Dauer'].map((h) => `<th>${h}</th>`).join('') + '</tr><tr>' +
    [row.date, row.name, row.level, row.place, row.discipline, row.role, row.comment, row.days].map((v) => `<td>${esc(v)}</td>`).join('') + '</tr></table>';
  const rl = safeUrl(st.reportLink);
  $('#ev-report-open').hidden = !rl;
  if (rl) $('#ev-report-open').href = rl;
  for (const [k, id] of [['folder', '#ev-folder-open'], ['folder2', '#ev-folder2-open']]) {
    const u = isHttps(o.docs[k]) ? o.docs[k].trim() : '';
    $(id).hidden = !u;
    if (u) $(id).href = u;
  }
  $$('#ev-rating button').forEach((b) => b.classList.toggle('on', Number(b.dataset.r) <= o.feedback.rating));
  $('#fs-feedback').hidden = o.status !== 'zusage';
  const vl = safeUrl(o.vlLink.trim());
  $('#ev-vl-open').hidden = !vl;
  if (vl) $('#ev-vl-open').href = vl;

  const m = L.money(o, st);
  const setRate = (id, overridden, def, key) => {
    const inp = $(id);
    inp.placeholder = def;
    inp.classList.toggle('overridden', overridden);
    $(`[data-reset="${key}"]`).disabled = !overridden;
  };
  setRate('#ev-dayRate', m.rateOverridden, m.defRate, 'dayRate');
  setRate('#ev-aufbauRate', m.aufbauOverridden, m.defAufbau, 'aufbauRate');
  setRate('#ev-anreiseFee', m.anreiseOverridden, m.defAnreise, 'anreiseFee');
  f.elements.anreiseFee.disabled = !o.anreise;
  $('#pay-days').textContent = `× ${m.days} ${m.days === 1 ? 'Tag' : 'Tage'}`;
  const parts = [`${m.days} × ${L.euro(m.dayRate)}`];
  if (m.aufbauDays) parts.push(`${m.aufbauDays} × ${L.euro(m.aufbauRate)} Aufbau`);
  if (o.anreise) parts.push(`${L.euro(m.anreiseFee)} Anreise`);
  for (const x of o.extras || []) if (Number(x.amount)) parts.push(`${L.euro(Number(x.amount))} ${x.name.trim() || 'Weitere'}`);
  $('#pay-formula').textContent = (m.roleMissing && !m.rateOverridden ? 'Rolle wählen für den Standardsatz · ' : '') + parts.join(' + ');
  $('#pay-total').textContent = L.euro(m.total);

  // Fahrt & Steuer
  const tr = L.travelRange(o), tt = L.travelTax(o, RATES(), FOREIGN());
  const e2 = (n) => (Number(n) || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
  $('#fs-travel').hidden = o.status !== 'zusage';
  $('#travel-def-from').textContent = o.travel.from ? '' : `(${L.fmtWd(tr.defFrom)}${tr.fromRoom ? ', Check-in' : ''})`;
  $('#travel-under8').hidden = tr.overnight;
  $('#travel-def-to').textContent = o.travel.to ? '' : `(${L.fmtWd(tr.defTo)})`;
  $('#ev-vma').placeholder = tt.vmaAuto.toFixed(2).replace('.', ',');
  $('#ev-vma').classList.toggle('overridden', tt.manual);
  $('#travel-formula').textContent = (tt.daily ? `${tt.nDays} ${tt.nDays === 1 ? 'Tagesreise' : 'Tagesreisen'} ohne Übernachtung` : `${tt.nDays} Tage mit Übernachtung`) + `: Verpflegung ${e2(tt.vma)}` + (tt.fahrt ? ` + ${tt.trips > 1 ? `${tt.trips} × ${tt.km}` : tt.km} km${tt.kmRate !== null ? ` × ${e2(tt.kmRate)}` : ''} = ${e2(tt.fahrt)}` : '') + (tt.refund ? ` − erstattet ${e2(tt.refund)}` : '') + (tt.info ? ` · nachrichtlich ${e2(tt.info)}` : '');
  {
    const note = $('#travel-route-note'), home = st.homeAddress, target = L.routeTarget(o);
    const msgs = [];
    if (L.travelFlag(tt)) msgs.push(`<span class="warn-txt">⚠ ${esc(L.travelFlag(tt))} – Verpflegung für diese Tage nur, wenn beruflich veranlasst (z. B. Aufbau). Sonst Abfahrt/Rückkehr unten anpassen.</span>`);
    if (tt.kmReplaced) msgs.push(`<span class="warn-txt">Ticket eingetragen: die ${tt.km} km zählen nicht, die km-Pauschale entfällt.</span>`);
    else if (tt.kmAuto && tt.km === tt.kmAuto * 2) msgs.push(`Berechnet: ${tt.kmAuto} km einfach, kürzeste Autostrecke ab Heimatadresse.${home && target ? ` <a href="${esc(L.routeLink(home, target))}" target="_blank" rel="noopener noreferrer">Route ansehen ↗</a>` : ''}`);
    if (tt.km) msgs.push('<button type="button" class="link-btn" id="ev-km-reset">km zurücksetzen</button>');
    else if (!home) msgs.push('Für „Berechnen“ zuerst unter Einstellungen → Deine Angaben die Heimatadresse eintragen.');
    note.hidden = !msgs.length; note.innerHTML = msgs.join(' ');
  }
  $('#travel-total').textContent = e2(tt.total);
  // Zusammenfassung eingeklappter Abschnitte
  const sum = {
    'fs-checklist': (() => { const it = (o.checklist && o.checklist.items) || []; return it.length ? `${it.filter((x) => x.done).length} von ${it.length} erledigt` : 'keine'; })(),
    'fs-hotel': o.hotel.status === 'none' ? 'nicht nötig' : [L.HOTEL[o.hotel.status], o.hotel.name, o.hotel.room && L.nights(o.hotel) > 0 ? `${o.hotel.room} ${L.fmt(o.hotel.from)}–${L.fmt(o.hotel.to)}` : ''].filter(Boolean).join(' · '),
    'fs-contact': [o.contact.name, o.contact.phone].filter(Boolean).join(' · ') || '–',
    'fs-material': (o.material || []).length ? `${o.material.length} Teil(e)` : '–',
    'fs-times': `${L.calendarDays(o, st).length} Termin(e)`,
    'fs-report': o.report.done ? 'eingetragen' : 'offen',
    'fs-feedback': o.feedback.rating ? '★'.repeat(o.feedback.rating) + '☆'.repeat(5 - o.feedback.rating) : o.feedback.good || o.feedback.better ? 'eingetragen' : 'offen',
    'fs-docs': (() => { const n = o.docs.links.filter((x) => isHttps(x.url)).length; const f = [o.docs.folder, o.docs.folder2].filter(isHttps).length; return [f ? (f === 1 ? 'Ordner' : '2 Ordner') : '', n ? `${n} Dokument${n === 1 ? '' : 'e'}` : ''].filter(Boolean).join(' · ') || '–'; })(),
    'fs-travel': o.travel.skip ? 'nicht in der Liste' : `${e2(tt.total)}${tt.fahrt ? '' : ' · Fahrt fehlt'}`,
  };
  for (const [id, text] of Object.entries(sum)) {
    const lg = $('#' + id + ' legend');
    let sp = lg.querySelector('.fold-sum');
    if (!sp) { sp = document.createElement('span'); sp.className = 'fold-sum'; lg.append(sp); }
    sp.textContent = text;
  }

  // Viele Wochenenden in Folge: nur ein Hinweis
  const sk = L.weekendStreak(S.data.events, { ...o, id: o.id || '__neu__' }), skEl = $('#ev-streak');
  skEl.hidden = !(sk && sk.n >= 4);
  if (!skEl.hidden) skEl.textContent = `ℹ Damit bist du ${sk.n} Wochenenden in Folge im Einsatz (${L.fmt(sk.from)}–${L.fmt(L.addDays(sk.to, 1))}).`;

  // Live-Kollisionsprüfung
  const box = $('#ev-conflicts');
  if (L.isActive(o) && L.isValidIso(o.start)) {
    const probe = { ...o, id: o.id || '__neu__' };
    const res = L.conflicts(S.data.events, S.data.blockers, probe, S.data.settings);
    const c = res.byEvent[probe.id] || [], ig = res.ignored[probe.id] || [];
    box.hidden = !c.length && !ig.length;
    box.className = 'conf-box' + (!c.length ? ' only-ignored' : c.some((x) => x.level === 'danger') ? '' : ' only-warn');
    box.innerHTML = c.map((x) => `<div class="conf-row"><span>⚠ ${esc(x.text)}</span><button type="button" class="link-btn" data-ign-add="${x.key}">Ignorieren</button></div>`).join('') +
      ig.map((x) => `<div class="conf-row ign"><span>Ignoriert: ${esc(x.text)}</span><button type="button" class="link-btn" data-ign-del="${x.key}">Wieder anzeigen</button></div>`).join('');
  } else box.hidden = true;
  renderEventChecklist();
}

async function saveEvent(e) {
  e.preventDefault();
  if (S.saving) return;
  S.saving = true;
  const btn = $('#event-form [type=submit]') || null;
  if (btn) btn.disabled = true;
  try {
    // Eigene Prüfung statt Browser-Prüfung: die blockiert sonst stumm, wenn das Feld in einem zugeklappten Bereich liegt.
    // Felder der Checkliste (ohne name) werden sofort gespeichert und blockieren nie.
    // Halb ausgefüllte, freiwillige Datums-/Zeitfelder (z. B. „16.mm.jjjj“ nach einem versehentlichen Pfeil- oder Scroll-Tastendruck)
    // blockieren nie: Sie werden geleert und kurz gemeldet. Pflichtfelder (Von) werden weiter geprüft.
    const optDate = (el) => el.name && !el.disabled && !el.required && ['date', 'time', 'datetime-local', 'month'].includes(el.type);
    const halfDone = [...$('#event-form').elements].filter((el) => optDate(el) && el.validity.badInput);
    // Safari setzt bei value = '' die halb getippten Teile nicht zurück – Typwechsel baut das Feld leer neu auf.
    for (const el of halfDone) { const t = el.type; el.value = ''; el.type = 'text'; el.value = ''; el.type = t; el.dispatchEvent(new Event('input', { bubbles: true })); }
    if (halfDone.length) {
      const names = halfDone.map((el) => { const lb = el.closest('label') ? el.closest('label').cloneNode(true) : null; if (lb) lb.querySelectorAll('button, small, input, select, textarea').forEach((x) => x.remove()); return ((lb && lb.textContent.trim()) || el.name).split('\n')[0].trim(); });
      S.halfNote = 'Unvollständiges Datum geleert: ' + names.join(', ');
    }
    // Nur echte Fehler blockieren: eine „krumme“ Zahl (z. B. 270,50 € oder 123,5 km bei step=1) ist erlaubt, der Server rundet wo nötig.
    const onlyStep = (el) => { const v = el.validity; return v.stepMismatch && !v.badInput && !v.valueMissing && !v.rangeUnderflow && !v.rangeOverflow && !v.typeMismatch && !v.patternMismatch && !v.tooLong && !v.customError; };
    // Freiwillige Datums-/Zeitfelder blockieren nie – auch wenn ein Browser sie nach dem Leeren weiter als ungültig meldet (gespeichert wird dann „leer“).
    const bad = [...$('#event-form').elements].find((el) => el.name && !el.disabled && !el.checkValidity() && !onlyStep(el) && !(optDate(el) && !el.value));
    if (bad) {
      const fs = bad.closest('fieldset[data-fold]');
      if (fs) setFold(fs, true);
      const lb = bad.closest('label') ? bad.closest('label').cloneNode(true) : null;
      if (lb) lb.querySelectorAll('button, small, input, select, textarea').forEach((x) => x.remove());
      const lab = (lb && lb.textContent.trim()) || bad.name;
      bad.focus();
      toast(`Bitte prüfen: ${lab.trim().split('\n')[0].slice(0, 40)} – ${bad.validationMessage}`, true);
      return;
    }
    await saveEventInner();
  } catch (err) {
    toast('Speichern fehlgeschlagen: ' + (err && err.message ? err.message : err), true);
  } finally { S.saving = false; S.halfNote = ''; if (btn) btn.disabled = false; }
}
async function saveEventInner() {
  const o = readEventForm();
  if (!o.name.trim()) { toast('Bitte einen Namen eingeben', true); return; }
  const fe = $('#event-form').elements;
  if (L.isValidIso(fe.end.value) && L.isValidIso(fe.start.value) && fe.end.value < fe.start.value) { fe.end.focus(); toast('„Bis“ liegt vor „Von“ – bitte das Enddatum anpassen.', true); return; }
  const badDoc = [o.docs.folder, o.docs.folder2, ...o.docs.links.map((x) => x.url)].some((u) => u.trim() && !isHttps(u));
  if (badDoc) { setFold($('#fs-docs'), true); toast('Dokument-Links müssen mit https:// beginnen.', true); return; }
  o.docs = { folder: o.docs.folder.trim(), folder2: o.docs.folder2.trim(), folderName: (o.docs.folderName || '').trim(), folder2Name: (o.docs.folder2Name || '').trim(), folderGuest: !!o.docs.folderGuest, folder2Guest: !!o.docs.folder2Guest, links: o.docs.links.map((x) => ({ ...x, name: x.name.trim(), url: x.url.trim() })).filter((x) => x.url) };
  if (!confirmZusage({ ...o, id: o.id || '__new' }, o.id ? findEvent(o.id).status : null)) return;
  o.extras = (o.extras || []).map((x) => ({ id: x.id, name: String(x.name || '').trim(), amount: Number(x.amount) || 0 })).filter((x) => x.name || x.amount);
  if (o.status === 'info') { o.dayRate = o.aufbauRate = o.anreiseFee = null; o.extras = []; }
  try {
    let res;
    if (o.id) {
      try { res = await api('PUT', '/api/events/' + o.id, { ...o, baseRev: Number(o.rev) || 0 }); }
      catch (err) {
        if (err.status !== 409) throw err;
        if (!confirm('Dieses Event wurde inzwischen an anderer Stelle geändert (z. B. am Handy oder durch Abhaken in Google).\n\nOK: deine Version speichern und die andere überschreiben.\nAbbrechen: nichts speichern, Dialog bleibt offen.')) return;
        res = await api('PUT', '/api/events/' + o.id, { ...o, force: true });
      }
    } else res = await api('POST', '/api/events', o);
    $('#dlg-event').close();
    setData(res);
    const c = S.conf.byEvent[res.event.id] || [];
    toast((c.length ? `Gespeichert – ${c.length} Warnung(en)` : 'Gespeichert') + (S.halfNote ? ' · ' + S.halfNote : ''), false);
  } catch (err) { toast(err.message, true); }
}

// ---------------------------------------------------------------- Blocker-Dialog
const BL_HINT = { hard: 'Du bist nicht verfügbar – Events an diesen Tagen bekommen eine rote Warnung.', soft: 'Vielleicht belegt (z. B. „evtl. Skifahren“) – nur ein Hinweis.', free: 'Privat, nur im Notfall: Bei Events gibt es einen Hinweis, vor einer Zusage fragt der Planer nach.' };
function setBlKind(k) {
  S.blKind = k;
  $$('#bl-kind button').forEach((b) => b.classList.toggle('on', b.dataset.v === k));
  $('#bl-kind-hint').textContent = BL_HINT[k];
}
/** Konflikt-Check vor einer Zusage: zeigt, was kollidiert (Termine, Blocker, freie Wochenenden, Material). */
function confirmZusage(probe, prevStatus) {
  if (probe.status !== 'zusage' || prevStatus === 'zusage') return true;
  const res = L.conflicts(S.data.events, S.data.blockers, probe, S.data.settings);
  const list = res.byEvent[probe.id] || [];
  const sk = L.weekendStreak(S.data.events, probe), skTxt = sk && sk.n >= 4 ? `\n\nHinweis: Damit bist du ${sk.n} Wochenenden in Folge im Einsatz.` : '';
  if (!list.length) return skTxt ? confirm(`Zusage für „${probe.name}“?${skTxt}`) : true;
  return confirm(`Zusage für „${probe.name}“?\n\nDas kollidiert:\n${list.map((c) => '• ' + c.text).join('\n')}${skTxt}\n\nTrotzdem zusagen?`);
}
function openBlocker(b) {
  S.blForm = { ...b };
  const f = $('#blocker-form');
  f.elements.reason.value = b.reason || '';
  f.elements.start.value = b.start;
  f.elements.end.value = b.end || b.start;
  setBlKind(b.free ? 'free' : b.soft ? 'soft' : 'hard');
  $('#blocker-title').textContent = b.id ? 'Blocker bearbeiten' : b.free ? 'Wochenende frei halten' : 'Tag blocken';
  $('#bl-delete').hidden = !b.id;
  $('#dlg-blocker').showModal();
  f.elements.reason.focus();
}

async function saveBlocker(e) {
  e.preventDefault();
  const f = $('#blocker-form');
  const b = { reason: f.elements.reason.value || (S.blKind === 'free' ? 'Frei' : ''), start: f.elements.start.value, end: f.elements.end.value || f.elements.start.value, soft: S.blKind === 'soft', free: S.blKind === 'free' };
  if (b.end < b.start) b.end = b.start;
  try {
    const res = S.blForm.id ? await api('PUT', '/api/blockers/' + S.blForm.id, b) : await api('POST', '/api/blockers', b);
    $('#dlg-blocker').close();
    setData(res);
    toast('Blocker gespeichert');
  } catch (err) { toast(err.message, true); }
}

// ---------------------------------------------------------------- Ereignisse
function findEvent(id) { return S.data.events.find((e) => e.id === id); }
function findBlocker(id) { return S.data.blockers.find((b) => b.id === id); }

function route() {
  const [view, query] = (location.hash.slice(1) || (isMobile() ? 'woche' : 'jahr')).split('?');
  S.view = ['woche', 'tag', 'leitstand', 'show', 'jahr', 'liste', 'todos', 'team', 'finanzen', 'einstellungen', 'mehr'].includes(view) ? view : 'jahr';
  if (S.view === 'show') {
    const q = new URLSearchParams(query || '');
    S.showEv = /^[a-v0-9]{1,64}$/.test(q.get('e') || '') ? q.get('e') : '';
    S.showLive = q.get('live') === '1';
  }
  if (S.view === 'tag' || S.view === 'leitstand') {
    const q = new URLSearchParams(query || '');
    S.dayEv = /^[a-v0-9]{1,64}$/.test(q.get('e') || '') ? q.get('e') : '';
    S.dayDate = L.isValidIso(q.get('d') || '') ? q.get('d') : '';
  }
  if (S.view === 'mehr' && !isMobile()) S.view = 'einstellungen';
  if (query && query.includes('google=ok')) { toast('Mit Google verbunden – Kalender wird angelegt'); history.replaceState(null, '', '#einstellungen'); pollGoogle(); }
  if (query && query.includes('google=fehler')) { toast('Google-Verbindung fehlgeschlagen', true); history.replaceState(null, '', '#einstellungen'); }
  render();
}

function closePop() { $('#day-pop').hidden = true; }

function bind() {
  let priv = false; try { priv = localStorage.getItem('privat') === '1'; } catch {}
  setPriv(priv);
  $('#priv-btn').onclick = () => setPriv(!document.body.classList.contains('privat'));
  document.addEventListener('keydown', (e) => {
    if ((e.key !== 'p' && e.key !== 'P') || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
    e.preventDefault(); setPriv(!document.body.classList.contains('privat'));
  });
  // Im offenen Event: Antippen der unscharfen Beträge zeigt sie – nur bis das Event geschlossen wird
  $('#fs-role').addEventListener('click', (e) => {
    const fs = $('#fs-role');
    if (!document.body.classList.contains('privat') || fs.classList.contains('reveal') || e.target.closest('.grid2')) return;
    fs.classList.add('reveal'); syncPriv();
  });
  window.addEventListener('hashchange', route);
  setTheme(getTheme());
  $('#theme-seg').addEventListener('click', (e) => { const b = e.target.closest('[data-theme-v]'); if (b) setTheme(b.dataset.themeV); });
  // Fahrtstrecke im Event
  $('#ev-route').addEventListener('click', async (e) => {
    const btn = e.currentTarget, f = $('#event-form');
    if (!S.data.settings.homeAddress) { toast('Bitte zuerst unter Einstellungen → Deine Angaben die Heimatadresse eintragen.', true); return; }
    btn.disabled = true; btn.textContent = '…';
    try {
      const km = await fetchRouteKm(readEventForm());
      f.elements['travel.km'].value = km * 2; f.elements['travel.kmAuto'].value = km;
      syncEventForm(); toast(`${km} km einfach · ${km * 2} km hin und zurück`);
    } catch (err) { toast(err.message, true); }
    finally { btn.disabled = false; btn.textContent = 'Berechnen'; }
  });
  $('#travel-route-note').addEventListener('click', (e) => {
    if (e.target.id !== 'ev-km-reset') return;
    const f = $('#event-form');
    f.elements['travel.km'].value = ''; f.elements['travel.kmAuto'].value = '';
    syncEventForm(); toast('km zurückgesetzt – wirksam nach „Speichern“');
  });
  // Berechnete Strecken der Liste zurücksetzen (von Hand eingetragene km bleiben)
  $('#tax-reset').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const todo = L.taxSummary(S.data.events, S.year, RATES(), FOREIGN()).rows.filter(({ t }) => t.kmAuto && t.km === t.kmAuto * 2).map((r) => r.ev);
    if (!todo.length) return;
    if (!confirm(`Berechnete km bei ${todo.length} ${todo.length === 1 ? 'Reise' : 'Reisen'} in ${S.year} zurücksetzen? Von Hand eingetragene km und Tickets bleiben.`)) return;
    btn.disabled = true; let ok = 0;
    for (const ev of todo) {
      try { const cur = findEvent(ev.id); S.data = await api('PUT', '/api/events/' + ev.id, { travel: { ...(cur.travel || {}), km: 0, kmAuto: 0 } }); ok++; } catch (err) { toast(err.message, true); break; }
    }
    btn.disabled = false; setData(S.data);
    toast(`${ok} ${ok === 1 ? 'Strecke' : 'Strecken'} zurückgesetzt`);
  });
  // Fehlende Strecken in der Reisekosten-Liste
  $('#tax-routes').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!S.data.settings.homeAddress) { toast('Bitte zuerst unter Einstellungen → Deine Angaben die Heimatadresse eintragen.', true); location.hash = '#einstellungen'; return; }
    const todo = L.taxSummary(S.data.events, S.year, RATES(), FOREIGN()).rows.filter(({ t }) => !t.km && !t.ticket).map((r) => r.ev);
    btn.disabled = true; let ok = 0; const bad = [];
    for (const ev of todo) {
      btn.textContent = `Berechne ${ok + bad.length + 1} von ${todo.length} …`;
      try {
        const km = await fetchRouteKm(ev);
        const cur = findEvent(ev.id);
        S.data = await api('PUT', '/api/events/' + ev.id, { travel: { ...(cur.travel || {}), km: km * 2, kmAuto: km } });
        ok++;
      } catch (err) { bad.push(ev.name); }
    }
    btn.disabled = false;
    setData(S.data);
    toast(`${ok} ${ok === 1 ? 'Strecke' : 'Strecken'} eingetragen` + (bad.length ? ` · nicht gefunden: ${bad.join(', ')}` : ''), !!bad.length);
  });
  for (const k of ['travel', 'material']) {
    $('#feat-' + k).addEventListener('change', async (e) => {
      const features = { ...(S.data.settings.features || {}), [k]: e.target.checked };
      try { setData(await api('PUT', '/api/settings', { features })); toast(e.target.checked ? 'Bereich eingeblendet' : 'Bereich ausgeblendet'); }
      catch (err) { e.target.checked = !e.target.checked; toast(err.message, true); }
    });
  }
  $('#year-prev').onclick = () => { S.year--; localStorage.setItem('year', S.year); render(); };
  $('#year-next').onclick = () => { S.year++; localStorage.setItem('year', S.year); render(); };
  $('#new-event').onclick = () => openEvent(blankEvent(defaultDate()));
  $('#new-blocker').onclick = () => openBlocker({ start: defaultDate(), end: defaultDate(), reason: '', soft: false });
  $('#google-pill').onclick = () => (location.hash = '#einstellungen');

  // Export-Menü
  const menu = $('#export-menu');
  $('#export-btn').onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; };
  const doExport = (e) => {
    const b = e.target.closest('[data-export]');
    if (!b) return;
    menu.hidden = true;
    const k = b.dataset.export, y = S.year;
    const local = S.data.mode !== 'cloud';
    if (k === 'pdf1' || k === 'pdf0') { window.open(`/export/pdf?year=${y}&prices=${k === 'pdf1' ? 1 : 0}`, '_blank'); toast(S.data.pdf ? 'PDF wird erstellt … Kopie im Exportordner' : 'Im Druckdialog „Als PDF sichern“ wählen'); }
    if (k === 'csv') { location.href = `/export/csv?year=${y}`; toast('CSV heruntergeladen' + (local ? ' – Kopie im Exportordner' : '')); }
    if (k === 'ics' || k === 'icsk') { location.href = '/export/ics' + (k === 'icsk' ? '?v=kompakt' : ''); toast('Kalenderdatei heruntergeladen – erneutes Importieren erzeugt keine Duplikate'); }
    if (k === 'taxxlsx') { location.href = `/export/reisekosten.xlsx?year=${y}`; toast('Excel heruntergeladen' + (local ? ' – Kopie im Exportordner' : '')); }
    if (k === 'taxpdf') { window.open(`/export/reisekosten.pdf?year=${y}`, '_blank'); toast(S.data.pdf ? 'PDF wird erstellt … Kopie im Exportordner' : 'Im Druckdialog „Als PDF sichern“ wählen'); }
  };
  menu.onclick = doExport;
  $('#export-row').onclick = doExport;
  $('#tax-export').onclick = doExport;
  $('#mehr-exports').onclick = doExport;
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.menu-wrap')) menu.hidden = true;
    if (!e.target.closest('#day-pop') && !e.target.closest('td[data-date]')) closePop();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closePop(); menu.hidden = true; } });

  // Warnungen
  $('#warnings').onclick = async (e) => {
    const ig = e.target.closest('[data-ignore]');
    if (ig) {
      const ev = findEvent(ig.dataset.ignore);
      const list = [...(ev.ignoredWarnings || []), ig.dataset.key];
      try { setData(await api('PUT', '/api/events/' + ev.id, { ignoredWarnings: list })); toast('Warnung ignoriert – im Event wieder einblendbar'); } catch (err) { toast(err.message, true); }
      return;
    }
    const b = e.target.closest('[data-ev]'); if (b) openEvent(findEvent(b.dataset.ev));
  };

  // Jahresansicht
  $('#year-agenda').onclick = (e) => {
    const a = e.target.closest('[data-agenda]');
    if (a) {
      const d = defaultDate(), sat = L.addDays(d, (6 - L.dow(d) + 7) % 7);
      return a.dataset.agenda === 'free' ? openBlocker({ start: sat, end: L.addDays(sat, 1), reason: 'Frei', free: true }) : openBlocker({ start: d, end: d, reason: '', soft: false });
    }
    const ev = e.target.closest('[data-ev]'); if (ev) return openEvent(findEvent(ev.dataset.ev));
    const bl = e.target.closest('[data-bl]'); if (bl) return openBlocker(findBlocker(bl.dataset.bl));
  };
  $('#week-body').addEventListener('click', async (e) => {
    const fb = e.target.closest('[data-fb]');
    if (fb) { const ev = findEvent(fb.dataset.fb); if (ev) openEvent(ev, null, 'fs-feedback'); return; }
    const sk = e.target.closest('[data-fb-skip]');
    if (sk) {
      const ev = findEvent(sk.dataset.fbSkip);
      if (!ev) return;
      sk.disabled = true;
      try { setData(await api('PUT', '/api/events/' + ev.id, { feedback: { ...(ev.feedback || {}), skip: true } })); }
      catch (err) { sk.disabled = false; toast(err.message, true); }
    }
  });
  $('#week-body').addEventListener('click', (e) => { const gt = e.target.closest('[data-goto]'); if (gt) { setTimeout(() => { const el = $('#' + gt.dataset.goto); el?.scrollIntoView({ block: 'center' }); $('#bk-pw1')?.focus(); }, 80); return; } const b = e.target.closest('[data-open]'); if (b) { e.preventDefault(); openEvent(findEvent(b.dataset.open)); } });
  $('#day-body').addEventListener('click', (e) => {
    const d = e.target.closest('[data-day]');
    if (d) { S.dayDate = d.dataset.day; history.replaceState(null, '', `#tag?e=${S.dayEv}&d=${S.dayDate}`); renderDay(); return; }
    const o = e.target.closest('[data-open-sec]');
    if (o) { const ev = findEvent(S.dayEv); if (ev) openEvent(ev, null, o.dataset.openSec || undefined); }
  });
  $('#day-body').addEventListener('change', (e) => { const t = e.target.closest('[data-tick]'); if (t) tickItem(t.dataset.tick, t.dataset.item, t.checked); });
  $('#ls-body').addEventListener('click', (e) => {
    const d = e.target.closest('[data-ls-day]');
    if (d) { S.dayDate = d.dataset.lsDay; history.replaceState(null, '', `#leitstand?e=${S.dayEv}&d=${S.dayDate}`); renderLeitstand(); return; }
    const f = e.target.closest('[data-ls-f]');
    if (f) { S.lsFilter = S.lsFilter === f.dataset.lsF ? '' : f.dataset.lsF; renderLeitstand(); return; }
    if (e.target.closest('[data-ls-edit]')) { openTeam(S.dayEv); setMailTab('plan'); return; }
    const no = e.target.closest('[data-note-open]');
    if (no) { S.noteOpen = no.dataset.noteOpen; renderLeitstand(); $(`[data-note-form="${no.dataset.noteOpen}"] input`)?.focus(); return; }
    if (e.target.closest('[data-note-close]')) { S.noteOpen = ''; renderLeitstand(); return; }
    const nd = e.target.closest('[data-note-del]');
    if (nd) { if (confirm('Kommentar löschen?')) lsNote(S.dayEv, { item: nd.dataset.noteItem, op: 'del', note: nd.dataset.noteDel }, nd); return; }
    const sh = e.target.closest('[data-ls-shift]');
    if (sh) { openShift(sh.dataset.lsShift); return; }
    if (e.target.closest('[data-ls-text]')) { copyDayText(); return; }
    if (e.target.closest('[data-ls-rebase]')) { rebaseDay(); return; }
    if (e.target.closest('[data-ls-print]')) printDay();
    const shs = e.target.closest('[data-ls-sheets]');
    if (shs) printDay(shs.dataset.lsSheets);
  });
  $('#shift-quick').addEventListener('click', (e) => { const b = e.target.closest('[data-min]'); if (b) { $('#shift-min').value = b.dataset.min; shiftPreview(); } });
  $('#shift-min').addEventListener('input', shiftPreview);
  $('#shift-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const min = Number($('#shift-min').value);
    if (!min) return;
    $('#dlg-shift').close();
    doShift(min);
  });
  $('#ls-body').addEventListener('submit', (e) => {
    const f = e.target.closest('[data-note-form]'); if (!f) return;
    e.preventDefault();
    const inp = f.querySelector('input'), text = inp.value.trim();
    if (text) lsNote(S.dayEv, { item: f.dataset.noteForm, text }, f.querySelector('button[type=submit]'));
  });
  $('#ls-body').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.lsDone) lsToggle(S.dayEv, t.dataset.lsDone, t.checked, t);
    else if (t.matches('[data-ls-open]')) { S.lsOpen = t.checked; renderLeitstand(); }
  });
  // „Jetzt/als Nächstes“ und „überfällig“ jede Minute neu – nicht, während ein Dialog offen ist
  setInterval(() => { if (S.view === 'leitstand' && S.data && !document.querySelector('dialog[open]') && !S.noteOpen) renderLeitstand(); }, 60000);
  $('#week-body').addEventListener('change', (e) => { const t = e.target.closest('[data-tick]'); if (t) tickItem(t.dataset.tick, t.dataset.item, t.checked); });
  let wasMobile = isMobile();
  window.addEventListener('resize', () => { if (isMobile() !== wasMobile) { wasMobile = isMobile(); render(); } });
  $('#year-grid').onclick = (e) => {
    const ev = e.target.closest('[data-ev]'); if (ev) return openEvent(findEvent(ev.dataset.ev));
    const bl = e.target.closest('[data-bl]'); if (bl) return openBlocker(findBlocker(bl.dataset.bl));
    const td = e.target.closest('td[data-date]'); if (!td) return;
    S.popDate = td.dataset.date;
    const pop = $('#day-pop');
    $('#day-pop-title').textContent = L.fmtWd(S.popDate) + L.toDate(S.popDate).getUTCFullYear();
    $('#pop-free').hidden = ![0, 6].includes(L.dow(S.popDate));
    pop.hidden = false;
    const x = Math.min(e.clientX, window.innerWidth - pop.offsetWidth - 10), y = Math.min(e.clientY, window.innerHeight - pop.offsetHeight - 10);
    pop.style.left = x + 'px'; pop.style.top = y + 'px';
  };
  $('#day-pop').onclick = (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    closePop();
    if (b.dataset.act === 'event') openEvent(blankEvent(S.popDate));
    else if (b.dataset.act === 'free') { const sat = L.dow(S.popDate) === 0 ? L.addDays(S.popDate, -1) : S.popDate; openBlocker({ start: sat, end: L.addDays(sat, 1), reason: 'Frei', free: true }); }
    else openBlocker({ start: S.popDate, end: S.popDate, reason: '', soft: false });
  };

  // Liste
  $('#list-filter').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { S.filter = b.dataset.f; renderList(); } };
  $('#list-search').oninput = (e) => { S.search = e.target.value; renderList(); };
  $('#event-table').addEventListener('click', (e) => {
    if (e.target.closest('select') || e.target.closest('a')) return;
    const tr = e.target.closest('tr[data-ev]'); if (tr) openEvent(findEvent(tr.dataset.ev));
  });
  $('#event-table').addEventListener('change', async (e) => {
    const sel = e.target.closest('select[data-field]'); if (!sel) return;
    const id = sel.closest('tr').dataset.ev, f = sel.dataset.field;
    if (f === 'status') {
      const ev = findEvent(id);
      if (!confirmZusage({ ...ev, status: sel.value }, ev.status)) { sel.value = ev.status; return; }
    }
    const body = f === 'hotel' ? { hotel: { status: sel.value } } : { [f]: sel.value };
    try { setData(await api('PUT', '/api/events/' + id, body)); toast('Gespeichert'); } catch (err) { toast(err.message, true); }
  });
  $('#blocker-table').onclick = (e) => { const tr = e.target.closest('tr[data-bl]'); if (tr) openBlocker(findBlocker(tr.dataset.bl)); };
  $('#money-table').onclick = (e) => { const tr = e.target.closest('tr[data-month]'); if (tr) { S.filter = 'all'; location.hash = '#liste'; } };

  // Event-Dialog
  const f = $('#event-form');
  // Material im Event
  const mBox = $('#ev-material');
  mBox.addEventListener('input', (e) => e.stopPropagation());
  mBox.addEventListener('change', (e) => { e.stopPropagation(); changeEventMaterial(e); });
  // Material in den Einstellungen
  $('#mat-add').onclick = () => addMaterial().catch((err) => toast(err.message, true));
  $('#loan-add').onclick = () => addLoan().catch((err) => toast(err.message, true));
  $('#extra-add').onclick = async () => {
    const t = L.todayIso(), date = t.startsWith(S.year) ? t : S.year + '-01-01';
    const id = newMid();
    await saveExtra([...(S.data.settings.extraIncome || []), { id, date, name: '', amount: 0, status: 'fest' }]);
    const inp = $(`#extra-table tr[data-xid="${id}"] [data-k=name]`); if (inp) inp.focus();
  };
  $('#extra-table').addEventListener('input', (e) => { if (e.target.dataset.k === 'name' || e.target.dataset.k === 'amount') { clearTimeout(extraTimer); extraTimer = setTimeout(() => saveExtra(), 700); } });
  $('#extra-table').addEventListener('change', (e) => { if (e.target.dataset.k === 'date' || e.target.dataset.k === 'status') saveExtra(); });
  $('#extra-table').addEventListener('click', (e) => {
    const id = e.target.dataset.xdel; if (!id) return;
    const x = (S.data.settings.extraIncome || []).find((y) => y.id === id);
    if (x && (x.name || x.amount) && !confirm(`„${x.name || 'Einnahme'}“ löschen?`)) return;
    saveExtra((S.data.settings.extraIncome || []).filter((y) => y.id !== id));
  });
  $('#mat-card').addEventListener('input', (e) => { clearTimeout(matTimer); matTimer = setTimeout(() => saveMaterialSettings(false), 700); });
  $('#mat-card').addEventListener('change', (e) => { if (e.target.matches('select, input[type=checkbox], input[type=date], #mat-buffer')) saveMaterialSettings(false); });
  $('#mat-card').addEventListener('click', async (e) => {
    const d = e.target.closest('[data-del]'), ld = e.target.closest('[data-ldel]');
    if (d) {
      const name = d.closest('tr').querySelector('[data-k=name]').value;
      if (!confirm(`„${name}“ löschen? Es verschwindet auch aus allen Events und Verleihen.`)) return;
      d.closest('tr').remove(); await saveMaterialSettings(true);
    }
    if (ld) { ld.closest('tr').remove(); await saveMaterialSettings(true); }
  });
  // Kalenderzeiten und Ortssuche haben eigene Handler
  const tBox = $('#ev-times');
  tBox.addEventListener('input', (e) => e.stopPropagation());
  tBox.addEventListener('change', (e) => { e.stopPropagation(); const t = e.target.closest('[data-tkey]'); if (t) setTime(t.dataset.tkey, t.dataset.part, t.value); });
  tBox.addEventListener('click', (e) => { const b = e.target.closest('[data-treset]'); if (b) { delete S.form.times[b.dataset.treset]; S.timesSig = ''; renderTimes(); } });
  $('#ev-venue-q').addEventListener('input', (e) => { e.stopPropagation(); venueSearch(e.target.value); });
  $('#ev-venue-q').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); venueSearch(e.target.value, true); }
    if (e.key === 'Escape' && !$('#ev-venue-res').hidden) { e.preventDefault(); e.stopPropagation(); $('#ev-venue-res').hidden = true; }
  });
  $('#ev-venue-go').onclick = () => venueSearch($('#ev-venue-q').value, true);
  $('#ev-venue-res').addEventListener('click', (e) => { const b = e.target.closest('[data-vi]'); if (b) pickVenue(S.venueResults[Number(b.dataset.vi)]); });
  $('#ev-rating').addEventListener('click', (e) => {
    const b = e.target.closest('[data-r]');
    if (!b) return;
    const r = Number(b.dataset.r);
    S.form.feedback.rating = S.form.feedback.rating === r ? 0 : r;
    syncEventForm();
  });
  $('#ev-extra-add').onclick = () => {
    if (S.form.extras.length >= 10) return toast('Höchstens 10 weitere Einnahmen pro Event.');
    S.form.extras.push({ id: Math.random().toString(36).slice(2, 10), name: '', amount: '' });
    renderEventExtras(); syncEventForm();
    $('#ev-extras .extra-row:last-child input').focus();
  };
  $('#ev-extras').addEventListener('input', (e) => {
    const row = e.target.closest('.extra-row'), k = e.target.dataset.k;
    if (!row || !k) return;
    e.stopPropagation();
    S.form.extras[Number(row.dataset.i)][k] = e.target.value;
    syncEventForm();
  });
  $('#ev-extras').addEventListener('click', (e) => {
    const b = e.target.closest('[data-xdel]');
    if (!b) return;
    S.form.extras.splice(Number(b.dataset.xdel), 1);
    renderEventExtras(); syncEventForm();
  });
  $('#ev-doc-add').onclick = () => {
    if (S.form.docs.links.length >= 20) return toast('Höchstens 20 Dokumente pro Event.');
    S.form.docs.links.push({ id: Math.random().toString(36).slice(2, 10), name: '', url: '' });
    renderEventDocs(); syncEventForm();
    $('#ev-docs .doc-row:last-child input').focus();
  };
  $('#ev-docs').addEventListener('input', (e) => {
    const row = e.target.closest('.doc-row'), k = e.target.dataset.k;
    if (!row || !k) return;
    S.form.docs.links[Number(row.dataset.i)][k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    e.target.classList.toggle('bad', k === 'url' && !!e.target.value.trim() && !isHttps(e.target.value));
    syncEventForm();
  });
  $('#ev-docs').addEventListener('change', (e) => {
    if (e.target.dataset.k === 'url') renderEventDocs();
    if (e.target.dataset.k === 'guest') { const row = e.target.closest('.doc-row'); S.form.docs.links[Number(row.dataset.i)].guest = e.target.checked; syncEventForm(); }
  });
  $('#ev-docs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    S.form.docs.links.splice(Number(b.dataset.del), 1);
    renderEventDocs(); syncEventForm();
  });
  // Halb ausgefülltes Datum löst kein input-Ereignis aus: Knopf „Kein Meldeschluss“ auch nach Tasten/Verlassen aktualisieren
  for (const ev of ['keyup', 'blur', 'wheel']) f.elements.meldeschluss.addEventListener(ev, () => { $('#ev-ms-clear').hidden = !(f.elements.meldeschluss.value || f.elements.meldeschluss.validity.badInput); });
  $('#ev-ms-clear').onclick = () => { f.elements.meldeschluss.value = ''; f.elements.meldeschluss.dispatchEvent(new Event('input', { bubbles: true })); syncEventForm(); };
  $('#ev-venue-clear').onclick = () => { for (const k of ['name', 'address', 'mapsUrl']) f.elements['venue.' + k].value = ''; syncEventForm(); };
  f.addEventListener('input', (e) => {
    syncEventForm();
  });
  f.addEventListener('change', (e) => {
    if (e.target.name === 'hotel.room' && e.target.value && !f.elements['hotel.from'].value) {
      const o = readEventForm(), first = L.firstDay(o), last = L.lastDay(o);
      f.elements['hotel.from'].value = o.anreise || first === last ? L.addDays(first, -1) : first;
      f.elements['hotel.to'].value = last;
    }
    syncEventForm();
  });
  f.addEventListener('submit', saveEvent);
  // Abschnitte auf- und zuklappen
  const foldToggle = (lg) => setFold(lg.parentElement, lg.parentElement.classList.contains('folded'));
  f.addEventListener('click', (e) => { const lg = e.target.closest('fieldset[data-fold] > legend'); if (lg) foldToggle(lg); });
  f.addEventListener('keydown', (e) => { const lg = e.target.closest('fieldset[data-fold] > legend'); if (lg && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); foldToggle(lg); } });
  $('#tax-table').addEventListener('click', (e) => { const r = e.target.closest('[data-tax]'); const ev = r && findEvent(r.dataset.tax); if (ev) openEvent(ev, null, 'fs-travel'); });
  $('#feed-box').addEventListener('click', feedAction);
  $('#feed-box').addEventListener('click', (e) => { if (e.target.closest('[data-export]')) doExport(e); });
  $('#mehr-blocker').onclick = () => $('#new-blocker').click();
  $('#view-einstellungen').addEventListener('click', (e) => {
    const h = e.target.closest('.m-fold > h2');
    if (h) h.parentElement.classList.toggle('m-folded');
  });
  $('#ev-conflicts').addEventListener('click', (e) => {
    const add = e.target.closest('[data-ign-add]'), del = e.target.closest('[data-ign-del]');
    if (add) S.form.ignoredWarnings = [...new Set([...S.form.ignoredWarnings, add.dataset.ignAdd])];
    if (del) {
      const key = del.dataset.ignDel;
      S.form.ignoredWarnings = S.form.ignoredWarnings.filter((k) => k !== key);
      // Bei Paar-Warnungen kann die Ignorierung auch am anderen Event hängen
      const otherId = key.slice(2), other = findEvent(otherId);
      if (other && S.form.id && (other.ignoredWarnings || []).includes(key[0] + ':' + S.form.id)) {
        api('PUT', '/api/events/' + otherId, { ignoredWarnings: other.ignoredWarnings.filter((k) => k !== key[0] + ':' + S.form.id) })
          .then((d) => { S.data = d; S.conf = L.conflicts(d.events, d.blockers, null, d.settings); syncEventForm(); }).catch((err) => toast(err.message, true));
      }
    }
    if (add || del) syncEventForm();
  });
  const seg = (sel, apply) => $(sel).addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { apply(b.dataset.v); syncEventForm(); } });
  seg('#ev-status', (v) => (S.form.status = v));
  $('#bl-kind').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) setBlKind(b.dataset.v); };
  seg('#ev-hotel', (v) => (S.form.hotel.status = v));
  seg('#ev-invoice', (v) => (S.form.invoice = v));
  $$('[data-reset]').forEach((b) => (b.onclick = () => { f.elements[b.dataset.reset].value = ''; syncEventForm(); }));
  wireMailDialog();
  wireTeamView();
  $('#ev-delete').onclick = async () => {
    if (!confirm(`„${S.form.name}“ wirklich löschen?`)) return;
    try {
      const res = await api('DELETE', '/api/events/' + S.form.id); $('#dlg-event').close(); setData(res);
      toast('Gelöscht', false, { label: 'Rückgängig', fn: async () => { try { setData(await api('POST', '/api/restore-event')); toast('Wiederhergestellt'); } catch (err) { toast(err.message, true); } } });
    } catch (err) { toast(err.message, true); }
  };
  $('#ev-nextyear').onclick = () => {
    const o = readEventForm();
    // gleicher Wochentag, möglichst nah am selben Datum im Folgejahr (52 oder 53 Wochen)
    const target = (Number(o.start.slice(0, 4)) + 1) + o.start.slice(4);
    const wk = Math.abs(L.diffDays(L.addDays(o.start, 364), target)) <= Math.abs(L.diffDays(L.addDays(o.start, 371), target)) ? 364 : 371;
    const sh = (d) => (d && L.isValidIso(d) ? L.addDays(d, wk) : d);
    const y0 = o.start.slice(0, 4), y1 = String(Number(y0) + 1);
    const yr = (t) => String(t || '').replace(new RegExp(y0, 'g'), y1);
    const times = {};
    for (const [k, v] of Object.entries(o.times || {})) times[k === 'anreise' ? k : sh(k)] = v;
    const copy = {
      ...o, id: null, name: o.name.replace(new RegExp(y0, 'g'), y1).replace(new RegExp("'" + y0.slice(2) + '\\b', 'g'), "'" + y1.slice(2)),
      start: sh(o.start), end: sh(o.end), meldeschluss: sh(o.meldeschluss), times, status: 'angefragt',
      invoice: 'offen', ignoredWarnings: [], checklist: null, vlLink: '',
      material: (o.material || []).map((x) => ({ ...x, packed: false, back: false })),
      report: { ...blankEvent().report }, travel: travelCopy(o.travel), docs: { folder: '', folder2: '', links: [] }, feedback: {},
      notes: o.feedback && o.feedback.better ? `Vom letzten Mal (${y0}): ${o.feedback.better}` + (o.notes ? '\n\n' + o.notes : '') : o.notes,
      hotel: { ...o.hotel, from: sh(o.hotel.from), to: sh(o.hotel.to) },
      team: (o.team || []).map((m) => ({ ...m, from: sh(m.from), to: sh(m.to) })),
      plan: (o.plan || []).map((x) => ({ ...x, d: sh(x.d) })), planDone: {}, planNotes: {},
      dayStart: Object.fromEntries(Object.entries(o.dayStart || {}).map(([d, t]) => [sh(d), t])),
      mail: o.mail ? { ...o.mail, resultsLink: '', subject: yr(o.mail.subject), greeting: yr(o.mail.greeting), intro: yr(o.mail.intro),
        custom: Object.fromEntries(Object.entries(o.mail.custom || {}).map(([k, v]) => [k, yr(v)])) } : null,
    };
    $('#dlg-event').close();
    S.year = Number(copy.start.slice(0, 4));
    render();
    openEvent(copy, 'Fürs nächste Jahr (als Anfrage)');
  };
  $('#ev-duplicate').onclick = () => {
    const o = readEventForm();
    const copy = { ...o, id: null, invoice: 'offen', ignoredWarnings: [], checklist: null, travel: travelCopy(o.travel), docs: { folder: '', folder2: '', links: [] }, feedback: {}, hotel: { ...o.hotel, room: '', from: '', to: '' } };
    $('#dlg-event').close();
    openEvent(copy, 'Event duplizieren');
  };

  // Checkliste im Event-Dialog (eigene Eingaben, nicht Teil des Event-Formulars)
  const clBox = $('#ev-cl');
  clBox.addEventListener('click', (e) => {
    const nw = e.target.closest('[data-cl-new]');
    if (nw) {
      const key = nw.dataset.clNew;
      const cur = S.form.checklist;
      if (cur && cur.items.some((x) => x.done || x.custom) && !confirm('Die bisherige Checkliste mit allen Häkchen ersetzen?')) return;
      return changeChecklist((cl) => {
        cl.template = key;
        cl.items = L.checklistTemplate(S.data.settings, key, formProbe()).map((t) => ({ ...t, done: false, date: '' }));
      });
    }
    if (e.target.closest('[data-cl-reset]')) {
      if (!confirm('Checkliste auf die aktuelle Vorlage zurücksetzen? Häkchen und eigene Punkte gehen verloren.')) return;
      const key = L.hasTemplate(S.data.settings, S.form.role) && (S.data.settings.checklists[S.form.role] || []).length ? S.form.role : S.form.checklist.template;
      return changeChecklist((cl) => {
        cl.template = key;
        cl.items = L.checklistTemplate(S.data.settings, key, formProbe()).map((t) => ({ ...t, done: false, date: '' }));
      });
    }
    const topen = e.target.closest('.cl-topen');
    if (topen) { const id = topen.closest('[data-id]').dataset.id; return changeChecklist((cl) => { const it = cl.items.find((x) => x.id === id); if (it) it.date = ''; }); }
    const del = e.target.closest('.cl-del');
    if (del) { const id = del.closest('[data-id]').dataset.id; return changeChecklist((cl) => { cl.items = cl.items.filter((x) => x.id !== id); }); }
    if (e.target.id === 'cl-new-add') {
      const text = $('#cl-new-text').value.trim(), date = $('#cl-new-date').value;
      if (!text) { toast('Bitte eine Aufgabe eingeben', true); return; }
      return changeChecklist((cl, ev) => {
        const it = { id: 'c' + Date.now().toString(32) + Math.floor(Math.random() * 1e4).toString(32), text, anchor: 'wk', offset: -7, custom: true, done: false, date: '' };
        if (date) setItemDate(it, date, ev);
        cl.items.push(it);
      });
    }
  });
  clBox.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (e.target.id === 'cl-new-text') { e.preventDefault(); $('#cl-new-add').click(); }
    else if (e.target.classList.contains('cl-text-in')) { e.preventDefault(); e.target.blur(); }
  });
  clBox.addEventListener('change', (e) => {
    e.stopPropagation(); // nicht das Event-Formular neu einlesen
    const li = e.target.closest('[data-id]'); if (!li) return;
    const id = li.dataset.id;
    changeChecklist((cl, ev) => {
      const it = cl.items.find((x) => x.id === id); if (!it) return false;
      if (e.target.classList.contains('cl-done')) { it.done = e.target.checked; if (it.done) it.doneAt = new Date().toISOString(); else delete it.doneAt; }
      else if (e.target.classList.contains('cl-text-in')) { const t = e.target.value.trim(); if (!t || t === it.text) return false; it.text = t; }
      else if (e.target.classList.contains('cl-date')) { if (!e.target.value) return false; setItemDate(it, e.target.value, ev); }
      else if (e.target.classList.contains('cl-time')) { if (!e.target.value) return false; it.time = e.target.value; }
      else if (e.target.classList.contains('cl-tdate')) { it.date = L.isValidIso(e.target.value) ? e.target.value : ''; if (it.date && !it.time) it.time = '19:00'; }
      else return false;
    });
  });
  clBox.addEventListener('input', (e) => e.stopPropagation());
  $('#ev-guests').addEventListener('click', (e) => { if (e.target.closest('button')) guestAction(e); });
  // Termin-Einladungen
  $('#ev-invite').addEventListener('click', inviteAction);
  $('#ev-sync').addEventListener('click', syncAction);
  $('#inbox-body').addEventListener('click', inboxAction);
  $('#inbox-btn').onclick = () => { renderInbox(); $('#dlg-inbox').showModal(); };
  $('#ev-guests').addEventListener('change', (e) => { if (e.target.matches('input[type=checkbox][data-g], input[type=checkbox][data-t], select[data-g]')) guestAction(e); });
  $('#ev-guests').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (e.target.id === 'guest-name') { e.preventDefault(); $('#guest-add').click(); }
    if (e.target.id === 'gtodo-text') { e.preventDefault(); $('#gtodo-add').click(); }
  });

  // To-do-Ansicht
  $('#todo-event').onchange = (e) => { S.todoEvent = e.target.value; S.todoDone = S.todoEvent !== 'all'; renderTodos(); paintBars($('#todo-body')); };
  $('#todo-done').onchange = (e) => { S.todoDone = e.target.checked; renderTodos(); paintBars($('#todo-body')); };
  $('#todo-body').addEventListener('change', (e) => {
    const t = e.target.closest('[data-tick]'); if (t) tickItem(t.dataset.tick, t.dataset.item, t.checked);
    const r = e.target.closest('[data-report]'); if (r) setReportDone(r.dataset.report, r.checked);
    const ds = e.target.dataset;
    if (ds.pack) { const ev = findEvent(ds.pack); quickUpdate(ev.id, { material: ev.material.map((x) => ({ ...x, packed: true })) }, 'Alles eingepackt ✓'); }
    if (ds.back) { const ev = findEvent(ds.back); quickUpdate(ev.id, { material: ev.material.map((x) => ({ ...x, back: true })) }, 'Alles zurück ✓'); }
    if (ds.invoice) quickUpdate(ds.invoice, { invoice: 'gestellt' }, 'Rechnung als gestellt markiert ✓');
    if (ds.loanback) api('PUT', '/api/settings', { loans: S.data.settings.loans.map((l) => (l.id === ds.loanback ? { ...l, back: true } : l)) }).then((d) => { setData(d); toast('Zurück ✓'); }).catch((err) => toast(err.message, true));
  });
  $('#todo-body').addEventListener('click', (e) => { const c = e.target.closest('[data-copy]'); if (c) copyReportRow(findEvent(c.dataset.copy)); });
  $('#ev-report-copy').onclick = () => copyReportRow(readEventForm());
  $('#todo-body').addEventListener('click', (e) => { const b = e.target.closest('[data-open]'); if (b) { e.preventDefault(); openEvent(findEvent(b.dataset.open)); } });

  // Eigene Rollen
  $('#role-add').onclick = () => {
    const roles = readRoles();
    if (roles.filter((r) => r.custom).length >= L.ROLE_MAX) { toast(`Höchstens ${L.ROLE_MAX} eigene Rollen.`, true); return; }
    const r = { id: newRoleId(), name: '', rate: 0, aufbauRate: 0, custom: true };
    renderRoleTable([...roles, r]);
    S.tpl = S.tpl || JSON.parse(JSON.stringify(S.data.settings.checklists)); S.tpl[r.id] = []; S.tplDirty = true; S.tplKey = r.id;
    S.dtpl = S.dtpl || JSON.parse(JSON.stringify(S.data.settings.dayTpls || {}));
    markSettingsDirty(true); renderTemplates();
    $(`#price-table tr[data-role-row="${r.id}"] [data-k="name"]`).focus();
  };
  $('#price-table').addEventListener('click', (e) => {
    const b = e.target.closest('[data-role-del]'); if (!b) return;
    const id = b.dataset.roleDel, roles = readRoles(), r = roles.find((x) => x.id === id);
    const used = S.data.events.filter((ev) => ev.role === id).length;
    if (used) { toast(`„${r.name}“ ist noch bei ${used} ${used === 1 ? 'Event' : 'Events'} eingetragen. Ändere dort zuerst die Rolle.`, true); return; }
    if ((r.name || (S.tpl && S.tpl[id] && S.tpl[id].length)) && !confirm(`Rolle „${r.name || 'ohne Namen'}“ mit ihrer Checklisten-Vorlage löschen? Wirksam nach „Einstellungen speichern“.`)) return;
    renderRoleTable(roles.filter((x) => x.id !== id));
    if (S.tpl) { S.tpl = Object.fromEntries(Object.entries(S.tpl).filter(([k]) => k !== id)); S.tplDirty = true; }
    if (S.dtpl) S.dtpl = Object.fromEntries(Object.entries(S.dtpl).filter(([k]) => k !== id));
    markSettingsDirty(true); renderTemplates();
  });
  $('#price-table').addEventListener('input', (e) => { if (e.target.matches('[data-k="name"]')) renderTemplates(); });

  // Vorlagen
  $('#tpl-seg').onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) { S.tplKey = b.dataset.t; renderTemplates(); if (S.tplKind === 'day') renderDayTpl(); } };
  $('#tpl-kind').onclick = (e) => { const b = e.target.closest('[data-k]'); if (b) setTplKind(b.dataset.k); };
  $('#dtpl-disc').onclick = (e) => { const b = e.target.closest('[data-dd]'); if (b) { S.dtplDisc = b.dataset.dd; setTplKind(S.tplKind || 'prep'); } };
  const dtDirty = () => { S.tplDirty = true; markSettingsDirty(!!S.setDirty); };
  $('#dtpl-list').addEventListener('input', (e) => {
    const row = e.target.closest('.dtpl-row'), k = e.target.dataset.k;
    if (!row || (k !== 'text' && k !== 'pos')) return;
    S.dtpl[dtKey()][Number(row.dataset.i)][k] = e.target.value; dtDirty();
  });
  $('#dtpl-list').addEventListener('change', (e) => {
    const row = e.target.closest('.dtpl-row'), k = e.target.dataset.k;
    if (!row || !['mode', 't', 'off'].includes(k)) return;
    const it = S.dtpl[dtKey()][Number(row.dataset.i)];
    if (k === 'mode') { it.mode = e.target.value; if (it.mode === 'rel') it.off = Number(it.off) || 0; }
    else if (k === 't') it.t = L.TIME_RE.test(e.target.value) ? e.target.value : '';
    else it.off = Math.max(-720, Math.min(720, Math.round(Number(e.target.value) || 0)));
    dtDirty(); renderDayTpl();
  });
  $('#dtpl-list').addEventListener('click', (e) => {
    const row = e.target.closest('.dtpl-row'); if (!row) return;
    const list = S.dtpl[dtKey()], i = Number(row.dataset.i);
    if (e.target.closest('[data-kind]')) { list[i].todo = !list[i].todo; dtDirty(); renderDayTpl(); return; }
    if (e.target.closest('[data-del]')) { list.splice(i, 1); dtDirty(); renderDayTpl(); return; }
    const mv = e.target.closest('[data-mv]');
    if (mv) { const j = i + Number(mv.dataset.mv); if (j >= 0 && j < list.length) { [list[i], list[j]] = [list[j], list[i]]; dtDirty(); renderDayTpl(); } }
  });
  $('#dtpl-add').onclick = () => {
    (S.dtpl[dtKey()] = S.dtpl[dtKey()] || []).push({ id: rid(), text: '', todo: true, mode: 'rel', t: '', off: -30, pos: '' });
    dtDirty(); renderDayTpl(); $$('#dtpl-list [data-k="text"]').pop()?.focus();
  };
  const tplRead = (e) => { const tr = e.target.closest('tr[data-i]'); if (tr) readTplRow(tr); };
  $('#tpl-table').addEventListener('input', tplRead);
  $('#tpl-table').addEventListener('change', tplRead);
  $('#tpl-table').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-i]'); if (!tr) return;
    const list = S.tpl[ptKey()], i = Number(tr.dataset.i);
    if (e.target.closest('[data-del]')) { list.splice(i, 1); S.tplDirty = true; renderTemplates(); }
    const mv = e.target.closest('[data-mv]');
    if (mv) { const j = i + Number(mv.dataset.mv); if (j >= 0 && j < list.length) { [list[i], list[j]] = [list[j], list[i]]; S.tplDirty = true; renderTemplates(); } }
  });
  $('#tpl-add').onclick = () => {
    S.tpl[ptKey()].push({ id: 'n' + Date.now().toString(32), text: 'Neue Aufgabe', anchor: 'wk', offset: S.dtplDisc ? -1 : -7 });
    S.tplDirty = true; renderTemplates();
    const rows = $$('#tpl-table tr[data-i] input[data-k="text"]'); const last = rows[rows.length - 1]; last.focus(); last.select();
  };
  $('#tpl-reset').onclick = () => {
    const tname = (readRoles().find((r) => r.id === S.tplKey) || {}).name || '';
    if (!confirm(L.DEFAULT_CHECKLISTS[S.tplKey] ? `Vorlage ${tname} auf den Standard zurücksetzen? Wirksam nach „Einstellungen speichern“.` : `Alle Punkte der Vorlage ${tname} entfernen? Wirksam nach „Einstellungen speichern“.`)) return;
    S.tpl[S.tplKey] = JSON.parse(JSON.stringify(L.DEFAULT_CHECKLISTS[S.tplKey] || [])); S.tplDirty = true; renderTemplates();
  };

  // Blocker-Dialog
  $('#blocker-form').addEventListener('submit', saveBlocker);
  $('#blocker-form').elements.start.addEventListener('change', (e) => {
    const end = $('#blocker-form').elements.end;
    if (!end.value || end.value < e.target.value) end.value = e.target.value;
  });
  $('#bl-delete').onclick = async () => {
    if (!confirm('Blocker wirklich löschen?')) return;
    try { const res = await api('DELETE', '/api/blockers/' + S.blForm.id); $('#dlg-blocker').close(); setData(res); toast('Gelöscht'); } catch (err) { toast(err.message, true); }
  };
  $$('[data-close]').forEach((b) => (b.onclick = () => (b.closest('dialog').id === 'dlg-event' ? closeEventDialog() : b.closest('dialog').close())));
  $('#dlg-event').addEventListener('cancel', (e) => { e.preventDefault(); closeEventDialog(); });

  // Einstellungen
  $('#save-settings').onclick = saveSettings;
  $('#mailtpl-reset').onclick = () => { for (const k of MAILTPL_KEYS) $('#set-mail-' + k).value = L.MAIL_DEFAULTS[k]; markSettingsDirty(true); };
  const onSetInput = (e) => { if (e.target.matches(SET_FIELDS)) markSettingsDirty(true); };
  $('#view-einstellungen').addEventListener('input', onSetInput);
  $('#view-einstellungen').addEventListener('change', onSetInput);
  $('#rate-add').onclick = () => {
    const rates = readRates(), last = rates[rates.length - 1] || L.TAX_RATES[0];
    const next = String(Number(L.todayIso().slice(0, 4)) + 1) + '-01-01';
    rates.push({ ...last, from: rates.some((r) => r.from === next) ? '' : next });
    renderRates(rates);
    markSettingsDirty(true);
    document.querySelector('#rate-table tbody tr:last-child [data-k="from"]').focus();
  };
  $('#rate-table').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rate-del]');
    if (!b) return;
    const rates = readRates(), i = Number(b.dataset.rateDel), r = rates[i];
    if (r.from && r.from <= L.todayIso() && !confirm(`Die Pauschale ab ${L.fmtY(r.from)} gilt schon für vergangene Reisen. Löschen ändert deren Berechnung (auch in alten Steuerlisten). Trotzdem löschen?`)) return;
    rates.splice(i, 1);
    renderRates(rates);
    markSettingsDirty(true);
  });
  $('#foreign-add').onclick = () => {
    const list = readForeign();
    list.push({ name: '', from: L.todayIso().slice(0, 4) + '-01-01', full: 0, partial: 0 });
    renderForeign(list);
    markSettingsDirty(true);
    document.querySelector('#foreign-table tbody tr:last-child [data-k="name"]').focus();
  };
  $('#foreign-table').addEventListener('click', (e) => {
    const b = e.target.closest('[data-foreign-del]');
    if (!b) return;
    const list = readForeign(), i = Number(b.dataset.foreignDel), r = list[i];
    const used = r.name && S.data.events.some((ev) => ev.travel && ev.travel.country === r.name && L.lastDay(ev) >= r.from);
    if (used && !confirm(`„${r.name}“ ab ${L.fmtY(r.from)} wird von Events verwendet. Löschen ändert deren Berechnung (auch in alten Steuerlisten). Trotzdem löschen?`)) return;
    list.splice(i, 1);
    renderForeign(list);
    markSettingsDirty(true);
  });
  $('#settings-discard').onclick = () => { S.tplDirty = false; S.tpl = null; S.dtpl = null; markSettingsDirty(false); fillSettingsForm(S.data.settings); renderTemplates(); if (S.tplKind === 'day') renderDayTpl(); };
  $('#session-relogin').onclick = relogin;
  $('#session-later').onclick = () => $('#dlg-session').close();
  window.addEventListener('beforeunload', (e) => { if (S.setDirty || S.tplDirty) { e.preventDefault(); e.returnValue = ''; } });
  $('#import-btn').onclick = () => $('#import-file').click();
  $('#backup-form').onsubmit = setBackupPassword;
  $('#bk-send').onclick = async () => {
    const btn = $('#bk-send'); btn.disabled = true;
    try { setData(await api('POST', '/api/backup/send')); toast('Sicherung verschickt'); } catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  };
  $('#import-file').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      let raw = JSON.parse(await f.text());
      if (raw && raw.app === 'saisonplaner-backup') {
        const pw = await askPassword(f.name);
        if (!pw) return;
        raw = await decryptBackup(raw, pw);
      }
      const n = Array.isArray(raw.events) ? raw.events.length : 0, b = Array.isArray(raw.blockers) ? raw.blockers.length : 0;
      if (!confirm(`Sicherung „${f.name}“ einspielen?\n${n} Events und ${b} Blocker ersetzen ALLE aktuellen Daten und Einstellungen.`)) return;
      const res = await api('POST', '/api/import', raw);
      setData(res);
      toast(`Eingespielt: ${res.imported.events} Events, ${res.imported.blockers} Blocker`, false, { label: 'Rückgängig', fn: async () => { try { setData(await api('POST', '/api/import/undo')); toast('Stand vor dem Import wiederhergestellt'); } catch (err) { toast(err.message, true); } } });
    } catch (err) { toast('Import fehlgeschlagen: ' + err.message, true); }
  };
  $('#google-body').addEventListener('click', async (e) => {
    const id = e.target.id;
    try {
      if (id === 'g-save') { S.showGoogleForm = false; setData(await api('POST', '/api/google/config', { clientId: $('#g-id').value, clientSecret: $('#g-secret').value })); toast('Gespeichert – jetzt verbinden'); }
      if (id === 'g-reset') { S.showGoogleForm = true; renderGoogleCard(); }
      if (id === 'g-sync') { e.target.disabled = true; e.target.textContent = 'Synchronisiere …'; setData(await api('POST', '/api/google/sync')); toast(S.data.google.lastError ? 'Sync fehlgeschlagen: ' + S.data.google.lastError : 'Synchronisiert: ' + S.data.google.lastResult, !!S.data.google.lastError); }
      if (id === 'g-disconnect') { if (confirm('Verbindung zu Google trennen? Der Kalender „Saisonplanung“ bleibt in Google bestehen.')) setData(await api('POST', '/api/google/disconnect')); }
    } catch (err) { toast(err.message, true); }
  });
  $('#google-body').addEventListener('change', async (e) => {
    if (e.target.id === 'g-tasks') { try { setData(await api('PUT', '/api/settings', { googleTasks: e.target.checked })); toast(e.target.checked ? 'Aufgaben eingeschaltet' : 'Aufgaben ausgeschaltet'); } catch (err) { toast(err.message, true); } return; }
    if (e.target.id === 'g-kompakt') { try { setData(await api('PUT', '/api/settings', { googleKompakt: e.target.checked })); toast('Google-Kalender wird umgestellt – kann ein paar Minuten dauern'); } catch (err) { toast(err.message, true); } return; }
    if (e.target.id === 'g-auto') { try { setData(await api('PUT', '/api/settings', { googleAutoSync: e.target.checked })); toast('Gespeichert'); } catch (err) { toast(err.message, true); } }
  });
}

async function saveSettings() {
  const st = S.data.settings;
  const roles = readRoles();
  const names = roles.map((r) => r.name.toLowerCase());
  const badRole = roles.find((r) => r.custom && (!r.name || names.indexOf(r.name.toLowerCase()) !== names.lastIndexOf(r.name.toLowerCase())));
  if (badRole) { toast(badRole.name ? `Die Rolle „${badRole.name}“ gibt es doppelt.` : 'Bitte jeder eigenen Rolle einen Namen geben.', true); $('#price-table').scrollIntoView({ block: 'center' }); return; }
  const rates = readRates(), rErr = ratesError(rates);
  if (rErr) { toast(rErr, true); $('#rates-card').scrollIntoView({ block: 'center' }); return; }
  const foreign = readForeign(), fErr = foreignError(foreign);
  if (fErr) { toast(fErr, true); $('#foreign-card').scrollIntoView({ block: 'center' }); return; }
  try {
    setData(await api('PUT', '/api/settings', {
      roles, anreiseFee: Number($('#set-anreise').value) || 0, state: $('#set-state').value,
      calendar: { angefragt: $('#set-cal-angefragt').checked, info: $('#set-cal-info').checked, blocker: $('#set-cal-blocker').checked,
        dayFrom: $('#set-cal-dayFrom').value, dayTo: $('#set-cal-dayTo').value, arrFrom: $('#set-cal-arrFrom').value, arrTo: $('#set-cal-arrTo').value },
      exportDir: $('#set-exportdir').value,
      checklists: S.tpl || st.checklists,
      dayTpls: S.dtpl ? Object.fromEntries(Object.entries(S.dtpl).map(([k, v]) => [k, v.filter((x) => x.text.trim())])) : st.dayTpls || {},
      reportLink: $('#set-reportlink').value.trim(),
      mailTpl: Object.fromEntries(MAILTPL_KEYS.map((k) => [k, $('#set-mail-' + k).value])),
      myName: $('#set-myname').value.trim(),
      homeAddress: $('#set-home').value.trim(),
      taxRates: rates,
      foreignRates: foreign,
      timeZone: $('#set-tz').value,
    }));
    S.tplDirty = false;
    markSettingsDirty(false);
    fillSettingsForm(S.data.settings);
    renderTemplates(); if (S.tplKind === 'day') renderDayTpl();
    toast('Einstellungen gespeichert');
  } catch (err) { toast(err.message, true); }
}

function defaultDate() {
  const t = L.todayIso();
  return t.startsWith(String(S.year)) ? t : S.year + '-01-01';
}

// ---------------------------------------------------------------- Lebenszeichen an den Server
async function ping() {
  try {
    const r = await api('POST', '/api/ping');
    if (S.data && JSON.stringify(r.google) !== JSON.stringify(S.data.google)) {
      S.data.google = r.google;
      renderGooglePill();
      if (S.view === 'einstellungen') renderGoogleCard();
    }
    return r.google;
  } catch { return null; }
}
async function pollGoogle() {
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const g = await ping();
    if (g && !g.syncing && g.lastSync) break;
  }
}

// Clon mit mehreren Personen: Hinweis zur Datentrennung einmal je Person und Gerät
function multiNotice() {
  if (!S.data.multiUser) return;
  const key = 'planer:multi-ok2:' + (S.data.user || ''); // 2: Hinweis zu Termin-Einladungen ergänzt
  if (localStorage.getItem(key)) return;
  if (S.data.operator) $('#multi-operator').textContent = S.data.operator;
  const d = $('#dlg-multi');
  d.addEventListener('close', () => localStorage.setItem(key, '1'), { once: true });
  d.showModal();
}

async function init() {
  bind();
  try {
    const d = await api('GET', '/api/data');
    L.setTimeZone(d.settings.timeZone); // leer = Systemzeit dieses Geräts
    const saved = Number(localStorage.getItem('year'));
    const today = L.todayIso();
    const upcoming = L.sortEvents(d.events).find((e) => L.lastDay(e) >= today);
    S.year = saved || (upcoming ? Number(upcoming.start.slice(0, 4)) : new Date().getFullYear());
    S.data = d;
    S.conf = L.conflicts(d.events, d.blockers, null, d.settings);
    route();
    restoreDraft();
    multiNotice();
    loadZeitplanLinks();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadZeitplanLinks(); });
    if (d.google.syncing) pollGoogle();
    // Gerätezone dem Server melden (für „heute“ bei Erinnerungen und Google Aufgaben), nur wenn sie sich geändert hat
    const dev = L.deviceTimeZone();
    if (dev && dev !== d.settings.deviceTz) api('PUT', '/api/settings', { deviceTz: dev }).then((x) => { S.data.settings.deviceTz = x.settings.deviceTz; }).catch(() => {});
  } catch (err) { toast('Server nicht erreichbar: ' + err.message, true); }
  ping();
  setInterval(ping, S.data && S.data.mode === 'cloud' ? 120000 : 30000);
  window.addEventListener('pagehide', () => { fetch('/api/bye', { method: 'POST', headers: { 'X-Planer': '1' }, keepalive: true }).catch(() => {}); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) ping(); });
}
init();
