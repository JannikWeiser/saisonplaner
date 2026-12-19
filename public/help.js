'use strict';
/* Hilfe-Modus: „?“ oben (oder Taste ?) schaltet ihn ein. Dann sind erklärte Knöpfe markiert; ein Klick zeigt die Erklärung,
   statt die Aktion auszulösen. Alle anderen Knöpfe (Navigation, Schließen) funktionieren normal. Texte nur hier, keine Daten. */
(function () {
  // [CSS-Selektor, Titel, Erklärung] – nur Knöpfe, die nicht selbsterklärend sind
  const HELP = [
    // Kopfzeile
    ['#priv-btn', 'Privat-Modus', 'Blendet Übersicht und Beträge aus, z. B. wenn jemand mit auf den Bildschirm schaut. Nochmal tippen (oder Taste P) zeigt alles wieder.'],
    ['#google-pill', 'Google-Kalender', 'Verbindet den Planer mit deinem Google-Kalender. Zusagen und Anfragen werden dann dort eingetragen und aktuell gehalten.'],
    ['#export-btn', 'Export', 'Öffnet die Exporte: PDF mit Preisen (für dich), PDF zum Teilen (ohne Preise und Notizen), CSV für Excel und Kalenderdateien.'],
    ['[data-export="pdf0"]', 'PDF zum Teilen', 'Jahresübersicht ohne Preise, Notizen und Gründe von Blockern – zum Weitergeben gedacht.'],
    ['[data-export="pdf1"]', 'PDF mit Preisen', 'Jahresübersicht mit allen Beträgen. Nur für dich, nicht weitergeben.'],
    ['[data-export="ics"]', 'Kalenderdatei ausführlich', 'Alle Events als .ics-Datei zum Import in einen Kalender, ohne Preise. Ein erneuter Import erzeugt keine doppelten Einträge.'],
    ['[data-export="icsk"]', 'Kalenderdatei nur Name & Ort', 'Wie die ausführliche Kalenderdatei, aber pro Event nur Name und Ort – z. B. für einen geteilten Familienkalender.'],
    ['#new-blocker, #mehr-blocker', 'Blocker', 'Sperrt Tage, an denen du nicht kannst (Geblockt), unsicher bist oder die du frei halten willst. Neue Events auf diesen Tagen bekommen eine Warnung.'],
    ['#inbox-btn', 'Einladungen', 'Termine, die dir jemand aus einer anderen Planer-Installation geschickt hat. Du kannst sie annehmen oder ablehnen.'],
    // Event
    ['#ev-status', 'Status', 'Zusage = fest eingeplant und abgerechnet. Angefragt = noch offen. Nur Kalenderinfo = steht im Kalender, zählt aber nicht als Einsatz.'],
    ['#ev-ms-clear', 'Kein Meldeschluss', 'Entfernt den Meldeschluss. Fristen in der Checkliste, die am Meldeschluss hängen, entfallen dann.'],
    ['[data-reset]', 'Standard', 'Setzt den Betrag auf deinen Standardsatz aus den Einstellungen zurück.'],
    ['#ev-route', 'Strecke berechnen', 'Berechnet die Kilometer von deiner Adresse zur Halle für die Fahrtkosten (über OpenStreetMap).'],
    ['#ev-mail-open', 'Team & Nachrichten', 'Öffnet Team, Ablauf des Wettkampftags und die Officialmail für dieses Event.'],
    ['#ev-report-copy', 'Zeile kopieren', 'Kopiert die Zeile für die Einsatzübersicht (Datum, Veranstaltung, Ebene, Ort, Disziplin, Rolle) zum Einfügen in Excel.'],
    ['#ev-duplicate', 'Duplizieren', 'Legt eine Kopie dieses Events an, z. B. für einen ähnlichen Wettkampf.'],
    ['#ev-nextyear', 'Fürs nächste Jahr', 'Legt das Event fürs nächste Jahr am gleichen Wochentag als Anfrage an – mit Team, Ablauf und Halle, ohne Häkchen.'],
    // Team & Nachrichten
    ['#mail-tabs [data-tab="plan"]', 'Ablauf', 'Der Tagesablauf: Programmpunkte (◷) und To-dos (☐) mit Zeit und Zuständigen – Grundlage für Tagesübersicht, Team-Link und Ausdruck.'],
    ['#mail-tabs [data-tab="preview"]', 'Vorschau', 'Zeigt die fertige Officialmail so, wie sie verschickt wird.'],
    ['#plan-sched', 'Zeitplan aus der Ausschreibung', 'Liest den Zeitplan aus dem PDF der Ausschreibung (Link oder Datei). Du wählst aus, welche Punkte in den Ablauf kommen.'],
    ['a[href^="#leitstand"]', 'Tagesübersicht', 'Der Wettkampftag fürs Handy: was jetzt und als Nächstes ansteht, To-dos abhaken, Stand pro Person.'],
    ['#plan-leitstand', 'Tagesübersicht', 'Der Wettkampftag fürs Handy: was jetzt und als Nächstes ansteht, To-dos abhaken, Stand pro Person.'],
    ['[data-tl="on"]', 'Team-Link freischalten', 'Erzeugt einen Link mit Passwort fürs ganze Team. Alle sehen den Ablauf, wählen ihren Namen und haken ihre To-dos ab. Keine Preise, Notizen oder Kontaktdaten. Schaltet sich 2 Tage nach dem Event von selbst ab.'],
    ['[data-tl="copy"]', 'Link kopieren', 'Kopiert den Team-Link. Das Passwort am besten auf einem anderen Weg schicken.'],
    ['[data-tl="pw"]', 'Neues Passwort', 'Vergibt ein neues Passwort. Der Link bleibt gleich, alle müssen sich neu anmelden.'],
    ['[data-tl="off"]', 'Team-Link ausschalten', 'Der Link funktioniert sofort nicht mehr. Häkchen und Kommentare bleiben im Planer.'],
    ['[data-tpl-ins]', 'Vorlage einfügen', 'Übernimmt die Punkte aus deinen Wettkampftag-Vorlagen (Rolle und Disziplin) in diesen Tag.'],
    ['.pd-copy', 'Tag kopieren nach …', 'Kopiert alle Punkte dieses Tages auf einen anderen Tag – ohne Häkchen und Kommentare.'],
    ['.pd-day .pl-kind', 'Programmpunkt oder To-do', '◷ = Programmpunkt (geht in Mails und WhatsApp-Text). ☐ = To-do zum Abhaken. Antippen wechselt.'],
    ['.pd-day .pl-mode', 'Zeitangabe', 'Uhrzeit = feste Zeit. ± Beginn = Minuten zum Wettkampfbeginn des Tages (−60 = eine Stunde vorher); verschiebt sich mit, wenn sich der Beginn ändert.'],
    ['.pd-day .pl-who', 'Zuständig', 'Wer den Punkt erledigt: du („Ich“), eine Person aus dem Team oder alle mit einer Position. Im Team-Link können nur Zuständige abhaken.'],
    ['.pd-start', 'Beginn', 'Wettkampfbeginn dieses Tages. Alle Zeiten „± Beginn“ rechnen von hier aus.'],
    ['.pl-round', 'danach', 'Steht automatisch direkt hinter einer Runde (Qualifikation, Halbfinale, Finale). Kommt aus den Wettkampftag-Vorlagen mit „nach jeder Runde“.'],
    ['#mail-copy', 'Mail kopieren', 'Kopiert den Mailtext zum Einfügen in dein Mailprogramm.'],
    ['#mail-copy-to', 'Empfänger kopieren', 'Kopiert die Mailadressen aller Personen im Team.'],
    // Tagesübersicht
    ['[data-ls-text]', 'Tag als Text kopieren', 'Kopiert den ganzen Tag mit Uhrzeiten, To-dos und Zuständigen – fertig für WhatsApp oder Mail. Mit Team-Link, solange er an ist, nie mit Passwort.'],
    ['[data-ls-print]', 'Tag drucken', 'A4-Ausdruck des Tages: Ablauf mit Zuständigen und das Team nur mit Name und Position.'],
    ['[data-ls-f]', 'Filter nach Person', 'Zeigt nur die Punkte dieser Person oder Position. Die Zahl sind offene To-dos, ✓ heißt alles erledigt.'],
    ['[data-note-open]', 'Kommentar', 'Hinweis zu diesem Punkt schreiben. Im Team-Link lesen alle mit; Zuständige können dort auch antworten.'],
    // Einstellungen
    ['#tpl-kind [data-k="day"]', 'Wettkampftag-Vorlagen', 'Punkte für den Ablauf am Wettkampftag – je Rolle und je Disziplin. Im Event mit „Vorlage einfügen“ übernehmen.'],
    ['#tpl-kind [data-k="prep"]', 'Vorbereitungs-Checkliste', 'Aufgaben mit Fristen vor dem Wettkampf (z. B. Meldeliste prüfen). Jedes Event bekommt automatisch die Liste seiner Rolle.'],
    ['#dtpl-disc', 'Je Rolle / je Disziplin', 'Je Rolle gilt für alle Events dieser Rolle. Die Disziplin-Reiter kommen zusätzlich dazu, passend zur Disziplin des Events.'],
    ['#tpl-reset', 'Auf Standard zurücksetzen', 'Ersetzt die Punkte dieser Vorlage durch die mitgelieferten. Wirkt erst nach „Einstellungen speichern“.'],
    ['#tax-routes', 'Fehlende Strecken berechnen', 'Berechnet die Kilometer für alle Events, bei denen noch keine Strecke eingetragen ist.'],
    ['#import-btn', 'Sicherung einspielen', 'Lädt eine gespeicherte Sicherung. Achtung: ersetzt die aktuellen Daten.'],
    ['#bk-send', 'Sicherung senden', 'Schickt jetzt eine verschlüsselte Sicherung an deine Mailadresse.'],
  ];
  const SEL = HELP.map((h) => h[0]).join(', ');
  if (typeof document === 'undefined') { module.exports = { HELP }; return; }
  const find = (el) => { for (const h of HELP) { const m = el.closest(h[0]); if (m) return [m, h]; } return null; };
  let on = false, pop, bar, mo;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const topLayer = (el) => { try { if (el.matches(':popover-open')) el.hidePopover(); el.showPopover(); } catch { /* ältere Browser: normal anzeigen */ } };

  function mark() { document.querySelectorAll(SEL).forEach((el) => el.classList.add('help-mark')); }
  function unmark() { document.querySelectorAll('.help-mark').forEach((el) => el.classList.remove('help-mark')); }
  function hidePop() { if (pop && !pop.hidden) { pop.hidden = true; try { pop.hidePopover(); } catch {} } }

  function set(v) {
    on = v;
    document.body.classList.toggle('help-on', on);
    document.querySelectorAll('[data-help-toggle]').forEach((b) => b.setAttribute('aria-pressed', on ? 'true' : 'false'));
    hidePop();
    if (on) {
      mark();
      mo = new MutationObserver(mark); mo.observe(document.body, { childList: true, subtree: true });
      bar.hidden = false; topLayer(bar);
    } else {
      if (mo) mo.disconnect();
      unmark();
      bar.hidden = true; try { bar.hidePopover(); } catch {}
    }
  }

  function show(el, h) {
    pop.innerHTML = `<b>${esc(h[1])}</b><p>${esc(h[2])}</p>`;
    pop.hidden = false; topLayer(pop);
    const r = el.getBoundingClientRect(), w = Math.min(320, window.innerWidth - 16);
    pop.style.width = w + 'px';
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    const below = r.bottom + 8, ph = pop.offsetHeight;
    pop.style.left = left + 'px';
    pop.style.top = (below + ph > window.innerHeight - 8 ? Math.max(8, r.top - ph - 8) : below) + 'px';
  }

  // Im Hilfe-Modus: Klick auf einen erklärten Knopf zeigt die Erklärung statt der Aktion (auch Auswahllisten öffnen sich nicht)
  function guard(e) {
    if (!on) return;
    const t = e.target;
    if (t.closest('[data-help-toggle], #help-pop, #help-bar')) return;
    const f = find(t);
    if (!f) { if (e.type === 'click') hidePop(); return; }
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (e.type === 'click') show(f[0], f[1]);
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
    new MutationObserver(() => { if (on) topLayer(bar); hidePop(); }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    window.addEventListener('scroll', hidePop, true);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
