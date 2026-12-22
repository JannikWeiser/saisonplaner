// Showcaller (Entscheidung 22.12.2026): sekundengenauer Feinablauf je Runde, getrennt vom Tagesablauf, mit Generator
// (Lead-, Boulder- und Speed-Finale), Live-Stand (Weiter / Zurück / Pause / ±30 s) und Bedien-Link für eine andere Person.
// Abgesichert: Generator rechnet wie das Regelwerk (Rotationen, K.-o.-Baum), Eingaben begrenzt, Feinablauf und Bedien-Link
// lassen sich nicht über das Event-Formular überschreiben, Live-Stand verhindert doppeltes Weiterschalten,
// Bedien-Link: nur Eventname + Feinablauf (nie Preise, Notizen, Kontakte, Team, Hotel, Tagesablauf), Passwort nur als Hash,
// Sperre nach Fehlversuchen, aus = sofort zu, abgelaufen nach dem Event, im Clon nicht verfügbar; nichts davon im Druck.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const core = require('../core.js');
const L = require('../public/lib.js');

const sum = (steps) => steps.reduce((a, s) => a + s.sec, 0);
const kinds = (steps, k) => steps.filter((s) => s.kind === k);

// ---------- Generator: Lead-Finale, 8 Finalist:innen, eine Kategorie
let st = L.showGen({ fmt: 'lead', cats: [{ name: 'Damen', n: 8 }] });
assert.strictEqual(kinds(st, 'climb').length, 8, 'je Athlet:in ein Kletter-Schritt');
assert.strictEqual(kinds(st, 'change').length, 7, 'Wechsel zwischen den Athlet:innen');
assert.strictEqual(sum(st), (6 + 5 + 2 + 8 * 6 + 7 * 2 + 2) * 60, 'Besichtigung, Präsentation, Pause, Klettern, Wechsel, Einspruchsfrist');
assert.strictEqual(st[0].text, 'Besichtigung');
assert.ok(st.every((s) => /^[a-z0-9]{4,24}$/.test(s.id)), 'jeder Schritt hat eine Kennung');
// zwei Kategorien gleichzeitig (eigene Routen) → je Startplatz ein gemeinsamer Schritt
st = L.showGen({ fmt: 'lead', mode: 'parallel', cats: [{ name: 'Damen', n: 8, names: ['Anna'] }, { name: 'Herren', n: 6 }] });
assert.strictEqual(kinds(st, 'climb').length, 8);
assert.strictEqual(kinds(st, 'climb')[0].text, 'Damen · Anna / Herren · Athlet:in 1');
assert.strictEqual(kinds(st, 'climb')[7].text, 'Damen · Athlet:in 8', 'nur noch Damen, wenn Herren fertig sind');
// abwechselnd an einer Route → D1, H1, D2, H2 …
st = L.showGen({ fmt: 'lead', mode: 'alt', cats: [{ name: 'D', n: 2 }, { name: 'H', n: 2 }] });
assert.deepStrictEqual(kinds(st, 'climb').map((s) => s.text), ['D · Athlet:in 1', 'H · Athlet:in 1', 'D · Athlet:in 2', 'H · Athlet:in 2']);
// nacheinander → Ergebnis je Kategorie
st = L.showGen({ fmt: 'lead', mode: 'seq', cats: [{ name: 'D', n: 2 }, { name: 'H', n: 2 }] });
assert.deepStrictEqual(kinds(st, 'result').map((s) => s.text), ['Ergebnis & Einspruchsfrist · D', 'Ergebnis & Einspruchsfrist · H']);

// ---------- Boulder World Series: Boulder × Athlet:innen, Besichtigung 2 min je Boulder
st = L.showGen({ fmt: 'bws', mode: 'alt', boulders: 4, cats: [{ name: 'D', n: 6 }, { name: 'H', n: 6 }] });
assert.strictEqual(kinds(st, 'climb').length, 4 * 12);
assert.strictEqual(st[0].sec, 8 * 60, 'Besichtigung 4 × 2 min');
assert.strictEqual(kinds(st, 'climb')[1].text, 'Boulder 1 · H · Athlet:in 1', 'Damen/Herren abwechselnd');
assert.strictEqual(L.showGen({ fmt: 'bws', inspMode: 'all', inspAll: 8, boulders: 3, cats: [{ n: 2 }] })[0].sec, 8 * 60);

// ---------- Boulder Rotation: Rotationen = n + (B − 1) × (1 + r); Person i an Boulder b in Rotation i + (b − 1)(1 + r)
st = L.showGen({ fmt: 'bcl', boulders: 2, rest: 1, interval: 4, pauseSec: 15, cats: [{ name: 'D', n: 3, names: ['A', 'B', 'C'] }] });
const rot = kinds(st, 'climb');
assert.strictEqual(rot.length, 3 + 1 * 2);
assert.deepStrictEqual(rot.map((s) => s.cue), ['B1: A', 'B1: B', 'B1: C · B2: A', 'B2: B', 'B2: C']);
assert.strictEqual(kinds(st, 'change').length, 4, '15 s Pause zwischen den Rotationen');
assert.strictEqual(L.showGen({ fmt: 'bcl', boulders: 4, rest: 0, cats: [{ n: 20 }] }).filter((s) => s.kind === 'climb').length, 23);

// ---------- Speed-Finale: Quote und K.-o.-Baum (Speed 2: Achtel/Viertel/Halb + kleines und großes Finale)
st = L.showGen({ fmt: 'sf', lanes: 2, cats: [{ name: 'D', n: 18 }] });
assert.strictEqual(kinds(st, 'race').length, 8 + 4 + 2 + 2, 'Quote 16 → 16 Läufe');
assert.ok(st.some((s) => s.text === 'Kleines Finale') && st.some((s) => s.text === 'Großes Finale'));
const presAt = st.findIndex((s) => s.kind === 'pres'), small = st.findIndex((s) => s.text === 'Vorstellung · Kleines Finale');
assert.ok(presAt > 0 && presAt < small && !st.slice(presAt, small).some((s) => s.kind === 'race'), 'Präsentation vor den Medal Races');
assert.strictEqual(kinds(L.showGen({ fmt: 'sf', lanes: 4, cats: [{ n: 16 }] }), 'race').length, 4 + 2 + 1, 'Speed 4: 4 + 2 + 1');
assert.strictEqual(kinds(L.showGen({ fmt: 'sf', lanes: 4, cats: [{ n: 40 }] }), 'race').length, 8 + 4 + 2 + 1, 'Speed 4 ab 32: 15 Races');
assert.deepStrictEqual(L.showGen({ fmt: 'sf', cats: [{ n: 3 }] }), [], 'unter 4 kein Finale');
// mit Namen in Quali-Reihenfolge: Paarungen 1–8, 4–5, 2–7, 3–6 (wer sich später trifft, steht nebeneinander)
st = L.showGen({ fmt: 'sf', lanes: 2, cats: [{ n: 8, names: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'] }] });
assert.deepStrictEqual(kinds(st, 'race').slice(0, 4).map((s) => s.cue), ['P1 – P8', 'P4 – P5', 'P2 – P7', 'P3 – P6']);
// abwechselnd: Phasen beider Kategorien hintereinander, nur Wechsel dazwischen, eine Präsentation
st = L.showGen({ fmt: 'sf', mode: 'alt', cats: [{ name: 'D', n: 8 }, { name: 'H', n: 4 }] });
assert.strictEqual(kinds(st, 'pres').length, 1);
assert.ok(!st.some((s) => s.kind === 'pause' && / · H$/.test(s.text) && /Finale/.test(s.text)), 'keine Phasenpause zwischen Damen- und Herren-Finale');

// ---------- Eingaben werden begrenzt
const g = L.showGenClean({ fmt: 'lead', climb: 999, change: -5, intro: 'x', mode: 'evil', cats: Array.from({ length: 9 }, () => ({ name: '<b>' + 'x'.repeat(50), n: 999, names: Array(100).fill('N') })) });
assert.strictEqual(g.climb, 15); assert.strictEqual(g.change, 0); assert.strictEqual(g.intro, 0); assert.strictEqual(g.mode, 'parallel');
assert.strictEqual(g.cats.length, L.SHOW_LIM.cats); assert.strictEqual(g.cats[0].n, L.SHOW_LIM.n); assert.strictEqual(g.cats[0].name.length, 30); assert.strictEqual(g.cats[0].names.length, L.SHOW_LIM.n);
assert.strictEqual(L.showGenClean({ fmt: '__proto__' }), null);
const big = L.showClean({ rounds: Array.from({ length: 20 }, (_, i) => ({ id: 'r' + i + 'xxxx', title: 'R', steps: Array.from({ length: 500 }, () => ({ text: 'a'.repeat(500), sec: 99999, kind: 'evil', fix: '25:00', html: '<x>' })) })) });
assert.strictEqual(big.rounds.length, L.SHOW_LIM.rounds);
assert.ok(big.rounds.reduce((a, r) => a + r.steps.length, 0) <= L.SHOW_LIM.total && big.rounds[0].steps.length === L.SHOW_LIM.steps);
const s0 = big.rounds[0].steps[0];
assert.deepStrictEqual(Object.keys(s0).sort(), ['id', 'kind', 'sec', 'text']);
assert.ok(s0.text.length === L.SHOW_LIM.text && s0.sec === L.SHOW_LIM.sec && s0.kind === 'item');
assert.strictEqual(L.showClean(null), null);
// Thema je Schritt wählbar (Besichtigung, Reinigung, Siegerehrung …); Unbekanntes → Sonstiges
assert.deepStrictEqual(L.showClean({ rounds: [{ steps: [{ kind: 'insp' }, { kind: 'clean' }, { kind: 'ceremony' }, { kind: 'toString' }] }] }).rounds[0].steps.map((x) => x.kind), ['insp', 'clean', 'ceremony', 'item']);
assert.ok(['Besichtigung', 'Präsentation', 'Klettern', 'Wechsel', 'Reinigung', 'Ergebnis', 'Siegerehrung'].every((t) => Object.values(L.SHOW_KIND).includes(t)));

// ---------- Planzeiten: fester Punkt wartet bis zur Uhrzeit
const round = { id: 'abcd1234', date: '2027-05-01', start: '18:00', steps: [{ id: 'a1a1', sec: 600, text: 'A' }, { id: 'b1b1', sec: 60, text: 'B', fix: '18:30' }, { id: 'c1c1', sec: 60, text: 'C' }] };
assert.deepStrictEqual(L.showTimes(round), { at: [0, 1800, 1860], total: 1920 });

// ---------- Live-Bedienung: kein doppeltes Weiterschalten, Pause hält die Zeit an
let live = L.showOp(null, { op: 'start' }, round, 1000).st;
assert.deepStrictEqual([live.idx, live.at, live.done], [0, 1000, false]);
live = L.showOp(live, { op: 'next', from: 0 }, round, 5000).st;
assert.strictEqual(live.idx, 1);
const dup = L.showOp(live, { op: 'next', from: 0 }, round, 5100);
assert.ok(dup.conflict && !dup.st, 'zwei Personen drücken gleichzeitig Weiter → nur einmal');
live = L.showOp(live, { op: 'pause', from: 1 }, round, 10000).st;
live = L.showOp(live, { op: 'resume', from: 1 }, round, 70000).st;
assert.strictEqual(live.at, 65000, 'Pausenzeit zählt nicht mit');
live = L.showOp(live, { op: 'plus', from: 1 }, round, 70000).st;
assert.strictEqual(live.adj, 30);
assert.strictEqual(L.showOp(live, { op: 'minus', from: 1 }, { ...round, steps: [round.steps[0], { ...round.steps[1], sec: 10 }, round.steps[2]] }, 70000).st.adj, 0, 'nie unter 0 Sekunden Restdauer');
live = L.showOp(live, { op: 'next', from: 1 }, round, 80000).st;
live = L.showOp(live, { op: 'next', from: 2 }, round, 90000).st;
assert.ok(live.done && live.idx === 2, 'nach dem letzten Schritt: Runde beendet');
assert.ok(L.showOp(live, { op: 'eval', from: 2 }, round, 1).err);
assert.strictEqual(L.showOp(live, { op: 'stop' }, round, 1).st, null);
const lv = L.showLive(round, { round: round.id, idx: 0, at: 0, adj: 0, paused: 0, started: 0 }, 700000);
assert.strictEqual(lv.remain, -100, '100 s überzogen');
{ // Verzug gegen die Uhrzeit des Plans, fester Punkt mit Puffer; Probelauf an einem anderen Tag: ab dem tatsächlichen Start
  const t0 = L.showClock(round.date, round.start);
  const v = L.showLive(round, { round: round.id, idx: 0, at: t0 + 120000, adj: 0, paused: 0, started: t0 + 120000 }, t0 + 180000);
  assert.strictEqual(v.late, 120, '2 min später gestartet');
  assert.deepStrictEqual([v.nf.fix, v.nf.slack], ['18:30', 1800 - 180 - 540], 'Puffer bis zum festen Punkt');
  const p = L.showLive(round, { round: round.id, idx: 0, at: 5000, adj: 0, paused: 0, started: 5000 }, 65000);
  assert.ok(p.rel && p.late === 0 && !p.nf, 'Probelauf: kein Verzug gegen ein anderes Datum');
}

// ---------- Aus dem Zeitplanrechner
const zr = L.showFromZp({ title: 'Lead Finale', date: '2027-05-01', start: '18:00', fmt: 'lead', mode: 'parallel', cats: [{ name: 'Damen', n: 8 }], p: { climb: 6, change: 2, insp: 6 }, org: { pres: 5, presPause: 2, appeal: 2 } });
assert.deepStrictEqual([zr.title, zr.date, zr.start, zr.gen.fmt, zr.gen.climb, zr.gen.cats[0].n], ['Lead Finale', '2027-05-01', '18:00', 'lead', 6, 8]);
assert.strictEqual(L.showFromZp({ fmt: 'bi', p: { boulders: 5, interval: 5, pauseSec: 15, rest: 1, insp: 0 }, cats: [{ n: 20 }] }).gen.interval, 5);
assert.strictEqual(L.showFromZp({ fmt: 'bfl' }), null, 'Flash-Quali passt nicht in den Showcaller');

// ---------- Server
const today = L.todayIso();
let db = core.normalizeDb({});
const store = {
  async load() { return db; },
  async putEvent(e) { const i = db.events.findIndex((x) => x.id === e.id); if (i >= 0) db.events[i] = e; else db.events.push(e); },
  async delEvent(id) { db.events = db.events.filter((e) => e.id !== id); },
  async putSettings(x) { db.settings = x; }, async replaceAll(n) { db = n; },
  kv: new Map(), async getKv(k) { return this.kv.get(k) || null; }, async putKv(k, v) { this.kv.set(k, v); },
  async getGoogle() { return null; }, async putGoogle() {},
};
const ctx = { store, mode: 'cloud', template: async () => '<script>__DATA__</script>', staticFile: async (p) => new Response('static:' + p) };
const shareCtx = { ...ctx, public: true };
const H = { 'X-Planer': '1', 'Content-Type': 'application/json' };
const call = async (method, p, body, c = ctx) => {
  const r = await core.handle(new Request('https://planer.test' + p, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) }), c);
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
  return { status: r.status, j, t };
};

(async () => {
  let r = await call('POST', '/api/events', {
    name: 'Cup', start: today, end: today, dayRate: 97531, notes: 'GEHEIMNOTIZ', team: [{ id: 'anna1', name: 'TEAMANNA', pos: 'Jury' }],
    hotel: { status: 'self', name: 'GEHEIMHOTEL' }, contact: { name: 'Kontakt', phone: '0170-GEHEIM' },
    plan: [{ id: 'p1', d: today, t: '09:00', text: 'TAGESABLAUFPUNKT' }],
    show: { rounds: [{ id: 'hack0001', title: 'eingeschleust', steps: [] }] },
  });
  const id = r.j.event.id;
  assert.strictEqual(r.j.event.show, null, 'neues Event: kein Feinablauf über das Formular');

  // speichern nur über /show, mit eigenem Stand
  const show = { rounds: [{ id: 'rnd00001', title: 'Lead Finale', date: today, start: '18:00', gen: { fmt: 'lead', cats: [{ name: 'Damen', n: 2, names: ['Athletin Eins'] }] }, steps: L.showGen({ fmt: 'lead', cats: [{ name: 'Damen', n: 2, names: ['Athletin Eins'] }] }) }] };
  r = await call('PUT', `/api/events/${id}/show`, { show, baseRev: 0 });
  assert.strictEqual(r.status, 200);
  const rev0 = db.events[0].rev;
  assert.strictEqual(db.events[0].show.rev, 1);
  assert.strictEqual(db.events[0].show.rounds[0].steps.length, show.rounds[0].steps.length);
  assert.strictEqual((await call('PUT', `/api/events/${id}/show`, { show, baseRev: 0 })).status, 409, 'älterer Stand → Konflikt');
  assert.strictEqual(db.events[0].rev, rev0, 'Event-Stand bleibt – kein Konflikt mit dem offenen Event-Formular');
  // Event-Formular überschreibt Feinablauf und Bedien-Link nie
  r = await call('PUT', `/api/events/${id}`, { name: 'Cup neu', show: null, showLink: { token: 'x'.repeat(40), salt: 'a', hash: 'a', iter: 1 } });
  assert.strictEqual(db.events[0].show.rounds.length, 1);
  assert.strictEqual(db.events[0].showLink, null);

  // Live (eigener Planer)
  r = await call('POST', `/api/events/${id}/show/live`, { op: 'start', round: 'rnd00001' });
  assert.strictEqual(r.j.live.idx, 0);
  r = await call('POST', `/api/events/${id}/show/live`, { op: 'next', from: 0 });
  assert.strictEqual(r.j.live.idx, 1);
  r = await call('POST', `/api/events/${id}/show/live`, { op: 'next', from: 0 });
  assert.strictEqual(r.status, 409, 'zweites Weiter vom alten Stand');
  assert.strictEqual(r.j.live.idx, 1, 'Antwort enthält den aktuellen Stand');
  assert.strictEqual((await call('GET', `/api/events/${id}/show/live`)).j.live.idx, 1);
  assert.strictEqual((await call('POST', `/api/events/${id}/show/live`, { op: 'start', round: 'gibtsnicht' })).status, 400);

  // Bedien-Link: nur über eigene Schnittstelle, Passwort nur als Hash
  assert.strictEqual((await call('POST', `/api/events/${id}/showlink`, { password: 'kurz' })).status, 400);
  r = await call('POST', `/api/events/${id}/showlink`, { password: 'show-geheim-123' });
  const token = r.j.event.showLink.token;
  assert.match(token, /^[A-Za-z0-9_-]{30,64}$/);
  assert.ok(!/"salt"|"hash"/.test(r.t) && !/"salt"|"hash"/.test((await call('GET', '/api/data')).t), 'Hash nie im Browser');
  assert.ok(!JSON.stringify(db.events[0]).includes('show-geheim-123'));
  await call('PUT', `/api/events/${id}`, { name: 'Cup', showLink: null });
  assert.strictEqual(db.events[0].showLink.token, token, 'Formular kann den Link nicht abschalten');

  // Seite (öffentlicher Teilen-Worker)
  assert.strictEqual((await call('GET', `/teilen/show/${token}`, undefined, shareCtx)).t, 'static:/teilen/show.html');
  assert.strictEqual((await call('GET', '/teilen/show.js', undefined, shareCtx)).t, 'static:/teilen/show.js');
  assert.strictEqual((await call('GET', '/teilen/showlive.js', undefined, shareCtx)).t, 'static:/showlive.js');
  assert.strictEqual((await call('GET', `/api/events/${id}/show/live`, undefined, shareCtx)).status, 404, 'Planer-Schnittstelle nicht über den Teilen-Worker');
  const sapi = (b) => call('POST', `/teilen/sapi/${token}`, b, shareCtx);
  assert.strictEqual((await call('POST', `/teilen/sapi/${'y'.repeat(40)}`, { password: 'show-geheim-123' }, shareCtx)).status, 403, 'unbekannter Link');
  assert.strictEqual((await sapi({ password: 'falsch' })).status, 403);
  assert.strictEqual((await sapi({})).status, 403, 'ohne Passwort und Sitzung');
  r = await sapi({ password: 'show-geheim-123' });
  assert.strictEqual(r.status, 200);
  const session = r.j.session;
  assert.ok(session && r.j.rounds.length === 1 && r.j.live.idx === 1);
  for (const bad of ['97531', 'GEHEIMNOTIZ', 'GEHEIMHOTEL', '0170-GEHEIM', 'TEAMANNA', 'TAGESABLAUFPUNKT', '"salt"', '"hash"', '"gen"', 'show-geheim'])
    assert.ok(!r.t.includes(bad), 'Bedien-Link zeigt ' + bad);
  assert.deepStrictEqual(Object.keys(r.j).sort(), ['kind', 'live', 'name', 'now', 'owner', 'rev', 'rounds', 'session', 'until']);
  assert.ok(r.t.includes('Athletin Eins'), 'Namen der Startenden gehören zum Feinablauf');
  // bedienen mit Sitzung; Ablauf nur bei Änderung mitgeschickt
  r = await sapi({ session, rev: 1, op: 'next', from: 1 });
  assert.strictEqual(r.j.live.idx, 2);
  assert.ok(!('rounds' in r.j), 'unveränderter Ablauf wird nicht erneut geschickt');
  r = await sapi({ session, rev: 1, op: 'next', from: 1 });
  assert.strictEqual(r.status, 409);
  assert.strictEqual((await sapi({ session: 'x.y', op: 'next', from: 2 })).status, 401, 'gefälschte Sitzung');
  assert.strictEqual(db.events[0].show.rounds[0].steps.length, show.rounds[0].steps.length, 'Bedienen ändert den Ablauf nie');
  // Sperre nach 5 Fehlversuchen (auch das richtige Passwort hilft dann nicht)
  for (let i = 0; i < 5; i++) await sapi({ password: 'falsch' + i });
  assert.strictEqual((await sapi({ password: 'falsch-6' })).status, 429);
  assert.strictEqual((await sapi({ password: 'show-geheim-123' })).status, 429);
  store.kv.delete('showfail:' + token);
  // neues Passwort beendet Sitzungen
  await call('POST', `/api/events/${id}/showlink`, { password: 'show-neu-4567' });
  assert.strictEqual((await sapi({ session })).status, 401);
  assert.strictEqual(db.events[0].showLink.token, token, 'Link bleibt gleich');
  // ausschalten → sofort zu
  await call('DELETE', `/api/events/${id}/showlink`);
  assert.strictEqual((await sapi({ password: 'show-neu-4567' })).status, 403);
  // abgelaufen (2 Tage nach dem Event)
  await call('POST', `/api/events/${id}/showlink`, { password: 'show-neu-4567' });
  const t2 = db.events[0].showLink.token;
  db.events[0] = { ...db.events[0], start: '2020-01-01', end: '2020-01-01' };
  assert.strictEqual((await call('POST', `/teilen/sapi/${t2}`, { password: 'show-neu-4567' }, shareCtx)).status, 410);
  assert.strictEqual((await call('POST', `/api/events/${id}/showlink`, { password: 'show-neu-4567' })).status, 400, 'nach dem Event nicht neu freischaltbar');

  // nie im Druck
  const ph = core.printHtml('<script>__DATA__</script>', db, 2020, true);
  assert.ok(!ph.includes('Athletin Eins') && !ph.includes(t2));

  // Clon (mehrere Personen): kein Bedien-Link
  const multi = { ...ctx, multiUser: true };
  assert.strictEqual((await call('POST', `/api/events/${id}/showlink`, { password: 'show-neu-4567' }, multi)).status, 404);
  assert.strictEqual((await call('POST', `/teilen/sapi/${t2}`, { password: 'show-neu-4567' }, { ...shareCtx, multiUser: true })).status, 403);

  // Event gelöscht → Live-Stand weg
  await call('DELETE', `/api/events/${id}`);
  assert.strictEqual(store.kv.get('show:' + id), null);

  // Oberfläche: Nutzertext immer maskiert, keine fremden Adressen
  const pub = (f) => fs.readFileSync(path.join(__dirname, '../public', f), 'utf8');
  for (const f of ['showlive.js', 'showcaller.js', 'teilen/show.js']) {
    const js = pub(f);
    assert.ok(!/https?:\/\/(?!localhost)/.test(js.replace(/\/\/.*$/gm, '')), 'keine fremden Adressen in ' + f);
    assert.ok(!/innerHTML\s*=\s*[^`'";]*\b(text|cue|title|name)\b/.test(js), 'kein unmaskierter Text in ' + f);
    assert.ok(!/\bon[a-z]+="/.test(js) && !/style="/.test(js), 'CSP: keine Inline-Handler oder -Styles in ' + f);
  }
  assert.ok(!/fetch\(/.test(pub('showlive.js')), 'Live-Bildschirm lädt selbst nichts');
  assert.ok(/sessionStorage/.test(pub('teilen/show.js')) && !/localStorage/.test(pub('teilen/show.js')), 'Sitzung nur im Tab');
  console.log('showcaller ok');
})().catch((e) => { console.error(e); process.exit(1); });
