/* Zeitplanrechner – reine Rechenlogik (ohne DOM).
   Läuft im Browser als window.ZP und in Node per require (Tests).
   Grundlage: DAV Nationales Regelwerk Klettern 27.1 (Allgemein 6.4/6.5, Anhang A Lead, B Speed, C Bouldern). */
(function (root) {
  'use strict';

  // ---------- Grenzen (Import, Eingaben)
  const LIMITS = { bytes: 200000, name: 80, text: 120, title: 80, cat: 30, days: 7, blocks: 60, cats: 8, n: 500, hide: 300 };

  const DISC = { lead: 'Lead', boulder: 'Bouldern', speed: 'Speed' };
  const PHASES = { quali: 'Qualifikation', semi: 'Halbfinale', final: 'Finale' };
  const FORMATS = {
    lead: { disc: 'lead', label: 'Lead' },
    bi: { disc: 'boulder', label: 'Bouldern – Intervall' },
    bws: { disc: 'boulder', label: 'Bouldern – World Series Finale' },
    bcl: { disc: 'boulder', label: 'Bouldern – Classic Finale' },
    bfl: { disc: 'boulder', label: 'Bouldern – Flash (Sets)' },
    bjam: { disc: 'boulder', label: 'Bouldern – JAM' },
    sq: { disc: 'speed', label: 'Speed – Qualifikation' },
    sf: { disc: 'speed', label: 'Speed – Finale (K.-o.)' },
  };
  const MODES = { parallel: 'gleichzeitig', seq: 'nacheinander', alt: 'abwechselnd an einer Wand' };
  const ALT_OK = { bws: true, sf: true };

  const v = (x) => (typeof x === 'function' ? x : () => x);
  const INSP_MODE = { k: 'inspMode', label: 'Besichtigung', type: 'select', options: [['per', 'je Boulder'], ['all', 'alle Boulder gleichzeitig']], def: 'per' };
  const INSP_PER = { k: 'inspPer', label: 'Besichtigung je Boulder', unit: 'min', min: 0, max: 10, step: 0.5, def: 2, show: (p) => p.inspMode !== 'all', hint: 'Regelwerk Boulder 4.9: 2 min je Boulder' };
  const INSP_ALL = { k: 'inspAll', label: 'Besichtigung gesamt', unit: 'min', min: 0, max: 30, step: 0.5, def: 8, show: (p) => p.inspMode === 'all', hint: 'Alternative nach Boulder 4.9: 8 min für alle' };

  // Eingabefelder je Format (mit Vorbelegung aus dem Regelwerk); ph = Runde
  const PARAMS = {
    lead: [
      { k: 'climb', label: 'Kletterzeit', unit: 'min', min: 1, max: 15, step: 0.5, def: 6, hint: 'Lead 2.1: 6 min' },
      { k: 'change', label: 'Wechselzeit', unit: 'min', min: 0, max: 15, step: 0.5, def: 2 },
      { k: 'routes', label: 'Routen', type: 'select', options: [[1, '1 Route'], [2, '2 Routen (versetzt)']], def: (ph) => (ph === 'quali' ? 2 : 1) },
      { k: 'insp', label: 'Besichtigung', unit: 'min', min: 0, max: 30, step: 0.5, def: (ph) => (ph === 'quali' ? 0 : 6), hint: '0 = Flash (Routendemo), On Sight: 6 min (Lead 4.8)' },
      { k: 'cleanEvery', label: 'Reinigung alle', unit: 'Startende', min: 1, max: 200, step: 1, def: 20, hint: 'erst bei mehr als 22 Startenden (Lead 4.3)' },
      { k: 'cleanDur', label: 'Reinigung dauert', unit: 'min', min: 0, max: 30, step: 0.5, def: 5 },
    ],
    bi: [
      { k: 'boulders', label: 'Boulder', unit: '', min: 1, max: 10, step: 1, def: (ph) => (ph === 'quali' ? 5 : 4) },
      { k: 'interval', label: 'Intervall', unit: 'min', min: 1, max: 10, step: 0.5, def: 5, hint: 'DM 5 min, Jugendcup 4 min' },
      { k: 'pauseSec', label: 'Pause nach jedem Intervall', unit: 's', min: 0, max: 120, step: 5, def: 15, hint: 'Boulder 4.4: 15 s' },
      { k: 'rest', label: 'Ruheintervall nach jedem Boulder', unit: '', min: 0, max: 5, step: 1, def: 1, hint: '1 = nach jedem Boulder ein Intervall Pause; in der Zeit klettert schon die nächste Person' },
      { k: 'insp', label: 'Besichtigung', unit: 'min', min: 0, max: 30, step: 0.5, def: 0, hint: 'z. B. 8 min im Jugendcup-Finale' },
    ],
    bws: [
      { k: 'boulders', label: 'Boulder', unit: '', min: 1, max: 10, step: 1, def: 4 },
      { k: 'max', label: 'Zeit je Versuch (max.)', unit: 'min', min: 1, max: 10, step: 0.5, def: 4 },
      { k: 'change', label: 'Wechsel/Übergang', unit: 'min', min: 0, max: 10, step: 0.5, def: 1 },
      INSP_MODE, INSP_PER, INSP_ALL,
    ],
    bcl: [
      { k: 'boulders', label: 'Boulder', unit: '', min: 1, max: 10, step: 1, def: 4 },
      { k: 'max', label: 'Intervall (max.)', unit: 'min', min: 1, max: 10, step: 0.5, def: 4 },
      { k: 'pauseSec', label: 'Pause nach jedem Intervall', unit: 's', min: 0, max: 120, step: 5, def: 15 },
      { k: 'rest', label: 'Ruheintervall nach jedem Boulder', unit: '', min: 0, max: 5, step: 1, def: 1, hint: '1 = nach jedem Boulder ein Intervall Pause' },
      INSP_MODE, INSP_PER, INSP_ALL,
    ],
    bfl: [
      { k: 'boulders', label: 'Boulder gesamt', unit: '', min: 1, max: 12, step: 1, def: 6, hint: 'FLASH 4–6 (Boulder Tabelle 3), DJC 2 × 3. Aufteilung möglichst gleich: 5 Boulder in 2 Sets = 3 + 2' },
      { k: 'sets', label: 'Sets', unit: '', min: 1, max: 3, step: 1, def: 2, hint: 'Feld wird in gleich große Gruppen geteilt, jede beginnt an einem anderen Set' },
      { k: 'interval', label: 'Intervall', unit: 'min', min: 1, max: 10, step: 0.5, def: 4, hint: '4 oder 5 min fix' },
      { k: 'pauseSec', label: 'Pause nach jedem Intervall', unit: 's', min: 0, max: 120, step: 5, def: 15 },
      { k: 'rest', label: 'Ruheintervall nach jedem Boulder', unit: '', min: 0, max: 5, step: 1, def: 1, hint: '1 = B1, Pause, B2, Pause, B3 – in der Pause klettert schon die nächste Person' },
      { k: 'recovery', label: 'Erholung zwischen den Sets', unit: 'Intervalle', min: 0, max: 10, step: 1, def: 3, hint: 'Boulder 4.7 C: mindestens 3' },
      { k: 'setMode', label: 'Ablauf der Sets', type: 'select', options: [['stag', 'versetzt'], ['seq', 'nacheinander']], def: 'stag', hint: 'Regelwerk: Startreihenfolge zufällig/versetzt – jede Gruppe beginnt an einem anderen Set' },
    ],
    bjam: [
      { k: 'total', label: 'Gesamtdauer', unit: 'min', min: 5, max: 600, step: 5, def: 120, hint: 'beim JAM fest vorgegeben' },
    ],
    sq: [
      { k: 'lanes', label: 'Bahnen', type: 'select', options: [[2, 'Speed 2'], [4, 'Speed 4']], def: 2 },
      { k: 'runs', label: 'Läufe je Athlet:in', unit: '', min: 1, max: 4, step: 1, def: 2, hint: 'Speed B 2.2: je ein Lauf auf jeder Bahn (Speed 2: 2, Speed 4: 4)' },
      { k: 'race', label: 'Zeit pro Lauf inkl. Wechsel', unit: 'min', min: 0.5, max: 10, step: 0.5, def: 1 },
    ],
    sf: [
      { k: 'lanes', label: 'Bahnen', type: 'select', options: [[2, 'Speed 2'], [4, 'Speed 4']], def: 2 },
      { k: 'race', label: 'Zeit pro Race inkl. Wechsel', unit: 'min', min: 0.5, max: 10, step: 0.5, def: 1 },
      { k: 'stagePause', label: 'Pause zwischen den Phasen', unit: 'min', min: 0, max: 30, step: 0.5, def: 3 },
      { k: 'presAt', label: 'Präsentation', type: 'select', options: [['medal', 'vor den Medal Races'], ['semi', 'vor dem Halbfinale'], ['start', 'vor Rundenbeginn']], def: 'medal', hint: 'Speed B 4.5; Dauer unter „Zeiten rund um die Runde“' },
      { k: 'finalOrder', label: 'Reihenfolge der Finals', type: 'select', options: [['cat', 'je Kategorie: kleines → großes Finale'], ['mixed', 'erst alle kleinen, dann alle großen Finals']], def: 'cat', show: (p, b) => +p.lanes === 2 && (!b || (b.mode === 'alt' && b.cats.length > 1)), hint: 'nur bei „abwechselnd“' },
    ],
  };

  // Isolation nur im Halbfinale und Finale (Speed ohne); in der Qualifikation nur „Aufwärmbereich öffnet“
  const hasIso = (fmt, phase) => phase !== 'quali' && FORMATS[fmt].disc !== 'speed';
  const openText = (fmt, phase) => (hasIso(fmt, phase) ? 'Isolationszone öffnet' : 'Aufwärmbereich öffnet');
  // Besichtigung bei mehreren Kategorien, die nicht alle gleichzeitig beginnen
  const PRES_GROUPS = { each: 'vor jedem späteren Start', once: 'nur einmal am Anfang (für alle)' };
  const INSP_GROUPS = { cat: 'je Kategorie (direkt vor ihrem Start)', wave: 'je Durchgang (gemeinsam für die, die zusammen starten)', all: 'gemeinsam vorab (einmal für alle)' };
  const ORG = [
    { k: 'warm', label: 'Aufwärmbereich öffnet', labelIso: 'Isolationszone öffnet', unit: 'min vor Start', min: 0, max: 300, step: 5, def: 90, hint: '6.4 A: 90 min, nie später als 60' },
    { k: 'iso', label: 'Isolationszone schließt', unit: 'min vor Start', min: 0, max: 300, step: 5, def: 30, optional: true, hint: 'leer = keine Isolation (Flash/Speed). 6.4 B: spätestens 30 min vorher' },
    { k: 'pres', label: 'Präsentation', unit: 'min', min: 0, max: 30, step: 1, def: 5, hint: '0 = keine Präsentation' },
    { k: 'presPause', label: 'Pause nach Präsentation', unit: 'min', min: 0, max: 30, step: 0.5, def: 2, hint: '6.4 C: mindestens 2 min' },
    { k: 'appeal', label: 'Einspruchsfrist nach Ergebnis', unit: 'min', min: 0, max: 60, step: 1, def: 5, hint: '5 min, im Finale (Medaillenphase) 2 min' },
  ];

  // ---------- Hilfen
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const toMin = (t) => { const m = TIME_RE.exec(String(t || '')); return m ? +m[1] * 60 + +m[2] : null; };
  const pad = (n) => String(n).padStart(2, '0');
  // Ganze Minuten; über Mitternacht weiter gezählt (24:10 → 00:10, wird gesondert gewarnt)
  const hhmm = (min) => { const m = ((Math.round(min) % 1440) + 1440) % 1440; return pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
  const num = (x) => { const r = Math.round(x * 100) / 100; return String(r).replace('.', ','); };
  const ceil = (x) => Math.ceil(x - 1e-9);
  const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const dateLabel = (d) => {
    if (!DATE_RE.test(d || '')) return '';
    const [y, m, dd] = d.split('-').map(Number);
    const wd = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
    return WD[wd] + ', ' + pad(dd) + '.' + pad(m) + '.' + y;
  };
  const ID_RE = /^[a-z0-9]{4,24}$/;
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

  // ---------- Vorbelegung
  function defaults(fmt, phase) {
    const p = {};
    for (const f of PARAMS[fmt] || []) p[f.k] = v(f.def)(phase);
    return p;
  }
  function orgDefaults(fmt, phase, p) {
    const final = phase === 'final';
    const iso = hasIso(fmt, phase) ? 30 : null;
    return { warm: 90, iso, pres: final ? 5 : 0, presPause: 2, appeal: final ? 2 : 5 };
  }
  const defPhase = (fmt) => (fmt === 'sf' || fmt === 'bws' || fmt === 'bcl' ? 'final' : 'quali');
  const defMode = (fmt) => (ALT_OK[fmt] ? 'alt' : fmt.charAt(0) === 's' ? 'seq' : 'parallel');
  function newRound(fmt, phase, cats) {
    fmt = FORMATS[fmt] ? fmt : 'lead';
    phase = PHASES[phase] ? phase : defPhase(fmt);
    const p = defaults(fmt, phase);
    return { id: uid(), kind: 'round', fmt, phase, title: '', cats: cats || [{ name: 'Damen', n: 20 }, { name: 'Herren', n: 20 }], mode: defMode(fmt), tracks: 0, p, org: orgDefaults(fmt, phase, p), fix: '' };
  }
  const newItem = (text, dur, fix) => ({ id: uid(), kind: 'item', text: text || 'Programmpunkt', dur: dur == null ? 30 : dur, fix: fix || '' });
  const newDay = (date, start) => ({ date: date || '', start: start || '09:00', blocks: [] });
  function newSchedule(name) {
    return { id: uid(), name: name || 'Neuer Zeitplan', days: [newDay('', '09:00')] };
  }

  const isFlash = (fmt, p) => fmt === 'bfl' || fmt === 'bjam' || (fmt === 'lead' && +p.insp === 0);
  // Flash mit Routendemo (Lead 4.7, Boulder 4.7 A) – beim JAM nicht. Keine eigene Zeile „Routendemo spätestens“ mehr (Wunsch 22.12.2026)
  const hasDemo = (fmt, p) => fmt === 'bfl' || (fmt === 'lead' && +p.insp === 0);

  // ---------- Lead
  function leadSlot(i, n, p) { // Startzeit (min ab Kletterbeginn) des i-ten Platzes einer Route
    const s = p.climb + p.change;
    // Lead 4.3: gleichmäßige Abstände – gleiche Zahl an Reinigungen, Gruppen so gleich groß wie möglich
    const total = n > 22 ? Math.ceil(n / p.cleanEvery) - 1 : 0;
    const cleans = total ? Math.floor(i / Math.ceil(n / (total + 1))) : 0;
    return i * s + cleans * p.cleanDur;
  }
  function leadCalc(n, p) {
    const s = p.climb + p.change;
    const cleans = n > 22 ? Math.ceil(n / p.cleanEvery) - 1 : 0;
    const dur = n * s + cleans * p.cleanDur;
    const f = [n + ' × (' + num(p.climb) + ' + ' + num(p.change) + ') min' + (cleans ? ' + ' + cleans + ' Reinigung' + (cleans > 1 ? 'en' : '') + ' × ' + num(p.cleanDur) + ' min' : '') + ' = ' + num(dur) + ' min'];
    let minGap = null;
    if (+p.routes === 2 && n >= 2) {
      const h = Math.floor(n / 2);
      for (let i = 0; i < n; i++) {
        const j = ((i - h) % n + n) % n; // Lead 2.1: wer in Route 1 als (h+1). startet, startet in Route 2 als 1.
        const t1 = leadSlot(i, n, p), t2 = leadSlot(j, n, p);
        const gap = t2 >= t1 ? t2 - (t1 + p.climb) : t1 - (t2 + p.climb);
        if (minGap === null || gap < minGap) minGap = gap;
      }
      f[0] = '2 Routen gleichzeitig, Route 2 um ' + h + ' versetzt: ' + f[0];
      f.push('kürzester Abstand zwischen den Routen: ' + num(minGap) + ' min');
    }
    return { dur, f, minGap };
  }

  // ---------- Bouldern
  function rotCalc(n, B, r, slotMin, pauseSec, label) {
    const rot = n > 0 ? n + (B - 1) * (1 + r) : 0;
    const slot = slotMin + pauseSec / 60;
    const dur = rot * slot;
    return { dur, rot, f: ['Rotationen = ' + n + ' + (' + B + ' − 1) × (1 + ' + r + ') = ' + rot, rot + ' × (' + num(slotMin) + ' min' + (pauseSec ? ' + ' + num(pauseSec) + ' s' : '') + ') = ' + num(dur) + ' min' + (label || '')] };
  }
  // Flash, Sets gleichzeitig und versetzt: Gruppe g beginnt an Set g und wechselt dann weiter.
  // Je Set betritt pro Rotation höchstens eine Person Boulder 1 und klettert die Boulder des Sets nacheinander;
  // nach einem Set mindestens „recovery“ Rotationen Pause (Boulder 4.7 C). Ergebnis: Zahl der Rotationen.
  // Boulder je Set: möglichst gleich, größere Sets zuerst (5 in 2 → [3, 2]); alte Zeitpläne mit „Boulder je Set“
  function flashSizes(p) {
    const sets = Math.max(1, Math.round(+p.sets) || 1);
    const total = p.boulders != null ? Math.round(+p.boulders) || 0 : (Math.round(+p.perSet) || 0) * sets;
    const base = Math.floor(total / sets), extra = total % sets;
    return Array.from({ length: sets }, (x, i) => base + (i < extra ? 1 : 0)).filter((k) => k > 0);
  }
  // B: Boulder je Set (Zahl, alle gleich) oder Liste je Set (z. B. [3, 2])
  // r: Ruheintervalle nach jedem Boulder (Boulder k des Sets in Rotation Einstieg + k × (1 + r))
  function flashStag(n, B, sets, rec, r) {
    const step = 1 + (+r > 0 ? +r : 0);
    if (n <= 0) return 0;
    const size = Array.isArray(B) ? B : new Array(sets).fill(B);
    sets = size.length;
    const ready = new Array(n).fill(1);
    const next = new Array(sets).fill(1);
    const group = (a) => Math.floor(a * sets / n);
    let last = 0;
    for (let j = 0; j < sets; j++) {
      const order = Array.from({ length: n }, (x, a) => a).sort((a, b) => ready[a] - ready[b] || a - b);
      for (const a of order) {
        const set = (group(a) + j) % sets;
        const entry = Math.max(next[set], ready[a]);
        next[set] = entry + 1;
        const fin = entry + (size[set] - 1) * step;
        ready[a] = fin + rec + 1;
        last = Math.max(last, fin);
      }
    }
    return last;
  }
  function flashCalc(n, p) {
    const sizes = flashSizes(p), sets = sizes.length, slot = p.interval + p.pauseSec / 60;
    const r = +p.rest > 0 ? +p.rest : 0, step = 1 + r;
    const restTxt = r ? ', nach jedem Boulder ' + r + ' Ruheintervall' + (r > 1 ? 'e' : '') : '';
    const txt = sets > 1 ? sets + ' Sets (' + sizes.join(' + ') + ' Boulder)' : '1 Set (' + (sizes[0] || 0) + ' Boulder)';
    if (p.setMode !== 'seq' && sets > 1) {
      const rot = flashStag(n, sizes, sets, p.recovery, r);
      const dur = rot * slot;
      return { dur, f: [txt + ' gleichzeitig, Feld in ' + sets + ' gleich große Gruppen versetzt' + restTxt + ', ' + p.recovery + ' Intervalle Erholung zwischen den Sets: ' + rot + ' Rotationen', rot + ' × (' + num(p.interval) + ' min + ' + num(p.pauseSec) + ' s) = ' + num(dur) + ' min'] };
    }
    const rot = n > 0 ? sizes.reduce((a, k) => a + n + (k - 1) * step, 0) + p.recovery * (sets - 1) : 0;
    const dur = rot * slot;
    return { dur, f: ['Rotationen ' + (sets > 1 ? '≈ ' : '= ') + sizes.map((k) => '(' + n + ' + (' + k + ' − 1) × ' + step + ')').join(' + ') + (sets > 1 ? ' + ' + p.recovery + ' × ' + (sets - 1) : '') + ' = ' + rot + ' · ' + txt, rot + ' × (' + num(p.interval) + ' min + ' + num(p.pauseSec) + ' s) = ' + num(dur) + ' min' + (sets > 1 ? ' (Näherung)' : '')] };
  }
  const inspOf = (fmt, p) => {
    if (fmt === 'bws' || fmt === 'bcl') return p.inspMode === 'all' ? p.inspAll : p.inspPer * p.boulders;
    if (fmt === 'lead' || fmt === 'bi') return p.insp;
    return 0;
  };
  const inspText = (fmt, p) => ((fmt === 'bws' || fmt === 'bcl') && p.inspMode !== 'all' ? p.boulders + ' × ' + num(p.inspPer) + ' = ' + num(inspOf(fmt, p)) + ' min' : num(inspOf(fmt, p)) + ' min');

  // ---------- Speed
  function speedQuota(n, lanes) {
    if (n >= 32 && +lanes === 4) return 32;
    if (n >= 16) return 16;
    if (n >= 8) return 8;
    if (n >= 4) return 4;
    return 0;
  }
  // Races je Phase. Speed 2: K.-o., nach dem Halbfinale kleines + großes Finale (2 Races).
  // Speed 4: je Race 4, die besten 2 kommen weiter; ein Finallauf (Abb. 3/4 im Regelwerk).
  function speedStages(q, lanes) {
    const st = [];
    if (!q) return st;
    if (+lanes === 4) { for (let k = q / 4; k >= 1; k /= 2) st.push(k); return st; }
    for (let k = q / 2; k >= 2; k /= 2) st.push(k);
    st.push(2);
    return st;
  }
  // Speed 4 nach Abbildung 3/4 (Anhang B): Vorrunde (8 Races) → Viertelfinale (4) → Halbfinale (2) → Finale (1)
  const stageName = (k, last, lanes) => (+lanes === 4
    ? (last || k === 1 ? 'Finale' : k === 2 ? 'Halbfinale' : k === 4 ? 'Viertelfinale' : 'Vorrunde')
    : last ? 'Finale (klein + groß)' : k === 2 ? 'Halbfinale' : k === 4 ? 'Viertelfinale' : k === 8 ? 'Achtelfinale' : '1/16-Finale');
  // Ablauf simulieren: liefert Dauer und kürzeste Pause einer Person zwischen zwei Races (Speed B 4.2 C)
  // pres: { at: 'medal'|'semi', dur } → Präsentation (+ Pause) vor dieser Phase; bei „abwechselnd“ einmal für alle.
  // „abwechselnd“: Phasen vom Ende her ausgerichtet, damit alle Medal Races zusammen am Schluss liegen.
  function speedSim(groups, p, mode, pres) {
    const T = p.race, P = p.stagePause;
    const races = {}; // key gi:s → [{start,end}]
    const presT = [], phases = []; // phases: je Phase und Kategorie { gi, name, start, end }
    let t = 0, first = true;
    const lanes2 = +p.lanes === 2;
    // Race j..j2 einer Phase laufen lassen; im Speed-2-Finale ist Race 0 das kleine, Race 1 das große Finale
    const run = (gi, s, j0, j1) => {
      const g = groups[gi], last = s === g.stages.length - 1, arr = races[gi + ':' + s] || (races[gi + ':' + s] = []);
      const from = j0 || 0, to = j1 === undefined ? g.stages[s] : j1;
      const split = last && lanes2 && g.stages[s] === 2 && j1 === undefined;
      for (let j = from; j < to; j++) {
        arr.push({ start: t, end: t + T });
        if (split) phases.push({ gi, name: j === 0 ? 'Kleines Finale' : 'Finale', start: t, end: t + T });
        t += T;
      }
      if (!split) phases.push({ gi, name: last && lanes2 ? (from === 0 ? 'Kleines Finale' : 'Finale') : stageName(g.stages[s], last, p.lanes), start: t - (to - from) * T, end: t });
    };
    const pause = () => { if (!first) t += P; first = false; };
    const presIdx = (len) => (!pres ? -1 : Math.max(0, len - (pres.at === 'semi' ? 2 : 1)));
    const doPres = () => { presT.push(t); t += pres.dur; };
    if (mode === 'alt') {
      const maxS = Math.max(0, ...groups.map((g) => g.stages.length));
      for (let step = 0; step < maxS; step++) {
        let any = false;
        groups.forEach((g, gi) => {
          const s = step - (maxS - g.stages.length);
          if (s < 0 || !g.stages[s]) return;
          if (!any) { pause(); if (step === presIdx(maxS)) doPres(); }
          any = true;
          // „erst alle kleinen, dann alle großen Finals“ (Speed 2): kleines Finale aller Kategorien, danach die großen
          if (p.finalOrder === 'mixed' && lanes2 && step === maxS - 1 && g.stages[s] === 2) run(gi, s, 0, 1); else run(gi, s);
        });
        if (p.finalOrder === 'mixed' && lanes2 && step === maxS - 1) groups.forEach((g, gi) => { const s = g.stages.length - 1; if (s >= 0 && g.stages[s] === 2 && races[gi + ':' + s] && races[gi + ':' + s].length === 1) run(gi, s, 1, 2); });
      }
    } else {
      groups.forEach((g, gi) => g.stages.forEach((k, s) => { pause(); if (s === presIdx(g.stages.length)) doPres(); run(gi, s); }));
    }
    let minRest = null;
    const cat = groups.map((g, gi) => {
      for (let s = 1; s < g.stages.length; s++) {
        const prev = races[gi + ':' + (s - 1)], cur = races[gi + ':' + s];
        cur.forEach((r, j) => {
          const feed = prev.length === 2 * cur.length ? [prev[2 * j], prev[2 * j + 1]] : prev;
          const rest = r.start - Math.max(...feed.map((x) => x.end));
          if (minRest === null || rest < minRest) minRest = rest;
        });
      }
      const all = g.stages.flatMap((k, s) => races[gi + ':' + s] || []);
      return all.length ? { s: Math.min(...all.map((x) => x.start)), e: Math.max(...all.map((x) => x.end)) } : { s: 0, e: 0 };
    });
    return { dur: t, minRest, presT, cat, phases };
  }

  // Quali: Startfolge je Bahn um n/Bahnen (abgerundet) versetzt (Speed B 2.2, Fußnoten 29/30).
  // Liefert die kürzeste Pause einer Person zwischen zwei Läufen (nur wenn Läufe = Bahnen).
  function speedQualiRest(n, p) {
    const lanes = +p.lanes;
    if (+p.runs !== lanes || n < 2) return null;
    const shift = Math.floor(n / lanes);
    let min = null;
    for (let a = 0; a < n; a++) {
      const idx = [];
      for (let l = 0; l < lanes; l++) idx.push((((a - l * shift) % n) + n) % n);
      idx.sort((x, y) => x - y);
      for (let k = 1; k < idx.length; k++) { const rest = (idx[k] - idx[k - 1] - 1) * p.race; if (min === null || rest < min) min = rest; }
    }
    return min;
  }

  // ---------- Runde berechnen
  const catLabel = (cats) => cats.map((c) => c.name).filter(Boolean).join(', ');
  const W = (lvl, msg, ref) => ({ lvl, msg, ref: ref || '' });

  function roundCalc(b) {
    const p = b.p, fmt = b.fmt, cats = b.cats.length ? b.cats : [{ name: '', n: 0 }];
    const multi = cats.length > 1;
    const mode = b.mode === 'alt' && !ALT_OK[fmt] ? 'seq' : b.mode;
    const f = [], warns = [];
    const pre = (c) => (multi && c.name ? c.name + ': ' : '');
    let comp = 0;
    const per = [];
    let speedRest = null;
    let catTimes = null; // je Kategorie Beginn/Ende ab Start of Play (nur bei mehreren)
    const waves = []; // Besichtigung je Durchgang: { pre, cats, w }
    let presAt = []; // Zeiten (ab Start of Play) einer Präsentation mitten in der Runde (Speed-Finale)
    let phases = null; // Speed-Finale: Phasen je Kategorie { gi, name, start, end } ab Start of Play
    const presDur = +b.org.pres > 0 ? +b.org.pres + (+b.org.presPause || 0) : 0;
    const midPres = fmt === 'sf' && presDur > 0 && p.presAt !== 'start';

    if (fmt === 'sf') {
      const groups = cats.map((c) => { const q = speedQuota(c.n, p.lanes); return { name: c.name, q, stages: speedStages(q, p.lanes) }; });
      groups.forEach((g, i) => {
        if (!g.q) warns.push(W('err', pre(cats[i]) + 'Für ein Finale braucht es mindestens 4 Starter mit gültigem Ergebnis.', 'Speed B 2.3'));
        else f.push(pre(cats[i]) + 'Quote ' + g.q + ' → ' + g.stages.join(' + ') + ' = ' + g.stages.reduce((a, x) => a + x, 0) + ' Races (' + g.stages.map((k, s) => stageName(k, s === g.stages.length - 1, p.lanes)).join(', ') + ')');
      });
      const pr = midPres ? { at: p.presAt, dur: presDur } : null;
      if (mode === 'parallel') {
        catTimes = []; phases = [];
        groups.forEach((g, gi) => {
          const r = speedSim([g], p, 'seq', pr);
          comp = Math.max(comp, r.dur); catTimes.push(r.cat[0]);
          r.phases.forEach((x) => phases.push({ ...x, gi }));
          r.presT.forEach((x) => { if (!presAt.includes(x)) presAt.push(x); });
          if (r.minRest !== null && (speedRest === null || r.minRest < speedRest)) speedRest = r.minRest;
        });
      } else {
        const r = speedSim(groups, p, mode, pr); comp = r.dur; speedRest = r.minRest; presAt = r.presT; catTimes = r.cat; phases = r.phases;
      }
      f.push('Races × ' + num(p.race) + ' min + Pausen zwischen den Phasen je ' + num(p.stagePause) + ' min' + (midPres ? ' + Präsentation ' + num(presDur) + ' min ' + (p.presAt === 'semi' ? 'vor dem Halbfinale' : 'vor den Medal Races') + (presAt.length > 1 ? ' (' + presAt.length + '×)' : '') : '') + ' = ' + num(comp) + ' min' + (multi ? ' (' + MODES[mode] + ')' : ''));
      if (speedRest !== null) {
        f.push('kürzeste Pause einer Person zwischen zwei Races: ' + num(speedRest) + ' min');
        if (speedRest < 5) warns.push(W('err', 'Zwischen zwei Races liegen für manche nur ' + num(speedRest) + ' min – mindestens 5 min nötig. Pause zwischen den Phasen verlängern oder Kategorien abwechseln.', 'Speed B 4.2 C'));
      }
    } else if (fmt === 'bws' && mode === 'alt') {
      const N = cats.reduce((a, c) => a + c.n, 0);
      comp = p.boulders * N * (p.max + p.change);
      catTimes = cats.map(() => ({ s: 0, e: comp }));
      f.push(p.boulders + ' Boulder × ' + N + ' (alle Kategorien abwechselnd) × (' + num(p.max) + ' + ' + num(p.change) + ') min = ' + num(comp) + ' min');
    } else {
      for (const c of cats) {
        let r;
        if (fmt === 'lead') {
          r = leadCalc(c.n, p);
          if (r.minGap !== null && r.minGap < 50) warns.push(W('err', pre(c) + 'Bei 2 Routen liegen für manche nur ' + num(r.minGap) + ' min zwischen Route 1 und Route 2 – mindestens 50 min nötig.', 'Lead 4.4'));
        } else if (fmt === 'bi') r = rotCalc(c.n, p.boulders, p.rest, p.interval, p.pauseSec);
        else if (fmt === 'bcl') r = rotCalc(c.n, p.boulders, p.rest, p.max, p.pauseSec, ' (Höchstwert)');
        else if (fmt === 'bws') { const d = p.boulders * c.n * (p.max + p.change); r = { dur: d, f: [p.boulders + ' Boulder × ' + c.n + ' × (' + num(p.max) + ' + ' + num(p.change) + ') min = ' + num(d) + ' min (Höchstwert)'] }; }
        else if (fmt === 'bfl') r = flashCalc(c.n, p);
        else if (fmt === 'bjam') r = { dur: p.total, f: ['feste Gesamtdauer ' + num(p.total) + ' min'] };
        else if (fmt === 'sq') {
          const races = Math.ceil(c.n * p.runs / p.lanes); const d = races * p.race;
          r = { dur: d, f: ['Läufe = ⌈' + c.n + ' × ' + p.runs + ' / ' + p.lanes + '⌉ = ' + races, races + ' × ' + num(p.race) + ' min = ' + num(d) + ' min'] };
          const rest = speedQualiRest(c.n, p);
          if (rest !== null) {
            r.f.push('kürzeste Pause einer Person zwischen zwei Läufen: ' + num(rest) + ' min');
            if (rest < 5) warns.push(W('err', pre(c) + 'Zwischen zwei Läufen liegen für manche nur ' + num(rest) + ' min – mindestens 5 min nötig.', 'Speed B 4.2 C'));
          }
        }
        per.push(r.dur);
        r.f.forEach((x, i) => f.push((i === 0 ? pre(c) : '') + x));
      }
      // Kategorien verteilen: nacheinander, alle gleichzeitig oder auf k Bereiche (in der eingegebenen Reihenfolge)
      const k = mode === 'parallel' ? (+b.tracks > 0 ? Math.min(+b.tracks, per.length) : per.length) : 1;
      // Wer später beginnt, bekommt vorher Besichtigung / Präsentation (Zeiten ab Start of Play der ersten Kategorie).
      // Besichtigung: je Kategorie (Standard), je Durchgang (k Kategorien zusammen) oder gemeinsam vorab (dann nur Präsentation).
      const inspC = inspOf(fmt, p) || 0;
      const presC = +b.org.pres > 0 && b.presGroup !== 'once' ? +b.org.pres + (+b.org.presPause || 0) : 0; // „nur einmal“: spätere Starts ohne Präsentation
      const ig = INSP_GROUPS[b.inspGroup] ? b.inspGroup : 'cat';
      if (ig === 'wave' && k > 1 && k < per.length) {
        const preW = inspC + presC;
        catTimes = new Array(per.length);
        let t = 0;
        for (let w = 0; w * k < per.length; w++) {
          const idx = [];
          for (let i = w * k; i < Math.min(per.length, w * k + k); i++) idx.push(i);
          let s0 = t;
          if (w > 0 && preW > 0) { waves.push({ pre: t, cats: idx, w: w + 1 }); s0 = t + preW; }
          idx.forEach((i) => { catTimes[i] = { s: s0, e: s0 + per[i], pre: null }; });
          t = Math.max(...idx.map((i) => catTimes[i].e));
        }
        comp = t;
        f.push('in Durchgängen zu je ' + k + ' Kategorien (Reihenfolge der Liste), ein Durchgang beginnt, wenn der vorige fertig ist' + (waves.length ? ' + ' + waves.length + ' × ' + num(preW) + ' min Besichtigung/Präsentation je Durchgang' : '') + ' = ' + num(comp) + ' min');
      } else {
        const ownInsp = ig !== 'all';
        const preCat = (ownInsp ? inspC : 0) + presC;
        const free = new Array(k).fill(0);
        catTimes = per.map((d) => {
          const i = free.indexOf(Math.min(...free));
          const f0 = free[i];
          const s0 = f0 > 0 ? f0 + preCat : 0;
          free[i] = s0 + d;
          const c = { s: s0, e: s0 + d, pre: f0 > 0 && preCat > 0 ? f0 : null };
          if (!ownInsp) c.insp = false; // Besichtigung gemeinsam vorab
          return c;
        });
        comp = Math.max(0, ...free);
        const extra = catTimes.filter((c) => c.pre !== null).length;
        const what = ownInsp ? (presC ? 'eigene Besichtigung/Präsentation' : 'eigene Besichtigung') : 'eigene Präsentation (Besichtigung gemeinsam vorab)';
        if (multi) f.push((k === 1 ? 'nacheinander: Summe' : k === per.length ? 'gleichzeitig: längste Kategorie' : 'auf ' + k + ' Bereiche verteilt (in der Reihenfolge der Liste)') + (extra ? ' + ' + extra + ' × ' + num(preCat) + ' min ' + what : '') + ' = ' + num(comp) + ' min');
      }
    }

    const insp = inspOf(fmt, p) || 0;
    const pres = +b.org.pres > 0 ? +b.org.pres : 0;
    const pp = pres ? +b.org.presPause || 0 : 0;
    const sop = insp + (midPres ? 0 : pres + pp);
    if (insp) f.unshift('Besichtigung ' + inspText(fmt, p));
    if (pres && !midPres) f.push('Präsentation ' + num(pres) + ' min + Pause ' + num(pp) + ' min vor dem ersten Versuch');
    if (fmt === 'bws' || fmt === 'bcl') f.push('Planungs-Höchstwert: Intervalle enden früher, wenn alle fertig sind.');
    if (fmt === 'bfl' && p.setMode === 'seq' && flashSizes(p).length > 1) f.push('Näherung: Sets laufen nacheinander, dazwischen die Erholungsintervalle.');

    // Regel-Checks, die nur die Runde betreffen
    const o = b.org;
    const opn = openText(fmt, b.phase);
    if (o.warm < 60) warns.push(W('err', opn + ' nur ' + num(o.warm) + ' min vor dem Start – nie später als 60 min vorher.', '6.4 A'));
    else if (o.warm < 90) warns.push(W('hint', opn.replace(' öffnet', '') + ' sollte 90 min vor dem Start öffnen (jetzt ' + num(o.warm) + ' min).', '6.4 A'));
    if (hasIso(fmt, b.phase) && o.iso !== null && o.iso < 30) warns.push(W('err', 'Isolationszone schließt nur ' + num(o.iso) + ' min vor dem Start – spätestens 30 min vorher.', '6.4 B'));
    if (b.phase === 'final' && !pres) warns.push(W('hint', 'Vor dem Finale sollte eine Präsentation der Finalist:innen stattfinden.', FORMATS[fmt].disc === 'lead' ? 'Lead 4.6' : FORMATS[fmt].disc === 'speed' ? 'Speed B 4.5' : 'Boulder 4.8'));
    if (pres && pp < 2) warns.push(W('err', 'Nach der Präsentation nur ' + num(pp) + ' min bis zum ersten Versuch – mindestens 2 min.', '6.4 C'));
    const appealMin = b.phase === 'final' ? 2 : 5;
    const disc = FORMATS[fmt].disc;
    if (o.appeal < appealMin) warns.push(W('hint', 'Einspruchsfrist kürzer als ' + appealMin + ' min nach Veröffentlichung der Ergebnisse.', disc === 'lead' ? 'Lead 9.2' : disc === 'boulder' ? 'Boulder 9.1' : 'Lead 9.2 sinngemäß'));
    if (fmt === 'sq' && +p.runs !== +p.lanes) warns.push(W('hint', 'In der Qualifikation hat jede Person je einen Lauf auf jeder Bahn (' + p.lanes + ').', 'Speed B 2.2'));
    if (fmt === 'lead') {
      if (p.climb > 6) warns.push(W('hint', 'Kletterzeit über 6 min.', 'Lead 2.1'));
      if (cats.some((c) => c.n > 22)) {
        if (p.cleanEvery > 22) warns.push(W('err', 'Reinigung erst nach ' + p.cleanEvery + ' Startenden – höchstens 22.', 'Lead 4.3'));
        else if (p.cleanEvery > 20) warns.push(W('hint', 'Reinigung sollte spätestens nach 20 Startenden kommen.', 'Lead 4.3'));
      }
    }
    if ((fmt === 'bi' || fmt === 'bcl' || fmt === 'bfl') && p.pauseSec < 15) warns.push(W('hint', 'Nach jedem Intervall sind 15 s Pause vorgesehen.', 'Boulder 4.4'));
    if (fmt === 'bfl' && flashSizes(p).length > 1 && p.recovery < 3) warns.push(W('err', 'Zwischen den Sets mindestens 3 Intervalle Erholung.', 'Boulder 4.7 C'));

    return { dur: ceil(sop + comp), raw: sop + comp, insp, pres, pp, sop, comp, f, warns, flash: isFlash(fmt, p), demo: hasDemo(fmt, p), cat: catTimes, presAt, phases, waves, inspGroup: INSP_GROUPS[b.inspGroup] ? b.inspGroup : 'cat', presOnce: b.presGroup === 'once' };
  }

  function roundTitle(b) {
    const base = (b.title || '').trim() || (PHASES[b.phase] + ' ' + DISC[FORMATS[b.fmt].disc]);
    const c = catLabel(b.cats);
    return c ? base + ' – ' + c : base;
  }
  const isYouth = (name) => /^\s*U\s?\d/i.test(name || '') || /jugend/i.test(name || '');
  const normCat = (s) => String(s || '').trim().toLowerCase();

  // ---------- Ganzer Zeitplan
  // Weggeklickte Warnungen: Schlüssel = Punkt + Art der Warnung (Zahlen zählen nicht mit, sonst käme sie bei jeder Minute wieder)
  function warnKey(owner, w) {
    const t = (w.ref || '') + '|' + String(w.msg || '').replace(/\d+(?:[.,:]\d+)*/g, '#');
    let h = 0x811c9dc5;
    for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return owner + ':' + h.toString(36);
  }
  const HIDE_RE = /^[a-z0-9]{1,24}:[a-z0-9]{1,8}$/;
  function compute(sch) {
    const hide = new Set(Array.isArray(sch.hide) ? sch.hide : []);
    const split = (owner, list) => {
      const shown = [], hidden = [];
      for (const w of list) { w.key = warnKey(owner, w); (hide.has(w.key) ? hidden : shown).push(w); }
      return [shown, hidden];
    };
    const days = sch.days.map((day, di) => {
      const d = computeDay(day);
      [d.warns, d.hiddenWarns] = split('tag' + di, d.warns);
      d.rows.forEach((r) => { [r.warns, r.hiddenWarns] = split(r.block.id, r.warns); });
      return d;
    });
    return { name: sch.name, days };
  }
  function computeDay(day) {
    const dayStart = toMin(day.start);
    let t = dayStart === null ? 540 : dayStart;
    const rows = [];
    day.blocks.forEach((b, i) => {
      const rc = b.kind === 'round' ? roundCalc(b) : null;
      const dur = rc ? rc.dur : Math.max(0, +b.dur || 0);
      const fix = toMin(b.fix);
      const warns = rc ? rc.warns.slice() : [];
      let gap = null;
      let start = t;
      if (fix !== null) {
        start = fix;
        if (i > 0) {
          gap = fix - t;
          if (gap < 0) warns.unshift(W('err', 'Überschneidung ' + num(-gap) + ' min mit dem Punkt davor.', ''));
        }
      }
      const end = start + dur;
      // fix = eingetragene Startzeit; fest (🔒, bleibt im Planer beim Verschieben stehen) nur ohne soft
      const row = { i, kind: b.kind, title: rc ? roundTitle(b) : (b.text || '').trim() || 'Programmpunkt', start, end, dur, fixed: fix !== null && !b.soft, timed: fix !== null, gap, warns, sub: [], f: rc ? rc.f : [], block: b };
      if (rc) {
        const sop = start + rc.sop, o = b.org;
        row.sop = sop;
        // Kategorien mit eigenem Beginn (nacheinander / weniger Bereiche als Kategorien) bekommen eigene Vorlaufzeiten
        const starts = rc.cat && b.cats.length > 1 ? b.cats.map((c, ci) => ({ name: c.name || 'Kategorie ' + (ci + 1), t: sop + rc.cat[ci].s })) : [];
        row.catSplit = new Set(starts.map((x) => Math.round(x.t))).size > 1;
        // je Runde einmal (vor dem ersten Start of Play): Qualifikation „Aufwärmbereich öffnet“, Halbfinale/Finale Isolationszone öffnet/schließt
        row.sub.push({ t: sop - o.warm, text: openText(b.fmt, b.phase), kind: 'warm' });
        if (hasIso(b.fmt, b.phase) && o.iso !== null) row.sub.push({ t: sop - o.iso, text: 'Isolationszone schließt', kind: 'iso' });
        if (rc.insp) row.sub.push({ t: start, end: start + rc.insp, text: 'Besichtigung' + (row.catSplit && rc.inspGroup === 'all' ? ' – alle Kategorien' : row.catSplit && rc.waves.length ? ' – Durchgang 1' : ''), kind: 'insp' });
        if (rc.pres && !rc.presAt.length) row.sub.push({ t: start + rc.insp, end: start + rc.insp + rc.pres, text: 'Präsentation' + (row.catSplit && rc.presOnce ? ' – alle Kategorien' : ''), kind: 'pres' });
        rc.presAt.forEach((x) => row.sub.push({ t: sop + x, end: sop + x + rc.pres, text: 'Präsentation', kind: 'pres' }));
        rc.waves.forEach((wv) => {
          const nm = ' – Durchgang ' + wv.w + ' (' + wv.cats.map((ci) => b.cats[ci].name || 'Kategorie ' + (ci + 1)).join(', ') + ')';
          let t0 = sop + wv.pre;
          if (rc.insp) { row.sub.push({ t: t0, end: t0 + rc.insp, text: 'Besichtigung' + nm, kind: 'insp' }); t0 += rc.insp; }
          if (rc.pres && !rc.presOnce) row.sub.push({ t: t0, end: t0 + rc.pres, text: 'Präsentation' + nm, kind: 'pres' });
        });
        if (rc.cat && b.cats.length > 1) rc.cat.forEach((c, ci) => {
          if (c.pre === null || c.pre === undefined) return;
          const nm = ' – ' + (b.cats[ci].name || 'Kategorie ' + (ci + 1));
          let t0 = sop + c.pre;
          if (rc.insp && c.insp !== false) { row.sub.push({ t: t0, end: t0 + rc.insp, text: 'Besichtigung' + nm, kind: 'insp' }); t0 += rc.insp; }
          if (rc.pres && !rc.presOnce) row.sub.push({ t: t0, end: t0 + rc.pres, text: 'Präsentation' + nm, kind: 'pres' });
        });
        row.cat = null;
        if (rc.cat && b.cats.length > 1) {
          row.cat = b.cats.map((c, ci) => ({ name: c.name, start: sop + rc.cat[ci].s, end: sop + rc.cat[ci].e }));
          if (row.catSplit && !rc.phases) row.cat.forEach((c, ci) => row.sub.push({ t: c.start, end: c.end, text: (c.name || 'Kategorie ' + (ci + 1)) + ' klettert', kind: 'cat' }));
        }
        // Speed-Finale: jede Phase je Kategorie als eigene Zeile (Achtelfinale – Damen, …, Kleines Finale, Finale)
        if (rc.phases) rc.phases.forEach((ph) => row.sub.push({ t: sop + ph.start, end: sop + ph.end, text: ph.name + (b.cats.length > 1 ? ' – ' + (b.cats[ph.gi].name || 'Kategorie ' + (ph.gi + 1)) : ''), kind: 'phase' }));
        if (rc.sop) row.sub.push({ t: sop, text: 'Start of Play', kind: 'sop' });
        // Ergebnis + Einspruchsfrist je Kategorie-Ende (Kategorien mit gleichem Ende zusammen)
        const ends = new Map();
        (row.cat || [{ name: '', end }]).forEach((c, ci) => {
          const k = Math.round(c.end);
          if (!ends.has(k)) ends.set(k, { t: c.end, names: [] });
          ends.get(k).names.push(c.name || 'Kategorie ' + (ci + 1));
        });
        ends.forEach((g) => row.sub.push({ t: g.t, end: g.t + o.appeal, text: 'Ergebnis + Einspruchsfrist' + (ends.size > 1 ? ' – ' + g.names.join(', ') : ''), kind: 'appeal' }));
        row.sub.sort((a, b2) => a.t - b2.t || (a.kind === 'appeal' ? -1 : 0) - (b2.kind === 'appeal' ? -1 : 0)); // bei gleicher Zeit erst Ergebnis, dann nächster Start
        row.results = end + o.appeal;
      }
      rows.push(row);
      t = end;
    });

    // Beginn (Start of Play bzw. Beginn der Kategorie) und Ende einer Kategorie in einer Runde
    const catOf = (r, name) => (r.cat && r.cat.find((c) => normCat(c.name) === normCat(name))) || { start: r.sop, end: r.end };
    // Aufeinanderfolgende Runden derselben Disziplin + Kategorie (Lead 4.5)
    const last = {};
    rows.forEach((r) => {
      if (r.kind !== 'round') return;
      const disc = FORMATS[r.block.fmt].disc;
      const worst = new Map(); // vorige Runde → kleinster Abstand über alle gemeinsamen Kategorien
      for (const c of r.block.cats) {
        const prev = last[disc + '|' + normCat(c.name)];
        if (!prev || prev === r) continue;
        const gap = catOf(r, c.name).start - (catOf(prev, c.name).end + prev.block.org.appeal);
        if (!worst.has(prev) || gap < worst.get(prev).gap) worst.set(prev, { gap, name: c.name });
      }
      worst.forEach((w, prev) => {
        const who = r.block.cats.length > 1 && w.name ? w.name + ': ' : '';
        const what = w.gap < 0 ? 'Start liegt ' + num(-w.gap) + ' min vor Ergebnis + Einspruchsfrist von „' + prev.title + '“' : 'Nur ' + num(w.gap) + ' min zwischen Ergebnis (inkl. Einspruchsfrist) von „' + prev.title + '“ und diesem Start';
        if (w.gap < 60) r.warns.push(W(disc === 'lead' ? 'err' : 'hint', who + what + ' – mindestens 60 min.', disc === 'lead' ? 'Lead 4.5' : 'wie Lead 4.5'));
      });
      for (const c of r.block.cats) last[disc + '|' + normCat(c.name)] = r;
    });

    const start = rows.length ? Math.min(...rows.map((r) => r.start)) : t;
    const end = rows.length ? Math.max(...rows.map((r) => r.end)) : t;
    const warns = [];
    rows.forEach((r) => {
      if (r.kind !== 'round') return;
      r.block.cats.filter((c) => isYouth(c.name)).forEach((c) => {
        const e = catOf(r, c.name).end;
        if (e > 20 * 60) r.warns.push(W('err', (c.name || 'Jugendkategorie') + ': endet erst um ' + hhmm(e) + ' – Jugendwettkämpfe sollen bis 20:00 abgeschlossen sein.', '6.5'));
      });
    });
    if (end >= 1440) warns.push(W('err', 'Der Tag geht über Mitternacht hinaus.', ''));
    return { date: day.date, label: dateLabel(day.date), start, end, rows, warns };
  }

  // ---------- Ausgabe
  const timeRange = (a, b) => (b != null && Math.round(b) !== Math.round(a) ? hhmm(a) + '–' + hhmm(b) : hhmm(a));
  // Chronologische Zeilen eines Tages (für Text und Planer-Export)
  function dayLines(dr) {
    const out = [];
    dr.rows.forEach((r, k) => {
      if (r.kind === 'round') r.sub.filter((s) => s.kind === 'warm' || s.kind === 'iso' || s.kind === 'demo').forEach((s) => out.push({ t: s.t, dur: 0, text: s.text + ' (' + r.title + ')', o: k, d: 0 }));
      out.push({ t: r.start, dur: r.dur, text: r.title, fix: r.fixed, o: k, d: 1 });
      r.sub.filter((s) => s.kind === 'phase').forEach((s) => out.push({ t: s.t, dur: s.end - s.t, text: s.text + ' (' + r.title + ')', o: k, d: 2 }));
      if (r.catSplit) r.sub.filter((s) => s.kind === 'cat').forEach((s) => out.push({ t: s.t, dur: s.end - s.t, text: s.text + ' (' + r.title + ')', o: k, d: 2 }));
      // Ergebnis + Einspruchsfrist nur, wenn Kategorien unterschiedlich enden (sonst = Ende der Runde)
      const ap = r.kind === 'round' ? r.sub.filter((s) => s.kind === 'appeal') : [];
      if (ap.length > 1) ap.forEach((s) => out.push({ t: s.t, dur: s.end - s.t, text: s.text + ' (' + r.title + ')', o: k, d: 1.5 }));
    });
    out.sort((a, b) => a.t - b.t || a.o - b.o || a.d - b.d);
    return out;
  }
  function toText(sch, res) {
    res = res || compute(sch);
    const L = ['Zeitplan: ' + (sch.name || '')];
    res.days.forEach((d, i) => {
      L.push('');
      L.push(d.label || 'Tag ' + (i + 1));
      dayLines(d).forEach((x) => L.push(timeRange(x.t, x.dur ? x.t + x.dur : null) + '  ' + x.text));
    });
    return L.join('\n');
  }
  function toPlanItems(sch) {
    const res = compute(sch);
    return {
      version: 1,
      name: String(sch.name || ''),
      days: res.days.map((d, i) => ({
        date: DATE_RE.test(sch.days[i].date || '') ? sch.days[i].date : '',
        start: TIME_RE.test(sch.days[i].start || '') ? sch.days[i].start : '09:00',
        items: dayLines(d).map((x) => {
          const it = { t: hhmm(x.t), dur: Math.round(x.dur), text: x.text };
          if (x.fix) it.fix = true;
          return it;
        }),
      })),
    };
  }
  function warnHtml(w, dismiss) {
    const x = dismiss && w.key ? '<button type="button" class="w-x" data-hide="' + esc(w.key) + '" aria-label="Warnung ausblenden" title="Ausblenden">✕</button>' : '';
    return '<li class="w-' + (w.lvl === 'err' ? 'err' : 'hint') + '"><span class="w-t">' + esc(w.msg) + (w.ref ? ' <span class="ref">Regelwerk ' + esc(w.ref) + '</span>' : '') + '</span>' + x + '</li>';
  }
  // Ergebnis-Zeitleiste eines Tages als HTML (auch für den Ausdruck); alles maskiert
  function dayHtml(dr, idx, opts) {
    const dis = !!(opts && opts.dismiss);
    let h = '<section class="tl-day"><h3>' + esc(dr.label || 'Tag ' + (idx + 1)) + (dr.rows.length ? ' <span class="muted">' + esc(timeRange(dr.start, dr.end)) + '</span>' : '') + '</h3>';
    if (dr.warns.length) h += '<ul class="warns">' + dr.warns.map((w) => warnHtml(w, dis)).join('') + '</ul>';
    if (!dr.rows.length) return h + '<p class="muted small">Noch keine Punkte.</p></section>';
    h += '<ol class="tl">';
    for (const r of dr.rows) {
      if (r.gap > 0) h += '<li class="tl-gap">Lücke ' + esc(num(r.gap)) + ' min</li>';
      h += '<li class="tl-row' + (r.kind === 'round' ? ' round' : '') + '"><span class="tl-t">' + esc(timeRange(r.start, r.end)) + (r.fixed ? ' <span class="fixmark" title="fester Beginn: bleibt beim Verschieben im Planer stehen">fest</span>' : r.timed ? ' <span class="fixmark soft" title="eingetragene Startzeit, nicht fest">Start</span>' : '') + '</span><div class="tl-body"><strong>' + esc(r.title) + '</strong>';
      if (r.sub.length) h += '<ul class="tl-sub">' + r.sub.map((s) => '<li><span>' + esc(timeRange(s.t, s.end)) + '</span> ' + esc(s.text) + '</li>').join('') + '</ul>';
      if (r.warns.length) h += '<ul class="warns">' + r.warns.map((w) => warnHtml(w, dis)).join('') + '</ul>';
      h += '</div></li>';
    }
    return h + '</ol></section>';
  }

  // ---------- Import prüfen (unbekannte Felder fallen weg, Größen begrenzt)
  const clampNum = (x, f) => {
    let n = Number(x);
    if (!Number.isFinite(n)) n = v(f.def)();
    n = Math.min(f.max, Math.max(f.min, n));
    if (f.step >= 1) n = Math.round(n);
    return n;
  };
  const str = (x, max) => String(typeof x === 'string' ? x : '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  function cleanBlock(b) {
    if (!b || typeof b !== 'object') return null;
    const fix = TIME_RE.test(b.fix || '') ? b.fix : '';
    const id = ID_RE.test(b.id || '') ? b.id : uid();
    const soft = fix && b.soft === true ? { soft: true } : {}; // Startzeit ohne „fest“
    if (b.kind === 'item') return { id, kind: 'item', text: str(b.text, LIMITS.text) || 'Programmpunkt', dur: clampNum(b.dur, { min: 0, max: 720, step: 1, def: 30 }), fix, ...soft };
    if (b.kind !== 'round' || !FORMATS[b.fmt]) return null;
    const phase = PHASES[b.phase] ? b.phase : defPhase(b.fmt);
    const def = defaults(b.fmt, phase);
    const p = {};
    let src = b.p && typeof b.p === 'object' ? b.p : {};
    if (b.fmt === 'bfl' && src.boulders == null && src.perSet != null) src = { ...src, boulders: (+src.perSet || 0) * (+src.sets || 1) }; // alte Zeitpläne: Boulder je Set × Sets
    for (const f of PARAMS[b.fmt]) {
      if (f.type === 'select') { const ok = f.options.map((o) => String(o[0])); const val = String(src[f.k]); p[f.k] = ok.includes(val) ? (typeof f.options[0][0] === 'number' ? +val : val) : def[f.k]; }
      else p[f.k] = src[f.k] == null ? def[f.k] : clampNum(src[f.k], { ...f, def: def[f.k] });
    }
    const od = orgDefaults(b.fmt, phase, p);
    const so = b.org && typeof b.org === 'object' ? b.org : {};
    const org = {};
    for (const f of ORG) {
      if (f.optional && (so[f.k] === null || so[f.k] === '')) org[f.k] = null;
      else org[f.k] = so[f.k] == null ? od[f.k] : clampNum(so[f.k], { ...f, def: od[f.k] });
    }
    const cats = (Array.isArray(b.cats) ? b.cats : []).slice(0, LIMITS.cats).filter((c) => c && typeof c === 'object')
      .map((c) => ({ name: str(c.name, LIMITS.cat), n: clampNum(c.n, { min: 0, max: LIMITS.n, step: 1, def: 0 }) }));
    const mode = MODES[b.mode] && (b.mode !== 'alt' || ALT_OK[b.fmt]) ? b.mode : defMode(b.fmt);
    return { id, kind: 'round', fmt: b.fmt, phase, title: str(b.title, LIMITS.title), cats, mode, tracks: clampNum(b.tracks == null ? 0 : b.tracks, { min: 0, max: LIMITS.cats, step: 1, def: 0 }), p, org, fix, ...soft, ...(b.inspGroup === 'all' || b.inspGroup === 'wave' ? { inspGroup: b.inspGroup } : {}), ...(b.presGroup === 'once' ? { presGroup: 'once' } : {}) };
  }
  // Eigene Vorgaben (vom Nutzer gespeichert) auf eine neue Runde legen – geprüft wie ein Import
  const ownKey = (fmt, phase) => fmt + '|' + phase;
  function applyOwn(b, own) {
    if (!own || typeof own !== 'object') return b;
    const c = cleanBlock(Object.assign({}, b, {
      p: Object.assign({}, b.p, own.p && typeof own.p === 'object' ? own.p : {}),
      org: Object.assign({}, b.org, own.org && typeof own.org === 'object' ? own.org : {}),
    }));
    if (c) { b.p = c.p; b.org = c.org; }
    return b;
  }
  function sanitize(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o) || !Array.isArray(o.days)) throw new Error('Keine gültige Zeitplan-Datei.');
    const days = o.days.slice(0, LIMITS.days).filter((d) => d && typeof d === 'object').map((d) => ({
      date: DATE_RE.test(d.date || '') ? d.date : '',
      start: TIME_RE.test(d.start || '') ? d.start : '09:00',
      blocks: (Array.isArray(d.blocks) ? d.blocks : []).slice(0, LIMITS.blocks).map(cleanBlock).filter(Boolean),
    }));
    if (!days.length) throw new Error('Der Zeitplan enthält keinen Tag.');
    const out = { id: ID_RE.test(o.id || '') ? o.id : uid(), name: str(o.name, LIMITS.name) || 'Importierter Zeitplan', days };
    const hide = Array.isArray(o.hide) ? [...new Set(o.hide.filter((k) => typeof k === 'string' && HIDE_RE.test(k)))].slice(-LIMITS.hide) : [];
    if (hide.length) out.hide = hide; // weggeklickte Warnungen
    if (/^[A-Za-z0-9_-]{1,64}$/.test(o.eventId || '')) out.eventId = o.eventId; // Verknüpfung mit einer Veranstaltung im Saisonplaner
    return out;
  }
  function parseImport(text) {
    if (typeof text !== 'string' || text.length > LIMITS.bytes) throw new Error('Datei zu groß (höchstens 200 KB).');
    let o;
    try { o = JSON.parse(text); } catch (e) { throw new Error('Datei ist kein gültiges JSON.'); }
    if (o && o.zeitplan) o = o.zeitplan;
    return sanitize(o);
  }
  // Datei zum Weitergeben: ohne Verknüpfung zum eigenen Saisonplaner
  const exportJson = (sch) => { const z = Object.assign({}, sch); delete z.eventId; return JSON.stringify({ app: 'zeitplanrechner', version: 1, zeitplan: z }, null, 2); };

  // Beispiel mit erfundenen Werten
  function example() {
    const s = newSchedule('Beispiel: Lead-Cup');
    s.days[0] = { date: '', start: '08:00', blocks: [
      newItem('Technical Meeting', 30, '08:00'),
      Object.assign(newRound('lead', 'quali', [{ name: 'Damen', n: 30 }, { name: 'Herren', n: 34 }]), { fix: '10:00' }),
      newItem('Mittagspause', 60),
      Object.assign(newRound('lead', 'final', [{ name: 'Damen', n: 8 }, { name: 'Herren', n: 8 }]), { fix: '16:00' }),
      newItem('Siegerehrung', 30),
    ] };
    return s;
  }

  const api = {
    LIMITS, DISC, PHASES, FORMATS, MODES, ALT_OK, PARAMS, ORG, INSP_GROUPS, PRES_GROUPS, hasIso, openText, inspOf,
    esc, toMin, hhmm, num, dateLabel, timeRange, uid, isYouth,
    defaults, orgDefaults, newRound, newItem, newDay, newSchedule, example, isFlash,
    leadCalc, rotCalc, flashCalc, flashStag, flashSizes, speedQuota, speedStages, speedSim, speedQualiRest, defMode, defPhase, roundCalc, roundTitle,
    compute, computeDay, warnKey, dayLines, toText, toPlanItems, dayHtml, warnHtml,
    sanitize, parseImport, exportJson, applyOwn, ownKey, hasDemo,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ZP = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
