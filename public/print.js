'use strict';
/* Druckansicht für den PDF-Export (wird von Headless-Chrome gerendert). */
(function () {
  const L = window.Lib;
  const D = JSON.parse(document.getElementById('data').textContent);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  if (D.kind === 'steuer') return taxPage();
  const y = D.year, st = D.settings, P = D.prices;
  const evs = L.sortEvents(L.eventsInYear(D.events, y));
  const bls = D.blockers.filter((b) => b.end >= y + '-01-01' && b.start <= y + '-12-31').sort((a, b) => (a.start < b.start ? -1 : 1));
  const conf = L.conflicts(D.events, D.blockers);
  const hol = L.holidays(y, st.state);
  const stand = new Date(D.generated).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

  // ---------- Seite 1: Jahresübersicht
  const perDay = {};
  const put = (d, it) => (perDay[d] = perDay[d] || []).push(it);
  for (const ev of evs) L.eventDays(ev).forEach((d, i) => put(d.date, { ev, kind: d.kind, first: i === 0 }));
  const blk = {};
  for (const b of bls) L.rangeDays(b.start, b.end).forEach((d) => { put(d, { b }); blk[d] = b.soft ? (blk[d] || 'soft') : 'hard'; });
  const order = { zusage: 1, angefragt: 2, info: 3 };

  let grid = '<table class="year"><thead><tr>' + L.MONTHS.map((m) => `<th>${m}</th>`).join('') + '</tr></thead><tbody>';
  for (let d = 1; d <= 31; d++) {
    grid += '<tr>';
    for (let m = 1; m <= 12; m++) {
      if (d > L.daysInMonth(y, m)) { grid += '<td class="nx"></td>'; continue; }
      const date = L.iso(y, m, d), w = L.dow(date), h = hol[date];
      const cls = [];
      if (w === 0 || w === 6) cls.push('we');
      if (blk[date] === 'hard') cls.push('blk'); else if (blk[date] === 'soft') cls.push('blk-soft');
      const items = (perDay[date] || []).sort((p, q) => (p.b ? 0 : order[p.ev.status]) - (q.b ? 0 : order[q.ev.status]));
      let inner = '';
      for (const it of items) {
        if (it.b) { inner += `<span class="chip blocker ${it.b.soft ? 'soft' : ''}">${esc(it.b.reason)}</span>`; continue; }
        const warn = P && L.isActive(it.ev) && (conf.byEvent[it.ev.id] || []).length;
        inner += `<span class="chip ${it.ev.status} ${it.kind === 'aufbau' ? 'aufbau' : ''} ${it.first ? '' : 'cont'}">${warn ? '⚠ ' : ''}${it.kind === 'aufbau' ? 'Aufbau · ' : ''}${esc(it.ev.name)}</span>`;
      }
      if (!items.length && h) inner = `<span class="hol hint">${esc(h.name)}</span>`;
      grid += `<td class="${cls.join(' ')}"><div class="cell"><span class="dn">${d}</span><span class="wd">${L.WD[w]}</span><span class="items">${inner}</span>${w === 1 ? `<span class="kw">${L.isoWeek(date)}</span>` : ''}</div></td>`;
    }
    grid += '</tr>';
  }
  grid += '</tbody></table>';

  const legend = `<div class="legend"><span class="lg zusage">Zusage</span><span class="lg angefragt">Angefragt</span><span class="lg info">Kalenderinfo</span>
    <span class="lg blocker">${P ? 'Blocker' : 'Nicht verfügbar'}</span><span class="lg soft">Evtl. belegt</span><span class="lg aufbau">Aufbautag</span>
    <span class="lg we">Wochenende</span><span class="kwh">Zahl am Montag = KW</span></div>`;

  // ---------- Seite 2+: Liste
  const active = evs.filter(L.isActive);
  const sum = (arr) => arr.reduce((s, e) => s + L.money(e, st).total, 0);
  const z = evs.filter((e) => e.status === 'zusage'), a = evs.filter((e) => e.status === 'angefragt');
  const head = ['Datum', 'Event', 'Ort', 'Rolle', 'Status', 'Hotel'].concat(P ? ['Ansprechpartner', 'Rechnung', 'Betrag'] : []);
  let rows = '', lastMonth = '';
  for (const ev of evs) {
    const mon = L.firstDay(ev).slice(0, 7);
    if (mon !== lastMonth) { lastMonth = mon; rows += `<tr class="month"><td colspan="${head.length}">${L.MONTHS[Number(mon.slice(5)) - 1]}</td></tr>`; }
    const m = L.money(ev, st), act = L.isActive(ev), c = ev.contact;
    const warns = P ? (conf.byEvent[ev.id] || []).map((x) => `<div class="warn">⚠ ${esc(x.text)}</div>`).join('') : '';
    rows += `<tr class="${ev.status}">
      <td class="date">${L.fmtRange(ev.start, L.lastDay(ev))}${ev.aufbauDays ? `<div class="sub">Aufbau ab ${L.fmtWd(L.firstDay(ev))}</div>` : ''}${ev.anreise ? `<div class="sub">Anreise ${L.fmtWd(L.addDays(L.firstDay(ev), -1))}</div>` : ''}</td>
      <td><b>${esc(ev.name)}</b>${warns}</td>
      <td>${esc(ev.location)}</td>
      <td>${act ? esc(L.roleName(ev, st)) : ''}</td>
      <td><span class="st ${ev.status}">${L.STATUS[ev.status].label}</span></td>
      <td>${act && ev.hotel.status !== 'none' ? esc(L.HOTEL[ev.hotel.status]) + (ev.hotel.name ? `<div class="sub">${esc(ev.hotel.name)}</div>` : '') : ''}</td>
      ${P ? `<td>${esc(c.name)}${c.phone || c.email ? `<div class="sub">${esc([c.phone, c.email].filter(Boolean).join(' · '))}</div>` : ''}</td>
      <td>${ev.status === 'zusage' ? esc(L.INVOICE[ev.invoice]) : ''}</td>
      <td class="num">${act && m.roleMissing && !m.rateOverridden ? '<span class="sub">Rolle offen</span>' : act ? L.euro(m.total) + `<div class="sub">${m.days}×${L.euro(m.dayRate)}${m.aufbauDays ? ` + ${m.aufbauDays}×${L.euro(m.aufbauRate)}` : ''}${ev.anreise ? ` + ${L.euro(m.anreiseFee)}` : ''}</div>` : ''}</td>` : ''}
    </tr>`;
  }
  const list = `<table class="list"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows || `<tr><td colspan="${head.length}">Keine Events.</td></tr>`}</tbody></table>`;

  const blockList = bls.length ? `<h2>${P ? 'Blocker' : 'Nicht verfügbar'}</h2><table class="list small"><tbody>${bls.map((b) =>
    `<tr><td class="date">${L.fmtRange(b.start, b.end)}</td><td>${esc(b.reason)}</td></tr>`).join('')}</tbody></table>` : '';

  let money = '';
  if (P) {
    const xs = L.extraIn(st, y), xsum = (st2, m) => xs.filter((x) => x.status === st2 && (!m || Number(x.date.slice(5, 7)) === m)).reduce((s, x) => s + x.amount, 0);
    const mrows = L.MONTHS.map((name, i) => {
      const inM = active.filter((e) => Number(e.start.slice(5, 7)) === i + 1 && e.start.startsWith(y));
      const zz = sum(inM.filter((e) => e.status === 'zusage')) + xsum('fest', i + 1), aa = sum(inM.filter((e) => e.status === 'angefragt')) + xsum('moeglich', i + 1);
      return zz || aa ? `<tr><td>${name}</td><td class="num">${L.euro(zz)}</td><td class="num">${aa ? L.euro(aa) : ''}</td></tr>` : '';
    }).join('');
    const xList = xs.length ? `<h2>Weitere Einnahmen ${y}</h2><table class="list small money"><thead><tr><th>Datum</th><th>Bezeichnung</th><th>Status</th><th class="num">Betrag</th></tr></thead>
      <tbody>${xs.map((x) => `<tr><td>${L.fmtWd(x.date)}</td><td>${esc(x.name)}</td><td>${esc(L.EXTRA_STATUS[x.status])}</td><td class="num">${L.euro(x.amount)}</td></tr>`).join('')}</tbody></table>` : '';
    money = `<h2>Einnahmen ${y} (brutto${xs.length ? ', inkl. weiterer Einnahmen' : ''})</h2><table class="list small money"><thead><tr><th>Monat</th><th class="num">Zusagen</th><th class="num">Angefragt</th></tr></thead>
      <tbody>${mrows}</tbody><tfoot><tr><td>Summe</td><td class="num">${L.euro(sum(z) + xsum('fest'))}</td><td class="num">${L.euro(sum(a) + xsum('moeglich'))}</td></tr></tfoot></table>` + xList;
  }

  document.title = `Saisonplanung ${y}`;
  document.getElementById('root').innerHTML = `
    <section class="page landscape">
      <header class="ph"><h1>Saisonplanung ${y}</h1><div class="meta">${z.length} Zusagen · ${a.length} angefragt${P ? ' · ' + L.euro(sum(z) + L.extraIn(st, y).filter((x) => x.status === 'fest').reduce((s, x) => s + x.amount, 0)) + ' zugesagt' : ''} · Stand ${stand}</div></header>
      ${legend}${grid}
    </section>
    <section class="page list-page">
      <header class="ph"><h1>Termine ${y}</h1><div class="meta">Stand ${stand}</div></header>
      ${list}
      <div class="two">${money ? `<div>${money}</div>` : ''}<div>${blockList}</div></div>
    </section>`;

  if (new URLSearchParams(location.search).get('autoprint') === '1') setTimeout(() => window.print(), 300);
  // ---------- Reisekosten (Steuer)
  function taxPage() {
    const { rows, totals, foreignUsed } = L.taxSummary(D.events, D.year, D.rates, D.foreign);
    const e2 = (n) => (Number(n) || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
    const stand = new Date(D.generated).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const body = rows.map(({ ev, t }) => `<tr>
      <td class="date">${L.fmtY(t.from)}${t.to !== t.from ? ' – ' + L.fmtY(t.to) : ''}</td>
      <td><b>${esc(ev.name)}</b>${ev.location ? `<div class="sub">${esc(ev.location)}</div>` : ''}<div class="sub">${t.daily ? 'Tagesreisen' : 'mit Übernachtung'}${t.abroad ? ' · Ausland: ' + esc(t.country) : ''}</div></td>
      <td class="num">${t.nDays}</td>
      <td class="num">${e2(t.vma)}<div class="sub">${t.manual ? 'eigener Betrag' : t.cuts.length ? 'gekürzt: ' + t.cuts.join(', ') : ''}</div></td>
      <td class="num">${t.km ? t.kmTotal + ' km<div class="sub">' + (t.kmReplaced ? 'durch Ticket ersetzt' : (t.trips > 1 ? t.trips + ' Fahrten · ' : '') + (t.kmRate !== null ? e2(t.kmRate) + '/km · ' : '') + e2(t.kmCost)) + '</div>' : ''}</td>
      <td class="num">${t.bahn ? e2(t.bahn) : ''}</td><td class="num">${t.flug ? e2(t.flug) : ''}</td><td class="num">${t.other ? e2(t.other) : ''}</td>
      <td class="num">${t.refund ? '−' + e2(t.refund) : ''}</td><td class="num"><b>${e2(t.total)}</b></td></tr>`).join('');
    const days = rows.map(({ ev, t }) => t.manual
      ? `<tr><td class="date">${L.fmtY(t.from)} – ${L.fmtY(t.to)}</td><td>${esc(ev.name)}</td><td>eigener Betrag</td><td></td><td></td><td class="num">${e2(t.vma)}</td></tr>`
      : t.days.map((d, i) => `<tr><td class="date">${L.fmtWd(d.date)}</td><td>${i === 0 ? esc(ev.name) : ''}</td>
        <td>${esc(L.dayKind(t, i) + (t.abroad ? ' · ' + t.country : ''))}</td>
        <td class="num">${e2(d.base)}</td><td class="num">${d.cut ? '−' + e2(d.cut) : ''}</td><td class="num">${e2(d.amount)}</td></tr>`).join('')).join('');
    const note = esc(L.taxNote(D.rates, D.year, foreignUsed));
    document.title = `Reisekosten ${D.year}`;
    document.getElementById('root').innerHTML = `
      <section class="page list-page">
        <header class="ph"><h1>Reisekosten ${D.year}</h1><div class="meta">${rows.length} Reisen · ${totals.nDays} Tage · Stand ${stand}</div></header>
        <table class="list"><thead><tr><th>Reise</th><th>Event</th><th class="num">Tage</th><th class="num">Verpflegung</th><th class="num">Pkw</th><th class="num">Bahn*</th><th class="num">Flug*</th><th class="num">Sonstiges*</th><th class="num">Erstattet</th><th class="num">Summe</th></tr></thead>
        <tbody>${body || '<tr><td colspan="10">Keine Reisen in diesem Jahr.</td></tr>'}</tbody>
        <tfoot><tr><td>Summe</td><td></td><td class="num">${totals.nDays}</td><td class="num">${e2(totals.vma)}</td><td class="num">${totals.km ? totals.km + ' km<div class="sub">' + e2(totals.kmCost) + '</div>' : ''}</td><td class="num">${e2(totals.bahn)}</td><td class="num">${e2(totals.flug)}</td><td class="num">${e2(totals.other)}</td><td class="num">${totals.refund ? '−' + e2(totals.refund) : ''}</td><td class="num"><b>${e2(totals.total)}</b></td></tr></tfoot></table>
        <p class="note">Verpflegungspauschalen ${e2(totals.vma)} · km-Pauschale ${e2(totals.fahrt)}${totals.refund ? ' · abzüglich Erstattungen ' + e2(totals.refund) : ''}${totals.info ? ` · * nur nachrichtlich (Ausgaben im Buchhaltungstool, nicht in der Summe): ${e2(totals.info)}` : ''}</p>
        <p class="note">${note}</p>
      </section>
      <section class="page list-page">
        <header class="ph"><h1>Verpflegung je Tag ${D.year}</h1><div class="meta">Stand ${stand}</div></header>
        <table class="list small"><thead><tr><th>Datum</th><th>Event</th><th>Art</th><th class="num">Pauschale</th><th class="num">Kürzung</th><th class="num">Betrag</th></tr></thead>
        <tbody>${days}</tbody><tfoot><tr><td>Summe</td><td></td><td></td><td></td><td></td><td class="num"><b>${e2(totals.vma)}</b></td></tr></tfoot></table>
      </section>`;
    if (new URLSearchParams(location.search).get('autoprint') === '1') setTimeout(() => window.print(), 300);
  }
})();
