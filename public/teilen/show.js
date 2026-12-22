'use strict';
/* Bedien-Link für den Showcaller: nur Weiter / Zurück / Pause / ±30 s für die Runden eines Events.
   Nach dem Passwort nur eine 12-Std.-Sitzung im Tab (sessionStorage), das Passwort wird nie gespeichert. */
const L = window.Lib;
const $ = (s) => document.querySelector(s);
const token = location.pathname.split('/').pop();
const SKEY = 'show:' + token;
const T = { rounds: [], rev: -1, live: null };

function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.className = 'toast'), err ? 6000 : 3200);
}
async function post(body) {
  const res = await fetch('/teilen/sapi/' + encodeURIComponent(token), {
    method: 'POST', cache: 'no-store', headers: { 'X-Planer': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (j && j.session) sessionStorage.setItem(SKEY, j.session);
  if (j && Array.isArray(j.rounds)) {
    const c = L.showClean({ rounds: j.rounds });
    T.rounds = c ? c.rounds : [];
    T.rev = Number(j.rev) || 0;
    if (T.live) T.live.redraw();
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403 || res.status === 410 || res.status === 429) { toLogin(j.error || 'Bitte erneut anmelden.'); throw Object.assign(new Error(j.error || 'Fehler'), { data: null }); }
    throw Object.assign(new Error(j.error || 'Fehler ' + res.status), { data: j });
  }
  if (j.name) { $('#ev-name').textContent = j.name; document.title = j.name + ' – Showcaller'; $('#stand').textContent = 'bis ' + L.fmtWd(j.until); }
  if (j.owner) $('#pv-owner').textContent = j.owner;
  return j;
}
const withSession = (extra) => ({ session: sessionStorage.getItem(SKEY) || '', rev: T.rev, ...(extra || {}) });

function toLogin(msg) {
  sessionStorage.removeItem(SKEY);
  if (T.live) { T.live.destroy(); T.live = null; }
  for (const id of ['view', 'foot', 'logout', 'privacy']) $('#' + id).hidden = true;
  $('#login').hidden = false;
  $('#err').hidden = !msg; $('#err').textContent = msg || '';
}
function open(first) {
  $('#login').hidden = true; $('#view').hidden = false; $('#foot').hidden = false; $('#logout').hidden = false;
  if ($('#pv-owner').textContent === '') $('#pv-owner').textContent = 'die Person, die dir den Link geschickt hat';
  if (!T.live) {
    T.live = ShowLive.mount($('#live'), {
      rounds: () => T.rounds, round: (id) => T.rounds.find((r) => r.id === id) || null,
      send: (b) => post(withSession(b)), poll: () => post(withSession()), toast,
    });
  }
  T.live.set(first);
}

$('#login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw = $('#pw').value;
  $('#go').disabled = true; $('#err').hidden = true;
  try { T.rev = -1; const j = await post({ password: pw }); $('#pw').value = ''; open(j); }
  catch (err) { if (!$('#login').hidden) { $('#err').hidden = false; $('#err').textContent = err.message; } }
  finally { $('#go').disabled = false; }
});
$('#logout').addEventListener('click', () => toLogin(''));
$('#pv-btn').addEventListener('click', () => { $('#privacy').hidden = !$('#privacy').hidden; if (!$('#privacy').hidden) $('#privacy').scrollIntoView({ behavior: 'smooth' }); });

(async () => {
  if (!/^[A-Za-z0-9_-]{30,64}$/.test(token)) { toLogin('Dieser Link ist ungültig.'); return; }
  if (!sessionStorage.getItem(SKEY)) { toLogin(''); return; }
  try { T.rev = -1; open(await post(withSession())); } catch { /* toLogin ist schon passiert */ }
})();
