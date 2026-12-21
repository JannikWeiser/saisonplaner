'use strict';
/* Team-Link: Ablauf des Wettkampftags fürs Team. Nach dem Passwort nur eine 12-Std.-Sitzung im Tab (sessionStorage), das Passwort wird nie gespeichert.
   Eigene To-dos (direkt oder über die Position) lassen sich abhaken; wer abgehakt hat, sieht nur die verantwortliche Person. */
const L = window.Lib;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const token = location.pathname.split('/').pop();
const SKEY = 'team:' + token, MKEY = 'teamme:' + token;
const T = { d: null, day: '', all: false };
const safeUrl = (u) => (/^https:\/\/\S+$/i.test(u || '') ? u : '');

async function post(path, body) {
  const res = await fetch('/teilen/tapi/' + encodeURIComponent(token) + path, {
    method: 'POST', headers: { 'X-Planer': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(j.error || 'Fehler ' + res.status), { status: res.status });
  return j;
}
const member = () => sessionStorage.getItem(MKEY) || '';
const nowHm = () => { const n = new Date(); return L.pad(n.getHours()) + ':' + L.pad(n.getMinutes()); };

const hm = (iso) => { const t = new Date(iso); return isNaN(t) ? '' : L.pad(t.getHours()) + ':' + L.pad(t.getMinutes()); };
/** Kommentare unter einem Punkt; schreiben nur bei eigenen Punkten, löschen nur eigene Kommentare. */
function notes(p) {
  const list = p.notes || [], open = T.noteOpen === p.id;
  return `${list.length ? `<ul class="ls-notes">${list.map((n) => `<li><b>${esc(n.name)}</b> <span class="muted">${esc(hm(n.at))}</span>${n.own ? ` <button type="button" class="link-btn ls-note-del" data-note-del="${esc(n.id)}" data-note-item="${esc(p.id)}" aria-label="Kommentar löschen" title="Kommentar löschen">✕</button>` : ''}<span class="ls-note-t">${esc(n.text)}</span></li>`).join('')}</ul>` : ''}
    ${p.mine ? (open ? `<form class="ls-note-form" data-note-form="${esc(p.id)}"><input type="text" maxlength="500" placeholder="Kommentar …" aria-label="Kommentar" required><button type="submit" class="btn sm">Senden</button><button type="button" class="link-btn" data-note-close>Abbrechen</button></form>`
      : `<button type="button" class="link-btn ls-note-add" data-note-open="${esc(p.id)}">+ Kommentar</button>`) : ''}`;
}
function toLogin(msg) {
  sessionStorage.removeItem(SKEY);
  for (const id of ['view', 'pick', 'foot', 'logout', 'privacy']) $('#' + id).hidden = true;
  $('#login').hidden = false;
  $('#err').hidden = !msg; $('#err').textContent = msg || '';
}

function showPick() {
  const d = T.d;
  $('#view').hidden = true; $('#login').hidden = true; $('#pick').hidden = false;
  $('#foot').hidden = false; $('#logout').hidden = false;
  $('#stand').textContent = d.name;
  $('#pick-list').innerHTML = d.members.map((m) => `<button type="button" class="btn ghost team-pick-btn" data-m="${esc(m.id)}"><b>${esc(m.name || m.pos)}</b>${m.name && m.pos ? `<small>${esc(m.pos)}</small>` : ''}</button>`).join('')
    || '<p class="muted small">Im Team ist noch niemand eingetragen.</p>';
}

function render() {
  const d = T.d, today = L.todayIso(), now = nowHm();
  $('#login').hidden = true; $('#pick').hidden = true;
  $('#view').hidden = false; $('#foot').hidden = false; $('#logout').hidden = false;
  document.title = d.name + ' – Ablauf';
  $('#ev-name').textContent = d.name;
  $('#ev-meta').textContent = [L.fmtRange(d.start, d.end) + ' ' + d.start.slice(0, 4), d.location].filter(Boolean).join(' · ');
  $('#venue').hidden = !d.venue;
  if (d.venue) $('#venue').innerHTML = `<span class="muted small">Halle</span> <b>${esc(d.venue.name)}</b>${d.venue.address ? `${d.venue.name ? ', ' : ''}<span>${esc(d.venue.address)}</span>` : ''}${safeUrl(d.venue.maps) ? ` · <a href="${esc(d.venue.maps)}" target="_blank" rel="noopener noreferrer">Karte</a>` : ''}`;
  $('#me').innerHTML = d.me ? `Du: <b>${esc(d.me.name || d.me.pos)}</b>${d.me.name && d.me.pos ? ` · ${esc(d.me.pos)}` : ''} · <button type="button" class="link-btn" id="me-change">wechseln</button>`
    : `Nur ansehen · <button type="button" class="link-btn" id="me-change">Namen wählen</button>`;
  $('#pv-owner').textContent = d.owner || 'die Person, die dir den Link geschickt hat';

  const days = d.days.map((x) => x.d);
  if (!days.includes(T.day)) T.day = days.includes(today) ? today : days.find((x) => x >= today) || days[0] || '';
  const date = T.day, dayInfo = d.days.find((x) => x.d === date) || {};
  $('#days').hidden = days.length < 2;
  $('#days').innerHTML = d.days.map((x) => {
    const mine = d.plan.filter((p) => p.d === x.d && p.mine && p.todo && !p.done).length;
    return `<button type="button" class="day-chip ${x.d === date ? 'on' : ''} ${x.d === today ? 'today' : ''}" data-day="${x.d}">${esc(L.fmtWd(x.d))}<small>${d.me ? (mine ? mine + ' für dich' : 'nichts offen') : x.start ? 'Beginn ' + esc(x.start) : ''}</small></button>`;
  }).join('');

  const items = d.plan.filter((p) => p.d === date);
  const mineTodos = items.filter((p) => p.mine && p.todo);
  const showAll = T.all || !d.me || !mineTodos.length;
  const late = (p) => p.todo && !p.done && (date < today || (date === today && p.t && !p.after && p.t < now));
  const nDone = mineTodos.filter((p) => p.done).length;
  $('#progress').hidden = !items.length;
  $('#progress').innerHTML = `<p class="muted small">${esc(L.fmtWd(date))}${dayInfo.start ? ' · Beginn ' + esc(dayInfo.start) : ''}</p>
    ${d.me && mineTodos.length ? `<p><b>${nDone} von ${mineTodos.length}</b> deiner To-dos erledigt</p><progress class="ls-bar" value="${nDone}" max="${mineTodos.length}" aria-label="Erledigt"></progress>
    <div class="ls-chips"><button type="button" class="ls-chip ${showAll ? '' : 'on'}" data-all="0">Meine</button><button type="button" class="ls-chip ${showAll ? 'on' : ''}" data-all="1">Ganzer Ablauf</button></div>` : ''}`;
  const shown = showAll ? items : items.filter((p) => p.mine);
  $('#list').innerHTML = !items.length ? '<li class="ls-empty muted">Für diesen Tag gibt es noch keinen Ablauf.</li>' : shown.map((p) => `<li class="ls-item ${p.todo ? 'todo' : 'prog'} ${p.done ? 'done' : ''} ${p.mine && late(p) ? 'late' : ''} ${p.mine ? 'mine' : ''}">
      ${p.todo ? (p.mine ? `<label class="ls-check"><input type="checkbox" data-item="${esc(p.id)}" ${p.done ? 'checked' : ''} aria-label="${esc(p.text)} erledigt"></label>`
        : `<span class="ls-dot" aria-label="${p.done ? 'erledigt' : 'offen'}">${p.done ? '✓' : '☐'}</span>`) : '<span class="ls-dot" aria-hidden="true">◷</span>'}
      <span class="ls-time-box"><span class="ls-time ${p.after || p.before ? 'after' : ''} ${p.fix ? 'fix' : ''}">${esc(L.planTime(p))}</span>${p.t0 && p.t0 !== p.t && !p.after && !p.before ? `<s class="ls-t0" title="Ursprünglich geplant">${esc(p.t0)}</s>` : ''}${p.fix ? '<small class="ls-end ls-fixed">🔒 fest</small>' : ''}</span>
      <span class="ls-text"><span class="ls-t">${esc(p.text)}</span>${p.who ? `<small class="ls-who">${esc(p.who)}</small>` : ''}${p.mine && late(p) ? '<small class="ls-meta late">überfällig</small>' : ''}${notes(p)}</span></li>`).join('');
  $('#members').innerHTML = d.members.map((m) => `<li><b>${esc(m.name || '–')}</b>${m.pos ? ` <span class="muted small">${esc(m.pos)}</span>` : ''}</li>`).join('') || '<li class="muted small">Noch niemand eingetragen.</li>';
  $('#stand').textContent = 'Stand ' + nowHm() + ' Uhr';
}

function show(d) {
  T.d = d;
  if (d.session) sessionStorage.setItem(SKEY, d.session);
  if (!d.me) sessionStorage.removeItem(MKEY);
  if (!d.me && !T.viewOnly) showPick(); else render();
}
async function call(path, body) {
  try { show(await post(path, { ...body, session: sessionStorage.getItem(SKEY) || '', member: member() })); return true; }
  catch (e) {
    if (e.status === 401 || (e.status === 403 && !path) || e.status === 410 || e.status === 429) toLogin(e.message);
    else if (e.status === 409) { sessionStorage.removeItem(MKEY); T.viewOnly = false; alert(e.message); return call('', {}); }
    else alert(e.message);
    return false;
  }
}

$('#login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#go').disabled = true;
  try { const d = await post('', { password: $('#pw').value, member: member() }); $('#pw').value = ''; $('#err').hidden = true; show(d); }
  catch (err) { toLogin(err.message); }
  finally { $('#go').disabled = false; }
});
$('#pick-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-m]'); if (!b) return;
  sessionStorage.setItem(MKEY, b.dataset.m); T.viewOnly = false; call('', {});
});
$('#pick-none').onclick = () => { sessionStorage.removeItem(MKEY); T.viewOnly = true; render(); };
$('#view').addEventListener('click', (e) => {
  if (e.target.id === 'me-change') { T.viewOnly = false; showPick(); return; }
  const day = e.target.closest('[data-day]'); if (day) { T.day = day.dataset.day; render(); return; }
  const all = e.target.closest('[data-all]'); if (all) { T.all = all.dataset.all === '1'; render(); }
});
$('#list').addEventListener('click', async (e) => {
  const o = e.target.closest('[data-note-open]');
  if (o) { T.noteOpen = o.dataset.noteOpen; render(); $(`[data-note-form="${o.dataset.noteOpen}"] input`)?.focus(); return; }
  if (e.target.closest('[data-note-close]')) { T.noteOpen = ''; render(); return; }
  const d = e.target.closest('[data-note-del]');
  if (d && confirm('Kommentar löschen?')) { d.disabled = true; if (!(await call('/note', { item: d.dataset.noteItem, op: 'del', note: d.dataset.noteDel }))) d.disabled = false; }
});
$('#list').addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-note-form]'); if (!f) return;
  e.preventDefault();
  const text = f.querySelector('input').value.trim(), btn = f.querySelector('button[type=submit]');
  if (!text) return;
  btn.disabled = true;
  const item = f.dataset.noteForm;
  T.noteOpen = '';
  if (!(await call('/note', { item, text }))) { T.noteOpen = item; btn.disabled = false; }
});
$('#list').addEventListener('change', async (e) => {
  const box = e.target.closest('input[data-item]'); if (!box) return;
  box.disabled = true;
  if (!(await call('/check', { item: box.dataset.item, done: box.checked }))) { box.checked = !box.checked; box.disabled = false; }
});
$('#reload').onclick = () => call('', {});
$('#logout').onclick = () => { sessionStorage.removeItem(SKEY); sessionStorage.removeItem(MKEY); location.reload(); };
$('#pv-btn').onclick = () => { const p = $('#privacy'); p.hidden = !p.hidden; if (!p.hidden) p.scrollIntoView({ behavior: 'smooth', block: 'end' }); };
// Jede Minute neu laden, solange die Seite sichtbar ist (Häkchen der anderen, „überfällig“)
setInterval(() => { if (!document.hidden && T.d && !$('#view').hidden && !T.noteOpen) call('', {}); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && T.d && !$('#view').hidden) call('', {}); });
if (sessionStorage.getItem(SKEY)) call('', {}); else $('#pw').focus();
