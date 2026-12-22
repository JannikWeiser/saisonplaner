'use strict';
/*
 * Gemeinsamer Kern für die lokale Version (server.js) und die Cloud-Version (worker/).
 * Keine Node-Abhängigkeiten: nur Web-APIs (Request, Response, fetch, crypto.subtle).
 *
 * Speicher-Schnittstelle (store), alle Methoden async:
 *   load() -> {settings, events, blockers}
 *   putEvent(ev), delEvent(id), putBlocker(b), delBlocker(id), putSettings(s), replaceAll(db)
 *   getGoogle() -> cfg, putGoogle(cfg)
 *   getKv?(k), putKv?(k, v)   // optional: kleine Zähler (z. B. Fehlversuche beim Teilen)
 */
const Lib = require('./public/lib.js');

// =====================================================================
// Validierung
// =====================================================================
const num = (v, d) => (v === null || v === undefined || v === '' || !isFinite(Number(v)) ? d : Math.round(Number(v) * 100) / 100);
const bool = (v, d) => (typeof v === 'boolean' ? v : d);
const str = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const optNum = (v) => { const n = num(v, null); return n === null ? null : Math.max(0, Math.min(n, 100000)); };
const newId = () => crypto.randomUUID().replace(/-/g, '');
const ID_RE = /^[a-v0-9]{8,64}$/;

function defaultSettings() {
  return {
    roles: Lib.DEFAULT_ROLES.map((r) => ({ ...r })),
    anreiseFee: 50,
    state: 'BY',
    calendar: { angefragt: true, info: false, blocker: false, dayFrom: '08:00', dayTo: '20:00', arrFrom: '16:00', arrTo: '20:00' },
    exportDir: '',
    googleAutoSync: true,
    googleTasks: false,
    reportLink: '',
    mailTpl: { ...Lib.MAIL_DEFAULTS },
    msgTpls: Lib.MSG_DEFAULTS.map((t) => ({ ...t })),
    people: [],
    myName: '',
    homeAddress: '',
    features: { travel: true, material: true },
    materials: [], loans: [], materialBuffer: 1,
    extraIncome: [],
    checklists: JSON.parse(JSON.stringify(Lib.DEFAULT_CHECKLISTS)),
  };
}

/** Zeitzone für „heute“ auf dem Server: eigene Einstellung, sonst die zuletzt gemeldete Gerätezone, sonst Berlin. */
const serverZone = (st) => st.timeZone || st.deviceTz || 'Europe/Berlin';
function normalizeSettings(s) {
  const out = normalizeSettingsInner(s);
  Lib.setTimeZone(serverZone(out));
  return out;
}
function normalizeSettingsInner(s) {
  const d = defaultSettings();
  s = s && typeof s === 'object' ? s : {};
  const roles = d.roles.map((def) => {
    const cur = (Array.isArray(s.roles) ? s.roles : []).find((r) => r && r.id === def.id) || {};
    return { id: def.id, name: def.name, rate: num(cur.rate, def.rate), aufbauRate: num(cur.aufbauRate, def.aufbauRate) };
  });
  // Eigene Rollen (z. B. Trainer): nach den eingebauten, mit eigenem Namen, Sätzen und eigener Checklisten-Vorlage
  const seenRole = new Set(roles.map((r) => r.id)), seenName = new Set(roles.map((r) => r.name.toLowerCase()));
  for (const r of Array.isArray(s.roles) ? s.roles : []) {
    if (!r || r.custom !== true || typeof r.id !== 'string' || !Lib.CUSTOM_ROLE_RX.test(r.id) || seenRole.has(r.id)) continue;
    const name = str(r.name, 60);
    if (!name || seenName.has(name.toLowerCase())) continue;
    if (roles.length >= Lib.DEFAULT_ROLES.length + Lib.ROLE_MAX) break;
    seenRole.add(r.id); seenName.add(name.toLowerCase());
    roles.push({ id: r.id, name, rate: num(r.rate, 0), aufbauRate: num(r.aufbauRate, 0), custom: true });
  }
  return {
    roles,
    anreiseFee: num(s.anreiseFee, d.anreiseFee),
    state: Lib.STATES[s.state] ? s.state : d.state,
    calendar: {
      angefragt: bool(s.calendar?.angefragt, d.calendar.angefragt),
      info: bool(s.calendar?.info, d.calendar.info),
      blocker: bool(s.calendar?.blocker, d.calendar.blocker),
      ...calTimes(s.calendar, d.calendar),
    },
    exportDir: typeof s.exportDir === 'string' ? s.exportDir.trim().slice(0, 500) : '',
    googleAutoSync: bool(s.googleAutoSync, true),
    googleTasks: bool(s.googleTasks, false),
    googleKompakt: bool(s.googleKompakt, false),
    ...(() => { const materials = cleanMaterials(s.materials); return { materials, loans: cleanLoans(s.loans, materials) }; })(),
    materialBuffer: Math.max(0, Math.min(7, Math.round(num(s.materialBuffer, d.materialBuffer)))),
    extraIncome: Lib.cleanExtraIncome(s.extraIncome),
    reportLink: /^https:\/\/\S+$/i.test(str(s.reportLink, 2000)) ? str(s.reportLink, 2000) : '',
    mailTpl: cleanMailTpl(s.mailTpl),
    msgTpls: cleanMsgTpls(s.msgTpls),
    people: cleanPeople(s.people),
    myName: str(s.myName, 120),
    homeAddress: str(s.homeAddress, 300),
    taxRates: Lib.cleanRates(s.taxRates),
    foreignRates: Lib.cleanForeign(s.foreignRates),
    timeZone: Lib.validZone(s.timeZone) ? s.timeZone : '', // leer = Gerätezeit
    deviceTz: Lib.validZone(s.deviceTz) ? s.deviceTz : '', // vom Browser gemeldet, für den Server
    features: { travel: bool(s.features?.travel, true), material: bool(s.features?.material, true) },
    checklists: Object.fromEntries([...Object.keys(Lib.DEFAULT_CHECKLISTS), ...roles.filter((r) => r.custom).map((r) => r.id)].map((k) => {
      const list = s.checklists && Array.isArray(s.checklists[k]) ? s.checklists[k] : d.checklists[k] || [];
      return [k, cleanItems(list, true)];
    }).concat(Lib.DAY_DISC.filter(([k]) => s.checklists && Array.isArray(s.checklists[k])).map(([k]) => [k, cleanItems(s.checklists[k], true)]))),
    // ↑ Vorbereitung je Disziplin (disc-all, disc-B …) nur, wenn selbst gespeichert – sonst gilt die Vorbelegung (Lib.prepTplOf)
    // Wettkampftag-Vorlage je Rolle (Ablauf-Punkte); nur Rollen, die es gibt
    // dazu je Disziplin (disc-all, disc-B …); ohne Eintrag gilt die Vorbelegung (Lib.dayTplOf), eine geleerte Disziplin bleibt als [] stehen
    dayTpls: Object.fromEntries([...Object.keys(Lib.DEFAULT_CHECKLISTS), ...roles.filter((r) => r.custom).map((r) => r.id), ...Lib.DAY_DISC.map(([k]) => k)]
      .map((k) => [k, cleanDayTpl(s.dayTpls && s.dayTpls[k])]).filter(([k, v]) => v.length || (k.startsWith('disc-') && s.dayTpls && k in s.dayTpls))),
  };
}

/** Wettkampftag-Vorlage: { id, text, todo, mode: 'fix'|'rel'|'round'|'before'|'final', t, off, pos } – höchstens 100 Punkte. 'round' = direkt nach, 'before' = direkt vor jeder Runde, 'final' = nach jedem Finale. */
function cleanDayTpl(list) {
  return (Array.isArray(list) ? list : []).filter((x) => x && typeof x === 'object').slice(0, 100).map((x) => {
    const rel = x.mode === 'rel', o = Number(x.off);
    return { id: midOk(x.id) ? x.id : Math.random().toString(36).slice(2, 10), text: str(x.text, 300), todo: x.todo === true,
      mode: rel ? 'rel' : ['round', 'before', 'final'].includes(x.mode) ? x.mode : 'fix', t: !rel && TIME_RE.test(x.t) ? x.t : '', off: rel && Number.isFinite(o) ? Math.max(-720, Math.min(720, Math.round(o))) : 0, pos: str(x.pos, 80) };
  }).filter((x) => x.text);
}

// ---------- Checklisten-Punkte ----------
const ITEM_ID_RE = /^[a-v0-9]{2,40}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
function cleanItems(list, template) {
  const out = [], seen = new Set();
  for (const it of (Array.isArray(list) ? list : []).slice(0, 100)) {
    if (!it || typeof it !== 'object') continue;
    const text = str(it.text, 300);
    if (!text) continue;
    let id = typeof it.id === 'string' && ITEM_ID_RE.test(it.id) && !seen.has(it.id) ? it.id : newId().slice(0, 12);
    seen.add(id);
    const termin = it.termin === true;
    const item = {
      id, text, anchor: it.anchor === 'ms' ? 'ms' : 'wk',
      offset: Math.max(-400, Math.min(400, Math.round(Number(it.offset) || 0))),
    };
    if (termin) { item.termin = true; item.time = TIME_RE.test(it.time) ? it.time : '19:00'; }
    if (!template) {
      item.date = Lib.isValidIso(it.date) ? it.date : '';
      item.done = it.done === true;
      if (item.done) item.doneAt = Lib.isValidIso(String(it.doneAt || '').slice(0, 10)) ? String(it.doneAt).slice(0, 24) : new Date().toISOString();
      if (it.custom === true) item.custom = true;
    }
    out.push(item);
  }
  return out;
}
/** Weitere Einnahmen eines Events (z. B. Materialpauschale): höchstens 10, Betrag 0–100.000 €. */
const EXTRAS_MAX = 10;
function cleanEventExtras(list) {
  const out = [], seen = new Set();
  for (const x of (Array.isArray(list) ? list : []).slice(0, EXTRAS_MAX)) {
    if (!x || typeof x !== 'object') continue;
    const name = str(x.name, 80), amount = optNum(x.amount);
    if (!name && !amount) continue;
    const id = typeof x.id === 'string' && ITEM_ID_RE.test(x.id) && !seen.has(x.id) ? x.id : newId().slice(0, 12);
    seen.add(id);
    out.push({ id, name: name || 'Weitere Einnahme', amount: amount || 0 });
  }
  return out;
}
function cleanChecklist(cl) {
  if (!cl || typeof cl !== 'object' || !Array.isArray(cl.items)) return null;
  const t = typeof cl.template === 'string' ? cl.template : '';
  return { template: Lib.CHECKLIST_NAMES[t] || Lib.CUSTOM_ROLE_RX.test(t) ? t : '', items: cleanItems(cl.items, false) };
}
function cleanReport(r) {
  r = r && typeof r === 'object' ? r : {};
  const days = r.days === null || r.days === undefined || r.days === '' ? null : Math.max(0, Math.min(60, Math.round(Number(r.days) || 0)));
  return {
    level: str(r.level, 50), place: str(r.place, 200), discipline: str(r.discipline, 20), role: str(r.role, 100),
    comment: str(r.comment, 500), days, done: r.done === true,
    doneAt: r.done === true ? str(r.doneAt, 30) || new Date().toISOString() : '',
  };
}
const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{30,64}$/;
function cleanShare(sh) {
  if (!sh || typeof sh !== 'object' || !SHARE_TOKEN_RE.test(sh.token) || typeof sh.hash !== 'string' || typeof sh.salt !== 'string') return null;
  return { token: sh.token, salt: sh.salt.slice(0, 100), hash: sh.hash.slice(0, 200), iter: Number(sh.iter) || 100000, created: str(sh.created, 30) };
}

/** Team-Link: ein Link + Passwort (nur als Hash) für das ganze Team eines Events, ändert sich nur über /api/events/:id/teamlink. */
const cleanTeamLink = (tl) => cleanShare(tl);
/** Personen-Freigabe: je Person eigener Link und eigenes Passwort (nur als Hash), Hotel nur wenn freigegeben. */
const GUEST_MAX = 20;
/** Checkliste für eine Person: nicht zeigen, nur lesen, abhaken erlaubt. */
const GUEST_CL = { off: 'Nicht zeigen', read: 'Nur lesen', edit: 'Abhaken erlaubt' };
function cleanGuests(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter((g) => g && typeof g === 'object' && midOk(g.id) && !seen.has(g.id) && seen.add(g.id) && cleanShare(g))
    .slice(0, GUEST_MAX).map((g) => ({ id: g.id, name: str(g.name, 80) || 'Person', ...cleanShare(g), hotel: g.hotel === true, checklist: GUEST_CL[g.checklist] ? g.checklist : 'read' }));
}

/** existing === inp bedeutet: nur normalisieren (Laden/Import), Revision nicht erhöhen. */
function calTimes(c, d) {
  c = c || {};
  const t = (k) => (Lib.TIME_RE.test(c[k]) ? c[k] : d[k]);
  let dayFrom = t('dayFrom'), dayTo = t('dayTo'), arrFrom = t('arrFrom'), arrTo = t('arrTo');
  if (dayTo <= dayFrom) { dayFrom = d.dayFrom; dayTo = d.dayTo; }
  if (arrTo <= arrFrom) { arrFrom = d.arrFrom; arrTo = d.arrTo; }
  return { dayFrom, dayTo, arrFrom, arrTo };
}
function cleanTimes(t) {
  const out = {};
  if (!t || typeof t !== 'object') return out;
  for (const [k, v] of Object.entries(t).slice(0, 80)) {
    if (!(k === 'anreise' || Lib.isValidIso(k)) || !v || typeof v !== 'object') continue;
    if (Lib.TIME_RE.test(v.from) && Lib.TIME_RE.test(v.to) && v.to > v.from) out[k] = { from: v.from, to: v.to };
  }
  return out;
}
const MID_RE = /^[a-z0-9]{1,20}$/;
const midOk = (v) => typeof v === 'string' && MID_RE.test(v);
function cleanMaterialUse(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter((x) => x && midOk(x.mid) && !seen.has(x.mid) && seen.add(x.mid)).slice(0, 100)
    .map((x) => ({ mid: x.mid, qty: Math.max(1, Math.min(999, Math.round(Number(x.qty) || 1))), packed: x.packed === true, back: x.back === true }));
}
function cleanMaterials(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter((x) => x && midOk(x.id) && str(x.name, 100) && !seen.has(x.id) && seen.add(x.id)).slice(0, 100)
    .map((x) => ({ id: x.id, name: str(x.name, 100), qty: Math.max(1, Math.min(999, Math.round(Number(x.qty) || 1))) }));
}
function cleanLoans(list, mats) {
  const ids = new Set(mats.map((m) => m.id));
  return (Array.isArray(list) ? list : []).filter((x) => x && midOk(x.id) && ids.has(x.mid) && Lib.isValidIso(x.start)).slice(0, 200)
    .map((x) => ({ id: x.id, mid: x.mid, qty: Math.max(1, Math.min(999, Math.round(Number(x.qty) || 1))), to: str(x.to, 200),
      start: x.start, end: Lib.isValidIso(x.end) && x.end >= x.start ? x.end : x.start, back: x.back === true }));
}
function cleanVenue(v) {
  v = v && typeof v === 'object' ? v : {};
  const url = str(v.mapsUrl, 1000);
  return { name: str(v.name, 200), address: str(v.address, 300), mapsUrl: /^https:\/\/\S+$/i.test(url) ? url : '' };
}
const MAIL_EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
const httpsUrl = (v, max = 1000) => { const u = str(v, max); return /^https:\/\/\S+$/i.test(u) ? u : ''; };
function cleanTeam(list) {
  return (Array.isArray(list) ? list : []).filter((m) => m && typeof m === 'object').slice(0, 80).map((m) => {
    const email = str(m.email, 200);
    const from = Lib.isValidIso(m.from) ? m.from : '', to = Lib.isValidIso(m.to) ? m.to : '';
    return {
      id: midOk(m.id) ? m.id : Math.random().toString(36).slice(2, 10),
      pos: str(m.pos, 80), name: str(m.name, 120), email: MAIL_EMAIL_RE.test(email) ? email : '', task: str(m.task, 300),
      room: m.room === 'EZ' || m.room === 'DZ' ? m.room : '', from, to: to && from && to < from ? from : to,
    };
  }).filter((m) => m.pos || m.name);
}
function cleanMail(m) {
  if (!m || typeof m !== 'object') return null;
  const keys = Lib.MAIL_SECTIONS.map(([k]) => k);
  const seen = new Set();
  return {
    subject: str(m.subject, 300), greeting: str(m.greeting, 300), intro: str(m.intro, 8000),
    resultsLink: httpsUrl(m.resultsLink), venueUrl: httpsUrl(m.venueUrl), routeUrl: httpsUrl(m.routeUrl),
    meet: str(m.meet, 300), custom: cleanCustom(m.custom),
    routeNote: str(m.routeNote, 1000), helper: str(m.helper, 1000), venueTransit: str(m.venueTransit, 300), hotelTransit: str(m.hotelTransit, 300),
    sections: (Array.isArray(m.sections) ? m.sections : []).filter((x) => x && keys.includes(x.k) && !seen.has(x.k) && seen.add(x.k)).map((x) => ({ k: x.k, on: x.on !== false })),
  };
}
/** Reisekosten für die Steuer (Beträge in €, km gefahren hin und zurück). */
function cleanTravel(t) {
  t = t && typeof t === 'object' ? t : {};
  const n = (v, max) => { const x = Number(v); return v !== '' && v !== null && Number.isFinite(x) && x > 0 ? Math.min(max, Math.round(x * 100) / 100) : 0; };
  const out = {
    km: Math.round(n(t.km, 20000)), bahn: n(t.bahn, 50000), flug: n(t.flug, 50000), other: n(t.other, 50000), refund: n(t.refund, 100000),
    from: Lib.isValidIso(t.from) ? t.from : '', to: Lib.isValidIso(t.to) ? t.to : '',
    breakfast: t.breakfast === true, lunch: t.lunch === true, dinner: t.dinner === true, skip: t.skip === true, under8: t.under8 === true,
    country: str(t.country, 80), // leer = Inland, sonst Name aus den Auslandspauschalen
  };
  const v = Number(t.vma);
  if (t.vma !== null && t.vma !== undefined && t.vma !== '' && Number.isFinite(v) && v >= 0) out.vma = Math.min(10000, Math.round(v * 100) / 100);
  const ka = Math.round(Number(t.kmAuto) || 0);
  if (ka > 0 && ka <= 5000) out.kmAuto = ka;
  return out;
}
/** Dokumente pro Event: nur https-Links (OneDrive, Google Drive …), die Dateien bleiben dort. */
function cleanDocs(d) {
  d = d && typeof d === 'object' ? d : {};
  const seen = new Set();
  return {
    folder: httpsUrl(d.folder, 2000),
    folder2: httpsUrl(d.folder2, 2000),
    folderName: str(d.folderName, 80),
    folder2Name: str(d.folder2Name, 80),
    // Für eingeladene Personen nur, was ausdrücklich freigegeben ist (Standard: nein)
    folderGuest: d.folderGuest === true,
    folder2Guest: d.folder2Guest === true,
    links: (Array.isArray(d.links) ? d.links : []).filter((x) => x && typeof x === 'object').map((x) => ({
      id: midOk(x.id) ? x.id : Math.random().toString(36).slice(2, 10),
      name: str(x.name, 80), url: httpsUrl(x.url, 2000), guest: x.guest === true,
    })).filter((x) => x.url && !seen.has(x.id) && seen.add(x.id)).slice(0, 20),
  };
}
/** Rückblick nach dem Event: Bewertung 1–5 und zwei kurze Texte. */
function cleanFeedback(f) {
  f = f && typeof f === 'object' ? f : {};
  const r = Math.round(Number(f.rating));
  return { rating: r >= 1 && r <= 5 ? r : 0, good: str(f.good, 3000), better: str(f.better, 3000), skip: f.skip === true };
}

const PLAN_MAX = 200;
/** Wettkampfbeginn je Tag ({ '2027-02-06': '09:00' }) – Anker für relative Ablauf-Zeiten. */
function cleanDayStart(ds) {
  const out = {};
  if (ds && typeof ds === 'object' && !Array.isArray(ds)) for (const [d, t] of Object.entries(ds).slice(0, 70)) if (Lib.isValidIso(d) && TIME_RE.test(t)) out[d] = t;
  return out;
}
/** Zuständig: Person aus dem Team dieses Events ('p:<id>') oder eine Position ('pos:<Text>'). Unbekannte Personen fallen weg. */
function cleanWho(w, teamIds) {
  if (typeof w !== 'string' || !teamIds) return '';
  if (w.startsWith('p:')) return teamIds.has(w.slice(2)) ? w : '';
  if (w.startsWith('pos:')) { const p = str(w.slice(4), 80); return p ? 'pos:' + p : ''; }
  if (w === 'me') return 'me'; // ich selbst (in meiner Rolle im Event)
  return '';
}
function cleanPlan(list, dayStart = {}, teamIds = null) {
  const out = (Array.isArray(list) ? list : []).filter((x) => x && typeof x === 'object').slice(0, PLAN_MAX).map((x) => {
    const d = Lib.isValidIso(x.d) ? x.d : '';
    const o = Number(x.off), off = x.off === null || x.off === undefined || x.off === '' || !Number.isFinite(o) ? null : Math.max(-720, Math.min(720, Math.round(o)));
    // relative Zeit: Uhrzeit immer aus dem Beginn des Tages berechnet (leer, solange keiner eingetragen ist)
    const t = off !== null ? (dayStart[d] ? Lib.addMinutes(dayStart[d], off) : '') : TIME_RE.test(x.t) ? x.t : '';
    const item = { id: midOk(x.id) ? x.id : Math.random().toString(36).slice(2, 10), d, t, text: str(x.text, 300) };
    if (off !== null) item.off = off;
    if (x.todo === true) item.todo = true;
    const who = cleanWho(x.who, teamIds);
    if (who) item.who = who;
    if (midOk(x.after)) item.after = x.after;
    else if (midOk(x.before)) item.before = x.before;
    // fest (bleibt beim Verschieben stehen), Dauer in Minuten (Ende), ursprüngliche Uhrzeit vor dem Verschieben
    if (x.fix === true) item.fix = true;
    const du = Math.round(Number(x.dur));
    if (Number.isFinite(du) && du >= 1 && du <= 720) item.dur = du;
    if (item.t && TIME_RE.test(x.t0) && x.t0 !== item.t) item.t0 = x.t0;
    return item;
  }).filter((x) => x.d && x.text);
  // „Vor/nach der Runde“: nur an einem vorhandenen Punkt desselben Tags, der selbst keiner ist; Uhrzeit wie die Runde
  const byId = new Map(out.map((x) => [x.id, x]));
  for (const x of out) {
    const rel = x.after ? 'after' : x.before ? 'before' : '';
    if (!rel) continue;
    const ref = byId.get(x[rel]);
    if (!ref || ref === x || ref.after || ref.before || ref.d !== x.d) { delete x[rel]; continue; }
    x.t = ref.t; delete x.off; delete x.fix; delete x.dur; delete x.t0;
  }
  return out;
}
/** Kommentare zu Ablauf-Punkten: { punktId: [{ id, at, by: 'me' | 'p:<teamId>', name, text }] }, höchstens 20 je Punkt. */
const PLAN_NOTE_MAX = 20;
function cleanPlanNotes(pn, plan) {
  const ids = new Set(plan.map((x) => x.id)), out = {};
  if (!pn || typeof pn !== 'object' || Array.isArray(pn)) return out;
  for (const [id, list] of Object.entries(pn)) {
    if (!ids.has(id) || !Array.isArray(list)) continue;
    const seen = new Set();
    const notes = list.filter((n) => n && typeof n === 'object' && midOk(n.id) && !seen.has(n.id) && seen.add(n.id) && str(n.text, 500)).slice(0, PLAN_NOTE_MAX).map((n) => {
      const at = str(n.at, 40);
      return { id: n.id, at: /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(at) ? at : new Date().toISOString(),
        by: n.by === 'me' || (typeof n.by === 'string' && /^p:[a-z0-9]{1,20}$/.test(n.by)) ? n.by : 'me', name: str(n.name, 80), text: str(n.text, 500) };
    });
    if (notes.length) out[id] = notes;
  }
  return out;
}
/** Erledigt-Stand der To-dos im Ablauf: nur für vorhandene To-do-Punkte. */
function cleanPlanDone(pd, plan) {
  const ids = new Set(plan.filter((x) => x.todo).map((x) => x.id)), out = {};
  if (pd && typeof pd === 'object' && !Array.isArray(pd)) {
    for (const [id, v] of Object.entries(pd)) {
      if (!ids.has(id) || !v || typeof v !== 'object') continue;
      const at = str(v.at, 40);
      out[id] = { at: /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(at) ? at : new Date().toISOString(), by: str(v.by, 80) };
    }
  }
  return out;
}
function cleanCustom(c) {
  const out = {};
  if (c && typeof c === 'object' && !Array.isArray(c)) for (const [k, v] of Object.entries(c).slice(0, 30)) if (midOk(k) && typeof v === 'string') out[k] = v.slice(0, 8000);
  return out;
}
function cleanPeople(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter((p) => p && typeof p === 'object').map((p) => {
    const email = str(p.email, 200);
    return {
      id: midOk(p.id) ? p.id : Math.random().toString(36).slice(2, 10),
      name: str(p.name, 120), pos: str(p.pos, 80), email: MAIL_EMAIL_RE.test(email) ? email : '',
      phone: str(p.phone, 40).replace(/[^\d+ ()/-]/g, ''), note: str(p.note, 500),
    };
  }).filter((p) => p.name && !seen.has(p.name.toLowerCase()) && seen.add(p.name.toLowerCase())).slice(0, 500);
}
function cleanMsgTpls(list) {
  if (!Array.isArray(list)) return Lib.MSG_DEFAULTS.map((t) => ({ ...t }));
  const seen = new Set();
  return list.filter((t) => t && typeof t === 'object').map((t) => ({
    id: midOk(t.id) ? t.id : Math.random().toString(36).slice(2, 10),
    name: str(t.name, 80) || 'Vorlage', channel: t.channel === 'mail' ? 'mail' : 'whatsapp',
    subject: str(t.subject, 300), body: typeof t.body === 'string' ? t.body.slice(0, 8000) : '',
  })).filter((t) => !seen.has(t.id) && seen.add(t.id)).slice(0, 30);
}
function cleanMailTpl(t) {
  const d = Lib.MAIL_DEFAULTS;
  t = t && typeof t === 'object' ? t : {};
  const pick = (k, max) => (typeof t[k] === 'string' ? t[k].slice(0, max) : d[k]);
  return { subject: pick('subject', 300), rules: pick('rules', 4000), startlists: pick('startlists', 2000), food: pick('food', 2000), closing: pick('closing', 3000) };
}
// =====================================================================
// Termin-Einladungen zwischen Personen (Briefkasten: worker/src/post.mjs)
// Geteilt wird nur, was hier steht – nie Preise, Vergütung, Rechnung, Notizen, Reisekosten, Checkliste, Rückblick.
// =====================================================================
const INVITE_PARTS = ['hotel', 'team', 'plan', 'contacts'];
const cleanInviteParts = (p) => INVITE_PARTS.filter((k) => Array.isArray(p) && p.includes(k));
/** Teile, die bei einer Einladung abgeglichen werden: Eckdaten immer, der Rest wie freigegeben. */
const syncParts = (parts) => ['basics', ...cleanInviteParts(parts)];
const INVITE_ID_RE = /^[a-v0-9]{20}$/;

/** Die freigegebenen Daten eines Events – feste Liste erlaubter Felder. */
function invitePayload(ev, parts) {
  parts = cleanInviteParts(parts);
  const has = (k) => parts.includes(k);
  const out = {
    name: str(ev.name, 200), start: ev.start, end: ev.end, location: str(ev.location, 200), venue: cleanVenue(ev.venue),
    meldeschluss: Lib.isValidIso(ev.meldeschluss) ? ev.meldeschluss : '', vlLink: /^https?:\/\/\S+$/i.test(str(ev.vlLink, 1000)) ? str(ev.vlLink, 1000) : '',
  };
  if (has('hotel')) {
    const h = ev.hotel || {};
    out.hotel = { name: str(h.name, 200), address: str(h.address, 300), organizer: h.status === 'organizer' };
  }
  if (has('team')) {
    out.team = cleanTeam(ev.team).map((m) => ({ id: m.id, pos: m.pos, name: m.name, task: m.task, room: m.room, from: m.from, to: m.to, ...(has('contacts') && m.email ? { email: m.email } : {}) }));
  }
  if (has('plan')) {
    out.plan = cleanPlan(ev.plan, cleanDayStart(ev.dayStart)).filter((x) => !x.todo).map((x) => ({ id: x.id, d: x.d, t: x.t, text: x.text })); // eigene To-dos gehen nie mit
    const d = cleanDocs(ev.docs); // Dokumente nur, wenn „Für Eingeladene“ angehakt
    out.docs = [
      ...(d.folderGuest && d.folder ? [{ name: d.folderName || 'Ordner', url: d.folder }] : []),
      ...(d.folder2Guest && d.folder2 ? [{ name: d.folder2Name || 'Ordner 2', url: d.folder2 }] : []),
      ...d.links.filter((x) => x.guest).map((x) => ({ name: x.name || 'Dokument', url: x.url })),
    ];
  }
  if (has('contacts')) {
    const c = ev.contact || {};
    out.contact = { name: str(c.name, 200), phone: str(c.phone, 100), email: str(c.email, 200) };
  }
  return out;
}
const PART_KEYS = { basics: ['name', 'start', 'end', 'location', 'venue', 'meldeschluss', 'vlLink'], hotel: ['hotel'], team: ['team'], plan: ['plan', 'docs'], contacts: ['contact'] };
/** Kurzer Fingerabdruck eines Teils: daran erkennt der Empfänger, welche Teile sich seit dem letzten Stand geändert haben. */
function partHash(data, part) {
  const s = JSON.stringify((PART_KEYS[part] || []).map((k) => (data && data[k] !== undefined ? data[k] : null)));
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
/** Teile einer Einladung in ein eigenes Event übernehmen. Rolle, Status, Vergütung, Notizen und Checkliste bleiben unberührt. */
function applyInvite(ev, data, parts, sync) {
  const out = { ...ev };
  data = data || {};
  for (const p of parts) {
    if (p === 'basics') Object.assign(out, { name: data.name, start: data.start, end: data.end, location: data.location || '', venue: data.venue || {}, meldeschluss: data.meldeschluss || '', vlLink: data.vlLink || '' });
    else if (p === 'hotel' && data.hotel && (data.hotel.name || data.hotel.address)) {
      const h = ev.hotel || {};
      out.hotel = { ...h, name: data.hotel.name, address: data.hotel.address, status: data.hotel.organizer ? 'organizer' : !h.status || h.status === 'none' ? 'open' : h.status };
    } else if (p === 'team' && Array.isArray(data.team)) out.team = data.team;
    else if (p === 'plan') {
      // übernommener Zeitplan ersetzt nur die Programmpunkte; eigene To-dos bleiben
      out.plan = [...(Array.isArray(data.plan) ? data.plan.map((x) => ({ ...x, todo: false, who: '', off: null })) : []), ...(ev.plan || []).filter((x) => x.todo)];
      const old = new Set(sync.links || []), docs = ev.docs || {};
      const add = (Array.isArray(data.docs) ? data.docs : []).map((x) => ({ id: Math.random().toString(36).slice(2, 10), name: x.name, url: x.url, guest: false }));
      out.docs = { ...docs, links: [...(Array.isArray(docs.links) ? docs.links : []).filter((x) => !old.has(x.id)), ...add].slice(0, 20) };
      sync.links = add.map((x) => x.id);
    } else if (p === 'contacts' && data.contact) out.contact = data.contact;
  }
  return out;
}
/** Verbindung eines übernommenen Events zu seiner Einladung. */
function cleanSync(s) {
  if (!s || typeof s !== 'object' || !INVITE_ID_RE.test(s.id)) return null;
  const h = {};
  for (const k of ['basics', ...INVITE_PARTS]) if (s.h && typeof s.h[k] === 'string' && /^[0-9a-z]{1,10}$/.test(s.h[k])) h[k] = s.h[k];
  return { id: s.id, from: str(s.from, 120), h, links: (Array.isArray(s.links) ? s.links : []).filter(midOk).slice(0, 20) };
}
/** Briefkasten für die Oberfläche: Personenliste, neue Einladungen, Änderungen, Absagen, eigene Einladungen je Event. */
async function postView(post, db) {
  const { me, members, inbox, sent } = await post.view(db.settings.myName);
  const bySync = new Map(db.events.filter((e) => e.sync).map((e) => [e.sync.id, e]));
  const invites = [], updates = [], cancels = [];
  for (const x of inbox) {
    const ev = bySync.get(x.id);
    if (x.state === 'open') invites.push({ id: x.id, from: x.from, parts: cleanInviteParts(x.parts), data: x.data });
    else if (!ev) continue;
    else if (x.state === 'cancelled') cancels.push({ id: x.id, event: ev.id, from: x.from, name: ev.name });
    else {
      const parts = syncParts(x.parts).filter((p) => partHash(x.data, p) !== ev.sync.h[p]);
      if (parts.length) updates.push({ id: x.id, event: ev.id, from: x.from, parts, data: x.data });
    }
  }
  return { me, members, invites, updates, cancels, sent };
}

function cleanEvent(inp, existing) {
  if (!inp || typeof inp !== 'object') return null;
  const name = str(inp.name, 200);
  const start = str(inp.start, 10);
  if (!name || !Lib.isValidIso(start)) return null;
  let end = str(inp.end, 10);
  if (!Lib.isValidIso(end) || end < start) end = start;
  if (Lib.diffDays(start, end) > 60) end = Lib.addDays(start, 60);
  const roleIds = Lib.DEFAULT_ROLES.map((r) => r.id);
  const hotel = inp.hotel && typeof inp.hotel === 'object' ? inp.hotel : {};
  const contact = inp.contact && typeof inp.contact === 'object' ? inp.contact : {};
  const same = existing === inp;
  const team = cleanTeam(inp.team), dayStart = cleanDayStart(inp.dayStart);
  const plan = cleanPlan(inp.plan, dayStart, new Set(team.map((m) => m.id)));
  return {
    id: existing?.id && ID_RE.test(existing.id) ? existing.id : newId(),
    name,
    location: str(inp.location, 200),
    venue: cleanVenue(inp.venue),
    team,
    mail: cleanMail(inp.mail),
    plan, dayStart, planDone: cleanPlanDone(inp.planDone, plan), planNotes: cleanPlanNotes(inp.planNotes, plan),
    travel: cleanTravel(inp.travel),
    docs: cleanDocs(inp.docs),
    feedback: cleanFeedback(inp.feedback),
    material: cleanMaterialUse(inp.material),
    times: cleanTimes(inp.times),
    start, end,
    aufbauDays: Math.max(0, Math.min(10, Math.floor(num(inp.aufbauDays, 0)))),
    status: Lib.STATUS[inp.status] ? inp.status : 'zusage',
    role: roleIds.includes(inp.role) || Lib.CUSTOM_ROLE_RX.test(String(inp.role || '')) ? inp.role : '',
    roleOther: str(inp.roleOther, 100),
    dayRate: optNum(inp.dayRate),
    aufbauRate: optNum(inp.aufbauRate),
    anreise: inp.anreise === true,
    anreiseFee: optNum(inp.anreiseFee),
    extras: cleanEventExtras(inp.extras),
    hotel: {
      status: Lib.HOTEL[hotel.status] ? hotel.status : 'none',
      name: str(hotel.name, 200), address: str(hotel.address, 300), link: str(hotel.link, 1000),
      ...(() => {
        const room = hotel.room === 'EZ' || hotel.room === 'DZ' ? hotel.room : '';
        const from = room && Lib.isValidIso(hotel.from) ? hotel.from : '';
        let to = room && Lib.isValidIso(hotel.to) ? hotel.to : '';
        if (from && to && to <= from) to = Lib.addDays(from, 1);
        if (from && to && Lib.diffDays(from, to) > 90) to = Lib.addDays(from, 90);
        return { room, from, to };
      })(),
    },
    contact: { name: str(contact.name, 200), phone: str(contact.phone, 100), email: str(contact.email, 200) },
    invoice: Lib.INVOICE[inp.invoice] ? inp.invoice : 'offen',
    notes: str(inp.notes, 10000),
    meldeschluss: Lib.isValidIso(inp.meldeschluss) ? inp.meldeschluss : '',
    report: cleanReport(inp.report),
    vlLink: /^https?:\/\/\S+$/i.test(str(inp.vlLink, 1000)) ? str(inp.vlLink, 1000) : '',
    checklist: cleanChecklist(inp.checklist),
    sync: cleanSync(inp.sync),
    guests: same ? cleanGuests(inp.guests) : existing ? cleanGuests(existing.guests) : [],
    teamLink: same ? cleanTeamLink(inp.teamLink) : existing ? cleanTeamLink(existing.teamLink) : null,
    // Showcaller: Feinablauf und Bedien-Link ändern sich nur über /show bzw. /showlink – ein älteres Formular überschreibt sie nie
    show: same ? Lib.showClean(inp.show) : existing ? Lib.showClean(existing.show) : null,
    showLink: same ? cleanShare(inp.showLink) : existing ? cleanShare(existing.showLink) : null,
    ignoredWarnings: (Array.isArray(inp.ignoredWarnings) ? inp.ignoredWarnings : [])
      .filter((k) => typeof k === 'string' && (/^[bdw]:[a-v0-9]{8,64}$/.test(k) || /^m:[a-z0-9]{1,20}$/.test(k))).slice(0, 100),
    rev: (Number(existing?.rev) || 0) + (same ? 0 : 1),
    created: existing?.created || new Date().toISOString(),
    updated: same && existing.updated ? existing.updated : new Date().toISOString(),
  };
}

function cleanBlocker(inp, existing) {
  if (!inp || typeof inp !== 'object') return null;
  const start = str(inp.start, 10);
  if (!Lib.isValidIso(start)) return null;
  let end = str(inp.end, 10);
  if (!Lib.isValidIso(end) || end < start) end = start;
  if (Lib.diffDays(start, end) > 366) end = Lib.addDays(start, 366);
  const same = existing === inp;
  return {
    id: existing?.id && ID_RE.test(existing.id) ? existing.id : newId(),
    start, end,
    reason: str(inp.reason, 200) || 'Geblockt',
    soft: inp.soft === true && inp.free !== true,
    free: inp.free === true,
    rev: (Number(existing?.rev) || 0) + (same ? 0 : 1),
    updated: same && existing.updated ? existing.updated : new Date().toISOString(),
  };
}

function normalizeDb(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  return {
    settings: normalizeSettings(raw.settings),
    events: (Array.isArray(raw.events) ? raw.events : []).map((e) => cleanEvent(e, e)).filter(Boolean),
    blockers: (Array.isArray(raw.blockers) ? raw.blockers : []).map((b) => cleanBlocker(b, b)).filter(Boolean),
  };
}

// =====================================================================
// Kalender-Einträge (ICS und Google) – ohne Preise, Notizen, Rechnung
// =====================================================================
function calendarItems(db, variant) {
  const s = db.settings, out = [];
  for (const ev of db.events) {
    if (ev.status === 'angefragt' && !s.calendar.angefragt) continue;
    if (ev.status === 'info' && !s.calendar.info) continue;
    if (variant === 'kompakt') {
      // Nur Name und Ort: ein mehrtägiger Ganztagstermin von der Anreise bis zum letzten Tag, ohne Uhrzeiten, sonst nichts.
      // Beginnt am Anreisetag (Vortag oder früherer Check-in); bleibt das eigene Zimmer über den letzten Tag hinaus,
      // reicht er bis zum Check-out-Tag.
      const days = Lib.calendarDays(ev, s), mr = ev.status === 'info' ? null : Lib.myRoom(ev);
      let start = days[0].date, endDate = days[days.length - 1].date;
      if (mr && mr.from && mr.to && mr.from < start) start = mr.from;
      if (mr && mr.from && mr.to && mr.to > endDate) endDate = mr.to;
      // rev + 2: neue SEQUENCE, damit abonnierte Kalender die frühere Fassung mit Uhrzeit ersetzen
      out.push({
        pid: ev.id + 'k', rev: (ev.rev || 0) + 2, updated: ev.updated, summary: ev.name,
        location: ev.location || (ev.venue && ev.venue.address) || '', description: '',
        start, endExclusive: Lib.addDays(endDate, 1),
        transparent: ev.status === 'info', tentative: ev.status === 'angefragt',
      });
      continue;
    }
    const role = Lib.roleName(ev, s);
    const prefix = ev.status === 'angefragt' ? '[Angefragt] ' : ev.status === 'info' ? '[Info] ' : '';
    const desc = [`Status: ${Lib.STATUS[ev.status].label}`];
    if (role && ev.status !== 'info') desc.push(`Rolle: ${role}`);
    const v = ev.venue || {};
    if (v.name || v.address) desc.push(`Halle: ${Lib.venueText(ev)}`, `  Navigation: ${Lib.venueMaps(ev)}`);
    if (ev.aufbauDays) desc.push(`Aufbau: ${ev.aufbauDays} Tag(e), Wettkampf ab ${Lib.fmtWd(ev.start)}`);
    if (ev.anreise) desc.push(`Anreise am Vortag (${Lib.fmtWd(Lib.addDays(Lib.firstDay(ev), -1))})`);
    if (ev.status !== 'info' && ev.hotel.status !== 'none') {
      desc.push(`Hotel: ${Lib.HOTEL[ev.hotel.status]}`);
      if (ev.hotel.name) desc.push(`  ${ev.hotel.name}`);
      const mr = Lib.myRoom(ev);
      if (mr && mr.from && mr.to) desc.push(`  ${mr.room} · Check-in ${Lib.fmtWd(mr.from)} · Check-out ${Lib.fmtWd(mr.to)}`);
      if (ev.hotel.address) desc.push(`  ${ev.hotel.address}`);
      if (ev.hotel.link) desc.push(`  ${ev.hotel.link}`);
      else if (ev.hotel.address) desc.push(`  Navigation: ${Lib.mapsLink([ev.hotel.name, ev.hotel.address].filter(Boolean).join(', '))}`);
    }
    if (ev.vlLink) desc.push(`Vertical Life: ${ev.vlLink}`);
    // Datenschutz: keine Namen oder Kontaktdaten anderer Personen (Ansprechpartner, Team) im Kalender
    // Jeder Tag ein eigener Termin mit Uhrzeit (Standard 8–20 Uhr, Anreise 16–20 Uhr, im Event änderbar)
    const title = ev.name + (role && ev.status !== 'info' ? ` – ${role}` : '');
    for (const d of Lib.calendarDays(ev, s)) {
      const label = d.kind === 'anreise' ? 'Anreise · ' : d.kind === 'aufbau' ? 'Aufbau · ' : '';
      out.push({
        pid: ev.id + (d.kind === 'anreise' ? 'a' : 'd' + d.date.replace(/-/g, '')), rev: ev.rev || 0, updated: ev.updated,
        summary: prefix + label + title + (d.n ? ` (Tag ${d.n})` : ''),
        location: Lib.venueText(ev), description: desc.join('\n'),
        start: d.date, endExclusive: Lib.addDays(d.date, 1), time: d.from, endTime: d.to,
        transparent: ev.status === 'info', tentative: ev.status === 'angefragt',
      });
    }
    // Termine aus der Checkliste (z. B. Briefing Schiedsrichter)
    for (const { it, due } of Lib.checklistRows(ev, s)) {
      if (!it.termin || !it.date) continue; // „Termin offen“ kommt nicht in den Kalender
      out.push({
        pid: ev.id + 't' + it.id, rev: ev.rev || 0, updated: ev.updated,
        summary: prefix + it.text + ' – ' + ev.name, location: Lib.venueText(ev),
        description: `Termin aus der Checkliste von „${ev.name}“ (${role || 'Saisonplaner'})`,
        start: due, endExclusive: Lib.addDays(due, 1), time: it.time || '19:00', minutes: 60,
        transparent: false, tentative: ev.status === 'angefragt',
      });
    }
  }
  if (s.calendar.blocker && variant !== 'kompakt') {
    for (const b of db.blockers) {
      out.push({
        pid: b.id, rev: b.rev || 0, updated: b.updated,
        summary: (b.free ? 'Frei halten: ' : b.soft ? 'Evtl. geblockt: ' : 'Geblockt: ') + b.reason,
        location: '', description: 'Blocker aus dem Saisonplaner',
        start: b.start, endExclusive: Lib.addDays(b.end, 1), transparent: false, tentative: b.soft,
      });
    }
  }
  return out.sort((a, b) => (a.start < b.start ? -1 : 1));
}

const enc = new TextEncoder();
function icsEscape(t) { return String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function icsFold(line) {
  if (enc.encode(line).length <= 74) return line;
  const parts = []; let cur = '', curLen = 0;
  for (const ch of line) {
    const l = enc.encode(ch).length;
    if (curLen + l > (parts.length ? 73 : 74)) { parts.push(cur); cur = ''; curLen = 0; }
    cur += ch; curLen += l;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}
const icsDate = (iso) => iso.replace(/-/g, '');
const icsStamp = (d) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
/** Endzeit eines Termins am selben Tag (höchstens 23:59). */
function endTime(time, minutes) {
  const [h, m] = time.split(':').map(Number);
  const t = Math.min(23 * 60 + 59, h * 60 + m + minutes);
  return Lib.pad(Math.floor(t / 60)) + ':' + Lib.pad(t % 60);
}
const icsLocal = (date, time) => icsDate(date) + 'T' + time.replace(':', '') + '00';
const VTIMEZONE = ['BEGIN:VTIMEZONE', 'TZID:Europe/Berlin',
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
  'END:VTIMEZONE'];

function buildIcs(db, variant) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Saisonplaner//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:Saisonplanung${variant === 'kompakt' ? ' (kompakt)' : ''}`, 'X-WR-TIMEZONE:Europe/Berlin', 'REFRESH-INTERVAL;VALUE=DURATION:PT4H', 'X-PUBLISHED-TTL:PT4H'];
  const now = icsStamp(Date.now());
  const items = calendarItems(db, variant);
  if (items.some((it) => it.time)) L.push(...VTIMEZONE);
  for (const it of items) {
    L.push('BEGIN:VEVENT', `UID:${it.pid}@saisonplaner.local`, `DTSTAMP:${now}`,
      `LAST-MODIFIED:${icsStamp(it.updated || Date.now())}`, `SEQUENCE:${it.rev}`);
    if (it.time) L.push(`DTSTART;TZID=Europe/Berlin:${icsLocal(it.start, it.time)}`, `DTEND;TZID=Europe/Berlin:${icsLocal(it.endDate || it.start, it.endTime || endTime(it.time, it.minutes || 60))}`);
    else L.push(`DTSTART;VALUE=DATE:${icsDate(it.start)}`, `DTEND;VALUE=DATE:${icsDate(it.endExclusive)}`);
    L.push(`SUMMARY:${icsEscape(it.summary)}`);
    if (it.location) L.push(`LOCATION:${icsEscape(it.location)}`);
    if (it.description) L.push(`DESCRIPTION:${icsEscape(it.description)}`);
    L.push(`STATUS:${it.tentative ? 'TENTATIVE' : 'CONFIRMED'}`,
      `TRANSP:${it.transparent ? 'TRANSPARENT' : 'OPAQUE'}`, 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(icsFold).join('\r\n') + '\r\n';
}

function buildCsv(db, year) {
  const s = db.settings;
  const conf = Lib.conflicts(db.events, db.blockers, null, db.settings);
  const de = (n) => (Number(n) || 0).toFixed(2).replace('.', ',');
  const q = (v) => { const t = String(v ?? ''); return /[;"\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const rows = [['Typ', 'Aufbau ab', 'Von', 'Bis', 'Event', 'Ort', 'Status', 'Rolle', 'Wettkampftage', 'Tagessatz', 'Aufbautage',
    'Aufbau-Tagessatz', 'Anreise Vortag', 'Anreisepauschale', 'Summe', 'Hotel', 'Hotelname', 'Hoteladresse', 'Hotellink',
    'Ansprechpartner', 'Telefon', 'E-Mail', 'Rechnung', 'Notizen', 'Warnungen', 'Vertical Life']];
  for (const ev of Lib.sortEvents(Lib.eventsInYear(db.events, year))) {
    const m = Lib.money(ev, s), info = ev.status === 'info';
    rows.push(['Event', ev.aufbauDays ? Lib.fmtY(Lib.firstDay(ev)) : '', Lib.fmtY(ev.start), Lib.fmtY(Lib.lastDay(ev)), ev.name, ev.location,
      Lib.STATUS[ev.status].label, info ? '' : Lib.roleName(ev, s), m.days, info ? '' : de(m.dayRate), ev.aufbauDays || '',
      info || !ev.aufbauDays ? '' : de(m.aufbauRate), ev.anreise ? 'ja' : '', ev.anreise ? de(m.anreiseFee) : '', info ? '' : de(m.total),
      info ? '' : Lib.HOTEL[ev.hotel.status], ev.hotel.name, ev.hotel.address, ev.hotel.link,
      ev.contact.name, ev.contact.phone, ev.contact.email, ev.status === 'zusage' ? Lib.INVOICE[ev.invoice] : '', ev.notes,
      (conf.byEvent[ev.id] || []).map((c) => c.text).join(' | '), ev.vlLink]);
  }
  for (const b of db.blockers.filter((b) => b.end >= `${year}-01-01` && b.start <= `${year}-12-31`)) {
    rows.push(['Blocker', '', Lib.fmtY(b.start), Lib.fmtY(b.end), b.reason, '', b.soft ? 'unsicher' : 'geblockt', ...Array(19).fill('')]);
  }
  return '\ufeff' + rows.map((r) => r.map(q).join(';')).join('\r\n') + '\r\n';
}

// =====================================================================
// Excel (.xlsx) ohne Zusatzpakete: unkomprimiertes ZIP mit SpreadsheetML
// =====================================================================
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zipStore(files) {
  const parts = [], central = [];
  let off = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  const T = u16(0), D = u16(((2026 - 1980) << 9) | (1 << 5) | 1);
  for (const f of files) {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
    const common = [...u16(20), ...u16(0x0800), ...u16(0), ...T, ...D, ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
    const local = Uint8Array.from([...u32(0x04034b50), ...common]);
    parts.push(local, name, data);
    central.push(Uint8Array.from([...u32(0x02014b50), ...u16(20), ...common, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), name);
    off += local.length + name.length + data.length;
  }
  const cSize = central.reduce((a, b) => a + b.length, 0);
  const end = Uint8Array.from([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cSize), ...u32(off), ...u16(0)]);
  const all = [...parts, ...central, end], out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}
const xmlEsc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const colName = (i) => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + (i % 26));
const excelDate = (isoDate) => Lib.diffDays('1899-12-30', isoDate);
/**
 * sheets: [{ name, cols: [Breite…], rows: [[Zelle…]] }]
 * Zelle: Text | Zahl | { v, s } | { f: 'SUM(…)', v, s } | { d: 'JJJJ-MM-TT' } ; s: 1 fett, 2 Euro, 3 Datum, 4 Euro fett, 5 grau klein
 */
function buildXlsx(sheets) {
  const cell = (c, ref) => {
    if (c === null || c === undefined || c === '') return '';
    if (typeof c !== 'object') c = { v: c };
    if (c.d) return `<c r="${ref}" s="${c.s || 3}"><v>${excelDate(c.d)}</v></c>`;
    if (c.f) return `<c r="${ref}" s="${c.s || 0}"><f>${xmlEsc(c.f)}</f>${typeof c.v === 'number' ? `<v>${c.v}</v>` : ''}</c>`;
    if (typeof c.v === 'number' && Number.isFinite(c.v)) return `<c r="${ref}" s="${c.s || 0}"><v>${c.v}</v></c>`;
    return `<c r="${ref}" t="inlineStr" s="${c.s || 0}"><is><t xml:space="preserve">${xmlEsc(c.v)}</t></is></c>`;
  };
  const sheetXml = (sh) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    + `<cols>${sh.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>`
    + sh.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((c, ci) => cell(c, colName(ci) + (ri + 1))).join('')}</row>`).join('')
    + '</sheetData><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>';
  const files = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
      + sheets.map((sh, i) => `<sheet name="${xmlEsc(sh.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
      + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00 &quot;€&quot;"/><numFmt numFmtId="165" formatCode="dd.mm.yyyy"/></numFmts>'
      + '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><sz val="9"/><color rgb="FF666666"/><name val="Calibri"/></font></fonts>'
      + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders>'
      + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6">'
      + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
      + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
      + '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
      + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
    ...sheets.map((sh, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(sh) })),
  ];
  return zipStore(files);
}

/** Reisekosten eines Jahres als Excel: Übersicht je Event und Verpflegung je Tag. */
function buildTaxXlsx(db, year) {
  const rates = db.settings.taxRates;
  const { rows, totals, foreignUsed } = Lib.taxSummary(db.events, year, rates, db.settings.foreignRates);
  const kmHint = (t) => (t.km && !t.ticket ? (t.kmRate !== null ? t.kmRate.toFixed(2).replace('.', ',') + ' €/km' : 'km-Satz wechselt') : '');
  const E = (v, bold) => ({ v, s: bold ? 4 : 2 });
  const head = ['Abfahrt', 'Rückkehr', 'Event', 'Ort', 'Tage', 'Verpflegung', 'Hinweis', 'km (Pkw, gesamt)', 'km-Pauschale', 'Bahn (nachrichtlich)', 'Flug (nachrichtlich)', 'Sonstiges (nachrichtlich)', 'Fahrtkosten (Pauschale)', 'Erstattet', 'Summe'];
  const r1 = [head.map((h) => ({ v: h, s: 1 }))];
  for (const { ev, t } of rows) {
    r1.push([{ d: t.from }, { d: t.to }, ev.name, ev.location || '', t.nDays, E(t.vma), [t.manual ? 'eigener Betrag' : t.cuts.length ? 'gekürzt: ' + t.cuts.join(', ') : '', t.daily ? `${t.trips} Tagesreise(n)${t.under8 ? ', unter 8 Std.' : ''}` : 'mit Übernachtung', t.abroad ? 'Ausland: ' + t.country : '', kmHint(t)].filter(Boolean).join(' · '),
      t.kmTotal || '', E(t.kmCost), E(t.bahn), E(t.flug), E(t.other), E(t.fahrt), E(t.refund), E(t.total)]);
  }
  const n = rows.length + 1, sum = (col) => ({ f: `SUM(${col}2:${col}${n})`, s: 4 });
  r1.push(['', '', { v: 'Summe', s: 1 }, '', { f: `SUM(E2:E${n})`, v: totals.nDays, s: 1 }, { ...sum('F'), v: totals.vma }, '', { f: `SUM(H2:H${n})`, v: totals.km, s: 1 },
    { ...sum('I'), v: totals.kmCost }, { ...sum('J'), v: totals.bahn }, { ...sum('K'), v: totals.flug }, { ...sum('L'), v: totals.other }, { ...sum('M'), v: totals.fahrt }, { ...sum('N'), v: totals.refund }, { ...sum('O'), v: totals.total }]);
  r1.push([], [{ v: Lib.taxNote(rates, year, foreignUsed), s: 5 }]);
  const KIND = Lib.dayKind;
  const r2 = [['Datum', 'Event', 'Art', 'Pauschale', 'Kürzung', 'Betrag'].map((h) => ({ v: h, s: 1 }))];
  for (const { ev, t } of rows) {
    if (t.manual) { r2.push([{ d: t.from }, ev.name, `eigener Betrag (${Lib.fmtY(t.from)} – ${Lib.fmtY(t.to)})`, '', '', E(t.vma)]); continue; }
    t.days.forEach((d, i) => r2.push([{ d: d.date }, ev.name, KIND(t, i) + (t.abroad ? ' · ' + t.country : ''), E(d.base), d.cut ? E(-d.cut) : '', E(d.amount)]));
  }
  const n2 = r2.length;
  r2.push(['', { v: 'Summe', s: 1 }, '', '', '', { f: `SUM(F2:F${n2})`, v: totals.vma, s: 4 }]);
  return buildXlsx([
    { name: `Reisekosten ${year}`, cols: [11, 11, 34, 18, 6, 12, 18, 9, 12, 10, 10, 11, 12, 11, 12], rows: r1 },
    { name: 'Verpflegung je Tag', cols: [11, 34, 22, 11, 10, 11], rows: r2 },
  ]);
}

function printHtml(template, db, year, prices) {
  const payload = {
    year, prices, generated: new Date().toISOString(),
    settings: prices ? { ...db.settings, people: [], msgTpls: [] } : { ...db.settings, people: [], msgTpls: [], roles: db.settings.roles.map((r) => ({ ...r, rate: 0, aufbauRate: 0 })), anreiseFee: 0, reportLink: '', loans: [], materials: [], extraIncome: [] },
    events: prices ? db.events.map((e) => ({ ...e, guests: [], team: [], plan: [], dayStart: {}, planDone: {}, planNotes: {}, teamLink: null, showLink: null, show: null, mail: null, docs: null, feedback: null, sync: null })) : db.events.map((e) => ({ ...e, guests: [], team: [], plan: [], dayStart: {}, planDone: {}, planNotes: {}, teamLink: null, showLink: null, show: null, mail: null, docs: null, feedback: null, sync: null, travel: null, checklist: null, notes: '', invoice: 'offen', dayRate: null, aufbauRate: null, anreiseFee: null, extras: [], contact: { name: '', phone: '', email: '' } })),
    blockers: prices ? db.blockers : db.blockers.map((b) => ({ ...b, reason: b.soft ? 'Evtl. belegt' : 'Nicht verfügbar' })),
  };
  const json = JSON.stringify(payload).replace(/</g, '\\u003c');
  return template.replace('__DATA__', () => json);
}
/** Druckansicht der Reisekosten: nur die Felder, die die Berechnung braucht. */
function printTaxHtml(template, db, year) {
  const pick = (e) => ({ id: e.id, name: e.name, location: e.location, start: e.start, end: e.end, aufbauDays: e.aufbauDays, anreise: e.anreise, status: e.status, travel: e.travel, hotel: { status: e.hotel.status, from: e.hotel.from || '', to: e.hotel.to || '' } });
  const payload = { kind: 'steuer', year, rates: db.settings.taxRates, foreign: db.settings.foreignRates, generated: new Date().toISOString(), events: Lib.taxEvents(db.events, year).map(pick) };
  const json = JSON.stringify(payload).replace(/</g, '\\u003c');
  return template.replace('__DATA__', () => json);
}

// =====================================================================
// Kalender-Abo (Apple Kalender u. a.): geheimer Link + Benutzername/Passwort (HTTP Basic)
// Läuft nur über den Teilen-Worker; das Passwort wird nur als Hash gespeichert.
// =====================================================================
const FEED_VARIANTS = ['voll', 'kompakt'];
const FEED_USER = 'planer';
const FEED_MAX_FAILS = 10, FEED_LOCK_MS = 15 * 60000;
async function feedHash(salt, password) { return b64url(await sha('SHA-256', salt + ':' + password)); }
function feedStatus(feeds, origin) {
  const out = {};
  for (const v of FEED_VARIANTS) {
    const f = feeds && feeds[v];
    out[v] = f && f.token ? { url: `${origin}/kalender/${f.token}.ics`, user: FEED_USER, created: f.created, lastFetch: f.lastFetch || '' } : null;
  }
  return out;
}
async function feedRoute(request, ctx, token) {
  const store = ctx.store;
  if (!store.getKv) return fail(404, 'Nicht gefunden');
  const feeds = (await store.getKv('calfeed')) || {};
  const v = FEED_VARIANTS.find((k) => feeds[k] && sameText(feeds[k].token, token));
  if (!v) return fail(404, 'Nicht gefunden');
  const f = feeds[v], failKey = 'calfail:' + v;
  const deny = () => new Response('Anmeldung erforderlich', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Saisonplaner Kalender", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8' } });
  const auth = request.headers.get('authorization') || '';
  const mm = auth.match(/^Basic\s+([A-Za-z0-9+/=]{1,400})$/i);
  if (!mm) return deny(); // Kalender-Apps fragen erst ohne Passwort – zählt nicht als Fehlversuch
  const gate = await failGate(store, failKey, FEED_MAX_FAILS, FEED_LOCK_MS);
  if (gate.locked) return fail(429, 'Zu viele Fehlversuche, bitte später erneut versuchen.');
  let user = '', pw = '';
  try { const dec = new TextDecoder().decode(Uint8Array.from(atob(mm[1]), (c) => c.charCodeAt(0))); const i = dec.indexOf(':'); user = dec.slice(0, i); pw = dec.slice(i + 1); } catch { return deny(); }
  const ok = user.trim().toLowerCase() === FEED_USER && sameText(await feedHash(f.salt, pw), f.hash);
  if (!ok) return deny();
  await store.putKv(failKey, { n: 0, until: 0 });
  if (!f.lastFetch || Date.now() - Date.parse(f.lastFetch) > 3600000) { f.lastFetch = new Date().toISOString(); await store.putKv('calfeed', { ...feeds, [v]: f }); }
  const db = await store.load();
  return new Response(request.method === 'HEAD' ? null : buildIcs(db, v), { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `inline; filename="Saisonplanung${v === 'kompakt' ? '-kompakt' : ''}.ics"` } });
}

// =====================================================================
// Google Kalender (eigener Kalender "Saisonplanung", nur Scope für selbst angelegte Kalender)
// =====================================================================
const G_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
const G_TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';
const T_API = 'https://tasks.googleapis.com/tasks/v1';

/** To-dos für Google Aufgaben: offene Checklistenpunkte, Rechnung und Einsatzübersicht (ohne Preise). */
function taskItems(db, today = Lib.todayIso()) {
  const s = db.settings, out = [];
  for (const ev of db.events) {
    if (ev.status !== 'zusage' || Lib.lastDay(ev) < Lib.addDays(today, -45)) continue;
    for (const { it, due } of Lib.checklistRows(ev, s)) {
      if (it.termin || !due) continue;
      out.push({ pid: ev.id + 'c' + it.id, ev: ev.id, kind: 'cl', item: it.id, title: `${it.text} – ${ev.name}`, due, done: !!it.done });
    }
    const after = Lib.addDays(Lib.lastDay(ev), 1);
    if (Lib.money(ev, s).total > 0) out.push({ pid: ev.id + 'r', ev: ev.id, kind: 'inv', title: `Rechnung schreiben – ${ev.name}`, due: after, done: (ev.invoice || 'offen') !== 'offen' });
    out.push({ pid: ev.id + 'e', ev: ev.id, kind: 'rep', title: `Einsatzübersicht eintragen – ${ev.name}`, due: after, done: !!(ev.report && ev.report.done) });
  }
  return out.sort((a, b) => (a.due < b.due ? -1 : 1));
}

/** Abhaken in Google Aufgaben ins Event übernehmen. Gibt das geänderte Event zurück (oder null). */
function applyTaskDone(ev, settings, t, done) {
  const next = JSON.parse(JSON.stringify(ev));
  if (t.kind === 'cl') {
    const cl = Lib.checklistOf(ev, settings);
    if (!cl) return null;
    next.checklist = { template: cl.template, items: cl.items.map((x) => ({ ...x })) };
    const it = next.checklist.items.find((x) => x.id === t.item);
    if (!it || !!it.done === done) return null;
    it.done = done;
    if (done) it.doneAt = new Date().toISOString(); else delete it.doneAt;
  } else if (t.kind === 'inv') {
    if (done === ((ev.invoice || 'offen') !== 'offen')) return null;
    next.invoice = done ? 'gestellt' : 'offen';
  } else if (t.kind === 'rep') {
    next.report = { ...(ev.report || {}), done };
  } else return null;
  return cleanEvent(next, ev);
}
const G_API = 'https://www.googleapis.com/calendar/v3';

function b64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
async function sha(alg, text) { return crypto.subtle.digest(alg, enc.encode(text)); }

// =====================================================================
// Verschlüsselte Sicherung (wöchentlich per Mail)
// Der Schlüssel wird im Browser aus dem Backup-Passwort abgeleitet (PBKDF2); der Server
// kennt nur den abgeleiteten Schlüssel, nie das Passwort. Mail-Anhang ist AES-GCM-verschlüsselt.
// =====================================================================
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const toB64 = (bytes) => { let s = ''; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b); return btoa(s); };
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function backupJson(db) { return JSON.stringify({ app: 'saisonplaner', exported: new Date().toISOString(), ...db }); }
async function encryptBackup(db, keyInfo) {
  const key = await crypto.subtle.importKey('raw', fromB64(keyInfo.key), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(backupJson(db)));
  return JSON.stringify({ app: 'saisonplaner-backup', v: 1, created: new Date().toISOString(), kdf: 'PBKDF2-SHA256', iter: keyInfo.iter, salt: keyInfo.salt, iv: toB64(iv), data: toB64(data) });
}
function backupStatus(k, last) {
  return { configured: !!(k && k.key), set: (k && k.set) || null, last: (last && last.at) || null, lastError: (last && last.error) || '', count: (last && last.events) || 0 };
}

const hasTasksScope = (cfg) => String(cfg.scope || '').split(' ').includes(G_TASKS_SCOPE);
function googleStatus(cfg, redirect) {
  return {
    configured: !!(cfg.clientId && cfg.clientSecret), connected: !!cfg.refreshToken,
    clientId: cfg.clientId || '', lastSync: cfg.lastSync || null, lastError: cfg.lastError || '',
    lastResult: cfg.lastResult || '', syncing: !!(cfg.syncingSince && Date.now() - cfg.syncingSince < 120000),
    pending: !!cfg.pending, redirect, calendarId: cfg.calendarId || '', tasksScope: hasTasksScope(cfg),
  };
}

class Google {
  constructor(store) { this.store = store; this.cfg = null; this.ops = 0; }
  async load() { this.cfg = (await this.store.getGoogle()) || {}; return this.cfg; }
  async save() { await this.store.putGoogle(this.cfg); }

  async tokenRequest(params) {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.cfg.clientId, client_secret: this.cfg.clientSecret, ...params }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(j.error_description || j.error || `Token-Fehler ${res.status}`); e.code = j.error; throw e; }
    return j;
  }

  async accessToken(force) {
    const c = this.cfg;
    if (!force && c.accessToken && c.accessExpiry > Date.now() + 60000) return c.accessToken;
    if (!c.refreshToken) throw new Error('Nicht mit Google verbunden');
    try {
      const j = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: c.refreshToken });
      c.accessToken = j.access_token; c.accessExpiry = Date.now() + (j.expires_in || 3600) * 1000;
      if (j.refresh_token) c.refreshToken = j.refresh_token;
      return c.accessToken;
    } catch (e) {
      if (e.code === 'invalid_grant') { c.refreshToken = ''; c.accessToken = ''; throw new Error('Google-Verbindung abgelaufen – bitte neu verbinden'); }
      throw e;
    }
  }

  async api(method, url, body, retry = true) {
    const tok = await this.accessToken(false);
    this.ops++;
    const res = await fetch(url.startsWith('https://') ? url : G_API + url, {
      method, headers: { Authorization: `Bearer ${tok}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && retry) { await this.accessToken(true); return this.api(method, url, body, false); }
    if (res.status === 204) return { status: 204 };
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(j.error?.message || `Google-Fehler ${res.status}`); e.status = res.status; throw e; }
    return j;
  }

  async ensureCalendar() {
    if (this.cfg.calendarId) {
      try { await this.api('GET', `/calendars/${encodeURIComponent(this.cfg.calendarId)}`); return this.cfg.calendarId; }
      catch (e) { if (![403, 404, 410].includes(e.status)) throw e; }
    }
    const cal = await this.api('POST', '/calendars', {
      summary: 'Saisonplanung', timeZone: 'Europe/Berlin',
      description: 'Wird automatisch vom Saisonplaner gepflegt. Änderungen hier werden beim nächsten Sync überschrieben.',
    });
    this.cfg.calendarId = cal.id;
    return cal.id;
  }

  static async body(it) {
    const body = {
      summary: it.summary, location: it.location || '', description: it.description,
      start: it.time ? { dateTime: `${it.start}T${it.time}:00`, timeZone: 'Europe/Berlin' } : { date: it.start },
      end: it.time ? { dateTime: `${it.endDate || it.start}T${it.endTime || endTime(it.time, it.minutes || 60)}:00`, timeZone: 'Europe/Berlin' } : { date: it.endExclusive },
      transparency: it.transparent ? 'transparent' : 'opaque', status: it.tentative ? 'tentative' : 'confirmed',
    };
    const h = b64url(await sha('SHA-1', JSON.stringify(body))).slice(0, 16);
    body.extendedProperties = { private: { pid: it.pid, h } };
    return { body, h };
  }

  /** Gleicht den Kalender ab. maxOps begrenzt die Google-Aufrufe (Cloudflare-Limit), Rest folgt beim nächsten Lauf. */
  async sync(items, maxOps = Infinity) {
    let created = 0, updated = 0, removed = 0;
    const budget = () => this.ops < maxOps;
    const calId = encodeURIComponent(await this.ensureCalendar());
    const existing = [];
    let pageToken = '';
    do {
      const j = await this.api('GET', `/calendars/${calId}/events?maxResults=2500&showDeleted=false${pageToken ? '&pageToken=' + pageToken : ''}`);
      existing.push(...(j.items || []));
      pageToken = j.nextPageToken || '';
    } while (pageToken);

    const byPid = new Map();
    const del = async (id) => { await this.api('DELETE', `/calendars/${calId}/events/${encodeURIComponent(id)}`).catch(() => {}); removed++; };
    for (const e of existing) {
      const pid = e.extendedProperties?.private?.pid;
      if (pid && !byPid.has(pid)) byPid.set(pid, e);
      else if (budget()) await del(e.id);
    }
    const wantIds = new Set(items.map((w) => w.pid));
    for (const it of items) {
      if (!budget()) break;
      const { body, h } = await Google.body(it);
      const cur = byPid.get(it.pid);
      if (cur) {
        if (cur.extendedProperties?.private?.h !== h) { await this.api('PUT', `/calendars/${calId}/events/${encodeURIComponent(cur.id)}`, body); updated++; }
      } else {
        const gid = 'sp' + it.pid; // feste ID verhindert Duplikate
        try { await this.api('POST', `/calendars/${calId}/events`, { ...body, id: gid }); }
        catch (e) { if (e.status === 409) await this.api('PUT', `/calendars/${calId}/events/${gid}`, body); else throw e; }
        created++;
      }
    }
    for (const [pid, e] of byPid) if (!wantIds.has(pid) && budget()) await del(e.id);
    return { created, updated, removed, done: budget() };
  }

  async ensureTaskList() {
    if (this.cfg.taskListId) {
      try { await this.api('GET', `${T_API}/users/@me/lists/${encodeURIComponent(this.cfg.taskListId)}`); return this.cfg.taskListId; }
      catch (e) { if (![400, 403, 404, 410].includes(e.status)) throw e; this.cfg.taskMap = {}; }
    }
    const l = await this.api('POST', `${T_API}/users/@me/lists`, { title: 'Saisonplaner' });
    this.cfg.taskListId = l.id; this.cfg.taskMap = {};
    return l.id;
  }

  /**
   * Gleicht Google Aufgaben ab (eigene Liste „Saisonplaner“). In Google abgehakte Aufgaben werden
   * ins Event übernommen (pull), danach wird der Stand des Planers geschrieben (push).
   */
  async syncTasks(store, db, maxOps = Infinity) {
    const budget = () => this.ops < maxOps;
    const listId = encodeURIComponent(await this.ensureTaskList());
    const map = this.cfg.taskMap || (this.cfg.taskMap = {});
    const remote = new Map();
    let pageToken = '';
    do {
      const j = await this.api('GET', `${T_API}/lists/${listId}/tasks?maxResults=100&showCompleted=true&showHidden=true${pageToken ? '&pageToken=' + pageToken : ''}`);
      for (const t of j.items || []) remote.set(t.id, t);
      pageToken = j.nextPageToken || '';
    } while (pageToken && budget());
    const complete = !pageToken;

    // 1) Pull: in Google geänderter Erledigt-Status gewinnt
    let items = taskItems(db), pulled = 0;
    const changed = new Map();
    for (const t of items) {
      const m = map[t.pid], g = m && remote.get(m.id);
      if (!g) continue;
      const gDone = g.status === 'completed';
      if (gDone !== m.done && gDone !== t.done) {
        const ev = changed.get(t.ev) || db.events.find((e) => e.id === t.ev);
        const upd = ev && applyTaskDone(ev, db.settings, t, gDone);
        if (upd) { changed.set(t.ev, upd); pulled++; }
      }
    }
    for (const ev of changed.values()) {
      await store.putEvent(ev);
      const i = db.events.findIndex((e) => e.id === ev.id); if (i >= 0) db.events[i] = ev;
    }
    if (changed.size) items = taskItems(db);

    // 2) Push
    let created = 0, updated = 0, removed = 0;
    const want = new Set(items.map((t) => t.pid));
    for (const t of items) {
      if (!budget()) break;
      const body = { title: t.title.slice(0, 1000), notes: 'Aus dem Saisonplaner. Abhaken wird übernommen.', due: t.due + 'T00:00:00.000Z', status: t.done ? 'completed' : 'needsAction' };
      if (!t.done) body.completed = null;
      const h = b64url(await sha('SHA-1', JSON.stringify(body))).slice(0, 16);
      const m = map[t.pid], g = m && remote.get(m.id);
      if (g) {
        if (m.h !== h || (g.status === 'completed') !== t.done) { await this.api('PATCH', `${T_API}/lists/${listId}/tasks/${encodeURIComponent(m.id)}`, body); updated++; }
      } else {
        if (m && !complete) continue; // Liste nicht ganz gelesen: nichts doppelt anlegen
        if (m) continue; // in Google gelöscht: nicht wieder anlegen
        if (t.done) continue; // Erledigtes nicht neu anlegen
        const r = await this.api('POST', `${T_API}/lists/${listId}/tasks`, body); created++;
        map[t.pid] = { id: r.id };
      }
      map[t.pid] = { id: map[t.pid].id, h, done: t.done };
    }
    for (const pid of Object.keys(map)) {
      if (want.has(pid) || !budget() || !complete) continue;
      if (remote.has(map[pid].id)) { await this.api('DELETE', `${T_API}/lists/${listId}/tasks/${encodeURIComponent(map[pid].id)}`).catch(() => {}); removed++; }
      delete map[pid];
    }
    return { created, updated, removed, pulled, done: budget() };
  }
}

/** Führt einen kompletten Abgleich aus und speichert das Ergebnis im Store. */
async function runGoogleSync(store, reason, maxOps = Infinity, log = () => {}) {
  const g = new Google(store);
  const cfg = await g.load();
  if (!cfg.refreshToken) return null;
  if (cfg.syncingSince && Date.now() - cfg.syncingSince < 120000 && reason !== 'Cron') { cfg.pending = true; await g.save(); return null; }
  cfg.syncingSince = Date.now(); await g.save();
  try {
    const db = await store.load();
    const r = await g.sync(calendarItems(db, db.settings.googleKompakt ? 'kompakt' : 'voll'), maxOps);
    cfg.lastSync = new Date().toISOString(); cfg.lastError = '';
    cfg.lastResult = `${r.created} neu, ${r.updated} geändert, ${r.removed} entfernt${r.done ? '' : ' – Rest folgt'}`;
    cfg.pending = !r.done;
    if (r.done && db.settings.googleTasks && hasTasksScope(cfg)) {
      const t = await g.syncTasks(store, db, maxOps);
      cfg.lastTasks = new Date().toISOString();
      cfg.lastResult += ` · Aufgaben: ${t.created} neu, ${t.updated} geändert, ${t.removed} entfernt${t.pulled ? `, ${t.pulled} aus Google übernommen` : ''}`;
      cfg.pending = !t.done;
    }
    log(`Google-Sync (${reason}): ${cfg.lastResult}`);
  } catch (e) {
    cfg.lastError = e.message; cfg.pending = true;
    log(`Google-Sync (${reason}) fehlgeschlagen: ${e.message}`);
  } finally {
    cfg.syncingSince = 0;
    await g.save();
  }
  return cfg;
}

// =====================================================================
// HTTP-Handler (Web-API: Request -> Response)
// =====================================================================
const SCHED_PDF_RE = /^https:\/\/d1n1qj9geboqnb\.cloudfront\.net\/dav\/public\/[a-z0-9]{16,64}$/;
const PDF_MAX = 10 * 1024 * 1024;
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'self' https://accounts.google.com; base-uri 'none'";
function withHeaders(res) {
  const h = new Headers(res.headers);
  h.set('Content-Security-Policy', CSP);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'no-referrer');
  // Daten nie zwischenspeichern; Programmdateien nur mit Rückfrage beim Server (ETag), damit das Handy schneller lädt
  const isStatic = res.status === 200 && /^(text\/css|application\/javascript|text\/javascript|image\/)/.test(res.headers.get('Content-Type') || '') && !res.headers.get('Content-Disposition');
  h.set('Cache-Control', isStatic ? 'no-cache' : 'no-store');
  h.set('Strict-Transport-Security', 'max-age=31536000');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  h.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
const fail = (status, msg) => json({ error: msg }, status);
const redirect = (loc) => new Response(null, { status: 302, headers: { Location: loc } });
const file = (body, type, name, inline) => new Response(body, { headers: { 'Content-Type': type, 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name}"` } });

// =====================================================================
// Teilen: Lesezugriff auf eine Checkliste per Link + Passwort
// =====================================================================
const SHARE_ITER = 100000; // Höchstwert, den Cloudflare Workers für PBKDF2 erlauben
const MAX_FAILS = 5, LOCK_MS = 15 * 60000;
async function pbkdf2(password, saltB64, iter) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = Uint8Array.from(atob(saltB64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  return b64url(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
/** Was der Browser vom Event sieht: ohne Passwort-Hash. */
function viewEvent(ev) {
  return { ...ev,
    guests: (ev.guests || []).map((g) => ({ id: g.id, name: g.name, token: g.token, created: g.created, hotel: g.hotel, checklist: g.checklist })),
    teamLink: ev.teamLink ? { token: ev.teamLink.token, created: ev.teamLink.created } : null,
    showLink: ev.showLink ? { token: ev.showLink.token, created: ev.showLink.created } : null };
}
/** Grundteil der Personen-Ansicht: Event und Checkliste – keine Preise, Notizen, Kontakte, Hotel oder Rechnung. */
function sharedView(ev, settings) {
  return {
    name: ev.name, location: ev.location, start: ev.start, end: Lib.lastDay(ev), aufbauDays: ev.aufbauDays,
    meldeschluss: ev.meldeschluss, role: Lib.roleName(ev, settings), status: Lib.STATUS[ev.status].label, updated: ev.updated,
    items: Lib.checklistRows(ev, settings).map(({ it, due }) => ({
      id: it.id, text: it.text, due, label: Lib.offsetLabel(it), fixed: !!it.date, done: !!it.done, termin: !!it.termin, time: it.time || '',
    })),
  };
}

// ---------- Personen-Freigabe
const GTODO_MAX = 200, GTODO_PER_GUEST = 50, GUEST_SESSION_MS = 12 * 3600000;
const guestTodoKey = (evId) => 'gtodo:' + evId;
function cleanGuestTodos(raw) {
  const seen = new Set();
  return (Array.isArray(raw && raw.items) ? raw.items : []).filter((t) => t && typeof t === 'object' && midOk(t.id) && !seen.has(t.id) && seen.add(t.id) && str(t.text, 300))
    .slice(0, GTODO_MAX).map((t) => ({ id: t.id, text: str(t.text, 300), by: midOk(t.by) ? t.by : 'owner', name: str(t.name, 80), done: t.done === true, at: str(t.at, 30) }));
}
async function loadGuestTodos(store, evId) { return store.getKv ? cleanGuestTodos(await store.getKv(guestTodoKey(evId))) : []; }
/** Sicherung inkl. gemeinsamer Listen (liegen getrennt vom Event). */
async function withGuestTodos(store, db) {
  const guestTodos = {};
  if (store.getKv) for (const e of db.events) { const items = await loadGuestTodos(store, e.id); if (items.length) guestTodos[e.id] = items; }
  return { ...db, guestTodos };
}
/** Listen aus einer Sicherung zurückschreiben. Ältere Sicherungen ohne Listen lassen die vorhandenen unberührt. */
async function restoreGuestTodos(store, db, map) {
  if (!store.putKv || !map || typeof map !== 'object' || Array.isArray(map)) return;
  for (const e of db.events) await store.putKv(guestTodoKey(e.id), { items: cleanGuestTodos({ items: map[e.id] }) });
}
const newItemId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
/** Eintrag ändern. who = { id, name, owner }. Gibt eine Fehlermeldung zurück oder null. */
function applyGuestTodo(items, op, who) {
  op = op && typeof op === 'object' ? op : {};
  if (op.op === 'add') {
    const text = str(op.text, 300);
    if (!text) return 'Bitte einen Text eingeben.';
    if (items.length >= GTODO_MAX) return 'Die Liste ist voll.';
    if (!who.owner && items.filter((t) => t.by === who.id).length >= GTODO_PER_GUEST) return 'Du hast schon sehr viele Einträge.';
    items.push({ id: newItemId(), text, by: who.id, name: who.name, done: false, at: new Date().toISOString() });
    return null;
  }
  const t = items.find((x) => x.id === op.id);
  if (!t) return 'Eintrag nicht gefunden.';
  if (op.op === 'toggle') { t.done = !t.done; return null; }
  if (op.op === 'del') {
    if (!who.owner && t.by !== who.id) return 'Nur eigene Einträge lassen sich löschen.';
    items.splice(items.indexOf(t), 1);
    return null;
  }
  return 'Unbekannte Aktion.';
}
async function hmacText(keyText, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(keyText), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}
/** Sitzung nach richtigem Passwort: 12 Std. gültig, mit dem (geheimen) Passwort-Hash signiert – neues Passwort oder Entfernen beendet sie sofort. */
async function guestSession(g) { const exp = Date.now() + GUEST_SESSION_MS; return exp + '.' + (await hmacText(g.hash, 'gs1.' + g.token + '.' + exp)); }
async function guestSessionOk(g, s) {
  if (typeof s !== 'string' || s.length > 200) return false;
  const [e, sig] = s.split('.'), exp = Number(e);
  if (!Number.isFinite(exp) || exp < Date.now() || exp > Date.now() + GUEST_SESSION_MS + 60000) return false;
  return sameText(sig || '', await hmacText(g.hash, 'gs1.' + g.token + '.' + exp));
}
/** Was eine eingeladene Person sieht: Checkliste (lesen), Mitmachliste, Halle, nur freigegebene Ordner/Links, Hotel nur wenn freigegeben. Keine Preise, Notizen, Kontakte, Rechnung, andere Links. */
function guestView(ev, g, settings, todos) {
  const v = ev.venue || {}, d = ev.docs || {}, h = ev.hotel || {};
  const hotelAddr = h.address || '';
  return {
    ...sharedView(ev, settings), kind: 'guest', guest: g.name, owner: settings.myName || '',
    vl: /^https:\/\/\S+$/i.test(ev.vlLink || '') ? ev.vlLink : '',
    ...(() => {
      const cl = Lib.checklistOf(ev, settings);
      if (g.checklist === 'off') return { items: [], checklist: 'off', checklistName: '' };
      return { checklist: g.checklist, checklistName: cl ? Lib.checklistName(settings, cl.template) : '' };
    })(),
    venue: v.name || v.address ? { name: v.name || '', address: v.address || '', maps: Lib.venueMaps(ev) } : null,
    hotel: g.hotel && h.status && h.status !== 'none' ? { status: Lib.HOTEL[h.status] || '', name: h.name || '', address: hotelAddr,
      maps: hotelAddr || h.name ? Lib.mapsLink([h.name, hotelAddr].filter(Boolean).join(', ')) : '' } : null,
    docs: [d.folder && d.folderGuest && { name: d.folderName || 'Ordner', url: d.folder }, d.folder2 && d.folder2Guest && { name: d.folder2Name || 'Ordner 2', url: d.folder2 }]
      .filter(Boolean).concat((d.links || []).filter((x) => x.guest).map((x) => ({ name: x.name || 'Link', url: x.url }))),
    todos: todos.map((t) => ({ id: t.id, text: t.text, name: t.by === 'owner' ? (settings.myName || 'Organisation') : t.name || 'Entfernte Person', done: t.done, at: t.at, mine: t.by === g.id })),
  };
}

// ---------- Team-Link (Wettkampftag): ein Link + Passwort für das Team, Name aus dem Team wählen, eigene To-dos abhaken
/** Häkchen im Ablauf setzen (val) oder entfernen (null). In der Cloud ein einziger atomarer Schritt in D1 (gleichzeitiges Abhaken verliert nichts). */
async function setPlanDone(store, cur, id, val) {
  if (store.patchPlanDone) return store.patchPlanDone(cur.id, id, val);
  const pd = { ...(cur.planDone || {}) };
  if (val) pd[id] = val; else delete pd[id];
  const ev = cleanEvent({ ...cur, planDone: pd }, cur);
  ev.rev = Number(cur.rev) || 0; ev.updated = cur.updated;
  await store.putEvent(ev);
}
/** Kommentar anhängen ({ add: note }) oder löschen ({ del: noteId }). In der Cloud atomar in D1. Gibt false zurück, wenn nichts geändert wurde. */
async function changePlanNotes(store, cur, itemId, op) {
  if (store.addPlanNote) return op.add ? store.addPlanNote(cur.id, itemId, op.add, PLAN_NOTE_MAX) : store.delPlanNote(cur.id, itemId, op.del);
  const pn = JSON.parse(JSON.stringify(cur.planNotes || {})), list = pn[itemId] || [];
  if (op.add) { if (list.length >= PLAN_NOTE_MAX) return false; list.push(op.add); }
  else { const i = list.findIndex((n) => n.id === op.del); if (i < 0) return false; list.splice(i, 1); }
  pn[itemId] = list;
  const ev = cleanEvent({ ...cur, planNotes: pn }, cur);
  ev.rev = Number(cur.rev) || 0; ev.updated = cur.updated;
  await store.putEvent(ev);
  return true;
}
const newNote = (by, name, text) => ({ id: Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6), at: new Date().toISOString(), by, name: str(name, 80), text: str(text, 500) });
async function teamSession(tl) { const exp = Date.now() + GUEST_SESSION_MS; return exp + '.' + (await hmacText(tl.hash, 'tl1.' + tl.token + '.' + exp)); }
async function teamSessionOk(tl, s) {
  if (typeof s !== 'string' || s.length > 200) return false;
  const [e, sig] = s.split('.'), exp = Number(e);
  if (!Number.isFinite(exp) || exp < Date.now() || exp > Date.now() + GUEST_SESSION_MS + 60000) return false;
  return sameText(sig || '', await hmacText(tl.hash, 'tl1.' + tl.token + '.' + exp));
}
/** Was das Team sieht: Event, Halle, Team (nur Name + Position), ganzer Ablauf mit Zuständigen und erledigt ja/nein.
 *  Nie: Preise, Notizen, Kontakte, Telefon, E-Mail, Zimmer, Hotel, wer abgehakt hat. */
function teamView(ev, settings, member) {
  const v = ev.venue || {}, ds = ev.dayStart || {};
  const plan = Lib.planOrder((ev.plan || []).filter((x) => Lib.isValidIso(x.d) && x.text));
  return {
    kind: 'team', name: ev.name, location: ev.location || '', start: ev.start, end: Lib.lastDay(ev), owner: settings.myName || '', until: Lib.teamLinkUntil(ev),
    venue: v.name || v.address ? { name: v.name || '', address: v.address || '', maps: Lib.venueMaps(ev) } : null,
    members: Lib.teamSorted(ev.team).map((m) => ({ id: m.id, name: m.name, pos: m.pos })),
    me: member ? { id: member.id, name: member.name, pos: member.pos } : null,
    days: [...new Set(plan.map((x) => x.d))].map((d) => ({ d, start: ds[d] || '' })),
    plan: plan.map((x) => ({ id: x.id, d: x.d, t: x.t || '', after: !!x.after, before: !!x.before, fix: !!x.fix, dur: x.dur || 0, t0: x.t0 || '', text: x.text, todo: !!x.todo, who: Lib.planWho(ev, x.who, Lib.meLabel(ev, settings)),
      mine: !!member && Lib.planFor(x, member), done: !!x.todo && Lib.planDone(ev, x.id),
      notes: ((ev.planNotes || {})[x.id] || []).map((n) => ({ id: n.id, at: n.at, text: n.text, name: n.by === 'me' ? Lib.meLabel(ev, settings) : n.name || 'Team',
        own: !!member && n.by === 'p:' + member.id })) })),
  };
}
async function teamApi(request, ctx, token, check, note) {
  const store = ctx.store;
  const body = await readJson(request).catch(() => ({}));
  const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
  const db = await store.load();
  let ev = db.events.find((e) => e.teamLink && sameText(e.teamLink.token, token));
  // Unbekannter oder ausgeschalteter Link: gleiche Antwort wie falsches Passwort
  if (!ev || ctx.multiUser || !store.getKv || !store.putKv) return fail(403, 'Link oder Passwort stimmt nicht.');
  const tl = cleanTeamLink(ev.teamLink);
  if (!tl) return fail(403, 'Link oder Passwort stimmt nicht.');
  let session = null;
  if (!password && typeof body.session === 'string') {
    if (!(await teamSessionOk(tl, body.session))) return fail(401, 'Sitzung abgelaufen – bitte das Passwort erneut eingeben.');
  } else {
    const kvKey = 'teamfail:' + tl.token;
    const gate = await failGate(store, kvKey, MAX_FAILS, LOCK_MS);
    if (gate.locked) return fail(429, lockedMsg(gate.locked));
    if (!(password && sameText(await pbkdf2(password, tl.salt, tl.iter || SHARE_ITER), tl.hash))) return fail(403, 'Link oder Passwort stimmt nicht.');
    await store.putKv(kvKey, { n: 0, until: 0 });
    session = await teamSession(tl);
  }
  if (!Lib.teamLinkActive(ev)) return fail(410, 'Dieser Team-Link ist abgelaufen. Frag bei der Person nach, die ihn dir geschickt hat.');
  const member = typeof body.member === 'string' && body.member ? (ev.team || []).find((x) => x.id === body.member) || null : null;
  if (body.member && !member) return fail(409, 'Dein Name steht nicht mehr im Team – bitte neu wählen.');
  if (note) {
    // Kommentar: nur zu Punkten, für die man zuständig ist; löschen nur eigene
    if (!member) return fail(400, 'Bitte zuerst deinen Namen wählen.');
    const item = (ev.plan || []).find((x) => x.id === body.item);
    if (!item) return fail(404, 'Punkt nicht gefunden – bitte aktualisieren.');
    if (!Lib.planFor(item, member)) return fail(403, 'Kommentieren kann nur, wer für den Punkt zuständig ist.');
    let ok;
    if (body.op === 'del') {
      const n = ((ev.planNotes || {})[item.id] || []).find((x) => x.id === body.note);
      if (!n || n.by !== 'p:' + member.id) return fail(403, 'Nur eigene Kommentare lassen sich löschen.');
      ok = await changePlanNotes(store, ev, item.id, { del: n.id });
    } else {
      const text = str(body.text, 500);
      if (!text) return fail(400, 'Bitte einen Text eingeben.');
      ok = await changePlanNotes(store, ev, item.id, { add: newNote('p:' + member.id, member.name || member.pos, text) });
    }
    if (ok === false) return fail(400, 'Zu diesem Punkt gibt es schon sehr viele Kommentare.');
    ev = (await store.load()).events.find((e) => e.id === ev.id) || ev;
  }
  if (check) {
    if (!member) return fail(400, 'Bitte zuerst deinen Namen wählen.');
    const item = (ev.plan || []).find((x) => x.id === body.item && x.todo);
    if (!item) return fail(404, 'Punkt nicht gefunden – bitte aktualisieren.');
    if (!Lib.planFor(item, member)) return fail(403, 'Diesen Punkt kann nur die zuständige Person abhaken.');
    const val = body.done === true ? (ev.planDone || {})[item.id] || { at: new Date().toISOString(), by: str(member.name || member.pos, 80) } : null;
    await setPlanDone(store, ev, item.id, val);
    ev = (await store.load()).events.find((e) => e.id === ev.id) || ev;
  }
  return json({ ...teamView(ev, db.settings, member), ...(session ? { session } : {}) });
}

// ---------- Showcaller: Live-Stand und Bedien-Link
const showKey = (evId) => 'show:' + evId;
/** Live-Stand lesen und (mit body.op) einen Bedienschritt ausführen. Liefert { status, data: { live, now } }. */
async function showLiveStep(store, ev, body) {
  const sh = Lib.showClean(ev.show) || { rev: 0, rounds: [] };
  let st = Lib.showStClean(await store.getKv(showKey(ev.id)));
  if (st && !sh.rounds.some((r) => r.id === st.round)) st = null;
  const now = Date.now();
  if (body && body.op) {
    const rid = body.op === 'start' ? body.round : st && st.round;
    const round = sh.rounds.find((r) => r.id === rid) || null;
    const r = Lib.showOp(st, { op: String(body.op).slice(0, 10), from: Number.isInteger(body.from) ? body.from : -1 }, round, now);
    if (r.err) return { status: r.conflict ? 409 : 400, data: { error: r.err, live: st, now } };
    st = r.st;
    await store.putKv(showKey(ev.id), st);
  }
  return { status: 200, data: { live: st, now } };
}
/** Was die bedienende Person sieht: Eventname und Feinablauf – nie Preise, Notizen, Kontakte, Team, Hotel. */
function showView(ev) {
  const sh = Lib.showClean(ev.show) || { rev: 0, rounds: [] };
  return { kind: 'show', name: ev.name, until: Lib.teamLinkUntil(ev), rev: sh.rev,
    rounds: sh.rounds.map((r) => ({ id: r.id, title: r.title, date: r.date, start: r.start, steps: r.steps })) };
}
async function showSession(sl) { const exp = Date.now() + GUEST_SESSION_MS; return exp + '.' + (await hmacText(sl.hash, 'sl1.' + sl.token + '.' + exp)); }
async function showSessionOk(sl, s) {
  if (typeof s !== 'string' || s.length > 200) return false;
  const [e, sig] = s.split('.'), exp = Number(e);
  if (!Number.isFinite(exp) || exp < Date.now() || exp > Date.now() + GUEST_SESSION_MS + 60000) return false;
  return sameText(sig || '', await hmacText(sl.hash, 'sl1.' + sl.token + '.' + exp));
}
async function showApi(request, ctx, token) {
  const store = ctx.store;
  const body = await readJson(request).catch(() => ({}));
  const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
  const db = await store.load();
  const ev = db.events.find((e) => e.showLink && sameText(e.showLink.token, token));
  // Unbekannter oder ausgeschalteter Link: gleiche Antwort wie falsches Passwort
  if (!ev || ctx.multiUser || !store.getKv || !store.putKv) return fail(403, 'Link oder Passwort stimmt nicht.');
  const sl = cleanShare(ev.showLink);
  if (!sl) return fail(403, 'Link oder Passwort stimmt nicht.');
  let session = null;
  if (!password && typeof body.session === 'string') {
    if (!(await showSessionOk(sl, body.session))) return fail(401, 'Sitzung abgelaufen – bitte das Passwort erneut eingeben.');
  } else {
    const kvKey = 'showfail:' + sl.token;
    const gate = await failGate(store, kvKey, MAX_FAILS, LOCK_MS);
    if (gate.locked) return fail(429, lockedMsg(gate.locked));
    if (!(password && sameText(await pbkdf2(password, sl.salt, sl.iter || SHARE_ITER), sl.hash))) return fail(403, 'Link oder Passwort stimmt nicht.');
    await store.putKv(kvKey, { n: 0, until: 0 });
    session = await showSession(sl);
  }
  if (!Lib.teamLinkActive({ ...ev, teamLink: true })) return fail(410, 'Dieser Showcaller-Link ist abgelaufen. Frag bei der Person nach, die ihn dir geschickt hat.');
  const r = await showLiveStep(store, ev, body.op ? body : null);
  const view = showView(ev);
  // Ablauf nur mitschicken, wenn er sich geändert hat (spart Daten beim Abfragen alle paar Sekunden)
  const out = { ...r.data, kind: 'show', name: view.name, until: view.until, owner: db.settings.myName || '', rev: view.rev, ...(body.rev === view.rev && !session ? {} : { rounds: view.rounds }), ...(session ? { session } : {}) };
  return json(out, r.status);
}

/**
 * Sperre gegen Durchprobieren von Passwörtern. Jeder Versuch wird ZUERST gezählt (in der Cloud atomar in D1),
 * erst danach wird das Passwort geprüft – so helfen auch viele parallele Anfragen nicht. Erfolg setzt den Zähler zurück.
 */
async function failGate(store, key, max, lockMs) {
  const cur = (await store.getKv(key)) || { n: 0, until: 0 };
  if (cur.until > Date.now()) return { locked: cur.until };
  let n;
  if (store.incrKv) n = await store.incrKv(key);
  else { n = (Number(cur.n) || 0) + 1; await store.putKv(key, { n, until: 0 }); }
  if (n > max) { const until = Date.now() + lockMs; await store.putKv(key, { n: 0, until }); return { locked: until }; }
  return { ok: true };
}
const lockedMsg = (until) => `Zu viele Fehlversuche. Bitte in ${Math.max(1, Math.ceil((until - Date.now()) / 60000))} Minuten erneut versuchen.`;

async function shareRoute(request, ctx, url) {
  const p = url.pathname, store = ctx.store;
  const fm = p.match(/^\/kalender\/([A-Za-z0-9_-]{40,64})\.ics$/);
  if (fm && (request.method === 'GET' || request.method === 'HEAD')) return feedRoute(request, ctx, fm[1]);
  const sm = p.match(/^\/teilen\/sapi\/([A-Za-z0-9_-]{30,64})$/);
  if (sm && request.method === 'POST') return showApi(request, ctx, sm[1]);
  const tm = p.match(/^\/teilen\/tapi\/([A-Za-z0-9_-]{30,64})(\/check|\/note)?$/);
  if (tm && request.method === 'POST') return teamApi(request, ctx, tm[1], tm[2] === '/check', tm[2] === '/note');
  const m = p.match(/^\/teilen\/api\/([A-Za-z0-9_-]{30,64})(\/todo|\/check)?$/);
  if (m && request.method === 'POST') {
    const token = m[1], kvKey = 'sharefail:' + token;
    const body = await readJson(request).catch(() => ({}));
    const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
    const db = await store.load();
    let ev = null, g = null;
    for (const e of db.events) { const x = (e.guests || []).find((y) => sameText(y.token, token)); if (x) { ev = e; g = x; break; } }
    // Unbekannter Link: gleiche Antwort wie falsches Passwort (verrät nicht, ob es den Link gibt)
    if (!ev || !store.getKv || !store.putKv) return fail(403, 'Link oder Passwort stimmt nicht.');
    let session = null;
    if (!password && typeof body.session === 'string') {
      // Angemeldete Person: Sitzung statt Passwort (das Passwort bleibt nicht im Browser liegen)
      if (!(await guestSessionOk(g, body.session))) return fail(401, 'Sitzung abgelaufen – bitte das Passwort erneut eingeben.');
    } else {
      const gate = await failGate(store, kvKey, MAX_FAILS, LOCK_MS);
      if (gate.locked) return fail(429, lockedMsg(gate.locked));
      const ok = password && sameText(await pbkdf2(password, g.salt, g.iter || SHARE_ITER), g.hash);
      if (!ok) return fail(403, 'Link oder Passwort stimmt nicht.');
      await store.putKv(kvKey, { n: 0, until: 0 });
      session = await guestSession(g);
    }
    if (m[2] === '/check') {
      // Checkliste abhaken – nur wenn für diese Person erlaubt; ändert ausschließlich „erledigt“ eines Punktes
      if (g.checklist !== 'edit') return fail(403, 'Abhaken ist für dich nicht freigegeben.');
      const cl = Lib.checklistOf(ev, db.settings);
      const it = cl && cl.items.find((x) => typeof body.id === 'string' && x.id === body.id);
      if (!it) return fail(400, 'Punkt nicht gefunden.');
      const items = cl.items.map((x) => (x === it ? { ...x, done: !x.done } : x));
      const next = cleanEvent({ ...ev, checklist: { template: cl.template || '', items } }, ev);
      await store.putEvent(next);
      ev = next;
      await ctx.afterChange?.();
    }
    const items = await loadGuestTodos(store, ev.id);
    if (m[2] === '/todo') {
      const err = applyGuestTodo(items, body, { id: g.id, name: g.name, owner: false });
      if (err) return fail(400, err);
      await store.putKv(guestTodoKey(ev.id), { items });
    }
    return json({ ...guestView(ev, g, db.settings, items), ...(session ? { session } : {}) });
  }
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (/^\/teilen\/[A-Za-z0-9_-]{30,64}$/.test(p)) { const r = await ctx.staticFile('/teilen/index.html'); if (r) return r; }
    if (/^\/teilen\/team\/[A-Za-z0-9_-]{30,64}$/.test(p)) { const r = await ctx.staticFile('/teilen/team.html'); if (r) return r; }
    if (/^\/teilen\/show\/[A-Za-z0-9_-]{30,64}$/.test(p)) { const r = await ctx.staticFile('/teilen/show.html'); if (r) return r; }
    if (p === '/teilen/teilen.js' || p === '/teilen/team.js' || p === '/teilen/show.js') { const r = await ctx.staticFile(p); if (r) return r; }
    if (/^\/teilen\/(app\.css|lib\.js|showlive\.js|icon\.svg)$/.test(p)) { const r = await ctx.staticFile(p.slice(7)); if (r) return r; }
  }
  return fail(404, 'Nicht gefunden');
}

// =====================================================================
// Ortssuche: OpenStreetMap (Photon, kostenlos, ohne Schlüssel) oder ein eingefügter Google-Maps-Link
// =====================================================================
const GMAPS_RE = /^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|(www\.)?google\.[a-z.]{2,6}\/maps)\S*$/i;
const UA = { 'User-Agent': 'Saisonplaner/1.0 (private planner)' };
async function searchPlaces(q) {
  q = String(q).trim().slice(0, 300);
  if (q.length < 3) return [];
  if (GMAPS_RE.test(q)) return googlePlace(q);
  try { return await photon(q); } catch (e) { console.error('places photon', e.message); }
  return nominatim(q);
}
/** OpenStreetMap Nominatim (Ersatz, wenn Photon nicht erreichbar ist; nur auf ausdrückliche Suche, nicht bei jedem Tastendruck). */
async function nominatim(q) {
  const res = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q, format: 'jsonv2', addressdetails: '1', limit: '8', 'accept-language': 'de', countrycodes: 'de,at,ch,it,fr,nl,be,lu,cz,pl,dk,li' }), { headers: UA });
  if (!res.ok) throw new Error('nominatim ' + res.status);
  const seen = new Set();
  return (await res.json()).map((r) => {
    const a = r.address || {};
    const city = a.city || a.town || a.village || a.municipality || '';
    const street = [a.road, a.house_number].filter(Boolean).join(' ');
    const address = [street, [a.postcode, city].filter(Boolean).join(' '), a.country_code && a.country_code !== 'de' ? a.country : ''].filter(Boolean).join(', ');
    const name = r.name || street || String(r.display_name || '').split(',')[0];
    return { name: String(name).slice(0, 200), address: address.slice(0, 300), city: String(city).slice(0, 100), mapsUrl: '' };
  }).filter((r) => r.name && !seen.has(r.name + r.address) && seen.add(r.name + r.address));
}
async function photon(q) {
  const res = await fetch('https://photon.komoot.io/api/?' + new URLSearchParams({ q, lang: 'de', limit: '8', lat: '50.5', lon: '10' }), { headers: UA });
  if (!res.ok) throw new Error('photon ' + res.status);
  const j = await res.json();
  const seen = new Set();
  return (j.features || []).map((f) => {
    const p = f.properties || {};
    const street = [p.street, p.housenumber].filter(Boolean).join(' ');
    const town = [p.postcode, p.city || p.town || p.village || p.district].filter(Boolean).join(' ');
    const address = [street, town, p.countrycode && p.countrycode !== 'DE' ? p.country : ''].filter(Boolean).join(', ');
    const name = p.name || street;
    return { name: String(name || '').slice(0, 200), address: address.slice(0, 300), city: String(p.city || p.town || p.village || '').slice(0, 100), mapsUrl: '' };
  }).filter((r) => r.name && !seen.has(r.name + r.address) && seen.add(r.name + r.address));
}
/** Google-Maps-Link: Kurzlinks über höchstens 4 Weiterleitungen (nur Google-Adressen) auflösen, Name aus /place/… lesen. */
async function googlePlace(link) {
  let u = link;
  for (let i = 0; i < 4 && !/\/maps\/place\//.test(u); i++) {
    const res = await fetch(u, { redirect: 'manual', headers: UA });
    const loc = res.headers.get('location');
    if (!loc) break;
    const next = new URL(loc, u);
    if (!/(^|\.)(google\.[a-z.]{2,6}|goo\.gl)$/i.test(next.hostname)) break;
    u = next.searchParams.get('continue') && /consent\./.test(next.hostname) ? next.searchParams.get('continue') : next.href;
  }
  const m = u.match(/\/maps\/place\/([^/@?]+)/);
  if (!m) return [{ name: '', address: '', city: '', mapsUrl: link }];
  const parts = decodeURIComponent(m[1].replace(/\+/g, ' ')).split(',').map((x) => x.trim());
  return [{ name: parts[0].slice(0, 200), address: parts.slice(1).join(', ').slice(0, 300), city: '', mapsUrl: link }];
}

// =====================================================================
// Fahrtstrecke: Heimatadresse → Event (OpenStreetMap: Photon zum Finden, OSRM für die Route; kostenlos, ohne Schlüssel)
// =====================================================================
async function geocode(q) {
  try {
    const res = await fetch('https://photon.komoot.io/api/?' + new URLSearchParams({ q, lang: 'de', limit: '1', lat: '50.5', lon: '10' }), { headers: UA });
    if (res.ok) { const f = ((await res.json()).features || [])[0]; if (f && f.geometry) return { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }; }
  } catch (e) { console.error('geocode photon', e.message); }
  const res = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q, format: 'jsonv2', limit: '1' }), { headers: UA });
  if (!res.ok) throw new Error('nominatim ' + res.status);
  const r = (await res.json())[0];
  return r ? { lat: Number(r.lat), lon: Number(r.lon) } : null;
}
/** Kürzeste der vorgeschlagenen Autorouten in km (einfache Strecke, auf ganze km gerundet). */
async function routeKm(home, to, store) {
  let h = store.getKv ? await store.getKv('homegeo') : null;
  if (!h || h.q !== home) {
    const g = await geocode(home);
    if (!g) return { error: 'Heimatadresse nicht gefunden – bitte genauer eintragen (Straße, PLZ, Ort).' };
    h = { q: home, ...g };
    if (store.putKv) await store.putKv('homegeo', h);
  }
  const d = await geocode(to);
  if (!d) return { error: 'Ziel nicht gefunden – Halle mit Adresse oder Ort im Event eintragen.' };
  const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${h.lon},${h.lat};${d.lon},${d.lat}?alternatives=3&overview=false&steps=false`, { headers: UA });
  if (!res.ok) throw new Error('osrm ' + res.status);
  const j = await res.json();
  const dist = (j.routes || []).map((r) => Number(r.distance)).filter((x) => x > 0);
  if (!dist.length) return { error: 'Keine Autoroute gefunden.' };
  return { km: Math.max(1, Math.round(Math.min(...dist) / 1000)) };
}

async function readJson(request) {
  // Zu große Anfragen gar nicht erst einlesen (Team-Seite ist öffentlich erreichbar)
  if (Number(request.headers.get('content-length') || 0) > 2e6) throw new Error('Anfrage zu groß');
  const t = await request.text();
  if (t.length > 2e6) throw new Error('Anfrage zu groß');
  const v = t ? JSON.parse(t) : {};
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

/**
 * ctx: {
 *   store, mode: 'local'|'cloud', user (E-Mail oder ''),
 *   afterChange(),            // nach jeder Datenänderung (Google-Sync anstoßen)
 *   syncNow(),                // manueller Sync, liefert Promise
 *   staticFile(pathname),     // Response oder null
 *   template(),               // Inhalt von print.html
 *   pdf?(year, prices),       // nur lokal: PDF-Response
 *   saveExport?(name, data),  // nur lokal: Kopie im Exportordner
 *   exportDir?, onPing?(), onBye?(),
 *   shareOrigin?,            // Adresse des öffentlichen Teilen-Workers (Cloud)
 *   public?                  // true: nur geteilte Checklisten beantworten, sonst nichts
 * }
 */
async function handle(request, ctx) {
  try { return withHeaders(await route(request, ctx)); }
  catch (e) {
    if (e instanceof SyntaxError || (e && e.message === 'Anfrage zu groß')) return withHeaders(fail(400, 'Ungültige Anfrage'));
    console.error('Serverfehler:', e && e.stack || e); return withHeaders(fail(500, 'Interner Fehler – bitte erneut versuchen')); }
}

async function route(request, ctx) {
  const url = new URL(request.url);
  const p = url.pathname, method = request.method;
  const store = ctx.store;
  const redirectUri = url.origin + '/oauth/callback';

  if (method !== 'GET' && method !== 'HEAD') {
    if (request.headers.get('x-planer') !== '1') return fail(403, 'Nicht erlaubt');
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return fail(403, 'Origin nicht erlaubt');
  }

  // Geteilte Checklisten: nur diese Pfade, sonst nichts (in der Cloud ohne Cloudflare-Anmeldung erreichbar)
  if (ctx.public || p.startsWith('/teilen/') || p.startsWith('/kalender/')) return shareRoute(request, ctx, url);

  // Clon mit mehreren Personen (ctx.noGoogle): kein Google – Status meldet „abgeschaltet“, alle Google-Wege antworten 404
  const gStatus = async () => (ctx.noGoogle ? { disabled: true, configured: false, connected: false } : googleStatus((await store.getGoogle()) || {}, redirectUri));
  const fullData = async (db) => {
    db = db || (await store.load());
    return {
      settings: db.settings, events: db.events.map(viewEvent), blockers: db.blockers,
      google: await gStatus(),
      multiUser: !!ctx.multiUser, operator: ctx.multiUser ? String(ctx.operator || '').slice(0, 100) : '',
      mode: ctx.mode, user: ctx.user || '', pdf: !!ctx.pdf, exportDir: ctx.exportDir || '',
      shareOrigin: ctx.shareOrigin || '',
      calfeed: ctx.shareOrigin && store.getKv ? feedStatus(await store.getKv('calfeed'), ctx.shareOrigin) : null,
      backup: ctx.sendBackup ? backupStatus(await store.getKv('backupKey'), await store.getKv('backupLast')) : null,
      post: ctx.post ? await postView(ctx.post, db).catch((e) => { console.error('post', e.message); return { error: true }; }) : null,
    };
  };
  const changed = async () => { await ctx.afterChange?.(); return json(await fullData()); };
  // Eigene Einladungen zu einem Event nach dem Speichern auffrischen (Fehler im Briefkasten stoppen das Speichern nie)
  const postRefresh = async (ev) => {
    if (!ctx.post) return;
    try { await ctx.post.refresh(ev.id, (pp) => invitePayload(ev, pp)); } catch (e) { console.error('post', e.message); }
  };

  if (ctx.noGoogle && (p.startsWith('/api/google/') || p === '/oauth/callback')) return fail(404, 'Nicht gefunden');
  if (p === '/api/health') return json({ ok: true, app: 'saisonplaner' });
  if (p === '/api/data' && method === 'GET') return json(await fullData());
  // Zeitplan aus der Ausschreibung: PDF eines Infosheets von dav.results.info holen (der Browser darf es dort nicht direkt laden).
  // Nur genau diese Adresse, keine Weiterleitungen, höchstens 10 MB, nur echte PDFs – gelesen wird das PDF im Browser.
  if (p === '/api/pdf-fetch' && method === 'POST') {
    const b = await readJson(request);
    const u = typeof b.url === 'string' ? b.url.trim() : '';
    if (!SCHED_PDF_RE.test(u)) return fail(400, 'Hier geht nur der Link eines Infosheets von dav.results.info (beginnt mit https://d1n1qj9geboqnb.cloudfront.net/dav/public/). Andere PDFs bitte herunterladen und als Datei wählen.');
    try {
      const r = await (ctx.fetch || fetch)(u, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { Accept: 'application/pdf' } });
      if (r.status !== 200 || !r.body) return fail(502, `Das PDF ließ sich nicht laden (Antwort ${r.status}).`);
      if (Number(r.headers.get('content-length') || 0) > PDF_MAX) return fail(413, 'Das PDF ist größer als 10 MB.');
      const reader = r.body.getReader(), parts = [];
      let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.length;
        if (n > PDF_MAX) { await reader.cancel().catch(() => {}); return fail(413, 'Das PDF ist größer als 10 MB.'); }
        parts.push(value);
      }
      const buf = new Uint8Array(n);
      let o = 0; for (const x of parts) { buf.set(x, o); o += x.length; }
      if (!(buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46)) return fail(415, 'Unter dem Link liegt kein PDF.');
      return new Response(buf, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment', 'Cache-Control': 'no-store' } });
    } catch (e) { console.error('pdf-fetch', e.message); return fail(502, 'Das PDF ließ sich gerade nicht laden – später erneut versuchen oder als Datei wählen.'); }
  }
  if (p === '/api/places' && method === 'GET') {
    try { return json({ results: await searchPlaces(url.searchParams.get('q') || '') }); }
    catch (e) { console.error('places', e.message); return fail(502, 'Ortssuche gerade nicht erreichbar'); }
  }
  if (p === '/api/route' && method === 'GET') {
    const db = await store.load();
    const home = db.settings.homeAddress, to = String(url.searchParams.get('to') || '').trim().slice(0, 300);
    if (!home) return fail(400, 'Bitte zuerst in den Einstellungen deine Heimatadresse eintragen.');
    if (to.length < 3) return fail(400, 'Im Event fehlt der Ort oder die Halle.');
    try {
      const r = await routeKm(home, to, store);
      if (r.error) return fail(422, r.error);
      return json({ km: r.km, link: Lib.routeLink(home, to) });
    } catch (e) { console.error('route', e.message); return fail(502, 'Streckenberechnung gerade nicht erreichbar – später erneut versuchen.'); }
  }
  if (p === '/api/ping' && method === 'POST') { ctx.onPing?.(); return json({ ok: true, google: await gStatus() }); }
  if (p === '/api/bye' && method === 'POST') { ctx.onBye?.(); return json({ ok: true }); }

  let m;
  if (p === '/api/events' && method === 'POST') {
    const ev = cleanEvent(await readJson(request), null);
    if (!ev) return fail(400, 'Name und gültiges Datum sind nötig');
    await store.putEvent(ev);
    await ctx.afterChange?.();
    return json({ event: viewEvent(ev), ...(await fullData()) });
  }
  if ((m = p.match(/^\/api\/events\/([a-v0-9]+)$/))) {
    const db = await store.load();
    const cur = db.events.find((e) => e.id === m[1]);
    if (!cur) return fail(404, 'Event nicht gefunden');
    if (method === 'PUT') {
      const body = await readJson(request);
      // Schutz vor Überschreiben: Formular von einem älteren Stand (z. B. am Handy parallel geändert)
      if (body.baseRev != null && Number(body.baseRev) !== (Number(cur.rev) || 0) && body.force !== true) return fail(409, 'Dieses Event wurde inzwischen an anderer Stelle geändert.');
      // Häkchen im Ablauf ändern sich nur über /plan-done – ein älteres Formular kann sie nie zurücksetzen
      const merged = { ...cur, ...body, hotel: { ...cur.hotel, ...(body.hotel || {}) }, contact: { ...cur.contact, ...(body.contact || {}) }, planDone: cur.planDone, planNotes: cur.planNotes };
      const ev = cleanEvent(merged, cur);
      if (!ev) return fail(400, 'Name und gültiges Datum sind nötig');
      await store.putEvent(ev);
      await postRefresh(ev);
      await ctx.afterChange?.();
      return json({ event: viewEvent(ev), ...(await fullData()) });
    }
    if (method === 'DELETE') {
      if (store.putKv) await store.putKv('deleted', { at: new Date().toISOString(), event: cur });
      await store.delEvent(cur.id);
      if (ctx.post) {
        try {
          await ctx.post.cancel(cur.id); // eigene Einladungen zu diesem Event: abgesagt
          if (cur.sync) await ctx.post.answer(cur.sync.id, 'left'); // übernommenes Event gelöscht: keine Änderungen mehr
        } catch (e) { console.error('post', e.message); }
      }
      // Mitmachliste der eingeladenen Personen mit löschen
      if (store.putKv) await store.putKv(guestTodoKey(cur.id), null);
      if (store.putKv) await store.putKv(showKey(cur.id), null);
      return changed();
    }
  }
  // Ablauf-To-do abhaken: nur dieser eine Punkt, Stand (rev) bleibt – ein offenes Formular woanders gerät nicht in Konflikt
  if ((m = p.match(/^\/api\/events\/([a-v0-9]+)\/plan-done$/)) && method === 'POST') {
    const db = await store.load();
    const cur = db.events.find((e) => e.id === m[1]);
    if (!cur) return fail(404, 'Event nicht gefunden');
    const b = await readJson(request);
    const item = (cur.plan || []).find((x) => x.id === b.item && x.todo);
    if (!item) return fail(404, 'Punkt nicht gefunden – bitte neu laden');
    await setPlanDone(store, cur, item.id, b.done === true ? (cur.planDone || {})[item.id] || { at: new Date().toISOString(), by: '' } : null);
    const db2 = await store.load();
    return json({ event: viewEvent(db2.events.find((e) => e.id === cur.id) || cur), ...(await fullData(db2)) });
  }
  // Kommentar zu einem Ablauf-Punkt (anhängen oder löschen) – wie Häkchen getrennt vom Formular, Stand (rev) bleibt
  if ((m = p.match(/^\/api\/events\/([a-v0-9]+)\/plan-note$/)) && method === 'POST') {
    const db = await store.load();
    const cur = db.events.find((e) => e.id === m[1]);
    if (!cur) return fail(404, 'Event nicht gefunden');
    const b = await readJson(request);
    const item = (cur.plan || []).find((x) => x.id === b.item);
    if (!item) return fail(404, 'Punkt nicht gefunden – bitte neu laden');
    let ok;
    if (b.op === 'del') ok = await changePlanNotes(store, cur, item.id, { del: String(b.note || '') });
    else {
      const text = str(b.text, 500);
      if (!text) return fail(400, 'Bitte einen Text eingeben.');
      ok = await changePlanNotes(store, cur, item.id, { add: newNote('me', '', text) });
    }
    if (ok === false) return fail(b.op === 'del' ? 404 : 400, b.op === 'del' ? 'Kommentar nicht gefunden' : 'Zu diesem Punkt gibt es schon sehr viele Kommentare.');
    const db2 = await store.load();
    return json({ event: viewEvent(db2.events.find((e) => e.id === cur.id) || cur), ...(await fullData(db2)) });
  }
  if (p === '/api/restore-event' && method === 'POST' && store.getKv) {
    const d = await store.getKv('deleted');
    if (!d || !d.event) return fail(404, 'Nichts zum Wiederherstellen');
    const db = await store.load();
    if (db.events.some((e) => e.id === d.event.id)) return fail(409, 'Das Event existiert bereits');
    const ev = cleanEvent(d.event, { ...d.event });
    if (!ev) return fail(400, 'Wiederherstellen nicht möglich');
    await store.putEvent(ev);
    await store.putKv('deleted', null);
    await ctx.afterChange?.();
    return json({ event: viewEvent(ev), ...(await fullData()) });
  }
  // Team-Link ein (POST mit Passwort; vorhandener Link behält die Adresse, bekommt ein neues Passwort) oder aus (DELETE)
  // ---------- Showcaller: Feinablauf speichern (eigener Stand show.rev; der Event-Stand bleibt, kein Konflikt mit dem Event-Formular)
  if ((m = p.match(/^\/api\/events\/([a-v0-9]+)\/show$/)) && method === 'PUT') {
    const db = await store.load();
    const cur = db.events.find((e) => e.id === m[1]);
    if (!cur) return fail(404, 'Event nicht gefunden');
    const b = await readJson(request);
    const have = (cur.show && Number(cur.show.rev)) || 0;
    if (Number(b.baseRev) !== have && b.force !== true) return fail(409, 'Der Showcaller wurde inzwischen an anderer Stelle geändert.');
    const sh = Lib.showClean(b.show);
    if (!sh) return fail(400, 'Ungültiger Ablauf');
    sh.rev = have + 1;
    const next = { ...cur, show: sh };
    const ev = cleanEvent(next, next);
    await store.putEvent(ev);
    const db2 = await store.load();
    return json({ event: viewEvent(db2.events.find((e) => e.id === ev.id) || ev), ...(await fullData(db2)) });
  }
  // Live-Stand (Weiter, Pause, ±30 s) – getrennt vom Event gespeichert
  if ((m = p.match(/^\/api\/events\/([a-v0-9]+)\/show\/live$/)) && (method === 'GET' || method === 'POST')) {
    if (!store.getKv || !store.putKv) return fail(501, 'Der Live-Modus braucht den Server-Speicher.');
    const db = await store.load();
    const cur = db.events.find((e) => e.id === m[1]);
    if (!cur) return fail(404, 'Event nicht gefunden');
    const r = await showLiveStep(store, cur, method === 'POST' ? await readJson(request) : null);
    return json(r.data, r.status);
  }
  // Bedien-Link: nur den Showcaller dieses Events bedienen (eigener Link + Passwort, nur als Hash)
  if ((m = p.match(/^\/api\/events\/([a-v0-9]+)\/showlink$/)) && !ctx.multiUser && (method === 'POST' || method === 'DELETE')) {
    const db = await store.load();
    const cur = db.events.find((e) => e.id === m[1]);
    if (!cur) return fail(404, 'Event nicht gefunden');
    const ev = cleanEvent(cur, cur);
    if (method === 'DELETE') ev.showLink = null;
    else {
      const b = await readJson(request);
      if (typeof b.password !== 'string' || b.password.length < 8) return fail(400, 'Das Passwort braucht mindestens 8 Zeichen');
      if (b.password.length > 200) return fail(400, 'Das Passwort ist zu lang');
      if (!Lib.teamLinkActive({ ...ev, teamLink: true })) return fail(400, 'Das Event ist vorbei – ein Bedien-Link wäre sofort abgelaufen.');
      const sl = { token: ev.showLink ? ev.showLink.token : randomToken(30), created: ev.showLink ? ev.showLink.created : new Date().toISOString(), salt: randomToken(16), iter: SHARE_ITER };
      sl.hash = await pbkdf2(b.password, sl.salt, SHARE_ITER);
      ev.showLink = cleanShare(sl);
      if (store.putKv) await store.putKv('showfail:' + sl.token, { n: 0, until: 0 });
    }
    await store.putEvent(ev);
    const db2 = await store.load();
    return json({ event: viewEvent(db2.events.find((e) => e.id === ev.id) || ev), ...(await fullData(db2)) });
  }
  if ((m = p.match(/^\/api\/events\/([a-v0-9]+)\/teamlink$/)) && !ctx.multiUser && (method === 'POST' || method === 'DELETE')) {
    const db = await store.load();
    const cur = db.events.find((e) => e.id === m[1]);
    if (!cur) return fail(404, 'Event nicht gefunden');
    const ev = cleanEvent(cur, cur);
    if (method === 'DELETE') ev.teamLink = null;
    else {
      const b = await readJson(request);
      if (typeof b.password !== 'string' || b.password.length < 8) return fail(400, 'Das Passwort braucht mindestens 8 Zeichen');
      if (b.password.length > 200) return fail(400, 'Das Passwort ist zu lang');
      if (!Lib.teamLinkActive({ ...ev, teamLink: true })) return fail(400, 'Das Event ist vorbei – ein Team-Link wäre sofort abgelaufen.');
      const tl = { token: ev.teamLink ? ev.teamLink.token : randomToken(30), created: ev.teamLink ? ev.teamLink.created : new Date().toISOString(), salt: randomToken(16), iter: SHARE_ITER };
      tl.hash = await pbkdf2(b.password, tl.salt, SHARE_ITER);
      ev.teamLink = cleanTeamLink(tl);
      if (store.putKv) await store.putKv('teamfail:' + tl.token, { n: 0, until: 0 });
    }
    await store.putEvent(ev);
    const db2 = await store.load();
    return json({ event: viewEvent(db2.events.find((e) => e.id === ev.id) || ev), ...(await fullData(db2)) });
  }
  if ((m = p.match(/^\/api\/events\/([a-v0-9]+)\/guests(?:\/([a-z0-9]{1,20}))?$/))) {
    const db = await store.load();
    const cur = db.events.find((e) => e.id === m[1]);
    if (!cur) return fail(404, 'Event nicht gefunden');
    const ev = cleanEvent(cur, cur), gid = m[2];
    const setPw = async (g, password) => {
      if (typeof password !== 'string' || password.length < 8) throw Object.assign(new Error('Das Passwort braucht mindestens 8 Zeichen'), { status: 400 });
      if (password.length > 200) throw Object.assign(new Error('Das Passwort ist zu lang'), { status: 400 });
      g.salt = randomToken(16); g.hash = await pbkdf2(password, g.salt, SHARE_ITER); g.iter = SHARE_ITER;
      if (store.putKv) await store.putKv('sharefail:' + g.token, { n: 0, until: 0 });
    };
    try {
      if (!gid && method === 'POST') {
        const b = await readJson(request);
        if (ev.guests.length >= GUEST_MAX) return fail(400, `Höchstens ${GUEST_MAX} Personen je Event`);
        const g = { id: newItemId(), name: str(b.name, 80) || 'Person', token: randomToken(30), created: new Date().toISOString(), hotel: b.hotel === true, checklist: GUEST_CL[b.checklist] ? b.checklist : 'read' };
        await setPw(g, b.password);
        ev.guests.push(g);
      } else if (gid) {
        const g = ev.guests.find((x) => x.id === gid);
        if (!g) return fail(404, 'Person nicht gefunden');
        if (method === 'DELETE') {
          ev.guests = ev.guests.filter((x) => x !== g);
          // Datenschutz: Einträge bleiben für die Organisation, aber ohne Namen der entfernten Person
          const items = await loadGuestTodos(store, ev.id);
          if (items.some((t) => t.by === g.id)) {
            for (const t of items) if (t.by === g.id) { t.by = 'removed'; t.name = ''; }
            await store.putKv(guestTodoKey(ev.id), { items });
          }
        }
        else if (method === 'PUT') {
          const b = await readJson(request);
          if ('name' in b) g.name = str(b.name, 80) || g.name;
          if ('hotel' in b) g.hotel = b.hotel === true;
          if ('checklist' in b && GUEST_CL[b.checklist]) g.checklist = b.checklist;
          if ('password' in b) await setPw(g, b.password);
        } else return fail(405, 'Methode nicht erlaubt');
      } else return fail(405, 'Methode nicht erlaubt');
    } catch (e) { if (e.status) return fail(e.status, e.message); throw e; }
    ev.guests = cleanGuests(ev.guests);
    await store.putEvent(ev);
    return json(await fullData());
  }
  if ((m = p.match(/^\/api\/events\/([a-v0-9]+)\/guesttodos$/)) && store.getKv) {
    const db = await store.load();
    if (!db.events.some((e) => e.id === m[1])) return fail(404, 'Event nicht gefunden');
    const items = await loadGuestTodos(store, m[1]);
    if (method === 'POST') {
      const err = applyGuestTodo(items, await readJson(request), { id: 'owner', name: db.settings.myName || '', owner: true });
      if (err) return fail(400, err);
      await store.putKv(guestTodoKey(m[1]), { items });
    } else if (method !== 'GET') return fail(405, 'Methode nicht erlaubt');
    return json({ items });
  }

  // ---------- Termin-Einladungen (nur mit Briefkasten) ----------
  if ((p.startsWith('/api/post/') || /^\/api\/events\/[a-v0-9]+\/invite/.test(p)) && !ctx.post) return fail(404, 'Nicht gefunden');
  if ((m = p.match(/^\/api\/events\/([a-v0-9]+)\/invite(?:\/([a-v0-9]{20}))?$/))) {
    const db = await store.load();
    const cur = db.events.find((e) => e.id === m[1]);
    if (!cur) return fail(404, 'Event nicht gefunden');
    if (method === 'DELETE' && m[2]) {
      if (!(await ctx.post.cancel(cur.id, m[2]))) return fail(404, 'Einladung nicht gefunden');
      return json(await fullData());
    }
    if (method !== 'POST' || m[2]) return fail(405, 'Methode nicht erlaubt');
    const myName = db.settings.myName;
    if (!myName) return fail(400, 'Bitte zuerst unter Einstellungen → Deine Angaben deinen Namen eintragen.');
    const b = await readJson(request);
    const parts = cleanInviteParts(b.parts);
    const to = [...new Set((Array.isArray(b.to) ? b.to : []).filter((x) => typeof x === 'string'))].slice(0, 30);
    if (!to.length) return fail(400, 'Bitte mindestens eine Person auswählen.');
    await ctx.post.me(myName);
    const names = new Map((await ctx.post.members()).map((x) => [x.pid, x.name]));
    if (to.some((x) => !names.has(x))) return fail(400, 'Person nicht gefunden');
    // Eingeladene gleich ins eigene Team (nur der Name)
    const team = cleanTeam(cur.team);
    for (const pid of to) if (!team.some((t) => t.name.toLowerCase() === names.get(pid).toLowerCase())) team.push({ name: names.get(pid), pos: '', task: '' });
    let ev = cur;
    if (team.length !== cur.team.length) { ev = cleanEvent({ ...cur, team }, cur); await store.putEvent(ev); }
    const data = invitePayload(ev, parts);
    for (const pid of to) {
      const r = await ctx.post.send(ev.id, pid, parts, data, myName);
      if (r.error) return fail(400, r.error);
    }
    await ctx.post.refresh(ev.id, (pp) => invitePayload(ev, pp));
    return json(await fullData());
  }
  if (p.startsWith('/api/post/') && method === 'POST') {
    const b = await readJson(request);
    const inv = await ctx.post.get(typeof b.id === 'string' ? b.id : '');
    if (!inv) return fail(404, 'Einladung nicht mehr verfügbar');
    const db = await store.load();
    const own = db.events.find((e) => e.sync && e.sync.id === inv.id);
    if (p === '/api/post/accept') {
      if (inv.state !== 'open' || own) return fail(409, 'Diese Einladung ist schon beantwortet.');
      const sync = { id: inv.id, from: inv.from, h: {}, links: [] };
      const parts = syncParts(inv.parts);
      const base = applyInvite({ status: b.status === 'angefragt' ? 'angefragt' : 'zusage', role: typeof b.role === 'string' ? b.role : '' }, inv.data, parts, sync);
      for (const pp of parts) sync.h[pp] = partHash(inv.data, pp);
      const ev = cleanEvent({ ...base, sync }, null);
      if (!ev) return fail(400, 'Die Einladung ist unvollständig.');
      await store.putEvent(ev);
      await ctx.post.answer(inv.id, 'accepted');
      await ctx.afterChange?.();
      return json({ event: viewEvent(ev), ...(await fullData()) });
    }
    if (p === '/api/post/decline') {
      if (inv.state !== 'open') return fail(409, 'Diese Einladung ist schon beantwortet.');
      await ctx.post.answer(inv.id, 'declined');
      return json(await fullData());
    }
    if (p === '/api/post/apply') {
      if (inv.state !== 'accepted' || !own) return fail(409, 'Keine Änderung zum Übernehmen.');
      const all = syncParts(inv.parts), chosen = all.filter((x) => Array.isArray(b.parts) && b.parts.includes(x));
      const sync = { ...own.sync };
      const next = applyInvite(own, inv.data, chosen, sync);
      sync.h = { ...sync.h };
      for (const pp of all) sync.h[pp] = partHash(inv.data, pp); // auch nicht gewählte Teile gelten als gesehen
      const ev = cleanEvent({ ...next, sync }, own);
      if (!ev) return fail(400, 'Die Änderung ist unvollständig.');
      await store.putEvent(ev);
      await postRefresh(ev);
      await ctx.afterChange?.();
      return json({ event: viewEvent(ev), ...(await fullData()) });
    }
    if (p === '/api/post/dismiss') {
      if (inv.state !== 'cancelled') return fail(409, 'Nichts zu bestätigen.');
      await ctx.post.answer(inv.id, 'done');
      if (own) { const ev = cleanEvent({ ...own, sync: null }, own); await store.putEvent(ev); }
      return json(await fullData());
    }
    return fail(404, 'Nicht gefunden');
  }
  if (p === '/api/blockers' && method === 'POST') {
    const b = cleanBlocker(await readJson(request), null);
    if (!b) return fail(400, 'Gültiges Datum nötig');
    await store.putBlocker(b);
    return changed();
  }
  if ((m = p.match(/^\/api\/blockers\/([a-v0-9]+)$/))) {
    const db = await store.load();
    const cur = db.blockers.find((b) => b.id === m[1]);
    if (!cur) return fail(404, 'Blocker nicht gefunden');
    if (method === 'PUT') {
      const b = cleanBlocker({ ...cur, ...(await readJson(request)) }, cur);
      if (!b) return fail(400, 'Gültiges Datum nötig');
      await store.putBlocker(b);
      return changed();
    }
    if (method === 'DELETE') { await store.delBlocker(cur.id); return changed(); }
  }
  if (p === '/api/settings' && method === 'PUT') {
    const db = await store.load();
    const body = await readJson(request);
    await store.putSettings(normalizeSettings({ ...db.settings, ...body }));
    if (body.calendar || body.roles || 'googleKompakt' in body) await ctx.afterChange?.();
    return json(await fullData());
  }
  if (p === '/api/import' && method === 'POST') {
    const raw = await readJson(request);
    if (!raw || !Array.isArray(raw.events) || !Array.isArray(raw.blockers)) return fail(400, 'Das ist keine Sicherung des Saisonplaners');
    const db = normalizeDb(raw);
    if (store.putKv) await store.putKv('preimport', { at: new Date().toISOString(), db: await withGuestTodos(store, await store.load()) });
    await store.replaceAll(db);
    await restoreGuestTodos(store, db, raw.guestTodos);
    await ctx.afterChange?.();
    return json({ imported: { events: db.events.length, blockers: db.blockers.length }, ...(await fullData()) });
  }

  if (p === '/api/import/undo' && method === 'POST' && store.getKv) {
    const snap = await store.getKv('preimport');
    if (!snap || !snap.db) return fail(404, 'Kein Stand vor dem Import vorhanden');
    const before = normalizeDb(snap.db);
    await store.replaceAll(before);
    await restoreGuestTodos(store, before, snap.db.guestTodos);
    await store.putKv('preimport', null);
    await ctx.afterChange?.();
    return json(await fullData());
  }

  // ---------- Kalender-Abo ----------
  if ((m = p.match(/^\/api\/calfeed\/(voll|kompakt)$/)) && store.getKv && ctx.shareOrigin) {
    const feeds = (await store.getKv('calfeed')) || {};
    if (method === 'DELETE') { delete feeds[m[1]]; await store.putKv('calfeed', feeds); return json(await fullData()); }
    if (method === 'POST') {
      const b = await readJson(request);
      const password = randomToken(15), salt = randomToken(16);
      const keep = b.keepLink === true && feeds[m[1]] && feeds[m[1]].token;
      feeds[m[1]] = { token: keep ? feeds[m[1]].token : randomToken(32), salt, hash: await feedHash(salt, password), created: new Date().toISOString(), lastFetch: '' };
      await store.putKv('calfeed', feeds);
      await store.putKv('calfail:' + m[1], { n: 0, until: 0 });
      return json({ ...(await fullData()), feedSecret: { variant: m[1], password } });
    }
  }

  // ---------- Google ----------
  if (p === '/api/google/config' && method === 'POST') {
    const b = await readJson(request);
    const clientId = str(b.clientId, 300), clientSecret = str(b.clientSecret, 300);
    if (!clientId.endsWith('.apps.googleusercontent.com')) return fail(400, 'Die Client-ID endet auf .apps.googleusercontent.com');
    if (!clientSecret) return fail(400, 'Client-Secret fehlt');
    await store.putGoogle({ clientId, clientSecret });
    return json(await fullData());
  }
  if (p === '/api/google/connect' && method === 'GET') {
    const cfg = (await store.getGoogle()) || {};
    if (!cfg.clientId) return fail(400, 'Zuerst Client-ID und Secret speichern');
    cfg.oauthVerifier = randomToken(48); cfg.oauthState = randomToken(24); cfg.oauthAt = Date.now();
    await store.putGoogle(cfg);
    const wantTasks = (await store.load()).settings.googleTasks;
    const q = new URLSearchParams({
      client_id: cfg.clientId, redirect_uri: redirectUri, response_type: 'code', scope: wantTasks ? G_SCOPE + ' ' + G_TASKS_SCOPE : G_SCOPE,
      access_type: 'offline', prompt: 'consent', state: cfg.oauthState,
      code_challenge: b64url(await sha('SHA-256', cfg.oauthVerifier)), code_challenge_method: 'S256',
    });
    return redirect('https://accounts.google.com/o/oauth2/v2/auth?' + q);
  }
  if (p === '/oauth/callback' && method === 'GET') {
    const g = new Google(store);
    const cfg = await g.load();
    const ok = !url.searchParams.get('error') && cfg.oauthState && url.searchParams.get('state') === cfg.oauthState && Date.now() - cfg.oauthAt < 10 * 60000;
    const verifier = cfg.oauthVerifier;
    cfg.oauthState = ''; cfg.oauthVerifier = '';
    if (!ok) { await g.save(); return redirect('/#einstellungen?google=fehler'); }
    try {
      const j = await g.tokenRequest({ grant_type: 'authorization_code', code: url.searchParams.get('code') || '', redirect_uri: redirectUri, code_verifier: verifier });
      cfg.refreshToken = j.refresh_token || cfg.refreshToken; cfg.accessToken = j.access_token; cfg.scope = j.scope || G_SCOPE;
      cfg.accessExpiry = Date.now() + (j.expires_in || 3600) * 1000; cfg.lastError = ''; cfg.pending = true;
      await g.save();
      await ctx.afterChange?.('verbunden');
      return redirect('/#einstellungen?google=ok');
    } catch (e) {
      cfg.lastError = e.message; await g.save();
      return redirect('/#einstellungen?google=fehler');
    }
  }
  if (p === '/api/backup/key' && method === 'POST' && ctx.sendBackup) {
    const b = await readJson(request);
    const key = str(b.key, 100), salt = str(b.salt, 100), iter = Number(b.iter);
    if (!B64_RE.test(key) || fromB64(key).length !== 32 || !B64_RE.test(salt) || fromB64(salt).length < 16 || !(iter >= 300000 && iter <= 5000000)) return fail(400, 'Ungültiger Schlüssel');
    await store.putKv('backupKey', { key, salt, iter, set: new Date().toISOString() });
    return json(await fullData());
  }
  if (p === '/api/backup/send' && method === 'POST' && ctx.sendBackup) {
    const r = await ctx.sendBackup();
    if (r && r.error) return fail(502, 'Senden fehlgeschlagen: ' + r.error);
    return json(await fullData());
  }
  if (p === '/api/google/sync' && method === 'POST') { await ctx.syncNow(); return json(await fullData()); }
  if (p === '/api/google/disconnect' && method === 'POST') {
    const cfg = (await store.getGoogle()) || {};
    if (cfg.refreshToken) await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(cfg.refreshToken), { method: 'POST' }).catch(() => {});
    await store.putGoogle({ clientId: cfg.clientId, clientSecret: cfg.clientSecret, calendarId: cfg.calendarId, taskListId: cfg.taskListId, taskMap: cfg.taskMap });
    return json(await fullData());
  }

  // ---------- Exporte ----------
  const year = Math.max(2000, Math.min(2100, Number(url.searchParams.get('year')) || new Date().getFullYear()));
  if (method === 'GET' && p.startsWith('/export/')) {
    const db = await store.load();
    if (p === '/export/ics') {
      const v = url.searchParams.get('v') === 'kompakt' ? 'kompakt' : 'voll';
      const ics = buildIcs(db, v), name = v === 'kompakt' ? 'Saisonplanung-kompakt.ics' : 'Saisonplanung.ics';
      await ctx.saveExport?.(name, ics);
      return file(ics, 'text/calendar; charset=utf-8', name);
    }
    if (p === '/export/reisekosten.xlsx') {
      const x = buildTaxXlsx(db, year), name = `Reisekosten-${year}.xlsx`;
      await ctx.saveExport?.(name, x);
      return file(x, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name);
    }
    if (p === '/export/reisekosten.pdf') {
      if (!ctx.pdf) return redirect(`/print?kind=steuer&year=${year}&autoprint=1`);
      const name = `Reisekosten-${year}.pdf`;
      const pdf = await ctx.pdf(year, false, 'steuer');
      await ctx.saveExport?.(name, pdf);
      return file(pdf, 'application/pdf', name, true);
    }
    if (p === '/export/csv') {
      const csv = buildCsv(db, year);
      await ctx.saveExport?.(`Saisonplanung-${year}.csv`, csv);
      return file(csv, 'text/csv; charset=utf-8', `Saisonplanung-${year}.csv`);
    }
    if (p === '/export/pdf') {
      const prices = url.searchParams.get('prices') === '1';
      if (!ctx.pdf) return redirect(`/print?year=${year}&prices=${prices ? 1 : 0}&autoprint=1`);
      const name = `Saisonplanung-${year}${prices ? '' : '-ohne-Preise'}.pdf`;
      const pdf = await ctx.pdf(year, prices);
      await ctx.saveExport?.(name, pdf);
      return file(pdf, 'application/pdf', name, true);
    }
    if (p === '/export/backup') {
      return file(JSON.stringify({ app: 'saisonplaner', exported: new Date().toISOString(), ...(await withGuestTodos(store, db)) }, null, 2), 'application/json; charset=utf-8', `saisonplaner-backup-${Lib.todayIso()}.json`);
    }
  }
  if (p === '/print' && method === 'GET') {
    const db = await store.load();
    if (url.searchParams.get('kind') === 'steuer') return new Response(printTaxHtml(await ctx.template(), db, year), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    return new Response(printHtml(await ctx.template(), db, year, url.searchParams.get('prices') === '1'), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }

  if ((method === 'GET' || method === 'HEAD') && !p.startsWith('/api/') && !p.endsWith('print.html')) {
    const res = await ctx.staticFile(p === '/' ? '/index.html' : p);
    if (res) return res;
  }
  return fail(404, 'Nicht gefunden');
}

module.exports = {
  Lib, defaultSettings, normalizeSettings, normalizeDb, cleanEvent, cleanBlocker,
  calendarItems, taskItems, applyTaskDone, encryptBackup, backupJson, buildIcs, buildCsv, buildXlsx, buildTaxXlsx, printHtml, printTaxHtml, zipStore, crc32, Google, runGoogleSync, googleStatus, handle, sharedView, guestView, teamView, withGuestTodos, GUEST_CL, cleanGuests, cleanGuestTodos, applyGuestTodo, searchPlaces,
  INVITE_PARTS, invitePayload, applyInvite, partHash, cleanSync, postView,
};
