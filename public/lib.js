/* Gemeinsame Logik für Browser, Druckansicht und Server:
   Datumsfunktionen, Feiertage, Vergütung, Kollisionen. */
(function (root) {
  'use strict';

  const DEFAULT_ROLES = [
    { id: 'dav', name: 'DAV-Schiedsrichter', rate: 200, aufbauRate: 200 },
    { id: 'jury', name: 'Jurypräsident', rate: 200, aufbauRate: 200 },
    { id: 'delegate', name: 'Event Delegate', rate: 200, aufbauRate: 200 },
    { id: 'var', name: 'VAR/Technik', rate: 200, aufbauRate: 200 },
    { id: 'live', name: 'Livestream', rate: 200, aufbauRate: 200 },
    { id: 'other', name: 'Sonstiges', rate: 0, aufbauRate: 0 },
  ];

  const STATUS = {
    zusage: { label: 'Zusage', short: 'Zusage' },
    angefragt: { label: 'Angefragt', short: 'Anfrage' },
    info: { label: 'Kalenderinfo', short: 'Info' },
  };

  const HOTEL = {
    none: 'Kein Hotel nötig',
    open: 'Hotel nötig – offen',
    organizer: 'Vom Veranstalter gebucht',
    self: 'Selbst gebucht',
  };

  const INVOICE = { offen: 'Rechnung offen', gestellt: 'Rechnung gestellt', bezahlt: 'Bezahlt' };

  const STATES = {
    BW: 'Baden-Württemberg', BY: 'Bayern', BE: 'Berlin', BB: 'Brandenburg', HB: 'Bremen',
    HH: 'Hamburg', HE: 'Hessen', MV: 'Mecklenburg-Vorpommern', NI: 'Niedersachsen',
    NW: 'Nordrhein-Westfalen', RP: 'Rheinland-Pfalz', SL: 'Saarland', SN: 'Sachsen',
    ST: 'Sachsen-Anhalt', SH: 'Schleswig-Holstein', TH: 'Thüringen',
  };

  const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August',
    'September', 'Oktober', 'November', 'Dezember'];
  const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

  // ---------- Datum (immer ISO-Strings YYYY-MM-DD, gerechnet in UTC) ----------
  const pad = (n) => String(n).padStart(2, '0');
  const toDate = (iso) => new Date(iso + 'T00:00:00Z');
  const toIso = (d) => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  const iso = (y, m, d) => y + '-' + pad(m) + '-' + pad(d); // m: 1..12
  const addDays = (s, n) => { const d = toDate(s); d.setUTCDate(d.getUTCDate() + n); return toIso(d); };
  const diffDays = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);
  const dow = (s) => toDate(s).getUTCDay();
  const isValidIso = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && toIso(toDate(s)) === s;
  const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  // „Heute“: in der eingestellten Zeitzone, ohne Einstellung die Systemzeit des Geräts.
  // Auf dem Server (Cloudflare läuft in UTC) setzt core.js die Zone aus den Einstellungen bzw. der zuletzt gemeldeten Gerätezone.
  let ZONE = null; // Intl.DateTimeFormat der gewählten Zone oder null = Systemzeit
  const validZone = (tz) => {
    if (typeof tz !== 'string' || !/^[A-Za-z][A-Za-z0-9_+\-]*(\/[A-Za-z0-9_+\-]+){0,2}$/.test(tz) || tz.length > 64) return false;
    try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return true; } catch { return false; }
  };
  function setTimeZone(tz) {
    ZONE = validZone(tz) ? new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }) : null;
  }
  const deviceTimeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };
  const todayIso = () => {
    if (ZONE) { const p = Object.fromEntries(ZONE.formatToParts(new Date()).map((x) => [x.type, x.value])); if (p.year && p.month && p.day) return `${p.year}-${p.month}-${p.day}`; }
    const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  };

  function isoWeek(s) {
    const d = toDate(s);
    const day = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - day + 3);
    const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
    return 1 + Math.round(((d - firstThu) / 86400000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
  }

  function rangeDays(a, b) {
    const out = [];
    if (!a) return out;
    const end = b && b >= a ? b : a;
    for (let d = a; d <= end; d = addDays(d, 1)) out.push(d);
    return out;
  }

  const fmt = (s) => { const d = toDate(s); return pad(d.getUTCDate()) + '.' + pad(d.getUTCMonth() + 1) + '.'; };
  const fmtY = (s) => fmt(s) + toDate(s).getUTCFullYear();
  const fmtWd = (s) => WD[dow(s)] + ' ' + fmt(s);
  function fmtRange(a, b) {
    if (!b || a === b) return fmtWd(a);
    return fmtWd(a) + ' – ' + fmtWd(b);
  }

  // ---------- Feiertage ----------
  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return iso(y, month, day);
  }

  const holidayCache = {};
  /** Liefert { 'YYYY-MM-DD': { name, official } } – official=false sind nur Hinweistage. */
  function holidays(y, state) {
    const key = y + state;
    if (holidayCache[key]) return holidayCache[key];
    const e = easter(y);
    const h = {};
    const add = (d, name, official = true) => { if (!h[d] || official) h[d] = { name, official }; };
    const has = (list) => list.includes(state);

    add(iso(y, 1, 1), 'Neujahr');
    if (has(['BW', 'BY', 'ST'])) add(iso(y, 1, 6), 'Heilige Drei Könige');
    if (has(['BE', 'MV'])) add(iso(y, 3, 8), 'Frauentag');
    add(addDays(e, -48), 'Rosenmontag', false);
    add(addDays(e, -2), 'Karfreitag');
    add(e, 'Ostersonntag', has(['BB']));
    add(addDays(e, 1), 'Ostermontag');
    add(iso(y, 5, 1), 'Tag der Arbeit');
    add(addDays(e, 39), 'Christi Himmelfahrt');
    // Muttertag: 2. Sonntag im Mai
    let mt = iso(y, 5, 1); while (dow(mt) !== 0) mt = addDays(mt, 1);
    add(addDays(mt, 7), 'Muttertag', false);
    add(addDays(e, 49), 'Pfingstsonntag', has(['BB']));
    add(addDays(e, 50), 'Pfingstmontag');
    if (has(['BW', 'BY', 'HE', 'NW', 'RP', 'SL'])) add(addDays(e, 60), 'Fronleichnam');
    if (has(['BY', 'SL'])) add(iso(y, 8, 15), 'Mariä Himmelfahrt');
    if (has(['TH'])) add(iso(y, 9, 20), 'Weltkindertag');
    add(iso(y, 10, 3), 'Tag der Deutschen Einheit');
    if (has(['BB', 'HB', 'HH', 'MV', 'NI', 'SN', 'ST', 'SH', 'TH'])) add(iso(y, 10, 31), 'Reformationstag');
    if (has(['BW', 'BY', 'NW', 'RP', 'SL'])) add(iso(y, 11, 1), 'Allerheiligen');
    if (has(['SN'])) { let bb = iso(y, 11, 22); while (dow(bb) !== 3) bb = addDays(bb, -1); add(bb, 'Buß- und Bettag'); }
    // 1. Advent: 4. Sonntag vor dem 25.12.
    let adv = iso(y, 12, 24); while (dow(adv) !== 0) adv = addDays(adv, -1);
    add(addDays(adv, -21), '1. Advent', false);
    add(iso(y, 12, 24), 'Heiligabend', false);
    add(iso(y, 12, 25), '1. Weihnachtstag');
    add(iso(y, 12, 26), '2. Weihnachtstag');
    add(iso(y, 12, 31), 'Silvester', false);
    holidayCache[key] = h;
    return h;
  }

  // ---------- Events ----------
  const isActive = (ev) => ev.status === 'zusage' || ev.status === 'angefragt';
  const firstDay = (ev) => addDays(ev.start, -(Number(ev.aufbauDays) || 0));
  const lastDay = (ev) => ev.end && ev.end >= ev.start ? ev.end : ev.start;

  /** Alle Tage eines Events inkl. Aufbau: [{date, kind:'aufbau'|'event'}] */
  function eventDays(ev) {
    const out = [];
    const ab = Number(ev.aufbauDays) || 0;
    for (let i = ab; i >= 1; i--) out.push({ date: addDays(ev.start, -i), kind: 'aufbau' });
    for (const d of rangeDays(ev.start, lastDay(ev))) out.push({ date: d, kind: 'event' });
    return out;
  }

  const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  const CAL_DEFAULTS = { dayFrom: '08:00', dayTo: '20:00', arrFrom: '16:00', arrTo: '20:00' };
  /** Kalendertage eines Events mit Uhrzeit: Anreise (Vortag), Aufbau, Wettkampftage. Eigene Zeiten im Event gehen vor. */
  function calendarDays(ev, settings) {
    const c = { ...CAL_DEFAULTS, ...((settings && settings.calendar) || {}) }, t = ev.times || {};
    const days = eventDays(ev);
    const out = [];
    if (ev.anreise) out.push({ key: 'anreise', date: addDays(days[0].date, -1), kind: 'anreise', defFrom: c.arrFrom, defTo: c.arrTo });
    const nEv = days.filter((d) => d.kind === 'event').length;
    let i = 0;
    for (const d of days) {
      if (d.kind === 'event') i++;
      out.push({ key: d.date, date: d.date, kind: d.kind, n: d.kind === 'event' && nEv > 1 ? i + '/' + nEv : '', defFrom: c.dayFrom, defTo: c.dayTo });
    }
    for (const d of out) {
      const own = t[d.key];
      d.custom = !!(own && TIME_RE.test(own.from) && TIME_RE.test(own.to) && own.to > own.from);
      d.from = d.custom ? own.from : d.defFrom; d.to = d.custom ? own.to : d.defTo;
    }
    return out;
  }
  /** Ort für den Kalender: Halle mit Adresse, sonst der Ort-Text. */
  function venueText(ev) {
    const v = ev.venue || {};
    return [v.name, v.address].filter(Boolean).join(', ') || ev.location || '';
  }
  const mapsLink = (q) => q ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) : '';
  function venueMaps(ev) { const v = ev.venue || {}; return v.mapsUrl || (v.name || v.address ? mapsLink(venueText(ev)) : ''); }

  function findRole(settings, id) { return ((settings && settings.roles) || DEFAULT_ROLES).find((r) => r.id === id); }

  /** Eigene Rollen (Einstellungen → Preistabelle): ID 'c' + 6–24 Zeichen [a-v0-9]. */
  const CUSTOM_ROLE_RX = /^c[a-v0-9]{6,24}$/;
  const ROLE_MAX = 20;

  function roleName(ev, settings) {
    if (!ev.role) return '';
    if (ev.role === 'other') return ev.roleOther ? ev.roleOther : 'Sonstiges';
    const r = findRole(settings, ev.role);
    return r ? r.name : (CUSTOM_ROLE_RX.test(ev.role) ? '' : ev.role); // gelöschte eigene Rolle: „Rolle offen“
  }

  const numOr = (v, d) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? d : Number(v));

  /** Vergütung: Tagessatz × Wettkampftage + Aufbau-Tagessatz × Aufbautage + Anreisepauschale + weitere Einnahmen des Events */
  function money(ev, settings) {
    const role = findRole(settings, ev.role);
    const days = diffDays(ev.start, lastDay(ev)) + 1;
    const aufbauDays = Number(ev.aufbauDays) || 0;
    const defRate = role ? Number(role.rate) || 0 : 0;
    const defAufbau = role ? numOr(role.aufbauRate, defRate) : 0;
    const dayRate = numOr(ev.dayRate, defRate);
    const aufbauRate = numOr(ev.aufbauRate, defAufbau);
    const anreiseFee = ev.anreise ? numOr(ev.anreiseFee, Number(settings.anreiseFee) || 0) : 0;
    const extras = (Array.isArray(ev.extras) ? ev.extras : []).reduce((s, x) => s + (Number(x && x.amount) || 0), 0);
    const total = dayRate * days + aufbauRate * aufbauDays + anreiseFee + extras;
    return {
      days, aufbauDays, dayRate, aufbauRate, anreiseFee, extras, total,
      defRate, defAufbau, defAnreise: Number(settings.anreiseFee) || 0,
      rateOverridden: ev.dayRate !== null && ev.dayRate !== undefined && ev.dayRate !== '',
      aufbauOverridden: ev.aufbauRate !== null && ev.aufbauRate !== undefined && ev.aufbauRate !== '',
      anreiseOverridden: ev.anreiseFee !== null && ev.anreiseFee !== undefined && ev.anreiseFee !== '',
      roleMissing: !ev.role || !role, // auch: eigene Rolle inzwischen gelöscht
    };
  }

  const euro = (n) => (Number(n) || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

  /** Wochenend-Schlüssel: Sa und So gehören zum Samstag. Sonst null. */
  function weekendKey(d) {
    const w = dow(d);
    if (w === 6) return d;
    if (w === 0) return addDays(d, -1);
    return null;
  }
  /**
   * Wochenenden in Folge mit Zusage, inkl. des geprüften Events (ev0, falls Zusage oder Anfrage).
   * Liefert die längste Serie, die ein Wochenende von ev0 enthält: { n, from, to } (Samstage) – oder null.
   */
  function weekendStreak(events, ev0) {
    if (!ev0 || !isActive(ev0) || !isValidIso(ev0.start)) return null;
    const busy = new Set(), mine = new Set();
    for (const ev of events || []) {
      if (ev.id === ev0.id || ev.status !== 'zusage') continue;
      for (const { date } of eventDays(ev)) { const k = weekendKey(date); if (k) busy.add(k); }
    }
    for (const { date } of eventDays(ev0)) { const k = weekendKey(date); if (k) { busy.add(k); mine.add(k); } }
    let best = null;
    for (const k of mine) {
      let from = k, to = k;
      while (busy.has(addDays(from, -7))) from = addDays(from, -7);
      while (busy.has(addDays(to, 7))) to = addDays(to, 7);
      const n = diffDays(from, to) / 7 + 1;
      if (!best || n > best.n) best = { n, from, to };
    }
    return best;
  }


  /**
   * Kollisionen für Zusagen und Anfragen:
   *  - Event an einem Blocker-Tag (danger, bei unsicherem Blocker nur warn)
   *  - zwei Events am selben Tag (danger)
   *  - zwei Events am selben Wochenende (warn)
   * Ignorierte Warnungen (ev.ignoredWarnings: 'b:<blockerId>', 'd:<eventId>', 'w:<eventId>') landen in `ignored`.
   * Bei zwei Events reicht es, wenn eines der beiden die Warnung ignoriert.
   * Rückgabe: { byEvent: {id: [...]}, ignored: {id: [...]}, byDate: {date: level}, list: [...] }
   */
  function conflicts(events, blockers, ev0, settings) {
    const list = events.slice();
    if (ev0) { const i = list.findIndex((e) => e.id === ev0.id); if (i >= 0) list[i] = ev0; else list.push(ev0); }
    const active = list.filter(isActive);
    const byEvent = {}, ignored = {}, byDate = {}, flat = [];
    const ign = (ev, key) => Array.isArray(ev.ignoredWarnings) && ev.ignoredWarnings.includes(key);
    const mark = (d, level) => { if (byDate[d] !== 'danger') byDate[d] = level; };
    const push = (ev, c, isIgnored, dates) => {
      if (isIgnored) { (ignored[ev.id] = ignored[ev.id] || []).push({ ...c, ignored: true }); return; }
      (byEvent[ev.id] = byEvent[ev.id] || []).push(c);
      for (const d of dates) mark(d, c.level);
    };

    const dayMap = {}, wkMap = {};
    for (const ev of active) {
      const seenWk = new Set(), blk = {};
      for (const { date } of eventDays(ev)) {
        (dayMap[date] = dayMap[date] || []).push(ev);
        const wk = weekendKey(date);
        if (wk && !seenWk.has(wk)) { seenWk.add(wk); (wkMap[wk] = wkMap[wk] || []).push(ev); }
        for (const b of blockers || []) {
          if (date >= b.start && date <= (b.end || b.start)) (blk[b.id] = blk[b.id] || { b, dates: [] }).dates.push(date);
        }
      }
      for (const { b, dates } of Object.values(blk)) {
        const key = 'b:' + b.id;
        push(ev, {
          level: b.soft || b.free ? 'warn' : 'danger', kind: 'blocker', key, date: dates[0],
          text: (b.free ? 'Eigentlich frei gehalten: ' : b.soft ? 'Evtl. belegt: ' : 'Tag geblockt: ') + (b.reason || 'Blocker') + ' (' + dates.map(fmtWd).join(', ') + ')',
        }, ign(ev, key), dates);
      }
    }
    const pairDays = {};
    for (const [date, evs] of Object.entries(dayMap)) {
      if (evs.length < 2) continue;
      for (const a of evs) for (const b of evs) if (a !== b) (pairDays[a.id + '|' + b.id] = pairDays[a.id + '|' + b.id] || { a, b, dates: [] }).dates.push(date);
    }
    for (const { a, b, dates } of Object.values(pairDays)) {
      push(a, { level: 'danger', kind: 'day', key: 'd:' + b.id, other: b.id, date: dates[0],
        text: 'Gleicher Tag wie „' + b.name + '“ (' + dates.map(fmtWd).join(', ') + ')' }, ign(a, 'd:' + b.id) || ign(b, 'd:' + a.id), dates);
    }
    const pairWk = {};
    for (const [wk, evs] of Object.entries(wkMap)) {
      if (evs.length < 2) continue;
      for (const a of evs) for (const b of evs) {
        if (a === b || pairDays[a.id + '|' + b.id]) continue;
        (pairWk[a.id + '|' + b.id] = pairWk[a.id + '|' + b.id] || { a, b, wks: [] }).wks.push(wk);
      }
    }
    for (const { a, b, wks } of Object.values(pairWk)) {
      push(a, { level: 'warn', kind: 'weekend', key: 'w:' + b.id, other: b.id, date: wks[0],
        text: 'Gleiches Wochenende wie „' + b.name + '“ (' + wks.map((w) => fmt(w) + '–' + fmt(addDays(w, 1))).join(', ') + ')' },
        ign(a, 'w:' + b.id) || ign(b, 'w:' + a.id), wks.flatMap((w) => [w, addDays(w, 1)]));
    }
    // Material doppelt verplant
    for (const g of materialConflicts(list, settings)) {
      for (const u of g.users) {
        if (!u.ev) continue;
        const others = g.users.filter((x) => x !== u).map((x) => x.ev ? '„' + x.ev.name + '“' : 'Verleih an ' + (x.loan.to || '?'));
        push(u.ev, { level: 'danger', kind: 'material', key: 'm:' + g.m.id, date: g.dates[0],
          text: `Material: ${g.m.name} – ${g.need} verplant, ${g.m.qty} vorhanden (${daySpan(g.dates)}${others.length ? ', mit ' + others.join(', ') : ''})` },
          ign(u.ev, 'm:' + g.m.id), g.dates.filter((d) => d >= firstDay(u.ev) && d <= lastDay(u.ev)));
      }
    }
    for (const ev of active) for (const c of byEvent[ev.id] || []) flat.push({ ev, ...c });
    flat.sort((x, y) => (x.ev.start < y.ev.start ? -1 : x.ev.start > y.ev.start ? 1 : 0));
    return { byEvent, ignored, byDate, list: flat };
  }

  // ---------- Material ----------
  /** Zeitraum, in dem das Material eines Events unterwegs ist: ab Anreise/Aufbau, plus Puffer für Hin- und Rücktransport. */
  function materialWindow(ev, settings) {
    const buf = Math.max(0, Math.min(7, Number(settings && settings.materialBuffer) || 0));
    const first = addDays(firstDay(ev), ev.anreise ? -1 : 0);
    return { start: addDays(first, -buf), end: addDays(lastDay(ev), buf) };
  }
  /** Überbuchtes Material: pro Material die Tage, an denen mehr verplant (Events + Verleih) als vorhanden ist. */
  /** Optionale Bereiche (Einstellungen → Bereiche). Ohne Angabe: an (z. B. ältere Daten, Tests). */
  const featureOn = (settings, k) => !(settings && settings.features && settings.features[k] === false);
  function materialConflicts(events, settings) {
    if (!featureOn(settings, 'material')) return [];
    const mats = (settings && settings.materials) || [];
    if (!mats.length) return [];
    const out = [];
    for (const m of mats) {
      const users = [];
      for (const ev of events) {
        if (!isActive(ev)) continue;
        const use = (ev.material || []).find((x) => x.mid === m.id);
        if (use) users.push({ ev, qty: use.qty, ...materialWindow(ev, settings) });
      }
      for (const l of (settings.loans || [])) if (l.mid === m.id && !l.back) users.push({ loan: l, qty: l.qty, start: l.start, end: l.end || l.start });
      if (users.length < 1) continue;
      const perDay = {};
      for (const u of users) for (const d of rangeDays(u.start, u.end)) (perDay[d] = perDay[d] || []).push(u);
      const bad = Object.keys(perDay).sort().filter((d) => perDay[d].reduce((n, u) => n + u.qty, 0) > m.qty);
      if (!bad.length) continue;
      // zusammenhängende Konflikte nach beteiligten Nutzern gruppieren
      const groups = {};
      for (const d of bad) {
        const us = perDay[d], key = us.map((u) => (u.ev ? 'e' + u.ev.id : 'l' + u.loan.id)).sort().join(',');
        (groups[key] = groups[key] || { users: us, dates: [], need: 0 }).dates.push(d);
        groups[key].need = Math.max(groups[key].need, us.reduce((n, u) => n + u.qty, 0));
      }
      for (const g of Object.values(groups)) out.push({ m, ...g });
    }
    return out;
  }
  /** Ausgewähltes Material eines Events, nur was es in den Einstellungen (noch) gibt. */
  function eventMaterial(ev, settings) {
    if (!featureOn(settings, 'material')) return [];
    const mats = new Map(((settings && settings.materials) || []).map((m) => [m.id, m]));
    return (ev.material || []).filter((x) => mats.has(x.mid)).map((x) => ({ ...x, m: mats.get(x.mid) }));
  }
  /** Packen fällig: Zusage, Material noch nicht komplett eingepackt, Abfahrt in den nächsten 7 Tagen (oder schon unterwegs). */
  function packDue(ev, settings, today) {
    if (ev.status !== 'zusage') return false;
    const mat = eventMaterial(ev, settings);
    const w = materialWindow(ev, settings);
    return mat.some((x) => !x.packed) && w.start <= addDays(today, 7) && lastDay(ev) >= today;
  }
  /** Rückgabe offen: Event vorbei, aber nicht alles als zurück markiert. */
  function backDue(ev, settings, today) {
    return ev.status === 'zusage' && lastDay(ev) < today && eventMaterial(ev, settings).some((x) => !x.back);
  }
  /** Rechnung schreiben: Zusage vorbei, Rechnung noch offen, es gibt einen Betrag. */
  function invoiceDue(ev, settings, today) {
    return ev.status === 'zusage' && lastDay(ev) < today && (ev.invoice || 'offen') === 'offen' && money(ev, settings).total > 0;
  }
  const loansDue = (settings, today) => ((featureOn(settings, 'material') && settings && settings.loans) || []).filter((l) => !l.back && (l.end || l.start) < today);
  /** Weitere Einnahmen (ohne Event), z. B. Kurse oder Vorträge: Datum, Bezeichnung, Betrag, fest oder möglich. */
  const EXTRA_STATUS = { fest: 'Fest', moeglich: 'Möglich' };
  const EXTRA_ID = /^[a-z0-9]{1,20}$/;
  function cleanExtraIncome(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : []).filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && EXTRA_ID.test(x.id) && !seen.has(x.id) && seen.add(x.id) && isValidIso(x.date))
      .slice(0, 500).map((x) => {
        const a = Math.round((Number(x.amount) || 0) * 100) / 100;
        return { id: x.id, date: x.date, name: String(x.name == null ? '' : x.name).trim().slice(0, 200),
          amount: Math.max(0, Math.min(1e7, a)), status: EXTRA_STATUS[x.status] ? x.status : 'fest' };
      }).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }
  /** Weitere Einnahmen eines Jahres, nach Datum. */
  const extraIn = (settings, y) => ((settings && settings.extraIncome) || []).filter((x) => x.date.startsWith(String(y)));
  /** Kennzahlen einer Saison (nur Zusagen) für den Saisonvergleich. */
  function seasonStats(events, blockers, settings, y) {
    const evs = eventsInYear(events, y).filter((e) => e.status === 'zusage');
    const inY = (d) => d.startsWith(String(y));
    const days = new Set(), compDays = new Set(), wk = new Set(), byRole = {}, byLevel = {}, byDisc = {};
    let income = 0, travel = 0;
    for (const ev of evs) {
      for (const d of eventDays(ev)) if (inY(d.date)) { days.add(d.date); if (d.kind === 'event') compDays.add(d.date); const k = weekendKey(d.date); if (k) wk.add(k); }
      if (ev.anreise) travel++;
      if (ev.start.startsWith(String(y))) {
        income += money(ev, settings).total;
        const r = roleName(ev, settings) || 'ohne Rolle'; byRole[r] = (byRole[r] || 0) + 1;
        const rep = ev.report || {};
        const lv = rep.level || ''; if (lv) byLevel[lv] = (byLevel[lv] || 0) + 1;
        const ds = (rep.discipline || '').replace(/\s/g, ''); if (ds) byDisc[ds] = (byDisc[ds] || 0) + 1;
      }
    }
    let weekends = 0;
    for (let d = y + '-01-01'; d <= y + '-12-31'; d = addDays(d, 1)) if (dow(d) === 6) weekends++;
    const free = (blockers || []).filter((b) => b.free && inY(b.start)).length;
    // Weitere Einnahmen (nur feste) zählen zu den Einnahmen, aber nicht in den Schnitt pro Einsatztag.
    const extra = extraIn(settings, y).filter((x) => x.status === 'fest').reduce((s, x) => s + x.amount, 0);
    return { year: y, count: evs.filter((e) => e.start.startsWith(String(y))).length, days: days.size, compDays: compDays.size, travel,
      weekendsUsed: wk.size, weekends, weekendsFree: weekends - wk.size, protectedFree: free, income: income + extra, eventIncome: income, extra,
      perDay: days.size ? income / days.size : 0, byRole, byLevel, byDisc };
  }
  const daySpan = (dates) => dates.length === 1 ? fmtWd(dates[0]) : fmt(dates[0]) + '–' + fmt(dates[dates.length - 1]);

  function worstLevel(arr) {
    if (!arr || !arr.length) return null;
    return arr.some((c) => c.level === 'danger') ? 'danger' : 'warn';
  }

  function eventsInYear(events, y) {
    const a = y + '-01-01', b = y + '-12-31';
    return events.filter((e) => lastDay(e) >= a && firstDay(e) <= b);
  }

  const sortEvents = (arr) => arr.slice().sort((a, b) => (firstDay(a) < firstDay(b) ? -1 : firstDay(a) > firstDay(b) ? 1 : a.name.localeCompare(b.name)));


  // ---------- Checklisten (Delegate / Jurypräsident) ----------
  /* Frist = Anker + Tage. Anker 'wk' = erster Wettkampftag, 'ms' = Meldeschluss. Alle Fristen sind Spätestens-Termine.
     termin: true → ein Termin (z. B. Briefing). Solange kein Datum festgelegt ist, gilt er als „Termin offen“;
     Anker + Tage geben dann den Zeitraum an, ab dem er stattfinden soll. Erst mit festem Datum geht er in ICS und Google. */
  const T = (id, text, anchor, offset, extra) => Object.assign({ id, text, anchor, offset }, extra || {});
  const DEFAULT_CHECKLISTS = {
    delegate: [
      T('d01', 'Ausschreibung + Zeitplan erstellen', 'wk', -60),
      T('d02', 'Mit JP klären: Zeitplan und Ausschreibung', 'wk', -32),
      T('d03', 'Ausschreibung veröffentlicht', 'wk', -30),
      T('d04', 'Wettkampf in Vertical Life anlegen und Ausschreibung einstellen', 'wk', -30),
      T('d05', 'Start Anmeldung', 'wk', -30),
      T('d06', 'Material: Transport und Leihen', 'wk', -30),
      T('d07', 'Mit Veranstalter klären: Routenbau', 'wk', -30),
      T('d08', 'Teamleads bestellen', 'wk', -21),
      T('d09', 'Mit Veranstalter klären: Volunteers organisiert', 'wk', -14),
      T('d10', 'Mit JP klären: Officialboard', 'wk', -14),
      T('d11', 'Zugang Vertical Life für JP und Resultservice', 'wk', -14),
      T('d12', 'Mit Resultservice: Startlisten anlegen, Startnummern vergeben', 'wk', -10),
      T('d13', 'Mit Chefroutenbauer klären: Videodemos', 'wk', -7),
      T('d14', 'Anmeldeschluss', 'ms', 0),
      T('d15', 'Meldeliste prüfen', 'ms', 1),
      T('d16', 'Ausschreibung nach Meldeschluss updaten', 'ms', 1),
    ],
    jury: [
      T('j01', 'Ausschreibung + Zeitplan prüfen', 'wk', -35),
      T('j02', 'Ausschreibung in Vertical Life prüfen', 'wk', -28),
      T('j03', 'Briefing koordinieren', 'wk', -21),
      T('j04', 'WhatsApp-Gruppen für Officials erstellen', 'wk', -14),
      T('j05', 'Briefing Schiedsrichter', 'wk', -7, { termin: true, time: '19:00' }),
    ],
    dav: [], var: [], live: [], other: [],
  };
  const terminOpen = (it) => !!it.termin && !it.date;
  const CHECKLIST_NAMES = { delegate: 'Event Delegate', jury: 'Jurypräsident', dav: 'DAV-Schiedsrichter', var: 'VAR/Technik', live: 'Livestream', other: 'Sonstiges' };
  /** Gibt es zu dieser Rolle eine Vorlage? Eingebaute Rollen immer, eigene nur, solange es sie in den Einstellungen gibt. */
  function hasTemplate(settings, key) {
    if (CHECKLIST_NAMES[key]) return true;
    return CUSTOM_ROLE_RX.test(key || '') && !!findRole(settings, key);
  }
  /** Anzeigename einer Vorlage (= Name ihrer Rolle). */
  function checklistName(settings, key) {
    if (CHECKLIST_NAMES[key]) return CHECKLIST_NAMES[key];
    const r = CUSTOM_ROLE_RX.test(key || '') && findRole(settings, key);
    return r ? r.name : '';
  }

  // Vorbereitung je Disziplin: Vorbelegung, solange man die Disziplin-Vorlage nicht selbst geändert hat (alle am Vorabend)
  const VA = (id, text) => T(id, text, 'wk', -1);
  const PREP_DISC_DEFAULT = {
    'disc-B': [VA('pb1', 'Bouldercheck'), VA('pb2', 'Positionen Kameras prüfen')],
    'disc-L': [VA('pl1', 'Routentopos prüfen'), VA('pl2', 'Positionen Kameras prüfen')],
    'disc-S': [VA('ps1', 'Route checken'), VA('ps2', 'Autobelays prüfen'), VA('ps3', 'Zeitmessung und Fehlstart-Erkennung testen'), VA('ps4', 'Positionen Kameras prüfen')],
  };
  /** Vorbereitungs-Vorlage einer Disziplin (gespeichert oder Vorbelegung). */
  function prepTplOf(checklists, k) {
    if (checklists && Array.isArray(checklists[k])) return checklists[k];
    return PREP_DISC_DEFAULT[k] || [];
  }
  /** Punkte einer neuen Checkliste: Vorlage der Rolle, dazu die Disziplin-Punkte – nur wenn die Rolle selbst Punkte hat. */
  function checklistTemplate(settings, key, ev) {
    const cls = (settings && settings.checklists) || DEFAULT_CHECKLISTS;
    const own = (key && cls[key]) || [];
    if (!own.length) return [];
    const seen = new Set(own.map((t) => t.id));
    const extra = ['disc-all', ...planDiscs(ev || {}).map((d) => 'disc-' + d)].flatMap((k) => prepTplOf(cls, k))
      .filter((t) => t && t.text && !seen.has(t.id) && seen.add(t.id));
    return [...own, ...extra];
  }
  /** Checkliste eines Events: gespeicherte Liste oder (noch unberührt) frisch aus der Vorlage seiner Rolle. Sonst null. */
  function checklistOf(ev, settings) {
    if (ev.checklist && Array.isArray(ev.checklist.items)) return ev.checklist;
    if (ev.status === 'info' || !hasTemplate(settings, ev.role)) return null;
    const tpl = checklistTemplate(settings, ev.role, ev);
    if (!tpl.length) return null; // Rolle ohne Vorlagen-Punkte: keine automatische Liste
    return { template: ev.role, virtual: true, items: tpl.map((t) => Object.assign({}, t, { done: false, date: '' })) };
  }

  /** Fälligkeitsdatum: festes Datum, sonst Anker + Tage. null, wenn der Meldeschluss fehlt. */
  function dueDate(item, ev) {
    if (item.date && isValidIso(item.date)) return item.date;
    if (item.anchor === 'ms') return ev.meldeschluss && isValidIso(ev.meldeschluss) ? addDays(ev.meldeschluss, Number(item.offset) || 0) : null;
    return addDays(ev.start, Number(item.offset) || 0);
  }

  function offsetLabel(item) {
    const o = Number(item.offset) || 0, a = item.anchor === 'ms' ? 'Meldeschluss' : 'WK';
    if (item.anchor !== 'ms' && o === -1) return 'Vorabend';
    if (item.anchor !== 'ms' && o === 0) return 'Wettkampftag';
    return a + (o ? (o < 0 ? ' − ' : ' + ') + Math.abs(o) + (Math.abs(o) === 1 ? ' Tag' : ' Tage') : '');
  }

  /** Punkte einer Checkliste mit Frist, sortiert (ohne Frist ans Ende, sonst stabile Vorlagen-Reihenfolge). */
  function checklistRows(ev, settings) {
    const cl = checklistOf(ev, settings);
    if (!cl) return [];
    return cl.items.map((it, i) => ({ it, i, due: dueDate(it, ev) }))
      .sort((a, b) => (a.due === b.due ? a.i - b.i : !a.due ? 1 : !b.due ? -1 : a.due < b.due ? -1 : 1));
  }

  /** Zusammenfassung: erledigt / gesamt / überfällig (offen und Frist vor heute). */
  function checklistSummary(ev, settings, today) {
    const rows = checklistRows(ev, settings);
    today = today || todayIso();
    return {
      total: rows.length, done: rows.filter((r) => r.it.done).length,
      overdue: rows.filter((r) => !r.it.done && r.due && r.due < today).length,
    };
  }

  // ---------- Einsatzübersicht (geteilte Excel-Liste der Schiedsrichter) ----------
  const REPORT_LEVELS = ['Land', 'Regional', 'National', 'Continental', 'International', 'Promotional Event'];
  const REPORT_DISCIPLINES = ['B', 'L', 'S', 'Para'];
  const REPORT_ROLES = { dav: 'Schiedsrichter', jury: 'Jurypräsident', delegate: 'Event Delegate', var: 'VAR/ Wettkampftechnik', live: 'Livestream' };

  /** Vorschlag für die Ebene anhand des Namens. */
  function guessLevel(name) {
    const n = ' ' + (name || '') + ' ';
    if (/IFSC|World ?Cup|Weltcup|\bWM\b|Open\b/i.test(n)) return 'International';
    if (/EYC|EYCH|Europ|\bEM\b/i.test(n)) return 'Continental';
    if (/\bDM\b|Deutsche Meisterschaft|\bDJC\b|\bDJM\b|Deutschland ?Cup/i.test(n)) return 'National';
    if (/\bSDM\b|Süddeutsche|Norddeutsche|Nordd\./i.test(n)) return 'Regional';
    if (/\bLM\b|Landesmeister|\bBM\b|Bayerische|Bezirks/i.test(n)) return 'Land';
    return '';
  }
  function guessDiscipline(name) {
    const n = name || '';
    if (/para/i.test(n)) return 'Para';
    const m = n.match(/\((B|L|S)\)/); if (m) return m[1];
    if (/boulder/i.test(n)) return 'B';
    if (/lead/i.test(n)) return 'L';
    if (/speed/i.test(n)) return 'S';
    return '';
  }
  /** Datum wie in der Liste: 12.06.2026 · 27./28.02.2026 · 20.-22.03.2026 · 30.10./01.11.2026 */
  function reportDate(a, b) {
    const da = toDate(a), y = da.getUTCFullYear();
    if (!b || b <= a) return fmtY(a);
    const db = toDate(b);
    if (da.getUTCMonth() === db.getUTCMonth() && y === db.getUTCFullYear()) {
      return pad(da.getUTCDate()) + (diffDays(a, b) === 1 ? './' : '.-') + fmtY(b);
    }
    return fmt(a) + '/' + fmtY(b);
  }
  /** Eine Zeile für die Einsatzübersicht (Spalten A–H), mit Vorschlägen, wo nichts eingetragen ist. */
  function reportRow(ev, settings) {
    const r = ev.report || {};
    const city = String(ev.location || '').split(',')[0].trim();
    const role = ev.role === 'other' ? (ev.roleOther || '') : REPORT_ROLES[ev.role] || roleName(ev, settings);
    return {
      date: reportDate(ev.start, lastDay(ev)),
      name: ev.name,
      level: r.level || guessLevel(ev.name),
      place: r.place || (city ? 'GER/ ' + city : ''),
      discipline: r.discipline || guessDiscipline(ev.name),
      role: r.role || role,
      comment: r.comment || '',
      days: r.days != null && r.days !== '' ? Number(r.days) : diffDays(ev.start, lastDay(ev)) + 1,
    };
  }
  const reportTsv = (row) => [row.date, row.name, row.level, row.place, row.discipline, row.role, row.comment, row.days]
    .map((v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t');
  /** Vorbei, zugesagt und noch nicht in der Einsatzübersicht erledigt. */
  const reportDue = (ev, today) => ev.status === 'zusage' && lastDay(ev) < (today || todayIso()) && !(ev.report && ev.report.done);


  // ---------- Officialmail ----------
  const MAIL_SECTIONS = [
    ['intro', 'Anrede & Einleitung'], ['athletes', 'Athletenliste'], ['team', 'Officialteam'], ['helper', 'Helferkoordination'],
    ['hotel', 'Hotel'], ['rooms', 'Zimmerübersicht'], ['route', 'Anfahrt Hotel → Halle'], ['venue', 'Halle (Venue)'],
    ['startlists', 'Meldelisten'], ['food', 'Verpflegung'], ['closing', 'Gruß'],
  ];
  const TEAM_POSITIONS = ['Technical Delegate', 'Event Delegate', 'Jurypräsident', 'Jurypräsidentin', 'DAV-Schiedsrichter', 'IFSC-Schiedsrichter',
    'Chefroutenbauer', 'Routenbauer', 'Ergebnisdienst', 'VAR/Technik', 'Fotograf', 'Moderation', 'Livestream', 'Helfer'];
  const MAIL_DEFAULTS = {
    subject: '{jahr} {event} - {ort} - Officialmail',
    rules: 'alle | Regelwerk 25.1 | https://www.alpenverein.de/files/2025-nationales-regelwerk-klettern-25.1.pdf\n'
      + 'alle | vorgezogenen Regeländerungen V2 | https://www.alpenverein.de/files/2026-vorgezogene-regelanderungen-boulder-v2.pdf',
    startlists: 'Startlisten werden im Verlauf der Woche auf dav.results.info veröffentlicht.',
    food: 'Wie gewohnt wird es seitens des Ausrichters {tage} ein Verpflegungsangebot für die Officials geben. Näheres dazu vor Ort.',
    closing: 'Bei Rückfragen gerne und jederzeit.\n\nMit sportlichen Grüßen',
  };
  const ROOM_TYPES = { EZ: 'EZ', DZ: 'DZ' };
  const htmlEsc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Regelwerk-Zeilen „Disziplin | Bezeichnung | URL“, passend zur Disziplin des Events. */
  function mailRules(tpl, disc) {
    const ds = String(disc || '').toUpperCase().split(/[^A-Z]+/).filter(Boolean);
    return String(tpl || '').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x.length >= 3 && /^https:\/\//.test(x[2]))
      .filter(([d]) => /^(alle|all|\*)$/i.test(d) || d.toUpperCase().split(/[^A-Z]+/).some((x) => ds.includes(x)))
      .map(([, label, url]) => ({ t: label, u: url }));
  }
  function mailSections(ev) {
    const saved = (ev.mail && Array.isArray(ev.mail.sections)) ? ev.mail.sections : [];
    const out = saved.filter((x) => MAIL_SECTIONS.some(([k]) => k === x.k)).map((x) => ({ k: x.k, on: x.on !== false }));
    for (const [k] of MAIL_SECTIONS) if (!out.some((x) => x.k === k)) out.push({ k, on: true });
    return out;
  }
  const nights = (m) => (isValidIso(m.from) && isValidIso(m.to) ? diffDays(m.from, m.to) : 0);
  /** Eigenes Zimmer aus dem Hotel-Block des Events (nur wenn ein Hotel nötig ist und EZ/DZ gewählt). */
  function myRoom(ev) {
    const h = (ev && ev.hotel) || {};
    if (!h.status || h.status === 'none' || (h.room !== 'EZ' && h.room !== 'DZ')) return null;
    return { room: h.room, from: isValidIso(h.from) ? h.from : '', to: isValidIso(h.to) ? h.to : '' };
  }
  const posRank = (p) => { const i = TEAM_POSITIONS.findIndex((x) => x.toLowerCase() === String(p || '').toLowerCase()); return i < 0 ? 99 : i; };
  const teamSorted = (team) => (team || []).map((m, i) => ({ m, i })).sort((a, b) => posRank(a.m.pos) - posRank(b.m.pos) || a.i - b.i).map((x) => x.m);
  function mailDefaults(ev) {
    const art = /cup|djc|lehrgang|wettkampf|open|circus|finale/i.test(ev.name) ? 'des' : 'der';
    return { greeting: `Liebes Officialteam ${art} ${ev.name},` };
  }
  function mailPlace(ev) {
    const v = ev.venue || {};
    const city = (v.address || '').match(/\d{5}\s+([^,]+)/);
    return ev.location || (city ? city[1].trim() : '') || v.name || '';
  }
  const fillTpl = (t, map) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => (k in map ? map[k] : m));

  /**
   * Officialmail (type 'official') oder Zimmerliste fürs Hotel (type 'hotel') aus den Event-Daten.
   * Liefert Betreff, HTML (für Outlook mit Tabellen), Klartext, Empfänger und Prüf-Hinweise.
   */
  function officialMail(ev, settings, type, others) {
    const tpl = Object.assign({}, MAIL_DEFAULTS, (settings && settings.mailTpl) || {});
    const mail = Object.assign({}, ev.mail || {});
    const team = teamSorted(ev.team || []);
    const first = ev.start, last = lastDay(ev), year = ev.start.slice(0, 4); // Wettkampftage, ohne Aufbau
    const range = first === last ? fmtY(first) : fmt(first) + '–' + fmtY(last);
    const compDays = diffDays(ev.start, last) + 1;
    const v = ev.venue || {}, h = ev.hotel || {};
    const disc = (ev.report && ev.report.discipline) || guessDiscipline(ev.name);
    const warnings = [];
    const W = (text, level) => warnings.push({ level: level || 'warn', text });
    const blocks = [];
    const B = (title, parts, table) => blocks.push({ title, parts: parts || [], table });
    const me = myRoom(ev), myName = String((settings && settings.myName) || '').trim();
    let withMe = team;
    if (me) {
      const idx = myName ? team.findIndex((m) => String(m.name || '').trim().toLowerCase() === myName.toLowerCase()) : -1;
      if (idx >= 0) withMe = team.map((m, i) => (i === idx ? { ...m, ...me } : m));
      else withMe = teamSorted([...team, { pos: roleName(ev, settings), name: myName || 'Ich', ...me }]);
      if (!myName) W('Dein Name für die Zimmerübersicht fehlt (Einstellungen → Deine Angaben)');
    }
    const rooms = withMe.filter((m) => ROOM_TYPES[m.room]);
    const mapsDir = (a, b) => 'https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(a) + '&destination=' + encodeURIComponent(b) + '&travelmode=walking';

    for (const m of rooms) {
      if (!nights(m) || nights(m) < 1) W(`${m.name || 'Person ohne Namen'}: Zimmer ohne gültige An- und Abreise`, 'danger');
      else {
        if (m.from > first) W(`${m.name}: Anreise erst ${fmt(m.from)}, Wettkampf beginnt ${fmt(first)}`);
        if (m.to < last) W(`${m.name}: Abreise schon ${fmt(m.to)}, Wettkampf endet ${fmt(last)}`);
      }
    }
    if (rooms.length && !h.name) W('Zimmer eingetragen, aber kein Hotel im Event', 'danger');

    if (type === 'hotel') {
      const subject = `Zimmerreservierung ${ev.name} (${range})`;
      B('', ['Sehr geehrte Damen und Herren,']);
      B('', [`für ${ev.name} (${range}) bitten wir um die Reservierung folgender Zimmer:`],
        { head: ['Name', 'Zimmer', 'Anreise', 'Abreise', 'Nächte'], rows: rooms.map((m) => [m.name, m.room, isValidIso(m.from) ? fmtY(m.from) : '', isValidIso(m.to) ? fmtY(m.to) : '', String(nights(m))]) });
      const nightsAll = {};
      for (const m of rooms) for (let d = m.from; nights(m) > 0 && d < m.to; d = addDays(d, 1)) { nightsAll[d] = nightsAll[d] || { EZ: 0, DZ: 0 }; nightsAll[d][m.room]++; }
      const keys = Object.keys(nightsAll).sort();
      if (keys.length) B('Zimmer pro Nacht:', [], { head: ['Nacht', 'EZ', 'DZ'], rows: keys.map((d) => [`${fmtWd(d)} → ${fmt(addDays(d, 1))}`, String(nightsAll[d].EZ), String(nightsAll[d].DZ)]) });
      B('', ['Bitte senden Sie uns eine kurze Bestätigung. Vielen Dank!']);
      const cl = String(tpl.closing || '').replace(/^Bei Rückfragen[^\n]*\n*/i, '').trim();
      if (cl) B('', [cl]);
      if (!rooms.length) W('Noch keine Zimmer eingetragen', 'danger');
      return render(subject, blocks, warnings, []);
    }

    const on = mailSections(ev).filter((x) => x.on).map((x) => x.k);
    const subject = (mail.subject || fillTpl(tpl.subject, { jahr: ev.name.includes(year) ? '' : year, event: ev.name, ort: mailPlace(ev), datum: range })).replace(/\s{2,}/g, ' ').replace(/^[\s-]+/, '').trim();
    for (const k of on) {
      if (k === 'intro') {
        const greet = mail.greeting || mailDefaults(ev).greeting;
        B('', [greet]);
        const intro = String(mail.intro || '').trim();
        for (const par of intro.split(/\n\s*\n/).filter(Boolean)) B('', [par]);
        const auto = [];
        if (v.name && !intro.includes(v.name)) auto.push('Hierfür werden wir im ', { t: v.name, u: mail.venueUrl || v.mapsUrl || venueMaps(ev) }, ' zu Gast sein. ');
        const rules = mailRules(tpl.rules, disc);
        if (rules.length && !/regelwerk/i.test(intro)) {
          auto.push('Bezüglich der Regeln gilt das ', rules[0]);
          rules.slice(1).forEach((r, i) => auto.push(i ? ' und der ' : ' inkl. der ', r));
          auto.push('.');
        }
        if (auto.length) B('', auto);
        if (!intro) W('Einleitung ist noch leer');
        const years = (intro.match(/\b20\d\d\b/g) || []).filter((y) => y !== year);
        if (years.length) W(`Einleitung nennt ${[...new Set(years)].join(', ')} – das Event ist ${year}`, 'danger');
        for (const o of others || []) if (o.id !== ev.id && o.name.length >= 6 && (intro + greet).includes(o.name) && !ev.name.includes(o.name)) W(`Text erwähnt ein anderes Event: „${o.name}“`, 'danger');
        if (!greet.includes(ev.name)) W('Anrede nennt den Eventnamen nicht');
      }
      if (k === 'athletes') {
        if (mail.resultsLink) B('', ['Die vollständige Liste der Athlet*innen gibt es wie gewohnt nach Meldeschluss ', { t: 'hier', u: mail.resultsLink }, '.']);
        else W('Link zur Athletenliste fehlt (dav.results.info)');
      }
      if (k === 'team') {
        if (!team.length) { W('Noch kein Officialteam eingetragen'); continue; }
        B('Das Officialteam setzt sich aus folgenden Personen zusammen:', [],
          { caption: `${ev.name} · Datum: ${range}`, head: ['Position', 'Name'], rows: team.map((m) => [m.pos, m.name]) });
        team.forEach((m) => { if (!m.name) W(`Position „${m.pos || '?'}“ ohne Namen`); if (!m.pos) W(`${m.name}: Position fehlt`); });
        const names = team.map((m) => m.name).filter(Boolean);
        const dup = names.filter((n, i) => names.indexOf(n) !== i);
        if (dup.length) W(`Doppelt im Team: ${[...new Set(dup)].join(', ')}`);
      }
      if (k === 'helper') {
        if (mail.helper) B('Helferkoordination/Organisation vor Ort:', [mail.helper]); else W('Helferkoordination ist leer');
      }
      if (k === 'hotel') {
        if (!h.name) { W('Kein Hotel im Event eingetragen'); continue; }
        const who = rooms.length && rooms.length >= withMe.length ? 'für euch alle Zimmer reserviert sind' : 'die Zimmer laut Übersicht reserviert sind';
        const parts = [`Unterkunft ist das ${h.name}, wo ${who}.`, '\n\n', h.name];
        if (h.address) parts.push('\n', h.address.replace(/,\s*(\d{5})/, '\n$1'));
        if (mail.hotelTransit) parts.push('\n\n', 'ÖPNV-Haltestelle: ' + mail.hotelTransit);
        B('Gasthof/Hotel:', parts);
      }
      if (k === 'rooms') {
        if (!rooms.length) { W('Keine Zimmer eingetragen'); continue; }
        B('Zimmerübersicht:', [], { head: ['Zimmer', 'Name', 'Zeitraum', 'Nächte'], rows: rooms.map((m) => [m.room, m.name, nights(m) ? `${fmt(m.from)}–${fmt(m.to)}` : '', nights(m) ? `${nights(m)} ${nights(m) === 1 ? 'Nacht' : 'Nächte'}` : '']) });
      }
      if (k === 'route') {
        const url = mail.routeUrl || (h.address && (v.address || v.name) ? mapsDir([h.name, h.address].filter(Boolean).join(', '), [v.name, v.address].filter(Boolean).join(', ')) : '');
        if (!mail.routeNote && !url) { W('Anfahrt Hotel → Halle fehlt'); continue; }
        const parts = [];
        if (mail.routeNote) parts.push(mail.routeNote, '\n');
        if (url) parts.push({ t: `Route Hotel – ${v.name || 'Halle'}`, u: url });
        B('Anfahrt Hotel → Venue:', parts);
      }
      if (k === 'venue') {
        if (!v.name && !v.address) { W('Halle fehlt im Event'); continue; }
        const parts = [v.name || ''];
        if (v.address) parts.push('\n', v.address.replace(/,\s*(\d{5})/, '\n$1'));
        if (mail.venueTransit) parts.push('\n\n', 'ÖPNV-Haltestelle: ' + mail.venueTransit);
        B('Venue:', parts);
      }
      if (k === 'startlists' && tpl.startlists) B('Meldelisten:', [tpl.startlists]);
      if (k === 'food' && tpl.food) B('Verpflegung:', [fillTpl(tpl.food, { tage: compDays === 1 ? 'am Wettkampftag' : compDays === 2 ? 'an beiden Wettkampftagen' : 'an allen Wettkampftagen' })]);
      if (k === 'closing' && tpl.closing) B('', [tpl.closing]);
    }
    const recipients = [...new Set(team.map((m) => m.email).filter(Boolean))];
    const noMail = team.filter((m) => m.name && !m.email).length;
    if (noMail && team.length) W(`${noMail} Person(en) ohne E-Mail – fehlen bei „Empfänger kopieren“`, 'info');
    return render(subject, blocks, warnings, recipients);
  }

  function render(subject, blocks, warnings, recipients) {
    const inl = (parts) => parts.map((x) => (typeof x === 'string' ? htmlEsc(x).replace(/\n/g, '<br>') : `<a href="${htmlEsc(x.u)}">${htmlEsc(x.t)}</a>`)).join('');
    const txt = (parts) => parts.map((x) => (typeof x === 'string' ? x : `${x.t} <${x.u}>`)).join('');
    const td = 'border:1px solid #9ca3af;padding:4px 10px;text-align:left;vertical-align:top';
    const font = 'font-family:Calibri,Arial,sans-serif;font-size:11pt';
    let html = `<div style="${font}">`, text = '';
    for (const b of blocks) {
      if (b.title) { html += `<p style="margin:14px 0 4px"><b>${htmlEsc(b.title)}</b></p>`; text += `\n${b.title}\n`; }
      if (b.parts.length) { html += `<p style="margin:0 0 10px">${inl(b.parts)}</p>`; text += txt(b.parts) + '\n\n'; }
      if (b.table) {
        const t = b.table;
        html += `<table style="border-collapse:collapse;margin:0 0 12px;${font}">`;
        if (t.caption) html += `<tr><th colspan="${t.head.length}" style="${td};background:#e5e7eb">${htmlEsc(t.caption)}</th></tr>`;
        html += `<tr>${t.head.map((x) => `<th style="${td};background:#f3f4f6">${htmlEsc(x)}</th>`).join('')}</tr>`;
        html += t.rows.map((r) => `<tr>${r.map((x) => `<td style="${td}">${htmlEsc(x)}</td>`).join('')}</tr>`).join('') + '</table>';
        if (t.caption) text += t.caption + '\n';
        text += t.head.join(' | ') + '\n' + t.rows.map((r) => r.join(' | ')).join('\n') + '\n\n';
      }
    }
    html += '</div>';
    return { subject, html, text: text.replace(/\n{3,}/g, '\n\n').trim() + '\n', warnings, recipients };
  }


  // ---------- Eigene Nachrichten-Vorlagen (WhatsApp oder Mail) ----------
  const MSG_DEFAULTS = [
    { id: 'briefing', name: 'Team-Briefing', channel: 'whatsapp', subject: '',
      body: 'Hallo zusammen,\nhier die wichtigsten Infos zu *{event}* ({datum}):\n\n*Wer macht was*\n{aufgaben}\n\n*Ablauf*\n{ablauf}\n\n*Treffpunkt:* {treffpunkt}\n*Halle:* {halle}, {halle_adresse}\n*Hotel:* {hotel}\n\nBitte gebt kurz Bescheid, falls etwas nicht passt. Schon jetzt danke für euren Einsatz!' },
    { id: 'intro', name: 'Vorstellungsrunde', channel: 'whatsapp', subject: '',
      body: 'Kurze Vorstellungsrunde für *{event}* ({datum}):\n\n{team}' },
    { id: 'update', name: 'Ablauf-Update', channel: 'whatsapp', subject: '',
      body: '*Update zum Ablauf {event}:*\n\n{ablauf}\n\nBitte rechnet die Zeiten so ein. Bei Problemen meldet euch gern.' },
  ];
  const MSG_VARS = [
    ['event', 'Eventname'], ['datum', 'Wettkampftage'], ['ort', 'Ort'], ['halle', 'Halle'], ['halle_adresse', 'Adresse der Halle'],
    ['hotel', 'Hotel'], ['hotel_adresse', 'Adresse des Hotels'], ['treffpunkt', 'Treffpunkt'], ['ablauf', 'Zeitplan nach Tagen'],
    ['aufgaben', 'Wer macht was'], ['team', 'Position und Name'], ['zimmer', 'Zimmer mit Nächten'], ['route', 'Route Hotel → Halle'],
    ['athleten', 'Link Athletenliste'], ['jahr', 'Jahr'],
  ];
  /* ---------- Ablauf als Tages-Checkliste ----------
     Punkt: { id, d, t, text, off?, todo?, who? }. off = Minuten relativ zum Wettkampfbeginn des Tages (ev.dayStart[d]);
     t ist dann vom Server berechnet (leer, solange kein Beginn eingetragen ist). who = 'p:<Team-ID>' oder 'pos:<Position>'.
     Erledigt steht getrennt in ev.planDone[id] = { at, by } – so überschreibt Bearbeiten nie ein Häkchen. */
  function addMinutes(t, off) {
    if (!TIME_RE.test(t || '')) return '';
    let v = Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) + (Number(off) || 0);
    v = Math.max(0, Math.min(23 * 60 + 59, v));
    return pad(Math.floor(v / 60)) + ':' + pad(v % 60);
  }
  function offText(off) {
    const n = Math.abs(Number(off) || 0), h = Math.floor(n / 60), m = n % 60;
    const dur = h ? (m ? `${h}:${pad(m)} h` : `${h} h`) : `${m} min`;
    return !n ? 'zum Beginn' : `${dur} ${off < 0 ? 'vor' : 'nach'} Beginn`;
  }
  // Bei gleicher Uhrzeit: „vor der Runde“ zuerst, dann die Runde, dann „nach der Runde“
  const planRank = (x) => (x.before ? -1 : x.after ? 1 : 0);
  function planSort(a, b) { return (a.d + (a.t || '00:00')).localeCompare(b.d + (b.t || '00:00')) || planRank(a) - planRank(b); }
  /** Sortiert einen Ablauf und hängt Punkte „vor/nach der Runde“ direkt an ihre Runde – auch wenn zur selben Uhrzeit noch anderes steht. */
  function planOrder(list) {
    const sorted = list.slice().sort(planSort), ids = new Set(sorted.map((x) => x.id));
    const ref = (x) => (x.before && ids.has(x.before) ? x.before : x.after && ids.has(x.after) ? x.after : '');
    const out = [];
    for (const x of sorted) {
      if (ref(x)) continue;
      out.push(...sorted.filter((y) => y.before === x.id && ref(y)), x, ...sorted.filter((y) => y.after === x.id && ref(y)));
    }
    return out;
  }
  const hmOf = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  /** Ende eines Punkts mit Dauer (z. B. Runde 10:00 + 180 → '13:00'), sonst ''. */
  function planEnd(x) { return x && x.dur && TIME_RE.test(x.t || '') && !x.after && !x.before ? addMinutes(x.t, x.dur) : ''; }
  /** Verzug eines Punkts in Minuten: aktuelle Uhrzeit minus ursprünglich geplante (t0, gesetzt von „Ab hier verschieben“). */
  function planDelay(x) { return x && TIME_RE.test(x.t0 || '') && TIME_RE.test(x.t || '') ? hmOf(x.t) - hmOf(x.t0) : 0; }
  function delayText(m) {
    m = Math.round(Number(m) || 0);
    if (!m) return 'im Plan';
    const a = Math.abs(m), s = a >= 60 ? Math.floor(a / 60) + ' h' + (a % 60 ? ' ' + (a % 60) + ' Min' : '') : a + ' Min';
    return s + (m > 0 ? ' hinter Plan' : ' vor Plan');
  }
  /** „Ab hier verschieben“: der Punkt fromId und alle späteren Punkte mit Uhrzeit an Tag d um min Minuten (±) – bis zum nächsten festen Punkt.
   *  Feste Punkte (fix) und alles danach bleiben stehen; tippt man einen festen Punkt selbst an, rückt er mit.
   *  Relative Punkte („± Beginn“) ändern ihren Abstand, Davor-/Danach-Punkte bleiben an ihrer Runde, Dauer bleibt (Ende rückt mit).
   *  Die ursprüngliche Uhrzeit bleibt als t0 (für „hinter Plan“); zurück auf t0 löscht sie.
   *  Ergebnis { plan, n, stop, clash }: stop = fester Punkt, an dem es endet; clash = verschobene Punkte, die danach beginnen oder enden.
   *  null, wenn der Punkt keine eigene Uhrzeit hat oder eine Zeit (auch ein Ende) über Mitternacht rutschen würde. */
  function planShift(plan, d, fromId, min) {
    min = Math.round(Number(min));
    if (!Number.isFinite(min) || !min || Math.abs(min) > 720) return null;
    const day = planOrder((plan || []).filter((x) => x.d === d && x.text));
    const i = day.findIndex((x) => x.id === fromId);
    if (i < 0 || !TIME_RE.test(day[i].t || '') || day[i].after || day[i].before) return null;
    const ids = new Set();
    let stop = null;
    for (const x of day.slice(i)) {
      if (!TIME_RE.test(x.t || '') || x.after || x.before) continue;
      if (x.fix && x.id !== fromId) { stop = x; break; }
      ids.add(x.id);
    }
    for (const x of day) {
      if (!ids.has(x.id)) continue;
      const v = hmOf(x.t) + min;
      if (v < 0 || v > 23 * 60 + 59 || v + (x.dur || 0) > 23 * 60 + 59 || (x.off != null && Math.abs(x.off + min) > 720)) return null;
    }
    const out = plan.map((x) => {
      if (!ids.has(x.id)) return x;
      const y = { ...x, t: addMinutes(x.t, min) };
      if (x.off != null) y.off = x.off + min;
      const t0 = TIME_RE.test(x.t0 || '') ? x.t0 : x.t;
      if (t0 === y.t) delete y.t0; else y.t0 = t0;
      return y;
    });
    const byId = new Map(out.map((x) => [x.id, x]));
    for (const y of out) { const r = y.after || y.before; if (r && ids.has(r)) y.t = byId.get(r).t; }
    const clash = !stop ? [] : out.filter((y) => ids.has(y.id) && (y.t > stop.t || (planEnd(y) || y.t) > stop.t))
      .map((y) => ({ id: y.id, text: y.text, t: y.t, end: planEnd(y) }));
    return { plan: out, n: ids.size, stop: stop ? { id: stop.id, t: stop.t, text: stop.text } : null, clash };
  }
  /** „Plan neu festlegen“: ursprüngliche Uhrzeiten eines Tages vergessen (aktuelle Zeiten gelten als Plan). */
  function planRebase(plan, d) { return (plan || []).map((x) => { if (x.d !== d || !x.t0) return x; const y = { ...x }; delete y.t0; return y; }); }
  /** Ausschreibung: „Qualifikation (bis 14:35)“ → Text ohne Zusatz und Dauer in Minuten (wenn das Ende nach dem Beginn liegt). */
  function schedSplit(t, text) {
    const m = String(text || '').match(/^(.*\S)\s*\(bis ([01]\d|2[0-3]):([0-5]\d)\)$/);
    if (!m || !TIME_RE.test(t || '')) return { text, dur: 0 };
    const dur = Number(m[2]) * 60 + Number(m[3]) - hmOf(t);
    return dur > 0 && dur <= 720 ? { text: m[1], dur } : { text, dur: 0 };
  }
  /** Uhrzeit eines Punkts zum Anzeigen: Punkte vor/nach der Runde stehen als „davor“/„danach“ direkt an ihr. */
  function planTime(x) { return x.before ? 'davor' : x.after ? 'danach' : x.t ? x.t + (planEnd(x) ? '–' + planEnd(x) : '') : '–'; }
  /** Wettkampfrunde im Ablauf (Programmpunkt, Text beginnt mit der Runde) – z. B. „Qualifikation Damen“, „Finale U17“, nicht „Isoschluss Finale“. */
  const ROUND_RE = /^(beginn |start )?(qualifikation|qualification|quali|halbfinale|semifinale|semi-final|semifinal|finalrunde|finale|final)\b/i;
  const FINAL_RE = /^(beginn |start )?(finalrunde|finale|final)\b/i;
  const isRound = (x) => !!x && !x.todo && !x.after && !x.before && ROUND_RE.test(String(x.text || '').trim());
  /** Disziplinen eines Events (B, L, S, Para): aus dem Feld Disziplin, sonst aus dem Namen. */
  function planDiscs(ev) {
    const raw = ((ev && ev.report && ev.report.discipline) || guessDiscipline(ev && ev.name) || '');
    return [...new Set(raw.split(/[\s,/;+&]+/).map((x) => (/^para$/i.test(x) ? 'Para' : x.toUpperCase())).filter((x) => ['B', 'L', 'S', 'Para'].includes(x)))];
  }
  const DAY_DISC = [['disc-all', 'Alle Disziplinen'], ['disc-B', 'Bouldern'], ['disc-L', 'Lead'], ['disc-S', 'Speed'], ['disc-Para', 'Para']];
  // Vorbelegung, solange man die Disziplin-Vorlage nicht selbst geändert hat
  const roundTodo = (id, text, mode) => ({ id, text, todo: true, mode, t: '', off: 0, pos: '' });
  const DAY_DISC_DEFAULT = {
    'disc-all': [roundTodo('uhr1', 'Uhr prüfen', 'before'), roundTodo('erg1', 'Ergebnislisten veröffentlichen', 'round'), roundTodo('ein1', 'Einspruchsfrist beachten', 'round'),
      roundTodo('stn1', 'Startliste nächste Runde erstellen', 'round'), roundTodo('fin1', 'Ergebnisse finalisieren', 'final')],
    'disc-B': [roundTodo('stv1', 'Startlisten und Tablets verteilen', 'before'), roundTodo('ste1', 'Startlisten und Tablets einsammeln', 'round')],
    'disc-L': [roundTodo('top1', 'Topos veröffentlichen (Quali vor dem Start, Halbfinale/Finale erst nach der Besichtigung)', 'before'),
      roundTodo('stv1', 'Startlisten und Tablets verteilen', 'before'), roundTodo('ste1', 'Startlisten und Tablets einsammeln', 'round')],
  };
  /** Vorlagen-Schlüssel, die für ein Event gelten: Rolle, alle Disziplinen, die eigenen Disziplinen. */
  /** Vorlage zu einem Schlüssel; „Alle Disziplinen“ ohne eigenen Eintrag = Vorbelegung. */
  function dayTplOf(dayTpls, k) { return dayTpls && Object.prototype.hasOwnProperty.call(dayTpls, k) ? dayTpls[k] || [] : DAY_DISC_DEFAULT[k] || []; }
  function dayTplKeys(ev) { return [ev.role, 'disc-all', ...planDiscs(ev).map((d) => 'disc-' + d)]; }
  /**
   * Punkte „vor jeder Runde“ (mode 'before') vor und „nach jeder Runde“ (mode 'round') hinter jede Runde setzen, die sie noch nicht hat.
   * Nur Runden aus roundIds (oder alle); neue Punkte bekommen before/after = Runde, Uhrzeit wie die Runde. Gibt { plan, n } zurück.
   */
  function addRoundFollowers(plan, ev, dayTpls, newId, roundIds) {
    const all = dayTplKeys(ev).flatMap((k) => dayTplOf(dayTpls, k)).filter((x) => x.text);
    const pre = all.filter((x) => x.mode === 'before'), post = all.filter((x) => x.mode === 'round' || x.mode === 'final');
    const out = [];
    let n = 0;
    const has = (rel, id, text) => plan.some((y) => y[rel] === id && y.text === text) || out.some((y) => y[rel] === id && y.text === text);
    // „nächste Runde“ gibt es nach einem Finale nicht
    // „nach jedem Finale“ nur hinter Finals
    const fits = (x, it) => { const fin = FINAL_RE.test(String(x.text || '').trim()); return it.mode === 'final' ? fin : !(fin && /nächste runde/i.test(it.text)); };
    const make = (x, it, rel) => { n++; return { id: newId(), d: x.d, t: x.t || '', text: it.text, todo: !!it.todo, who: /^ich$/i.test(it.pos || '') ? 'me' : it.pos ? 'pos:' + it.pos : '', [rel]: x.id }; };
    // Kommen Danach-Punkte dazu, steht der Danach-Block der Runde in Vorlagen-Reihenfolge; eigene Punkte bleiben dahinter
    let wait = null;
    const rank = (x) => { const i = post.findIndex((it) => it.text === x.text); return i < 0 ? post.length : i; };
    const flush = () => {
      if (wait) out.push(...(wait.items.length ? [...wait.old, ...wait.items].map((x, i) => [x, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((p) => p[0]) : wait.old));
      wait = null;
    };
    for (const x of plan) {
      if (wait && x.after === wait.id) { wait.old.push(x); continue; }
      if (wait) flush();
      const go = (pre.length || post.length) && isRound(x) && (!roundIds || roundIds.includes(x.id));
      if (go) for (const it of pre) if (!has('before', x.id, it.text)) out.push(make(x, it, 'before'));
      out.push(x);
      if (go) wait = { id: x.id, old: [], items: post.filter((it) => fits(x, it) && !has('after', x.id, it.text)).map((it) => make(x, it, 'after')) };
    }
    flush();
    return { plan: out, n };
  }
  function planDayItems(ev, d) { return planOrder((ev.plan || []).filter((x) => x.d === d && x.text)); }
  /** „Ich“ im Ablauf, wie andere es sehen: Name und Rolle im Event (z. B. „Jannik Weiser (Jurypräsident)“). */
  function meLabel(ev, settings) {
    const name = ((settings && settings.myName) || '').trim(), role = settings ? roleName(ev, settings) : '';
    return name ? name + (role ? ` (${role})` : '') : role || 'Ich';
  }
  function planWho(ev, who, me) {
    if (typeof who !== 'string' || !who) return '';
    if (who === 'me') return me || 'Ich';
    if (who.startsWith('p:')) { const m = (ev.team || []).find((x) => x.id === who.slice(2)); return m ? m.name || m.pos || '' : ''; }
    return who.startsWith('pos:') ? who.slice(4) : '';
  }
  /** Gehört der Punkt zu dieser Team-Person (direkt oder über ihre Position)? */
  function planFor(item, member) {
    if (!item.who || !member) return false;
    if (item.who === 'p:' + member.id) return true;
    return item.who.startsWith('pos:') && !!member.pos && item.who.slice(4).toLowerCase() === member.pos.toLowerCase();
  }
  function planDone(ev, id) { return !!(ev.planDone && ev.planDone[id]); }
  /** Ein Tag des Ablaufs als Text für WhatsApp/Mail: alle Punkte mit Uhrzeit und Zuständigen, To-dos mit ☐. Optional Link zum Abhaken (ohne Passwort). */
  function planDayText(ev, d, link, me) {
    const items = planDayItems(ev, d), v = ev.venue || {}, start = (ev.dayStart || {})[d];
    const head = [`*${ev.name} – ${fmtWd(d)}*`];
    const sub = [start ? 'Beginn ' + start : '', v.name || v.address ? [v.name, v.address].filter(Boolean).join(', ') : ''].filter(Boolean).join(' · ');
    if (sub) head.push(sub);
    const lines = items.map((x) => [planTime(x), x.todo ? '☐' : '', x.text, x.who ? '→ ' + planWho(ev, x.who, me) : ''].filter(Boolean).join(' ').replace(/ → $/, ''));
    return [head.join('\n'), lines.join('\n') || 'Noch kein Ablauf.', link ? 'Eigene To-dos abhaken: ' + link + '\n(Passwort kommt separat)' : ''].filter(Boolean).join('\n\n');
  }
  /** Ein Tag des Ablaufs zum Ausdrucken (A4): Ablauf mit Zuständigen und Team nur mit Name und Position – keine Kontaktdaten, Zimmer, Preise. */
  function planDayPrint(ev, d, me) {
    const h = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const items = planDayItems(ev, d), v = ev.venue || {}, start = (ev.dayStart || {})[d];
    const team = teamSorted(ev.team).filter((m) => m.name || m.pos);
    return `<header><h1>${h(ev.name)}</h1><p>${h(fmtWd(d) + ' ' + d.slice(0, 4))}${start ? ' · Beginn ' + h(start) : ''}${v.name || v.address ? ' · ' + h([v.name, v.address].filter(Boolean).join(', ')) : ''}</p></header>
<table class="dp-plan"><thead><tr><th>Zeit</th><th></th><th>Punkt</th><th>Zuständig</th></tr></thead><tbody>${items.map((x) => `<tr class="${x.todo ? 'todo' : 'prog'}"><td>${h(planTime(x))}</td><td>${x.todo ? (planDone(ev, x.id) ? '☑' : '☐') : '◷'}</td><td>${h(x.text)}</td><td>${h(planWho(ev, x.who, me))}</td></tr>`).join('') || '<tr><td colspan="4">Noch kein Ablauf.</td></tr>'}</tbody></table>
${team.length ? `<h2>Team</h2><table class="dp-team"><tbody>${team.map((m) => `<tr><td>${h(m.name)}</td><td>${h(m.pos)}</td></tr>`).join('')}</tbody></table>` : ''}`;
  }
  /** Gehört ein Punkt zu einem Filter der Tagesübersicht: 'me', '-' (ohne Zuständige), 'p:<id>' (Person direkt oder über ihre Position), 'pos:<Name>' (Position direkt oder Personen mit dieser Position). */
  function planMatch(ev, x, f) {
    if (!f) return true;
    if (f === '-') return !x.who;
    if (f === 'me') return x.who === 'me';
    const team = ev.team || [];
    if (f.startsWith('p:')) return planFor(x, team.find((m) => 'p:' + m.id === f));
    if (!f.startsWith('pos:')) return false;
    const pos = f.slice(4).toLowerCase();
    if ((x.who || '').toLowerCase() === f.toLowerCase()) return true;
    const m = (x.who || '').startsWith('p:') && team.find((t) => 'p:' + t.id === x.who);
    return !!(m && (m.pos || '').toLowerCase() === pos);
  }
  /** Für wen gibt es an einem Tag eigene Punkte? [{ f, title, sub }] – Ich, Personen aus dem Team, Positionen ohne Person im Team. */
  function planSheetList(ev, d, me) {
    const items = planDayItems(ev, d).filter((x) => x.who), team = teamSorted(ev.team).filter((m) => m.name || m.pos), out = [];
    if (items.some((x) => x.who === 'me')) out.push({ f: 'me', title: me || 'Ich', sub: '' });
    for (const m of team) if (items.some((x) => planFor(x, m))) out.push({ f: 'p:' + m.id, title: m.name || m.pos, sub: m.name ? m.pos || '' : '' });
    const seen = new Set();
    for (const x of items) {
      if (!x.who.startsWith('pos:')) continue;
      const p = x.who.slice(4), k = p.toLowerCase();
      if (seen.has(k) || team.some((m) => (m.pos || '').toLowerCase() === k)) continue;
      seen.add(k); out.push({ f: 'pos:' + p, title: p, sub: 'Position' });
    }
    return out;
  }
  /**
   * Ablauf je Person/Position zum Ausdrucken (A4, je Blatt eine Seite): alle Programmpunkte des Tages zur Orientierung,
   * dazu nur die eigenen To-dos. To-dos anderer und ohne Zuständige fehlen. only = ein Filter (z. B. 'p:<id>') für nur ein Blatt.
   * Wie der Tagesausdruck: nur Namen und Positionen, keine Kontaktdaten, Zimmer, Preise, Kommentare.
   */
  function planSheetsPrint(ev, d, me, only) {
    const h = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    let list = planSheetList(ev, d, me);
    if (only) {
      list = list.filter((x) => x.f === only);
      if (!list.length && only.startsWith('pos:')) list = [{ f: only, title: only.slice(4), sub: 'Position' }];
    }
    const items = planDayItems(ev, d), v = ev.venue || {}, start = (ev.dayStart || {})[d];
    const where = `${h(fmtWd(d) + ' ' + d.slice(0, 4))}${start ? ' · Beginn ' + h(start) : ''}${v.name || v.address ? ' · ' + h([v.name, v.address].filter(Boolean).join(', ')) : ''}`;
    return list.map((s) => {
      const mine = (x) => !!x.who && planMatch(ev, x, s.f);
      const rows = items.filter((x) => !x.todo || mine(x));
      const n = rows.filter((x) => x.todo).length;
      return `<section class="dp-sheet"><header><h1>${h(s.title)}${s.sub ? ` <small>${h(s.sub)}</small>` : ''}</h1><p><b>${h(ev.name)}</b> · ${where}</p><p class="dp-sum">${n} ${n === 1 ? 'eigenes To-do' : 'eigene To-dos'} · Programmpunkte zur Orientierung</p></header>
<table class="dp-plan"><thead><tr><th>Zeit</th><th></th><th>Punkt</th><th>Zuständig</th></tr></thead><tbody>${rows.map((x) => `<tr class="${x.todo ? 'todo' : 'prog'}${mine(x) ? ' mine' : ''}"><td>${h(planTime(x))}</td><td>${x.todo ? (planDone(ev, x.id) ? '☑' : '☐') : '◷'}</td><td>${h(x.text)}</td><td>${h(planWho(ev, x.who, me))}</td></tr>`).join('')}</tbody></table></section>`;
    }).join('');
  }
  // ---------- Zeitplan aus der Ausschreibung (PDF): Text wird im Browser mit pdf.js gelesen, hier nur ausgewertet
  /** Textstücke einer PDF ({s, x, y, w, h, p}) zu Zeilen zusammensetzen; große Lücken werden zu zwei Leerzeichen (Spalten). */
  function pdfLines(items) {
    const rows = [];
    const list = (Array.isArray(items) ? items : []).filter((i) => i && typeof i.s === 'string' && i.s.trim() && Number.isFinite(i.x) && Number.isFinite(i.y))
      .slice(0, 20000).sort((a, b) => (a.p || 0) - (b.p || 0) || b.y - a.y || a.x - b.x);
    for (const it of list) {
      const tol = Math.max(2, (it.h || 10) * 0.4);
      const row = rows.find((r) => r.p === (it.p || 0) && Math.abs(r.y - it.y) <= tol);
      if (row) row.items.push(it); else rows.push({ p: it.p || 0, y: it.y, items: [it] });
    }
    rows.sort((a, b) => a.p - b.p || b.y - a.y);
    return rows.map((r) => {
      let out = '', end = null;
      for (const it of r.items.sort((a, b) => a.x - b.x)) {
        const gap = end === null ? 0 : it.x - end;
        out += end === null ? '' : gap > Math.max(6, (it.h || 10) * 0.8) ? '   ' : gap > 0.5 ? ' ' : '';
        out += it.s; end = it.x + (it.w || 0);
      }
      return out.replace(/\s+$/, '');
    });
  }
  const SCHED_WD = '(?:Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag|Mo|Di|Mi|Do|Fr|Sa|So)\\.?';
  const SCHED_MONTHS = ['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];
  const SCHED_DAY_RE = new RegExp('^(?:Zeitplan\\s*:?\\s*)?' + SCHED_WD + ',?\\s+(\\d{1,2})\\.\\s*(?:(\\d{1,2})\\.(?:\\d{2,4})?|(' + SCHED_MONTHS.join('|') + '))', 'i');
  const SCHED_T = '([01]?\\d|2[0-3])[:.]([0-5]\\d)(?![.\\d])';
  const SCHED_TIME_RE = new RegExp('(?<![\\d.:])' + SCHED_T + '(?:\\s*Uhr)?\\*?(?:\\s*(?:-|–|—|bis)\\s*' + SCHED_T + '(?:\\s*Uhr)?\\*?)?', 'i');
  /**
   * Zeitplan aus den Zeilen einer Ausschreibung: ab der Zeile „Zeitplan“, bis drei Zeilen hintereinander nichts Passendes enthalten.
   * Ergebnis: [{ d: 'YYYY-MM-DD' | '', t: 'HH:MM', text }]; d aus Tages-Überschriften wie „Samstag, 07.02.26“ (Jahr aus year).
   */
  function parseSchedule(lines, year) {
    const out = [];
    lines = (Array.isArray(lines) ? lines : []).map((l) => String(l || '').replace(/\s+/g, ' ').trim()).slice(0, 5000);
    const start = lines.findIndex((l) => /^Zeitplan\b/i.test(l) || /^(Event )?Schedule\b/i.test(l));
    if (start < 0) return out;
    let d = '', miss = 0, carry = '';
    for (let i = start; i < lines.length && out.length < 100; i++) {
      let l = lines[i];
      if (!l) continue;
      if (/\b(am|pm)\b/i.test(l)) { miss++; if (out.length && miss >= 3) break; continue; } // englische Doppelung
      const dm = l.match(SCHED_DAY_RE);
      if (dm) {
        const mon = dm[2] ? Number(dm[2]) : SCHED_MONTHS.indexOf(dm[3].toLowerCase()) + 1, day = Number(dm[1]);
        const iso = year + '-' + pad(mon) + '-' + pad(day);
        d = isValidIso(iso) ? iso : '';
        miss = 0; carry = '';
        continue;
      }
      l = l.replace(/^Zeitplan(\s*\([^)]*\))?\s*:?\s*/i, '');
      const tm = l.match(SCHED_TIME_RE);
      if (!tm) {
        // Bezeichnung über zwei Zeilen („Präsentation/“ + „Besichtigung U17: 17.30 Uhr“)
        if (/[/-]$/.test(l) && l.length < 60) { carry = l; continue; }
        if (++miss >= 3 && out.length) break;
        continue;
      }
      const t = pad(Number(tm[1])) + ':' + tm[2], t2 = tm[3] ? pad(Number(tm[3])) + ':' + tm[4] : '';
      let text = (carry ? carry + (carry.endsWith('/') ? '' : ' ') : '') + (l.slice(0, tm.index) + ' ' + l.slice(tm.index + tm[0].length));
      carry = '';
      text = text.replace(/\(\s*(ca\.?|etwa)?\s*\)/gi, '').replace(/\b(ca\.|etwa)\s*$/i, '').replace(/^[\s*:•·–-]+|[\s*:•·–-]+$/g, '')
        .replace(/\s*:\s+/g, ' ').replace(/\s+/g, ' ').trim();
      if (!/[A-Za-zÄÖÜäöüß]/.test(text)) { miss++; continue; }
      if (t2) text += ' (bis ' + t2 + ')';
      out.push({ d, t, text: text.slice(0, 300) });
      miss = 0;
    }
    return out;
  }
  /** Teil einer Ausschreibung (Uhr-/Tagesangabe) einem Event-Tag zuordnen: erkannter Tag, sonst der erste Wettkampftag. */
  function scheduleDays(entries, ev) {
    const days = [...new Set(entries.map((e) => e.d))];
    return days.map((d) => ({ d, items: entries.filter((e) => e.d === d), target: d && d >= ev.start && d <= lastDay(ev) ? d : !d ? ev.start : '' }));
  }
  /** Antwort des Planer-Servers zu einem Zeitplan aus dem Zeitplanrechner prüfen: nur erwartete Felder, Größen begrenzt. */
  function zpPlanClean(j) {
    if (!j || typeof j !== 'object' || !Array.isArray(j.days)) return null;
    const str = (x, n) => String(typeof x === 'string' ? x : '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
    const days = j.days.slice(0, 7).map((d) => ({
      date: d && typeof d.date === 'string' && isValidIso(d.date) ? d.date : '',
      items: (d && Array.isArray(d.items) ? d.items : []).slice(0, 300)
        .filter((x) => x && TIME_RE.test(x.t || '') && str(x.text, 200))
        .map((x) => ({ t: x.t, text: str(x.text, 200), dur: Number.isInteger(x.dur) && x.dur > 0 && x.dur <= 1440 ? x.dur : 0, fix: x.fix === true })),
    }));
    return { name: str(j.name, 80) || 'Zeitplan', days };
  }
  /** Gruppen für „In Ablauf übernehmen“: je Zeitplan-Tag; Ziel = gleiches Datum im Event (ab Vortag), ohne Datum der n-te Wettkampftag. */
  function zpSchedGroups(plans, ev) {
    const evDays = rangeDays(ev.start, lastDay(ev)), from = addDays(firstDay(ev), -1), out = [];
    for (const p of plans) {
      p.days.forEach((d, i) => {
        if (!d.items.length) return;
        out.push({
          d: d.date,
          label: (plans.length > 1 ? p.name + ' · ' : '') + (d.date ? fmtWd(d.date) : 'Tag ' + (i + 1)),
          target: d.date ? (d.date >= from && d.date <= lastDay(ev) ? d.date : '') : evDays[i] || '',
          items: d.items.map((x) => ({ ...x, on: true, zp: true })),
        });
      });
    }
    return out;
  }
  /* ---------- Showcaller: sekundengenauer Feinablauf je Runde, getrennt vom Tagesablauf ----------
     ev.show = { rev, rounds: [{ id, title, date, start, gen, steps: [{ id, kind, text, sec, fix?, cue? }] }] }
     Live-Stand liegt getrennt (Server-Speicher), damit „Weiter“ nie mit dem Bearbeiten in Konflikt gerät. */
  const SHOW_FMT = { lead: 'Lead-Finale', bws: 'Boulder-Finale (World Series)', bcl: 'Boulder – Rotation (Intervall/Classic)', sf: 'Speed-Finale (K.-o.)', free: 'Leer – selbst eintragen' };
  const SHOW_KIND = { insp: 'Besichtigung', pres: 'Präsentation', intro: 'Vorstellung', climb: 'Klettern', race: 'Lauf', change: 'Wechsel', clean: 'Reinigung', pause: 'Pause', result: 'Ergebnis', ceremony: 'Siegerehrung', item: 'Sonstiges' };
  const SHOW_LIM = { rounds: 8, steps: 400, total: 1200, text: 120, cue: 300, sec: 7200, cats: 4, n: 64, name: 60 };
  const SHOW_DEF = {
    lead: { climb: 6, change: 2, intro: 0, insp: 6, pres: 5, presPause: 2, appeal: 2, mode: 'parallel' },
    bws: { boulders: 4, max: 4, change: 1, intro: 0, inspMode: 'per', inspPer: 2, inspAll: 8, pres: 5, presPause: 2, appeal: 2, mode: 'alt' },
    bcl: { boulders: 4, interval: 4, pauseSec: 15, rest: 1, insp: 8, pres: 5, presPause: 2, appeal: 2, mode: 'parallel' },
    sf: { lanes: 2, intro: 20, run: 15, result: 15, changeSec: 30, stagePause: 3, presAt: 'medal', pres: 5, presPause: 2, appeal: 2, mode: 'alt' },
    free: {},
  };
  // Grenzen je Feld [min, max, ganzzahlig]
  const SHOW_RANGE = {
    climb: [1, 15], change: [0, 15], intro: [0, 300, 1], insp: [0, 30], pres: [0, 30], presPause: [0, 30], appeal: [0, 60],
    boulders: [1, 10, 1], max: [1, 10], inspPer: [0, 10], inspAll: [0, 30], interval: [1, 10], pauseSec: [0, 120, 1], rest: [0, 5, 1],
    lanes: [2, 4, 1], run: [1, 120, 1], result: [0, 120, 1], changeSec: [0, 300, 1], stagePause: [0, 30],
  };
  const SHOW_SEL = { mode: ['parallel', 'seq', 'alt'], inspMode: ['per', 'all'], presAt: ['medal', 'semi', 'start'] };
  const SHOW_ID = /^[a-z0-9]{4,24}$/;
  const sstr = (x, n) => String(typeof x === 'string' ? x : '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
  const sid = () => Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
  const sint = (x, a, b, d) => { const v = Math.round(Number(x)); return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d; };

  /** Eingaben des Generators prüfen (Zahlen begrenzt, Namen gekürzt). */
  function showGenClean(g) {
    if (!g || typeof g !== 'object' || !Object.prototype.hasOwnProperty.call(SHOW_DEF, g.fmt)) return null;
    const d = SHOW_DEF[g.fmt], out = { fmt: g.fmt };
    for (const k of Object.keys(d)) {
      if (SHOW_SEL[k]) { out[k] = SHOW_SEL[k].includes(g[k]) ? g[k] : d[k]; continue; }
      const [a, b, int] = SHOW_RANGE[k], x = Number(g[k]);
      out[k] = Number.isFinite(x) ? Math.min(b, Math.max(a, int ? Math.round(x) : Math.round(x * 100) / 100)) : d[k];
    }
    if ('lanes' in out) out.lanes = out.lanes >= 3 ? 4 : 2;
    out.cats = (Array.isArray(g.cats) ? g.cats : []).filter((c) => c && typeof c === 'object').slice(0, SHOW_LIM.cats).map((c) => ({
      name: sstr(c.name, 30), n: sint(c.n, 1, SHOW_LIM.n, 8),
      names: (Array.isArray(c.names) ? c.names : []).slice(0, SHOW_LIM.n).map((x) => sstr(x, SHOW_LIM.name)),
    }));
    if (!out.cats.length && g.fmt !== 'free') out.cats = [{ name: '', n: 8, names: [] }];
    return out;
  }
  function showSpeedQuota(n, lanes) { return n >= 32 && lanes === 4 ? 32 : n >= 16 ? 16 : n >= 8 ? 8 : n >= 4 ? 4 : 0; }
  function showSpeedStages(q, lanes) {
    const st = [];
    if (!q) return st;
    if (lanes === 4) { for (let k = q / 4; k >= 1; k /= 2) st.push(k); return st; }
    for (let k = q / 2; k >= 2; k /= 2) st.push(k);
    st.push(2); // kleines + großes Finale
    return st;
  }
  // Setzliste im K.-o.-Baum: 1–16, 8–9, … (wer sich später trifft, steht nebeneinander)
  function showSeeds(n) {
    let s = [1, 2];
    while (s.length < n) { const m = s.length * 2; s = s.flatMap((x) => [x, m + 1 - x]); }
    return s;
  }

  /** Erzeugt die Schritte einer Runde aus den Generator-Eingaben. */
  function showGen(g0) {
    const g = showGenClean(g0);
    if (!g || g.fmt === 'free') return [];
    const out = [];
    const add = (kind, text, sec, cue) => out.push({ id: sid(), kind, text: sstr(text, SHOW_LIM.text), sec: Math.max(0, Math.min(SHOW_LIM.sec, Math.round(sec))), ...(cue ? { cue: sstr(cue, SHOW_LIM.cue) } : {}) });
    const cats = g.cats, multi = cats.length > 1;
    const nameOf = (c, i) => c.names[i] || 'Athlet:in ' + (i + 1);
    const label = (c, i) => (multi && c.name ? c.name + ' · ' : '') + nameOf(c, i);
    const head = (insp) => {
      if (insp > 0) add('insp', 'Besichtigung', insp * 60);
      if (g.pres > 0) add('pres', 'Präsentation der Finalist:innen', g.pres * 60);
      if (g.pres > 0 && g.presPause > 0) add('pause', 'Pause nach der Präsentation', g.presPause * 60);
    };
    const tail = (cat) => { if (g.appeal > 0) add('result', 'Ergebnis & Einspruchsfrist' + (cat ? ' · ' + cat : ''), g.appeal * 60); };
    // Auftritte: gleichzeitig = je Startplatz alle Kategorien zusammen; abwechselnd = D1, H1, D2, H2 …; nacheinander = Kategorie für Kategorie
    const slots = () => {
      const maxN = Math.max(...cats.map((c) => c.n)), s = [];
      if (multi && g.mode === 'parallel') { for (let i = 0; i < maxN; i++) s.push(cats.filter((c) => i < c.n).map((c) => ({ c, i }))); return s; }
      if (multi && g.mode === 'alt') { for (let i = 0; i < maxN; i++) for (const c of cats) if (i < c.n) s.push([{ c, i }]); return s; }
      for (const c of cats) for (let i = 0; i < c.n; i++) s.push([{ c, i }]);
      return s;
    };
    const who = (sl) => sl.map((x) => label(x.c, x.i)).join(' / ');
    if (g.fmt === 'lead') {
      head(g.insp);
      const sl = slots();
      sl.forEach((x, k) => {
        if (g.intro > 0) add('intro', 'Vorstellung · ' + who(x), g.intro);
        add('climb', who(x), g.climb * 60, 'Startplatz ' + (x[0].i + 1) + (x.length === 1 ? ' von ' + x[0].c.n : ''));
        const catEnd = !multi || g.mode !== 'seq' ? false : k === sl.length - 1 || sl[k + 1][0].c !== x[0].c;
        if (catEnd) { tail(x[0].c.name); return; }
        if (k < sl.length - 1 && g.change > 0) add('change', 'Wechsel', g.change * 60);
      });
      if (!(multi && g.mode === 'seq')) tail('');
    } else if (g.fmt === 'bws') {
      head(g.inspMode === 'all' ? g.inspAll : g.inspPer * g.boulders);
      const sl = slots();
      for (let b = 1; b <= g.boulders; b++) {
        sl.forEach((x, k) => {
          if (g.intro > 0 && b === 1) add('intro', 'Vorstellung · ' + who(x), g.intro);
          add('climb', 'Boulder ' + b + ' · ' + who(x), g.max * 60);
          if (!(b === g.boulders && k === sl.length - 1) && g.change > 0) add('change', 'Wechsel', g.change * 60);
        });
      }
      tail('');
    } else if (g.fmt === 'bcl') {
      head(g.insp);
      const r = g.rest, B = g.boulders;
      const groups = multi && g.mode !== 'parallel' ? cats.map((c) => [c]) : [cats];
      groups.forEach((grp) => {
        const R = Math.max(...grp.map((c) => c.n + (B - 1) * (1 + r))), cat = groups.length > 1 ? grp[0].name : '';
        for (let k = 1; k <= R; k++) {
          const cue = [];
          // Person i ist an Boulder b in Rotation i + (b − 1) × (1 + r)
          for (const c of grp) for (let b = 1; b <= B; b++) { const i = k - (b - 1) * (1 + r); if (i >= 1 && i <= c.n) cue.push('B' + b + ': ' + label(c, i - 1)); }
          add('climb', 'Rotation ' + k + ' von ' + R + (cat ? ' · ' + cat : ''), g.interval * 60, cue.join(' · '));
          if (k < R && g.pauseSec > 0) add('change', 'Wechsel', g.pauseSec);
        }
        tail(cat);
      });
    } else if (g.fmt === 'sf') {
      const groups = cats.map((c) => ({ c, q: showSpeedQuota(c.n, g.lanes) })).filter((x) => x.q).map((x) => ({ ...x, st: showSpeedStages(x.q, g.lanes) }));
      if (!groups.length) return out;
      const stageName = (st, s) => {
        const k = st[s], last = s === st.length - 1, field = k * (g.lanes === 4 ? 4 : 2);
        return last ? 'Finale' : field === 4 ? 'Halbfinale' : field === 8 ? 'Viertelfinale' : field === 16 ? 'Achtelfinale' : '1/16-Finale';
      };
      const presAt = (len) => (g.presAt === 'start' ? 0 : Math.max(0, len - (g.presAt === 'semi' ? 2 : 1)));
      const pres = () => { if (g.pres > 0) add('pres', 'Präsentation der Finalist:innen', g.pres * 60); if (g.pres > 0 && g.presPause > 0) add('pause', 'Pause nach der Präsentation', g.presPause * 60); };
      let first = true;
      const stage = (gr, s, follow) => {
        const name = stageName(gr.st, s), k = gr.st[s], cat = multi && gr.c.name ? ' · ' + gr.c.name : '';
        // follow = gleiche Phase der nächsten Kategorie (abwechselnd): nur Wechsel statt Phasenpause
        if (follow) { if (g.changeSec > 0) add('change', 'Wechsel', g.changeSec); }
        else if (!first && g.stagePause > 0) add('pause', 'Pause vor: ' + name + cat, g.stagePause * 60);
        first = false;
        const seeds = s === 0 && g.lanes === 2 && gr.c.names.some(Boolean) ? showSeeds(gr.q) : null;
        for (let j = 0; j < k; j++) {
          const rn = s === gr.st.length - 1 && g.lanes === 2 ? (j === 0 ? 'Kleines Finale' : 'Großes Finale') : name + ' · Lauf ' + (j + 1) + ' von ' + k;
          const pair = seeds ? [seeds[2 * j], seeds[2 * j + 1]].map((p) => gr.c.names[p - 1] || 'Platz ' + p).join(' – ') : '';
          if (g.intro > 0) add('intro', 'Vorstellung · ' + rn + cat, g.intro, pair);
          add('race', rn + cat, g.run, pair);
          if (g.result > 0) add('result', 'Ergebnis · ' + rn + cat, g.result);
          if (j < k - 1 && g.changeSec > 0) add('change', 'Wechsel', g.changeSec);
        }
      };
      if (multi && g.mode === 'alt') {
        // vom Ende her ausgerichtet, damit alle Medal Races zusammen am Schluss liegen; eine Präsentation für alle
        const maxS = Math.max(...groups.map((x) => x.st.length));
        for (let step = 0; step < maxS; step++) {
          if (step === presAt(maxS)) { pres(); first = true; } // Präsentation ersetzt die Pause davor
          let follow = false;
          for (const gr of groups) { const s = step - (maxS - gr.st.length); if (s >= 0) { stage(gr, s, follow); follow = true; } }
        }
        tail('');
      } else {
        for (const gr of groups) {
          for (let s = 0; s < gr.st.length; s++) { if (s === presAt(gr.st.length)) { pres(); first = true; } stage(gr, s, false); }
          tail(multi ? gr.c.name : '');
        }
      }
    }
    return out;
  }

  /** Runde aus dem Zeitplanrechner → Generator-Eingaben (Format, Kategorien, Zeiten). Unbekannte Formate (Quali-Flash, JAM …) → null. */
  function showFromZp(r) {
    if (!r || typeof r !== 'object') return null;
    const p = r.p && typeof r.p === 'object' ? r.p : {}, o = r.org && typeof r.org === 'object' ? r.org : {};
    const fmt = { lead: 'lead', bws: 'bws', bcl: 'bcl', bi: 'bcl', sf: 'sf' }[r.fmt];
    if (!fmt) return null;
    const g = { fmt, mode: r.mode, cats: (Array.isArray(r.cats) ? r.cats : []).map((c) => ({ name: c && c.name, n: c && c.n, names: [] })), pres: o.pres, presPause: o.presPause, appeal: o.appeal };
    if (fmt === 'lead') Object.assign(g, { climb: p.climb, change: p.change, insp: p.insp });
    if (fmt === 'bws') Object.assign(g, { boulders: p.boulders, max: p.max, change: p.change, inspMode: p.inspMode, inspPer: p.inspPer, inspAll: p.inspAll });
    if (fmt === 'bcl') Object.assign(g, { boulders: p.boulders, interval: r.fmt === 'bcl' ? p.max : p.interval, pauseSec: p.pauseSec, rest: p.rest,
      insp: r.fmt === 'bi' ? p.insp : p.inspMode === 'all' ? p.inspAll : (Number(p.inspPer) || 0) * (Number(p.boulders) || 0) });
    if (fmt === 'sf') Object.assign(g, { lanes: p.lanes, stagePause: p.stagePause, presAt: p.presAt });
    return { title: sstr(r.title, 80), date: isValidIso(r.date) ? r.date : '', start: TIME_RE.test(r.start || '') ? r.start : '', gen: showGenClean(g) };
  }
  /** Feinablauf prüfen (Server und Browser): Grenzen, nur bekannte Felder. */
  function showClean(sh) {
    if (!sh || typeof sh !== 'object' || !Array.isArray(sh.rounds)) return null;
    let total = 0;
    const seen = new Set();
    const rounds = sh.rounds.filter((r) => r && typeof r === 'object').slice(0, SHOW_LIM.rounds).map((r) => {
      const id = SHOW_ID.test(r.id || '') && !seen.has(r.id) ? r.id : sid();
      seen.add(id);
      const ids = new Set();
      const steps = (Array.isArray(r.steps) ? r.steps : []).filter((s) => s && typeof s === 'object')
        .slice(0, Math.max(0, Math.min(SHOW_LIM.steps, SHOW_LIM.total - total))).map((s) => {
          const sidv = SHOW_ID.test(s.id || '') && !ids.has(s.id) ? s.id : sid();
          ids.add(sidv);
          const cue = sstr(s.cue, SHOW_LIM.cue);
          return { id: sidv, kind: Object.prototype.hasOwnProperty.call(SHOW_KIND, s.kind) ? s.kind : 'item', text: sstr(s.text, SHOW_LIM.text) || 'Punkt',
            sec: sint(s.sec, 0, SHOW_LIM.sec, 60), ...(TIME_RE.test(s.fix || '') ? { fix: s.fix } : {}), ...(cue ? { cue } : {}) };
        });
      total += steps.length;
      return { id, title: sstr(r.title, 80) || 'Runde', date: isValidIso(r.date) ? r.date : '', start: TIME_RE.test(r.start || '') ? r.start : '', gen: showGenClean(r.gen), steps };
    });
    return { rev: sint(sh.rev, 0, 1e9, 0), rounds };
  }

  const hmSec = (t) => (TIME_RE.test(t || '') ? (Number(t.slice(0, 2)) * 60 + Number(t.slice(3))) * 60 : null);
  /** Geplanter Beginn jedes Schritts (Sekunden ab Rundenbeginn). Feste Uhrzeit: wird gewartet, bis sie erreicht ist. */
  function showTimes(round) {
    const base = hmSec(round.start), at = [];
    let t = 0;
    for (const s of round.steps) {
      if (s.fix && base !== null) { let f = hmSec(s.fix) - base; if (f < -43200) f += 86400; if (f > t) t = f; }
      at.push(t);
      t += s.sec;
    }
    return { at, total: t };
  }
  /** Uhrzeit (Ortszeit des Geräts) eines Tages + HH:MM in ms. */
  function showClock(date, t) {
    if (!isValidIso(date) || !TIME_RE.test(t || '')) return null;
    return new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), Number(t.slice(0, 2)), Number(t.slice(3))).getTime();
  }
  /** Dauer als m:ss bzw. h:mm:ss (negativ mit −). */
  function showDur(sec) {
    const neg = sec < 0, v = Math.round(Math.abs(sec)), h = Math.floor(v / 3600), m = Math.floor((v % 3600) / 60), s = v % 60;
    return (neg ? '−' : '') + (h ? h + ':' + pad(m) : m) + ':' + pad(s);
  }
  /** Live-Lage: aktueller Schritt, Restzeit, Verzug gegenüber Plan, nächster fester Punkt. now = Serverzeit in ms. */
  function showLive(round, st, now) {
    if (!round || !st || !round.steps.length) return null;
    const idx = Math.min(Math.max(0, st.idx | 0), round.steps.length - 1), step = round.steps[idx], tm = showTimes(round);
    const elapsed = Math.max(0, ((st.paused || now) - st.at) / 1000);
    const len = Math.max(0, step.sec + (st.adj || 0)), remain = len - elapsed;
    // Uhrzeit des Plans nur, wenn die Runde ungefähr dann gestartet wurde (sonst z. B. Probelauf: ab dem tatsächlichen Start)
    const b0 = showClock(round.date, round.start), base = b0 !== null && Math.abs(st.started - b0) < 6 * 3600000 ? b0 : null;
    const planStep = (base !== null ? base : st.started) + tm.at[idx] * 1000;
    const late = st.done ? 0 : (st.at - planStep) / 1000 + Math.max(0, -remain);
    let rest = 0, nf = null;
    for (let j = idx + 1; j < round.steps.length; j++) {
      const s = round.steps[j];
      if (s.fix && !nf && base !== null) {
        const due = showClock(round.date, s.fix);
        if (due !== null) nf = { text: s.text, fix: s.fix, slack: (due - (now + (Math.max(0, remain) + rest) * 1000)) / 1000 };
      }
      rest += s.sec;
    }
    return { idx, step, next: round.steps[idx + 1] || null, elapsed, len, remain, late, nf, done: !!st.done, paused: !!st.paused, rel: base === null,
      end: now + (Math.max(0, remain) + rest) * 1000, n: round.steps.length };
  }
  /** Bedienschritt (Server): start | next | prev | pause | resume | plus | minus | stop. from = Schritt, den die Person gesehen hat. */
  function showOp(st, op, round, now) {
    if (!op || typeof op !== 'object') return { err: 'Ungültige Bedienung.' };
    if (op.op === 'stop') return { st: null };
    if (op.op === 'start') {
      if (!round || !round.steps.length) return { err: 'Diese Runde hat noch keine Schritte.' };
      return { st: { round: round.id, idx: 0, at: now, adj: 0, paused: 0, started: now, done: false, v: ((st && st.v) || 0) + 1 } };
    }
    if (!st || !round || st.round !== round.id) return { err: 'Die Runde läuft nicht (mehr).', conflict: true };
    if (op.from !== st.idx) return { err: 'Jemand anderes hat schon weitergeschaltet.', conflict: true };
    const n = { ...st, v: (st.v || 0) + 1 }, last = round.steps.length - 1;
    if (op.op === 'next') {
      if (st.done) return { err: 'Die Runde ist schon beendet.', conflict: true };
      if (st.idx >= last) { n.done = true; n.paused = now; } else { n.idx = st.idx + 1; n.at = now; n.adj = 0; n.paused = 0; }
    } else if (op.op === 'prev') {
      if (st.done) { n.done = false; n.paused = 0; n.at = now; n.adj = 0; } else if (st.idx > 0) { n.idx = st.idx - 1; n.at = now; n.adj = 0; n.paused = 0; } else return { err: 'Schon am Anfang.' };
    } else if (op.op === 'pause') { if (!st.paused) n.paused = now; }
    else if (op.op === 'resume') { if (st.paused && !st.done) { n.at = st.at + (now - st.paused); n.paused = 0; } }
    else if (op.op === 'plus' || op.op === 'minus') {
      const sec = Math.max(0, Math.min(SHOW_LIM.sec, (round.steps[st.idx] || {}).sec || 0));
      n.adj = Math.max(-sec, Math.min(3600, (st.adj || 0) + (op.op === 'plus' ? 30 : -30)));
    } else return { err: 'Ungültige Bedienung.' };
    return { st: n };
  }
  /** Gespeicherten Live-Stand prüfen. */
  function showStClean(st) {
    if (!st || typeof st !== 'object' || !SHOW_ID.test(st.round || '')) return null;
    const ms = (x) => (Number.isFinite(Number(x)) && Number(x) >= 0 && Number(x) < 1e14 ? Number(x) : 0);
    return { round: st.round, idx: sint(st.idx, 0, SHOW_LIM.steps, 0), at: ms(st.at), adj: sint(st.adj, -SHOW_LIM.sec, 3600, 0), paused: ms(st.paused), started: ms(st.started), done: st.done === true, v: sint(st.v, 0, 1e9, 0) };
  }
  /** Team-Link gilt bis 2 Tage nach dem letzten Event-Tag (danach automatisch aus). */
  function teamLinkUntil(ev) { return addDays(lastDay(ev), 2); }
  function teamLinkActive(ev, today) { return !!(ev && ev.teamLink) && (today || todayIso()) <= teamLinkUntil(ev); }
  function planLines(ev, bold) {
    const b = (t) => (bold ? `*${t}*` : t);
    const items = (ev.plan || []).filter((x) => isValidIso(x.d) && x.text && !x.todo).slice().sort((x, y) => (x.d + (x.t || '00:00')).localeCompare(y.d + (y.t || '00:00')));
    const days = [...new Set(items.map((x) => x.d))];
    return days.map((d) => (days.length > 1 || d !== ev.start ? b(fmtWd(d)) + '\n' : '') + items.filter((x) => x.d === d).map((x) => (x.t ? x.t + ' ' : '') + x.text).join('\n')).join('\n\n');
  }
  function msgVars(ev, bold) {
    const b = (t) => (bold ? `*${t}*` : t);
    const v = ev.venue || {}, h = ev.hotel || {}, last = lastDay(ev), team = teamSorted(ev.team || []);
    const range = ev.start === last ? fmtWd(ev.start) + ev.start.slice(0, 4) : fmt(ev.start) + '–' + fmtY(last);
    const route = h.address && (v.address || v.name)
      ? 'https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent([h.name, h.address].filter(Boolean).join(', ')) + '&destination=' + encodeURIComponent([v.name, v.address].filter(Boolean).join(', ')) : '';
    const rooms = team.filter((m) => ROOM_TYPES[m.room]);
    return {
      event: ev.name, datum: range, jahr: ev.start.slice(0, 4), ort: mailPlace(ev), halle: v.name || '', halle_adresse: v.address || '',
      hotel: h.name || '', hotel_adresse: h.address || '', treffpunkt: (ev.mail && ev.mail.meet) || '', ablauf: planLines(ev, bold),
      aufgaben: team.filter((m) => m.name).map((m) => `• ${b(m.name)}${m.pos ? ' (' + m.pos + ')' : ''}${m.task ? ': ' + m.task : ''}`).join('\n'),
      team: team.filter((m) => m.name).map((m) => `${m.name}${m.pos ? ' – ' + m.pos : ''}`).join('\n'),
      zimmer: rooms.map((m) => `• ${m.name}: ${m.room}${nights(m) ? `, ${fmt(m.from)}–${fmt(m.to)} (${nights(m)} ${nights(m) === 1 ? 'Nacht' : 'Nächte'})` : ''}`).join('\n'),
      route: (ev.mail && ev.mail.routeUrl) || route, athleten: (ev.mail && ev.mail.resultsLink) || '',
    };
  }
  /** Füllt eine Vorlage für ein Event. body = eventeigener Text (falls angepasst), sonst Vorlagentext. */
  function templateMsg(ev, tpl, body, others) {
    const wa = tpl.channel !== 'mail';
    const vars = msgVars(ev, true);
    const src = body != null && body !== '' ? body : tpl.body;
    const warnings = [];
    const W = (text, level) => warnings.push({ level: level || 'warn', text });
    const used = [...new Set((src.match(/\{(\w+)\}/g) || []).map((x) => x.slice(1, -1)))];
    for (const k of used) {
      if (!(k in vars)) W(`Unbekannter Platzhalter {${k}}`, 'danger');
      else if (!vars[k]) W(`{${k}} ist leer – ${({ treffpunkt: 'Treffpunkt im Ablauf eintragen', ablauf: 'Zeiten im Ablauf eintragen', aufgaben: 'Team eintragen', team: 'Team eintragen', zimmer: 'Zimmer im Team eintragen', athleten: 'Link in der Officialmail eintragen' })[k] || 'im Event ergänzen'}`);
    }
    if (used.includes('aufgaben')) {
      const open = (ev.team || []).filter((m) => m.name && !m.task).length;
      if (open) W(`${open} Person(en) ohne Aufgabe`, 'info');
    }
    const fill = (t) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
    let text = fill(src).replace(/\n{3,}/g, '\n\n').trim() + '\n';
    const year = ev.start.slice(0, 4);
    const own = new Set(fill(tpl.body).match(/\b20\d\d\b/g) || []);
    const years = (src.replace(/\{\w+\}/g, '').match(/\b20\d\d\b/g) || []).filter((y) => y !== year && !own.has(y));
    if (years.length) W(`Text nennt ${[...new Set(years)].join(', ')} – das Event ist ${year}`, 'danger');
    for (const o of others || []) if (o.id !== ev.id && o.name.length >= 6 && src.includes(o.name) && !ev.name.includes(o.name)) W(`Text erwähnt ein anderes Event: „${o.name}“`, 'danger');
    const subject = fill(tpl.subject || '{event} – Infos').trim();
    const recipients = [...new Set((ev.team || []).map((m) => m.email).filter(Boolean))];
    const link = (u) => `<a href="${htmlEsc(u)}">${htmlEsc(u)}</a>`;
    const html = '<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">' + text.trim().split(/\n{2,}/).map((par) => '<p style="margin:0 0 10px">'
      + htmlEsc(par).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/https:\/\/[^\s<]+/g, (u) => link(u.replace(/&amp;/g, '&'))).replace(/\n/g, '<br>') + '</p>').join('') + '</div>';
    if (!wa) text = text.replace(/\*([^*\n]+)\*/g, '$1');
    return { subject: wa ? '' : subject, html, text, warnings, recipients: wa ? [] : recipients, channel: wa ? 'whatsapp' : 'mail' };
  }

  // ---------- Reisekosten für die Steuer (Inland, Stand 2026; keine Steuerberatung) ----------
  // Pauschalen mit „gültig ab“: jeder Tag / jede Fahrt nimmt den Satz, der an diesem Datum gilt.
  // breakfast/meal: Kürzung in Prozent der vollen Tagespauschale.
  const TAX_RATES = [{ from: '2020-01-01', full: 28, partial: 14, km: 0.30, breakfast: 20, meal: 40 }];
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  /** Pauschalen-Tabelle prüfen: gültige Zeilen, nach Datum sortiert, je Datum eine; leer → Standard. */
  function cleanRates(list) {
    const n = (v, max) => { const x = Number(v); return Number.isFinite(x) && x >= 0 && x <= max ? r2(x) : null; };
    const out = new Map();
    for (const r of Array.isArray(list) ? list : []) {
      if (!r || !isValidIso(r.from)) continue;
      const row = { from: r.from, full: n(r.full, 1000), partial: n(r.partial, 1000), km: n(r.km, 10), breakfast: n(r.breakfast, 100), meal: n(r.meal, 100) };
      if (Object.values(row).some((v) => v === null)) continue;
      out.set(row.from, row);
    }
    const rows = [...out.values()].sort((a, b) => a.from.localeCompare(b.from)).slice(-50);
    return rows.length ? rows : TAX_RATES.map((r) => ({ ...r }));
  }
  /** Satz, der an einem Datum gilt (vor der ersten Zeile: die erste Zeile). */
  function rateAt(rates, date) {
    const rs = rates && rates.length ? rates : TAX_RATES;
    let cur = rs[0];
    for (const r of rs) if (r.from <= date) cur = r;
    return cur;
  }
  /** Alle Sätze, die zwischen from und to gelten. */
  function ratesIn(rates, from, to) {
    const rs = rates && rates.length ? rates : TAX_RATES;
    const first = rateAt(rs, from);
    return rs.filter((r) => r === first || (r.from > from && r.from <= to));
  }
  const c2 = (n) => (Number(n) || 0).toFixed(2).replace('.', ',') + ' €';

  // Auslandspauschalen (Verpflegung) laut BMF-Schreiben vom 5. Dezember 2025 (IV C 5 - S 2353/00094/007/012), ab 1.1.2026.
  // Je Zeile: Land bzw. Ort, gültig ab, voller Tag (24 Std.), An-/Abreisetag bzw. über 8 Std. Ändern sich die Sätze:
  // neue Zeile mit gleichem Namen und neuem „gültig ab“ – alte Reisen behalten ihren Satz.
  const FOREIGN_2026 = [
    ['Belgien', 59, 40], ['Frankreich – Paris (inkl. Dép. 77, 78, 91–95)', 58, 39], ['Frankreich – im Übrigen', 53, 36],
    ['Italien – Mailand', 42, 28], ['Italien – Rom', 48, 32], ['Italien – im Übrigen', 42, 28], ['Luxemburg', 63, 42], ['Niederlande', 58, 39],
    ['Österreich', 50, 33], ['Polen – Breslau', 34, 23], ['Polen – Warschau', 40, 27], ['Polen – im Übrigen', 34, 23],
    ['Schweiz – Bern', 82, 55], ['Schweiz – Genf', 70, 47], ['Schweiz – im Übrigen', 70, 47], ['Tschechien', 32, 21],
  ];
  const FOREIGN_RATES = FOREIGN_2026.map(([name, full, partial]) => ({ name, from: '2026-01-01', full, partial }));
  /** Auslands-Tabelle prüfen. Fehlt sie ganz (nie gespeichert): Vorbelegung; eine leere Liste bleibt leer. */
  function cleanForeign(list) {
    if (!Array.isArray(list)) return FOREIGN_RATES.map((r) => ({ ...r }));
    const n = (v) => { const x = Number(v); return Number.isFinite(x) && x >= 0 && x <= 1000 ? r2(x) : null; };
    const out = new Map();
    for (const r of list) {
      if (!r || typeof r.name !== 'string' || !isValidIso(r.from)) continue;
      const name = r.name.replace(/\s+/g, ' ').trim().slice(0, 80);
      const row = { name, from: r.from, full: n(r.full), partial: n(r.partial) };
      if (!name || row.full === null || row.partial === null) continue;
      out.set(name + '|' + row.from, row);
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'de') || a.from.localeCompare(b.from)).slice(0, 300);
  }
  const foreignNames = (foreign) => [...new Set((foreign || []).map((r) => r.name))];
  /** Erläuterung der Pauschalen eines Jahres für PDF und Excel. */
  function taxNote(rates, year, foreignUsed) {
    const list = ratesIn(rates, year + '-01-01', year + '-12-31');
    const one = (r) => `${c2(r.partial)} für An- und Abreisetag bzw. eintägig über 8 Stunden, ${c2(r.full)} je vollem Tag; Kürzung bei gestellten Mahlzeiten: Frühstück ${c2(r.full * r.breakfast / 100)} (${r.breakfast} %), Mittag- und Abendessen je ${c2(r.full * r.meal / 100)} (${r.meal} %); Pkw ${c2(r.km)} je gefahrenem km`;
    const head = list.length === 1 ? `Pauschalen Inland: ${one(list[0])}. ` : 'Pauschalen Inland: ' + list.map((r, i) => `${i === 0 ? 'bis ' + fmtY(addDays(list[1].from, -1)) : 'ab ' + fmtY(r.from)}: ${one(r)}`).join('. ') + '. Jeder Tag und jede Fahrt mit dem Satz, der an diesem Datum gilt. ';
    const fu = foreignUsed || [];
    const abroadTxt = fu.length ? 'Ausland (BMF-Tabelle, Satz des Ziellands an allen Reisetagen, Kürzungen vom dortigen vollen Tagessatz): '
      + fu.map((r) => `${r.name}${fu.filter((x) => x.name === r.name).length > 1 ? ' ab ' + fmtY(r.from) : ''} ${c2(r.full)} / ${c2(r.partial)}`).join('; ') + '. ' : '';
    return head + abroadTxt + 'Ohne Übernachtung zählt jeder Einsatztag als eigene Tagesreise (Pauschale bei über 8 Std. Abwesenheit, je Tag eine Fahrt). Mit Übernachtung: Check-in bis Check-out. '
      + 'km: kürzeste Strecke ab Heimatadresse, hin und zurück. Bei Bahn- oder Flugticket entfällt die km-Pauschale; Tickets und Sonstiges stehen nur nachrichtlich in der Liste (als Ausgaben im Buchhaltungstool) und zählen nicht zur Summe.';
  }
  /** Übernachtung auswärts: Hotel nötig (offen, Veranstalter, selbst) oder eigenes Zimmer eingetragen. */
  const overnight = (ev) => !!(ev.hotel && ev.hotel.status && ev.hotel.status !== 'none');
  /**
   * Reisezeitraum. Mit Übernachtung: Check-in bis Check-out des eigenen Zimmers, sonst Anreise am Vortag bzw. erster
   * Aufbautag bis letzter Wettkampftag. Ohne Übernachtung: jeder Einsatztag (inkl. Aufbau) ist eine eigene Tagesreise.
   * Abfahrt/Rückkehr von Hand überschreiben immer.
   */
  function travelRange(ev) {
    const t = ev.travel || {}, h = ev.hotel || {};
    const stay = overnight(ev);
    const room = stay && isValidIso(h.from) && isValidIso(h.to) && h.to > h.from ? { from: h.from, to: h.to } : null;
    const defFrom = room ? room.from : stay && ev.anreise ? addDays(firstDay(ev), -1) : firstDay(ev);
    const defTo = room ? room.to : lastDay(ev);
    const from = isValidIso(t.from) ? t.from : defFrom;
    const to = isValidIso(t.to) && t.to >= from ? t.to : defTo >= from ? defTo : from;
    // Auffällig: Anreise mehr als einen Tag vor dem ersten Einsatztag / Abreise mehr als einen Tag danach
    const early = stay ? Math.max(0, diffDays(from, firstDay(ev)) - 1) : 0;
    const late = stay ? Math.max(0, diffDays(lastDay(ev), to) - 1) : 0;
    return { from, to, defFrom, defTo, overnight: stay, fromRoom: !!room, early, late };
  }
  /** Verpflegungspauschale und Fahrtkosten eines Events. */
  function travelTax(ev, rates, foreign) {
    const t = ev.travel || {};
    // Ausland: Satz des Ziellands an allen Reisetagen (BMF: Anreise = Ort, der vor 24 Uhr erreicht wird;
    // Abreise = letzter Tätigkeitsort; eintägig = letzter Tätigkeitsort im Ausland). Kürzungen von dessen vollem Tagessatz.
    const country = typeof t.country === 'string' ? t.country : '';
    const fRows = country ? (foreign || FOREIGN_RATES).filter((r) => r.name === country).sort((a, b) => a.from.localeCompare(b.from)) : [];
    const abroad = fRows.length > 0;
    let foreignEarly = '';
    const rg = travelRange(ev), { from, to } = rg;
    const dates = rangeDays(from, to);
    const work = new Set(eventDays(ev).map((d) => d.date));
    const daily = !rg.overnight; // ohne Übernachtung: lauter eintägige Reisen
    const under8 = daily && t.under8 === true; // Tagesreisen unter 8 Std.: keine Pauschale
    const days = dates.map((d, i) => {
      const R = rateAt(rates, d);
      let full = R.full, partial = R.partial;
      if (abroad) {
        let F = fRows[0];
        for (const x of fRows) if (x.from <= d) F = x;
        if (d < fRows[0].from && !foreignEarly) foreignEarly = fRows[0].from;
        full = F.full; partial = F.partial;
      }
      const base = under8 ? 0 : daily || dates.length === 1 || i === 0 || i === dates.length - 1 ? partial : full;
      let cut = 0;
      if (!daily && t.breakfast && i > 0) cut += full * R.breakfast / 100;
      if (work.has(d)) { if (t.lunch) cut += full * R.meal / 100; if (t.dinner) cut += full * R.meal / 100; }
      cut = r2(Math.min(base, cut));
      return { date: d, base, cut, amount: r2(base - cut) };
    });
    const vmaAuto = r2(days.reduce((a, d) => a + d.amount, 0));
    const manual = typeof t.vma === 'number' && t.vma >= 0;
    const vma = manual ? r2(t.vma) : vmaAuto;
    const km = Number(t.km) || 0; // hin und zurück, je Fahrt
    const trips = daily ? dates.length : 1;
    const kmTotal = km * trips;
    const bahn = r2(t.bahn), flug = r2(t.flug), other = r2(t.other), refund = r2(t.refund);
    // Bahn- oder Flugticket ersetzt die km-Pauschale. Tickets und Sonstiges sind Ausgaben im Buchhaltungstool:
    // sie stehen nur nachrichtlich in der Liste und zählen nicht zur Summe.
    const ticket = bahn > 0 || flug > 0;
    // km-Satz am Tag der Fahrt: mit Übernachtung der Abfahrtstag, bei Tagesreisen jeder Tag
    const kmRates = (daily ? dates : [from]).map((d) => rateAt(rates, d).km);
    const kmRate = kmRates.every((x) => x === kmRates[0]) ? kmRates[0] : null; // null: Satz wechselt innerhalb der Reise
    const kmCost = ticket ? 0 : r2(kmRates.reduce((a, x) => a + km * x, 0));
    const info = r2(bahn + flug + other);
    const fahrt = kmCost;
    const cuts = [!daily && t.breakfast && 'Frühstück', t.lunch && 'Mittag', t.dinner && 'Abend'].filter(Boolean);
    return { country: abroad ? country : '', abroad, foreignMissing: country && !abroad ? country : '', foreignEarly, from, to, days, nDays: dates.length, daily, under8, overnight: rg.overnight, early: rg.early, late: rg.late, vmaAuto, vma, manual, cuts,
      km, trips, kmTotal, kmRate, kmCost, ticket, kmReplaced: ticket && km > 0, kmAuto: Number(t.kmAuto) || 0, bahn, flug, other, info, fahrt, refund, total: r2(Math.max(0, vma + fahrt - refund)) };
  }
  /** Art eines Reisetags für Listen und Exporte. */
  const dayKind = (t, i) => (t.daily ? 'Tagesreise (> 8 Std.)' : t.nDays === 1 ? 'eintägig (> 8 Std.)' : i === 0 ? 'Anreisetag' : i === t.nDays - 1 ? 'Abreisetag' : 'voller Tag');
  /** Hinweis bei auffällig früher Anreise / später Abreise (nur mit Übernachtung). */
  function travelFlag(t) {
    const p = [];
    if (t.early) p.push(`Außergewöhnlich frühe Anreise (${t.early + 1} Tage vor dem ersten Einsatztag)`);
    if (t.daily && t.km > 500 && !t.ticket) p.push(`Tagesreise mit ${t.km} km hin und zurück – Übernachtung vergessen? (Hotel im Event eintragen)`);
    if (t.late) p.push(`Außergewöhnlich späte Abreise (${t.late + 1} Tage nach dem letzten Einsatztag)`);
    if (t.foreignMissing) p.push(`Keine Auslandspauschale für „${t.foreignMissing}“ hinterlegt – es gilt der Inlandssatz (Einstellungen → Auslandspauschalen)`);
    if (t.foreignEarly) p.push(`Auslandspauschale für „${t.country}“ erst ab ${fmtY(t.foreignEarly)} hinterlegt – für frühere Tage gilt dieser Satz; älteren Satz in den Einstellungen ergänzen`);
    return p.join(' · ');
  }
  /** Events für die Reisekosten-Liste eines Jahres: Zusagen mit Rolle, nach Abfahrtsdatum. */
  function taxEvents(events, year) {
    return sortEvents(events.filter((e) => e.status === 'zusage' && !(e.travel && e.travel.skip) && travelRange(e).from.startsWith(String(year))));
  }
  function taxSummary(events, year, rates, foreign) {
    const rows = taxEvents(events, year).map((ev) => ({ ev, t: travelTax(ev, rates, foreign) }));
    const sum = (k) => r2(rows.reduce((a, r) => a + r.t[k], 0));
    // Auslandssätze, die in diesem Jahr tatsächlich verwendet wurden (für die Erläuterung in PDF/Excel)
    const used = new Map();
    for (const { t } of rows) if (t.abroad && !t.manual) for (const d of t.days) {
      let F = null;
      for (const x of (foreign || FOREIGN_RATES).filter((r) => r.name === t.country).sort((a, b) => a.from.localeCompare(b.from))) if (!F || x.from <= d.date) F = x;
      if (F) used.set(F.name + '|' + F.from, F);
    }
    return { rows, foreignUsed: [...used.values()].sort((a, b) => a.name.localeCompare(b.name, 'de') || a.from.localeCompare(b.from)), rates: ratesIn(rates, year + '-01-01', year + '-12-31'), totals: { nDays: rows.reduce((a, r) => a + r.t.nDays, 0), vma: sum('vma'), km: sum('kmTotal'), kmCost: sum('kmCost'), bahn: sum('bahn'), flug: sum('flug'), other: sum('other'), info: sum('info'), fahrt: sum('fahrt'), refund: sum('refund'), total: sum('total') } };
  }
  /** Ziel für die Streckenberechnung: Hallenadresse, sonst Hallenname + Ort, sonst Ort. */
  function routeTarget(ev) {
    const v = ev.venue || {};
    return String(v.address || [v.name, ev.location].filter(Boolean).join(', ') || ev.location || '').trim();
  }
  /** Google-Maps-Link zum Nachprüfen der Strecke (Auto). */
  const routeLink = (from, to) => 'https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(from) + '&destination=' + encodeURIComponent(to) + '&travelmode=driving';

  const api = {
    DEFAULT_ROLES, STATUS, HOTEL, INVOICE, STATES, MONTHS, WD,
    pad, iso, toDate, toIso, addDays, diffDays, dow, isoWeek, isValidIso, daysInMonth, rangeDays, todayIso, setTimeZone, validZone, deviceTimeZone,
    fmt, fmtY, fmtWd, fmtRange, holidays, easter,
    isActive, firstDay, lastDay, eventDays, roleName, findRole, money, euro, conflicts, worstLevel,
    eventsInYear, sortEvents, weekendKey,
    DEFAULT_CHECKLISTS, CHECKLIST_NAMES, CUSTOM_ROLE_RX, ROLE_MAX, hasTemplate, checklistName, prepTplOf, checklistTemplate, PREP_DISC_DEFAULT, terminOpen, weekendStreak, myRoom, featureOn,
    planShift, planEnd, planDelay, delayText, planRebase, schedSplit, seasonStats, EXTRA_STATUS, cleanExtraIncome, extraIn, MAIL_SECTIONS, TEAM_POSITIONS, MAIL_DEFAULTS, mailSections, mailDefaults, mailRules, officialMail, teamSorted, nights, MSG_DEFAULTS, MSG_VARS, templateMsg, planLines, addMinutes, offText, planSort, planOrder, planTime, ROUND_RE, isRound, planDiscs, DAY_DISC, DAY_DISC_DEFAULT, dayTplOf, dayTplKeys, addRoundFollowers, planDayItems, planWho, planFor, planDone, meLabel, planDayText, planDayPrint, planMatch, planSheetList, planSheetsPrint, pdfLines, parseSchedule, scheduleDays, zpPlanClean, zpSchedGroups, teamLinkUntil, teamLinkActive,
    SHOW_FMT, SHOW_KIND, SHOW_LIM, SHOW_DEF, showGenClean, showGen, showClean, showTimes, showClock, showDur, showLive, showOp, showStClean, showSeeds, showFromZp,
    materialWindow, materialConflicts, eventMaterial, packDue, backDue, invoiceDue, loansDue,
    TIME_RE, CAL_DEFAULTS, calendarDays, venueText, venueMaps, mapsLink,
    REPORT_LEVELS, REPORT_DISCIPLINES, guessLevel, guessDiscipline, reportDate, reportRow, reportTsv, reportDue, checklistOf, dueDate, offsetLabel, checklistRows, checklistSummary,
    TAX_RATES, cleanRates, rateAt, ratesIn, taxNote, FOREIGN_RATES, cleanForeign, foreignNames, travelRange, travelTax, taxEvents, taxSummary, routeTarget, routeLink, dayKind, travelFlag, overnight,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Lib = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
