'use strict';
/* Geteilte Checkliste: nur lesen. Das Passwort bleibt nur in diesem Browser-Tab (sessionStorage). */
const L = window.Lib;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const token = location.pathname.split('/').pop();
const KEY = 'share:' + token;

async function load(pw) {
  const res = await fetch('/teilen/api/' + encodeURIComponent(token), {
    method: 'POST', headers: { 'X-Planer': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || 'Fehler ' + res.status);
  return j;
}

function show(d) {
  $('#login').hidden = true;
  $('#view').hidden = false;
  document.title = d.name + ' – Checkliste';
  $('#ev-name').textContent = d.name;
  const meta = [L.fmtRange(d.start, d.end) + ' ' + d.start.slice(0, 4), d.location, d.role,
    d.meldeschluss ? 'Meldeschluss ' + L.fmtWd(d.meldeschluss) : 'Meldeschluss noch offen'].filter(Boolean);
  $('#ev-meta').textContent = meta.join(' · ');
  const done = d.items.filter((i) => i.done).length, today = L.todayIso();
  $('#progress').textContent = `${done} von ${d.items.length} erledigt`;
  $('#bar').style.width = (d.items.length ? (done / d.items.length) * 100 : 0) + '%';
  $('#items').innerHTML = d.items.map((i) => {
    const over = !i.done && i.due && i.due < today;
    const open = i.termin && !i.fixed;
    const when = open ? 'Termin offen' : i.due ? L.fmtWd(i.due) + (i.termin ? ' · ' + i.time + ' Uhr' : '') : 'Datum offen';
    return `<li class="cl-item ${i.done ? 'done' : ''} ${over ? 'over' : ''}">
      <span class="cl-box" aria-label="${i.done ? 'erledigt' : 'offen'}">${i.done ? '✓' : ''}</span>
      <span class="cl-text">${esc(i.text)}${i.termin ? ' <span class="tag">Termin</span>' : ''}</span>
      <span class="cl-due"><b>${esc(when)}</b><small>${open ? (i.due ? 'Zeitraum ab ' + esc(L.fmtWd(i.due)) : '') : i.termin ? 'Termin steht' : i.fixed ? 'festes Datum' : esc(i.label)}${over ? ' · überfällig' : ''}</small></span></li>`;
  }).join('') || '<li class="empty">Keine Punkte.</li>';
  $('#stand').textContent = 'Stand: ' + new Date(d.updated).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
}

async function openList(pw) {
  const btn = $('#go');
  btn.disabled = true;
  try {
    show(await load(pw));
    sessionStorage.setItem(KEY, pw);
    $('#err').hidden = true;
  } catch (e) {
    sessionStorage.removeItem(KEY);
    $('#view').hidden = true; $('#login').hidden = false;
    $('#err').textContent = e.message; $('#err').hidden = false;
  } finally { btn.disabled = false; }
}

$('#login').addEventListener('submit', (e) => { e.preventDefault(); openList($("#pw").value); });
$('#reload').onclick = () => openList(sessionStorage.getItem(KEY) || '');
$('#logout').onclick = () => { sessionStorage.removeItem(KEY); location.reload(); };
const saved = sessionStorage.getItem(KEY);
if (saved) openList(saved); else $('#pw').focus();
