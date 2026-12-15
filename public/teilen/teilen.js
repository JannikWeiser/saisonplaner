'use strict';
/* Geteilte Seite für eingeladene Personen: nach dem Passwort nur eine 12-Std.-Sitzung im Tab (sessionStorage), das Passwort selbst wird nie gespeichert. */
const L = window.Lib;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const token = location.pathname.split('/').pop();

const SKEY = 'guest:' + token;
async function post(path, body) {
  const res = await fetch('/teilen/api/' + encodeURIComponent(token) + path, {
    method: 'POST', headers: { 'X-Planer': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(j.error || 'Fehler ' + res.status), { status: res.status });
  return j;
}
const load = (pw) => post('', { password: pw });
const safeUrl = (u) => (/^https:\/\/\S+$/i.test(u || '') ? u : '');
const ext = (u, text) => (safeUrl(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : esc(text));

function showGuest(d) {
  $('#guest').hidden = false;
  $('#items-h').hidden = !d.items.length; $('#items').closest('.card').hidden = !d.items.length;
  $('.cl-progress').hidden = !d.items.length;
  $('#todos').innerHTML = d.todos.map((t) => `<li class="cl-item ${t.done ? 'done' : ''}">
      <button type="button" class="cl-box" data-toggle="${esc(t.id)}" aria-label="${t.done ? 'Als offen markieren' : 'Abhaken'}">${t.done ? '✓' : ''}</button>
      <span class="cl-text">${esc(t.text)}</span>
      <span class="cl-due"><small>${esc(t.name)}${t.at ? ' · ' + esc(L.fmt(t.at.slice(0, 10))) : ''}</small>${t.mine ? `<button type="button" class="link-btn danger-txt" data-del="${esc(t.id)}">Löschen</button>` : ''}</span></li>`).join('')
    || '<li class="empty">Noch keine Einträge.</li>';
  // Halle und Vertical Life oben in der Event-Card
  $('#venue').hidden = !d.venue;
  if (d.venue) $('#venue').innerHTML = `<span class="muted small">Halle</span> <b>${esc(d.venue.name)}</b>${d.venue.address ? `${d.venue.name ? ', ' : ''}<span>${esc(d.venue.address)}</span>` : ''}${safeUrl(d.venue.maps) ? ` · ${ext(d.venue.maps, 'Karte')}` : ''}`;
  $('#vl').hidden = !safeUrl(d.vl);
  if (safeUrl(d.vl)) $('#vl').innerHTML = ext(d.vl, 'Event in Vertical Life öffnen ↗');
  $('#hotel-box').hidden = !d.hotel;
  if (d.hotel) $('#hotel').innerHTML = `<b>${esc(d.hotel.name || d.hotel.status)}</b>${d.hotel.name ? `<div class="muted small">${esc(d.hotel.status)}</div>` : ''}${d.hotel.address ? `<div class="muted small">${esc(d.hotel.address)}</div>` : ''}${safeUrl(d.hotel.maps) ? `<p class="small">${ext(d.hotel.maps, 'In Karte öffnen')}</p>` : ''}`;
  const docs = d.docs.filter((x) => safeUrl(x.url));
  $('#docs-box').hidden = !docs.length;
  $('#docs').innerHTML = docs.map((x) => `<li>${ext(x.url, x.name)}</li>`).join('');
  $('#pv-owner').textContent = d.owner || 'die einladende Person';
}

function show(d) {
  $('#login').hidden = true;
  $('#view').hidden = false; $('#foot').hidden = false; $('#logout').hidden = false;
  $('#pv-sep').hidden = d.kind !== 'guest';
  document.title = d.name + (d.kind === 'guest' ? ' – Saisonplaner' : ' – Checkliste');
  $('#ev-name').textContent = d.name;
  const meta = [L.fmtRange(d.start, d.end) + ' ' + d.start.slice(0, 4), d.location, d.role,
    d.meldeschluss ? 'Meldeschluss ' + L.fmtWd(d.meldeschluss) : 'Meldeschluss noch offen'].filter(Boolean);
  $('#ev-meta').textContent = meta.join(' · ');
  const done = d.items.filter((i) => i.done).length, today = L.todayIso();
  $('#progress').textContent = `${done} von ${d.items.length} erledigt`;
  $('#bar').style.width = (d.items.length ? (done / d.items.length) * 100 : 0) + '%';
  $('.cl-progress').hidden = d.kind === 'guest' && !d.items.length;
  const canCheck = d.kind === 'guest' && d.checklist === 'edit';
  $('#items-h').innerHTML = esc(d.checklistName ? 'Checkliste ' + d.checklistName : 'Checkliste') + (d.kind === 'guest' ? ` <small class="muted">${canCheck ? '(abhaken möglich)' : '(nur lesen)'}</small>` : '');
  $('#items').classList.toggle('readonly', !canCheck);
  $('#items').innerHTML = d.items.map((i) => {
    const over = !i.done && i.due && i.due < today;
    const open = i.termin && !i.fixed;
    const when = open ? 'Termin offen' : i.due ? L.fmtWd(i.due) + (i.termin ? ' · ' + i.time + ' Uhr' : '') : 'Datum offen';
    return `<li class="cl-item ${i.done ? 'done' : ''} ${over ? 'over' : ''}">
      ${canCheck ? `<button type="button" class="cl-box" data-check="${esc(i.id)}" aria-label="${i.done ? 'Als offen markieren' : 'Abhaken'}">${i.done ? '✓' : ''}</button>` : `<span class="cl-box" aria-label="${i.done ? 'erledigt' : 'offen'}">${i.done ? '✓' : ''}</span>`}
      <span class="cl-text">${esc(i.text)}${i.termin ? ' <span class="tag">Termin</span>' : ''}</span>
      <span class="cl-due"><b>${esc(when)}</b><small>${open ? (i.due ? 'Zeitraum ab ' + esc(L.fmtWd(i.due)) : '') : i.termin ? 'Termin steht' : i.fixed ? 'festes Datum' : esc(i.label)}${over ? ' · überfällig' : ''}</small></span></li>`;
  }).join('') || '<li class="empty">Keine Punkte.</li>';
  $('#stand').textContent = 'Stand: ' + new Date(d.updated).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  if (d.kind === 'guest') { if (d.guest) $('#ev-meta').textContent += ' · Eingeladen: ' + d.guest; showGuest(d); }
}

async function openList(pw) {
  const btn = $('#go');
  btn.disabled = true;
  try {
    const d = await load(pw);
    show(d);
    // Eingeladene Person: nur die Sitzung merken, nie das Passwort
    if (d.session) sessionStorage.setItem(SKEY, d.session);
    $('#err').hidden = true;
  } catch (e) {
    sessionStorage.removeItem(SKEY);
    $('#view').hidden = true; $('#login').hidden = false; $('#foot').hidden = true; $('#logout').hidden = true; $('#privacy').hidden = true;
    $('#err').textContent = e.message; $('#err').hidden = false;
  } finally { btn.disabled = false; }
}

$('#login').addEventListener('submit', (e) => { e.preventDefault(); openList($("#pw").value); });
async function withSession(path, body) {
  try { show(await post(path, { ...body, session: sessionStorage.getItem(SKEY) || '' })); $('#err').hidden = true; }
  catch (e) {
    if (e.status === 401 || e.status === 403) { sessionStorage.removeItem(SKEY); $('#view').hidden = true; $('#login').hidden = false; $('#guest').hidden = true; $('#foot').hidden = true; $('#logout').hidden = true; $('#privacy').hidden = true; }
    $('#err').textContent = e.message; $('#err').hidden = false;
    if (!$('#view').hidden) alert(e.message);
  }
}
$('#reload').onclick = () => withSession('', {});
$('#logout').onclick = () => { sessionStorage.removeItem(SKEY); location.reload(); };
$('#pv-btn').onclick = () => { const p = $('#privacy'); p.hidden = !p.hidden; if (!p.hidden) p.scrollIntoView({ behavior: 'smooth', block: 'end' }); };
$('#todo-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const inp = $('#todo-text'), text = inp.value.trim();
  if (!text) return;
  inp.disabled = true;
  await withSession('/todo', { op: 'add', text });
  inp.disabled = false; inp.value = ''; inp.focus();
});
$('#items').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-check]');
  if (b) withSession('/check', { id: b.dataset.check });
});
$('#todos').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.toggle) withSession('/todo', { op: 'toggle', id: b.dataset.toggle });
  if (b.dataset.del && confirm('Eintrag löschen?')) withSession('/todo', { op: 'del', id: b.dataset.del });
});
if (sessionStorage.getItem(SKEY)) withSession('', {}); else $('#pw').focus();
