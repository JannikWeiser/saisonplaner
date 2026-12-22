'use strict';
/* Hilfe-Modus: „?“ oben (oder Taste ?) schaltet ihn ein. Dann sind erklärte Knöpfe markiert; ein Klick zeigt die Erklärung,
   statt die Aktion auszulösen. Sicherer Modus: auch alle anderen Knöpfe und Felder lösen nichts aus (kurzer Hinweis);
   nur Reiter, Menüs, Fenster öffnen/schließen bleiben bedienbar (PASS) – Reiter deshalb nie in HELP eintragen.
   Texte nur hier, für Nutzer geschrieben (was passiert für mich), keine Technik, keine Daten. */
(function () {
  // [CSS-Selektor, Titel, Erklärung] – nur Knöpfe, die nicht selbsterklärend sind
  const HELP = [
    // Kopfzeile
    ['#priv-btn', 'Privat-Modus', 'Blendet Übersicht und Beträge aus, z. B. wenn jemand mit auf den Bildschirm schaut. Nochmal tippen (oder Taste P) zeigt alles wieder. Gilt nur auf diesem Gerät.'],
    ['#google-pill', 'Google-Kalender', 'Zeigt, ob dein Google-Kalender verbunden ist. Antippen führt zu den Einstellungen. Verbunden erscheinen deine Events automatisch in deinem Google-Kalender.'],
    ['[data-export="pdf0"]', 'PDF zum Teilen', 'Jahresübersicht ohne Preise, Notizen und Gründe von Blockern – zum Weitergeben gedacht.'],
    ['[data-export="pdf1"]', 'PDF mit Preisen', 'Jahresübersicht mit allen Beträgen. Nur für dich, nicht weitergeben.'],
    ['[data-export="ics"]', 'Kalenderdatei ausführlich', 'Alle Events als Datei zum Importieren in Outlook, Apple- oder Google-Kalender, ohne Preise. Erneutes Importieren erzeugt keine doppelten Einträge.'],
    ['[data-export="icsk"]', 'Kalenderdatei nur Name & Ort', 'Wie die ausführliche Kalenderdatei, aber pro Event nur Name und Ort – z. B. für einen geteilten Familienkalender.'],
    ['#new-blocker, #mehr-blocker', 'Blocker', 'Sperrt Tage, an denen du nicht kannst (Geblockt), unsicher bist oder die du frei halten willst. Events an diesen Tagen bekommen eine Warnung.'],
    ['#inbox-btn', 'Einladungen', 'Termine, die dir jemand aus einer anderen Planer-Installation geschickt hat. Du kannst sie annehmen oder ablehnen.'],
    // Event
    ['#ev-status', 'Status', 'Zusage: Du bist fest dabei, zählt in Finanzen und Einsatzübersicht. Angefragt: noch offen, wird bei Überschneidungen mitgeprüft. Nur Kalenderinfo: steht nur im Kalender, ohne Warnungen und Vergütung.'],
    ['#ev-ms-clear', 'Kein Meldeschluss', 'Entfernt den Meldeschluss – wenn es keinen gibt oder er falsch eingetragen ist.'],
    ['[data-reset]', 'Standard', 'Setzt den Betrag auf deinen Standardsatz aus den Einstellungen zurück. Ausgegraut: Der Betrag entspricht schon dem Standard.'],
    ['#ev-route', 'Strecke berechnen', 'Berechnet die Fahrstrecke von deiner Heimatadresse (Einstellungen) zur Halle, hin und zurück, für die Fahrtkosten.'],
    ['#ev-mail-open', 'Team & Nachrichten', 'Öffnet Team, Ablauf des Wettkampftags und die Officialmail für dieses Event.'],
    ['#ev-report-copy', 'Zeile kopieren', 'Kopiert die Zeile für die Einsatzübersicht (Datum, Veranstaltung, Ebene, Ort, Disziplin, Rolle) zum Einfügen in Excel.'],
    ['#ev-duplicate', 'Duplizieren', 'Öffnet eine Kopie dieses Events zum Anpassen, z. B. für einen ähnlichen Wettkampf. Rechnung, Checkliste und Zimmer sind leer. Gespeichert wird erst mit „Speichern“.'],
    ['#ev-nextyear', 'Fürs nächste Jahr', 'Öffnet das Event fürs nächste Jahr am gleichen Wochentag als Anfrage – mit Team, Ablauf und Halle, ohne Häkchen. Gespeichert wird erst mit „Speichern“.'],
    // Team & Nachrichten
    ['#plan-sched', 'Zeitplan aus der Ausschreibung', 'Liest den Zeitplan aus dem PDF der Ausschreibung (Link oder Datei). Du wählst aus, welche Punkte in den Ablauf kommen.'],
    ['a[href^="#leitstand"]', 'Tagesübersicht', 'Der Wettkampftag fürs Handy: was jetzt und als Nächstes ansteht, To-dos abhaken, Stand pro Person.'],
    ['#plan-leitstand', 'Tagesübersicht', 'Der Wettkampftag fürs Handy: was jetzt und als Nächstes ansteht, To-dos abhaken, Stand pro Person.'],
    ['[data-tl="on"]', 'Team-Link freischalten', 'Erzeugt einen Link mit Passwort fürs ganze Team. Alle sehen den Ablauf, wählen ihren Namen und haken ihre To-dos ab. Keine Preise, Notizen oder Kontaktdaten. Schaltet sich 2 Tage nach dem Event von selbst ab.'],
    ['[data-tl="copy"]', 'Link kopieren', 'Kopiert den Team-Link. Das Passwort am besten auf einem anderen Weg schicken.'],
    ['[data-tl="pw"]', 'Neues Passwort', 'Vergibt ein neues Passwort. Der Link bleibt gleich, alle müssen sich neu anmelden.'],
    ['[data-tl="off"]', 'Team-Link ausschalten', 'Der Link funktioniert sofort nicht mehr. Häkchen und Kommentare bleiben im Planer.'],
    ['[data-tpl-ins]', 'Vorlage einfügen', 'Übernimmt die Punkte aus deinen Wettkampftag-Vorlagen (Rolle und Disziplin) in diesen Tag.'],
    ['.pd-copy', 'Tag kopieren nach …', 'Kopiert alle Punkte dieses Tages auf einen anderen Tag – ohne Häkchen und Kommentare.'],
    ['.pd-day .pl-kind', 'Programmpunkt oder To-do', '◷ = Programmpunkt, steht auch in der Officialmail. ☐ = To-do zum Abhaken. Antippen wechselt zwischen beidem.'],
    ['.pd-day .pl-mode', 'Zeitangabe', 'Uhrzeit = feste Zeit. ± Beginn = Minuten zum Wettkampfbeginn des Tages (−60 = eine Stunde vorher); verschiebt sich mit, wenn sich der Beginn ändert.'],
    ['.pd-day .pl-who', 'Zuständig', 'Wer den Punkt erledigt: du („Ich“), eine Person aus dem Team oder alle mit einer Position. Im Team-Link können nur Zuständige abhaken.'],
    ['.pd-start', 'Beginn', 'Wettkampfbeginn dieses Tages. Alle Zeiten „± Beginn“ rechnen von hier aus.'],
    ['.pl-round', 'davor / danach', 'Steht automatisch direkt vor oder hinter einer Runde (Qualifikation, Halbfinale, Finale). Kommt aus den Wettkampftag-Vorlagen mit „vor jeder Runde“ oder „nach jeder Runde“.'],
    ['#mail-copy', 'Mail kopieren', 'Kopiert den Mailtext zum Einfügen in dein Mailprogramm.'],
    ['#mail-copy-to', 'Empfänger kopieren', 'Kopiert die Mailadressen aller Personen im Team. Ausgegraut: Noch niemand im Team hat eine Mailadresse.'],
    // Tagesübersicht
    ['[data-ls-text]', 'Tag als Text kopieren', 'Kopiert den ganzen Tag mit Uhrzeiten, To-dos und Zuständigen – fertig für WhatsApp oder Mail. Mit Team-Link, solange er an ist, nie mit Passwort.'],
    ['#ev-zeitplan', 'Zeitplan', 'Zeitpläne aus dem Zeitplanrechner, die dort mit diesem Event verknüpft sind. Öffnet den Rechner in einem eigenen Fenster. Verknüpfen und Ändern nur im Rechner.'],
    ['#nav-zeitplan, #more-zeitplan', 'Zeitplanrechner', 'Öffnet den Zeitplanrechner in einem eigenen Fenster: Runden nach Regelwerk durchrechnen (Lead, Bouldern, Speed), mit Prüfung der Fristen. Im Rechner mit einem Event verknüpfte Zeitpläne erscheinen in der Liste und im Event als „⏱ Zeitplan ↗“.'],
    ['#plan-show', 'Showcaller', 'Sekundengenauer Ablauf je Finalrunde, getrennt vom Tagesablauf: Schritte per Generator erzeugen (Lead, Boulder, Speed), live mit großem Countdown und Weiter-Knopf durchschalten. Auch für eine andere Person per eigenem Link mit Passwort bedienbar.'],
    ['[data-ls-sheets]', 'Je Person drucken', 'Ein Blatt pro Person oder Position: das Programm des Tages und nur die eigenen To-dos (fett). Mit gewähltem Filter oben nur das eine Blatt. Ohne Telefonnummern, Zimmer und Preise.'],
    ['[data-ls-rebase]', 'Plan neu festlegen', 'Nach dem Verschieben stehen die ursprünglichen Zeiten durchgestrichen daneben und oben „… hinter Plan“. Gilt ab jetzt ein neuer Zeitplan (z. B. nach Jury-Beschluss), machst du die jetzigen Zeiten hier zum Plan.'],
    ['[data-fixtg]', 'Fester Punkt', 'Schloss antippen: Der Punkt (z. B. Siegerehrung, Livestream) bleibt beim Verschieben stehen, und alles danach auch. Rutscht etwas davor über ihn hinaus, warnt der Planer. In der Tagesübersicht läuft ein Countdown bis zum nächsten festen Punkt.'],
    ['.pl-end', 'Ende (bis)', 'Wann der Punkt endet, z. B. eine Runde 10:00 bis 13:00. Die Tagesübersicht zeigt dann „noch 25 min“; beim Verschieben rückt das Ende mit. Aus der Ausschreibung wird „bis …“ automatisch übernommen.'],
    ['[data-ls-shift]', 'Ab hier verschieben', 'Uhrzeit antippen, wenn es später (oder früher) wird: Dieser Punkt und alle späteren des Tages rücken um die gewählten Minuten. Mit Rückgängig.'],
    ['[data-ls-print]', 'Tag drucken', 'A4-Ausdruck des Tages: Ablauf mit Zuständigen und das Team nur mit Name und Position.'],
    ['[data-ls-f]', 'Filter nach Person', 'Zeigt nur die Punkte dieser Person oder Position. Die Zahl zeigt die offenen To-dos, ✓ heißt: alles erledigt.'],
    ['[data-note-open]', 'Kommentar', 'Hinweis zu diesem Punkt schreiben. Im Team-Link lesen alle mit; Zuständige können dort auch antworten.'],
    // Einstellungen
    ['#tpl-reset', 'Auf Standard zurücksetzen', 'Ersetzt die Punkte dieser Vorlage durch die mitgelieferten. Wirkt erst nach „Einstellungen speichern“.'],
    ['#tax-routes', 'Fehlende Strecken berechnen', 'Berechnet die Fahrstrecke für alle Events, bei denen noch keine eingetragen ist.'],
    ['#import-btn', 'Sicherung einspielen', 'Lädt eine gespeicherte Sicherung. Sie ersetzt alle aktuellen Daten – du wirst vorher gefragt und kannst es direkt danach rückgängig machen.'],
    ['#bk-send', 'Sicherung senden', 'Schickt die verschlüsselte Sicherung sofort per Mail, statt auf die wöchentliche zu warten.'],
  ];
  const SEL = HELP.map((h) => h[0]).join(', ');
  // Bleiben im Hilfe-Modus bedienbar: nur Ansicht wechseln, Fenster öffnen/schließen, Menüs – nie etwas, das Daten ändert
  // Wird nur gegen das angetippte Element selbst geprüft (matches, nicht closest) – Fenster tragen z. B. selbst data-tab
  const PASS = '[data-close], #mail-close, nav a, a[data-view], #mail-tabs [data-tab], #tpl-kind button, #tpl-seg button, #dtpl-disc button, #export-btn, summary, '
    + '#year-prev, #year-next, [data-day], [data-ls-day], [data-open], [data-open-sec], [data-f], #ev-mail-open, a[href^="#"]';
  // Alles, womit man etwas auslösen oder eingeben kann
  const ACT = 'button, a[href], input, select, textarea, label, [role="button"], [contenteditable]';
  if (typeof document === 'undefined') { module.exports = { HELP }; return; }
  const find = (el) => { for (const h of HELP) { const m = el.closest(h[0]); if (m) return [m, h]; } return null; };
  let on = false, pop, bar, mo, shownAt = 0;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const topLayer = (el) => { try { if (el.matches(':popover-open')) el.hidePopover(); el.showPopover(); } catch { /* ältere Browser: normal anzeigen */ } };

  function mark() { document.querySelectorAll(SEL).forEach((el) => el.classList.add('help-mark')); }
  function unmark() { document.querySelectorAll('.help-mark').forEach((el) => el.classList.remove('help-mark')); }
  // Leiste unten nur ohne offenes Fenster – sonst verdeckt sie dessen Knöpfe; im Fenster zeigt der „?“-Knopf „Hilfe beenden“
  function syncBar() {
    const show = on && !document.querySelector('dialog[open]');
    bar.hidden = !show;
    if (show) topLayer(bar); else { try { bar.hidePopover(); } catch {} }
  }
  function hidePop() { if (pop && !pop.hidden) { pop.hidden = true; try { pop.hidePopover(); } catch {} } }

  function set(v) {
    on = v;
    document.body.classList.toggle('help-on', on);
    document.querySelectorAll('[data-help-toggle]').forEach((b) => b.setAttribute('aria-pressed', on ? 'true' : 'false'));
    hidePop();
    if (on) {
      mark();
      mo = new MutationObserver(mark); mo.observe(document.body, { childList: true, subtree: true });
    } else {
      if (mo) mo.disconnect();
      unmark();
    }
    syncBar();
  }

  function show(el, h) {
    pop.innerHTML = `<b>${esc(h[1])}</b><p>${esc(h[2])}</p>`;
    pop.hidden = false; topLayer(pop);
    const r = el.getBoundingClientRect(), w = Math.min(320, window.innerWidth - 16);
    pop.style.width = w + 'px';
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    // unten nicht unter die Hilfe-Leiste legen
    const floor = (bar.hidden ? window.innerHeight : bar.getBoundingClientRect().top) - 8;
    const below = r.bottom + 8, ph = pop.offsetHeight;
    pop.style.left = left + 'px';
    pop.style.top = (below + ph > floor ? Math.max(8, r.top - ph - 8) : below) + 'px';
    shownAt = Date.now();
  }

  // Im Hilfe-Modus: Klick auf einen erklärten Knopf zeigt die Erklärung statt der Aktion (auch Auswahllisten öffnen sich nicht)
  function guard(e) {
    if (!on) return;
    const t = e.target;
    if (t.closest('[data-help-toggle], #help-pop, #help-bar')) return;
    let f = find(t);
    // Ausgegraute Knöpfe bekommen keine Klicks: im Hilfe-Modus lassen sie sie durch (CSS), hier über die Position zuordnen
    if (!f && Number.isFinite(e.clientX)) {
      const d = [...document.querySelectorAll('.help-mark:disabled')].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; });
      if (d) f = find(d);
    }
    if (!f) {
      const act = t.closest(ACT);
      if (!act || act.matches(PASS)) { if (e.type === 'click') hidePop(); return; }
      // ohne eigenen Hinweis: nichts auslösen, nur sagen, was es ist
      const box = act.matches('input[type=checkbox], input[type=radio]') || (act.matches('label') && act.querySelector('input[type=checkbox], input[type=radio]'));
      const field = act.matches('input, select, textarea, [contenteditable]') && !box;
      f = [act, [null, label(act), box ? 'Zum Abhaken oder Auswählen den Hilfe-Modus beenden.' : field ? 'Eingabefeld. Zum Ausfüllen den Hilfe-Modus beenden.' : 'Keine extra Erklärung – macht, was draufsteht. Zum Benutzen den Hilfe-Modus beenden.']];
    }
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (e.type === 'click') show(f[0], f[1]);
  }

  function label(el) {
    const l = el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].textContent) || (el.title || '').split(/[:(]/)[0]
      || el.innerText || el.getAttribute('placeholder') || '';
    const t = l.replace(/\s+/g, ' ').trim();
    return t ? (t.length > 40 ? t.slice(0, 38) + '…' : t) : 'Knopf';
  }
  function addToggle(where, cls) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'icon-btn help-btn ' + (cls || '');
    b.dataset.helpToggle = '';
    b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', 'Hilfe-Modus'); b.title = 'Hilfe-Modus: zeigt, was die Knöpfe machen (Taste ?)';
    b.textContent = '?';
    where(b);
    return b;
  }

  function init() {
    pop = document.createElement('div'); pop.id = 'help-pop'; pop.hidden = true; pop.setAttribute('popover', 'manual'); pop.setAttribute('role', 'tooltip');
    bar = document.createElement('div'); bar.id = 'help-bar'; bar.hidden = true; bar.setAttribute('popover', 'manual');
    bar.innerHTML = '<span><b>Hilfe-Modus</b> · Tippe auf einen markierten Knopf.</span><button type="button" class="btn sm" data-help-toggle>Beenden</button>';
    document.body.append(pop, bar);
    const top = document.querySelector('.top-actions');
    if (top) addToggle((b) => top.prepend(b));
    document.querySelectorAll('dialog .dlg-head').forEach((head) => {
      const close = head.querySelector('[data-close], #mail-close');
      addToggle((b) => (close ? close.before(b) : head.append(b)), 'help-dlg');
    });
    for (const type of ['pointerdown', 'mousedown', 'click']) document.addEventListener(type, guard, true);
    document.addEventListener('click', (e) => { if (e.target.closest('[data-help-toggle]')) set(!on); });
    document.addEventListener('keydown', (e) => {
      // Esc im Hilfe-Modus: erst Erklärung zu, dann Hilfe aus – schließt nie zugleich den Dialog
      if (e.key === 'Escape' && on) { e.preventDefault(); e.stopPropagation(); if (pop && !pop.hidden) hidePop(); else set(false); return; }
      if (e.key === '?' && !e.target.closest('input, textarea, select, [contenteditable]')) { e.preventDefault(); set(!on); }
    }, true);
    document.addEventListener('cancel', (e) => { if (on) e.preventDefault(); }, true);
    // Ein Dialog liegt über der Leiste: beim Öffnen Leiste neu nach oben holen
    new MutationObserver(() => { syncBar(); hidePop(); }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    // Scrollen schließt die Erklärung – nicht das Nachschwingen direkt nach dem Antippen
    window.addEventListener('scroll', () => { if (Date.now() - shownAt > 500) hidePop(); }, true);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
