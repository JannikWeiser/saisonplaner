# Tests des Saisonplaners

Diese Tests sichern ab, dass bestehende Funktionen, Sicherheit und Datenschutz bei Updates nicht kaputtgehen.

## Ausführen

```bash
node tests/run.js
```

Sie laufen **automatisch vor jedem Deploy** (`cd worker && npm run deploy`). Schlägt ein Test fehl, wird nicht deployt.

## Regeln (verbindlich)

1. **Bestehende Tests nicht verändern, um Code „grün“ zu bekommen.** Wenn ein Test fehlschlägt, ist der Code falsch – nicht der Test. Erst im Code nachsehen und dort reparieren.
2. Assertions dürfen **nicht gelöscht, gelockert oder umgangen** werden (keine `skip`, kein Auskommentieren, keine weicheren Grenzwerte).
3. Neue Funktionen bekommen **neue** Tests dazu; bestehende bleiben unverändert.
4. Ein Test darf nur geändert werden, wenn der Inhaber des Planers **ausdrücklich ein anderes Verhalten beschließt**. Dann unten im Änderungsprotokoll eintragen: Datum, Test, alte → neue Erwartung, Grund.
5. Tests verwenden **nur erfundene Daten** und schreiben nichts in den Projektordner (Ausgaben nur ins System-Temp).

## Was abgesichert ist

| Datei | Schützt |
|---|---|
| `access.test.js` | Zugang zur Cloud: nur gültige Cloudflare-Access-Tokens der freigegebenen E-Mail; gefälschte, abgelaufene, fremde Tokens, `alg: none`, falsche Anwendung/Aussteller werden abgelehnt; Testmodus nur auf localhost; Live-Konfiguration ohne Testmodus |
| `security.test.js` | Schreibschutz (CSRF), keine Google-Geheimnisse/Passwort-Hashes im Browser, Sicherheits-Header (CSP ohne unsafe-inline), Teilen-Worker liefert nur Teilen-Seiten, Personen-Link ohne Preise/Notizen/Kontakte/Hotel, Sperre nach 5 Fehlversuchen auch bei parallelen Angriffen, Kalender-Abo nur mit Passwort und ohne Preise, PDF ohne Preise wirklich ohne Preise, Google nur mit eigenem Kalender-Scope |
| `core.test.js` | Events/Checklisten/Vorlagen, Teilen-Ablauf (Passwort, neuer Link, Reset), Kalender, statische Dateien |
| `reise.test.js` | Reisekosten: Übernachtung vs. Tagesreise, Kürzungen, km, Excel/PDF-Inhalt ohne Notizen/Preise, Kalender „nur Name & Ort“ als ein Eintrag |
| `guests.test.js` | Mit Personen teilen (Checkliste je Person aus/lesen/abhaken, Name der Vorlage): eigener Link/Passwort je Person, sichtbare und verbotene Inhalte, Hotel nur mit Freigabe, Sitzung (fremd/gefälscht/abgelaufen), gemeinsame Liste (eigene löschen), Sperre, Entfernen, kein Zugriff auf Verwaltung von außen |
| `extra.test.js` | Weitere Einnahmen: Eingabeprüfung, fest/möglich in der Kalkulation, Ø pro Einsatztag unverändert, nie in Kalender/Teilen/PDF ohne Preise, Sicherung |
| `foreign.test.js` | Ausland: BMF-Sätze 2026 exakt vorbelegt, Satz des Ziellands an allen Reisetagen, Kürzungen vom Landessatz, „gültig ab“, Hinweis bei fehlendem Satz, Excel/PDF mit Land |
| `rates.test.js` | Pauschalen mit „gültig ab“: Satz je Tag, km am Abfahrtstag, Wechsel im Jahr, Bereinigung |
| `features.test.js` | Festgelegte Entscheidungen: „Heute“ nach Systemzeit bzw. eingestellter Zeitzone, eigene Angaben, Standard-Pauschalen, kein „keine Steuerberatung“-Hinweis, Tickets nur nachrichtlich, Übernachtungsregeln |
| `team.test.js`, `mail.test.js` | Team, Zimmer, Officialmail und Nachrichten-Vorlagen |
| `tasks.test.js` | Google Aufgaben (ohne Preise) |
| `docs.test.js` | Dokumente & Ordner pro Event |
| `backup.test.js` | Verschlüsselte Sicherung |
| `teamlink.test.js` | Team-Link: nur über eigene Schnittstelle freischaltbar, Passwort nur als Hash (nie im Browser), unbekannter Link = falsches Passwort, Sperre nach 5 Fehlversuchen, Team-Ansicht ohne Preise/Notizen/Kontakte/Zimmer/Hotel/„wer hat abgehakt“, Name nur aus dem Team, abhaken nur eigene To-dos, neues Passwort beendet Sitzungen, Ausschalten sofort, aus 2 Tage nach dem Event, D1-SQL: gleichzeitiges Speichern verliert kein Häkchen |
| `schedule.test.js` | Zeitplan aus der Ausschreibung: Erkennung (Bezeichnung vorne/hinten, Spannen, zwei Tage, zweizeilig, englische Doppelung und Uhrzeiten außerhalb des Zeitplans ignoriert, höchstens 100 Punkte), Zeilen aus PDF-Textstücken, Tage zuordnen; Abruf nur für Infosheet-Adressen von dav.results.info (kein SSRF), keine Weiterleitung, nur PDF, höchstens 10 MB, nie über den Teilen-Worker; pdf.js lokal, CSP unverändert streng |
| `dayexport.test.js` | Wettkampftag als Text (ganzer Tag mit Zuständigen, Team-Link ohne Passwort, nur dieser Tag) und als Ausdruck (Team nur Name + Position, nie Telefon, E-Mail, Zimmer, Preise, Notizen, wer abgehakt hat; Text maskiert; beim Drucken nur der Tag) |
| `dayplan-me.test.js` | Ablauf mit „Ich“ als Zuständige: nur genau „me“, im Planer „Ich“, im Team-Link/Text/Ausdruck Name + Rolle, Team kann diese Punkte nicht abhaken |
| `plannotes.test.js` | Kommentare zu Ablauf-Punkten: ich schreibe/lösche alle; Team nur zu eigenen Punkten (direkt/Position), löscht nur eigene, liest alle; leer/zu lang/fremd/ohne Sitzung/ohne Link abgelehnt; höchstens 20 je Punkt; Stand (rev) bleibt; Formular kann Kommentare weder setzen noch löschen; gelöschter Punkt nimmt Kommentare mit; nicht im Export ohne Preise; D1 atomar ohne Verlust beim Speichern, keine eingeschleusten Pfade |
| `rounds.test.js` | Standardpunkte je Disziplin und „nach jeder Runde“: Runden erkennen (Qualifikation/Halbfinale/Finale, nicht „Isoschluss Finale“), Disziplin aus Feld oder Name, Vorbelegung „Ergebnislisten veröffentlichen“ (geleert bleibt leer), Punkte direkt hinter jeder Runde, nie doppelt, nur passende Disziplin; Server: Bezug nur auf Runde am selben Tag, Uhrzeit immer wie die Runde, unbekannte Disziplin-Schlüssel fallen weg; Text zeigt „danach“ |
| `help.test.js` | Hilfe-Modus: jede Erklärung gehört zu einem Knopf, den es im Planer gibt (keine toten Einträge nach Umbauten), Titel/Text vollständig und kurz, kein Selektor doppelt, Hilfe lädt und speichert nichts, ist eingebunden |
| `dayplan.test.js` | Ablauf als Tages-Checkliste: relative Zeiten vom Server berechnet, Zuständige nur aus dem Team oder als Position, Häkchen nur über `/plan-done` (Formular setzt sie nie zurück, rev bleibt, Schreibschutz-Header nötig), Programmpunkte nicht abhakbar, eigene To-dos nie in Einladungen, Officialmail-Ablauf, Druck oder Kalender, Wettkampftag-Vorlage je Rolle |
| `next.test.js` | „Fürs nächste Jahr“, Frei halten, Zusage-Check |
| `setup.test.js` | Einrichtung für andere (`npm run setup`): Vorlagen ohne persönliche Werte, echte Konfiguration und `data/` stehen in `.gitignore`, erzeugte Konfiguration erfüllt dieselben Regeln wie die Live-Konfiguration (AUD, genau eine E-Mail, kein Testmodus online, Teilen-Worker ohne Mail), ungültige Eingaben werden abgelehnt |
| `planfix.test.js` | Feste Punkte, Verzug, Endzeiten: Verschieben endet am festen Punkt, Überschneidungen (Beginn oder Ende) werden gemeldet, angetippter fester Punkt rückt mit, ursprüngliche Zeit bleibt über mehrere Verschiebungen und verschwindet beim Zurückschieben, Ende rückt mit und darf nicht über Mitternacht, „Plan neu festlegen“ nur für den Tag, Verzug als Text, „(bis …)“ aus der Ausschreibung wird Dauer, Server übernimmt fix/dur/t0 nur gültig und nie an Davor/Danach-Punkten; Schloss, „bis“, Countdown, Team-Seite, Hilfe vorhanden |
| `sheets.test.js` | „Je Person drucken“: wer ein Blatt bekommt (Ich, Personen mit eigenen Punkten, Positionen ohne Person im Team), Filter wie in der Tagesübersicht, Blatt mit Programm und nur eigenen To-dos (fett), Einzelblatt per Filter, HTML maskiert, nie Preise, Kontaktdaten, Zimmer, Notizen, Kommentare; Knopf, Seitenumbruch und Hilfe-Text vorhanden |
| `planshift.test.js` | „Ab hier verschieben“: Punkt und alle späteren des Tages rücken, relative Punkte ändern den Abstand, Davor/Danach bleiben an der Runde, Reihenfolge bleibt, Rückgängig ergibt den alten Stand, nicht über Mitternacht, nicht ab Punkten ohne eigene Uhrzeit, Server übernimmt das Ergebnis |
| `limits.test.js` | Zu große Anfragen (über 2 MB) werden abgelehnt, ohne den Inhalt einzulesen |
| `prepdisc.test.js` | Vorbereitung je Disziplin (Vorabend-Punkte Bouldern/Lead/Speed), nur bei Rollen mit eigener Checkliste, Disziplin aus Feld vor Name, geleerte Vorlagen bleiben leer |
| `roles.test.js` | Eigene Rollen: Säubern, eigene Vorlage, Vergütung, gelöschte Rolle, keine Rollen-ID in Kalender/CSV, im Clon je Person getrennt |
| `eventextras.test.js` | Weitere Einnahmen je Event: Grenzen, Summe, Saison; nie in Teilen, Kalender oder Druck ohne Preise |
| `multiuser.test.js` | Clon: jede Person sieht und ändert nur ihren eigenen Bereich, eigener Planer unberührt, keine Logs, kein Google, kein Teilen |
| `invites.test.js` | Termin-Einladungen: nur freigegebene Teile, nie Preise/Notizen/Checkliste, Annehmen nur durch Empfänger, Planer läuft ohne Clon-Datenbank weiter |
| Syntax | `node --check` aller Browser- und Server-Dateien |

## Änderungsprotokoll

| Datum | Test | Änderung | Grund |
|---|---|---|---|
| 21.12.2026 | `planfix.test.js` (neu) | neuer Test, keine bestehende Erwartung geändert (`planshift.test.js` gilt unverändert: Rückgängig ergibt weiter genau den alten Stand) | Wunsch Inhaber: feste Punkte, Verzug-Anzeige, Endzeiten, Countdown zum festen Punkt |
| 21.12.2026 | `sheets.test.js` (neu) | neuer Test, keine bestehende Erwartung geändert; Filterlogik der Tagesübersicht nach `Lib.planMatch` verschoben (gleiches Verhalten) | Wunsch Inhaber: Ablauf je Person drucken (Idee „Function Sheets“) |
| 20.12.2026 | `planshift.test.js` (neu) | neuer Test, keine bestehende Erwartung geändert | Wunsch Inhaber: „Ab hier verschieben“ für Verspätungen am Wettkampftag |
| 19.12.2026 | `limits.test.js` (neu) | Zu große Anfragen (Content-Length über 2 MB) werden mit 400 abgelehnt, ohne den Inhalt einzulesen; normale Anfragen laufen weiter | Gesamt-Review: Härtung der öffentlich erreichbaren Team-Seite |
| 19.12.2026 | `prepdisc.test.js` (neu) | Vorbereitung je Disziplin: Vorbelegung Bouldern/Lead/Speed am Vorabend, nur bei Rollen mit eigener Checkliste, Disziplin aus Feld vor Name, eigene Disziplin-Vorlage ersetzt Vorbelegung, doppelte IDs einmal, Server speichert nur selbst gespeicherte Disziplin-Vorlagen (geleert bleibt leer, unbekannte fallen weg), Zeitangabe „nach jedem Finale“ bleibt erhalten | Entscheidung Inhaber: Vorabend-Punkte je Disziplin |
| 19.12.2026 | `core.test.js` (Eingabe ergänzt) | Prüft die Rollen-Vorlagen; da sein Test-Event „DM Lead“ heißt, bekäme es jetzt die Lead-Vorabend-Punkte dazu. Die Lead-Vorbereitung wird dort ausdrücklich geleert, damit der Test weiter genau dasselbe prüft (Disziplin-Punkte prüft `prepdisc.test.js`) | Vorbereitung je Disziplin |
| 19.12.2026 | `rounds.test.js` (geändert + erweitert) | Vorbelegung erweitert: „Uhr prüfen“ vor jeder Runde, „Ergebnisse finalisieren“ nach jedem Finale (nicht nach Quali/Halbfinale), Lead „Topos veröffentlichen (…)“ vor jeder Runde; Erwartungen an Position/Reihenfolge entsprechend angepasst | Entscheidung Inhaber |
| 19.12.2026 | `rounds.test.js` (geändert + erweitert) | Mechanik-Tests (Reihenfolge, nie doppelt, nur genannte Runde, Lead/Speed-Trennung) rechnen jetzt ausdrücklich mit „Alle Disziplinen“ = nur Ergebnislisten (`ERG`), weil die Vorbelegung gewachsen ist – sie prüfen weiter genau dasselbe. Neu: volle Vorbelegung (Ergebnislisten, Einspruchsfrist beachten, Startliste nächste Runde erstellen), „nächste Runde“ entfällt nach einem Finale, nicht nach Halbfinale; kommen Punkte nachträglich dazu, steht der Danach-Block in Vorlagen-Reihenfolge (eigene Punkte dahinter), ohne neue Punkte bleibt die eigene Reihenfolge | Entscheidung Inhaber: Einspruchsfrist und Startliste nächste Runde standardmäßig |
| 19.12.2026 | `rounds.test.js` (geändert + erweitert) | Erwartung „Bouldern ohne Vorbelegung“ ersetzt durch „Bouldern und Lead vorbelegt mit Startlisten und Tablets verteilen (vor) / einsammeln (nach jeder Runde), Speed ohne“; Lead-Isolationstest bekommt explizit leere Lead-Vorlage, Test „geleerte Vorbelegung“ (Bouldern-Event) explizit leere Bouldern-Vorlage – beide prüfen weiter genau dasselbe. Neu: „vor jeder Runde“ (Reihenfolge davor → Runde → danach, nie doppelt, Bezug nur auf Runde am selben Tag, Uhrzeit wie die Runde, „davor“ im WhatsApp-Text, Davor/Danach kleben an ihrer Runde auch bei weiteren Punkten zur selben Uhrzeit, nachträglich ergänzte Danach-Punkte kommen hinter vorhandene – gleiche Reihenfolge wie bei neuem Ablauf), geleerte Disziplin-Vorlagen bleiben leer | Entscheidung Inhaber: Startlisten/Tablets bei Lead und Bouldern standardmäßig |
| 19.12.2026 | `help.test.js` (erweitert) | Texte ohne Technikbegriffe, Reiter nie in der Hilfe, sicherer Modus gibt nur das angetippte Element frei (nie allgemeines `[data-tab]` o. Ä.) | Prüfung aller Knöpfe auf Wunsch Inhaber: Im Ablauf-Fenster ließ die Freigabe für Reiter jeden Knopf durch (z. B. Punkt löschen) – behoben, nur Ergänzungen |
| 19.12.2026 | `help.test.js` (neu), `run.js` (Syntax `help.js`) | neuer Test, keine bestehende Erwartung geändert | Hilfe-Modus für die Knöpfe |
| 19.12.2026 | `teamlink.test.js` (präzisiert) | Suche nach verbotenen Werten (z. B. Tagessatz „4321“) nimmt nur das Sitzungs-Token aus, dessen Zeitstempel in Millisekunden die Ziffern zufällig enthalten kann (Fehlalarm vor dem Deploy, ca. 1 von 1000 Läufen); alle anderen Inhalte werden weiter geprüft, keine Erwartung gelockert | Fehlalarm beim Deploy der Disziplin-Punkte |
| 19.12.2026 | `rounds.test.js` (neu) | neuer Test, keine bestehende Erwartung geändert (Vorbelegung bewusst nicht in gespeicherte Einstellungen, damit `dayplan.test.js` unverändert gilt) | Ergebnislisten nach jeder Runde, Standardpunkte je Disziplin |
| 19.12.2026 | `plannotes.test.js` (neu) | neuer Test, keine bestehende Erwartung geändert | Kommentare zu Ablauf-Punkten (Team kann zu eigenen Punkten schreiben) |
| 19.12.2026 | `dayplan-me.test.js` (neu) | neuer Test, keine bestehende Erwartung geändert | „Ich“ als Zuständige im Ablauf |
| 19.12.2026 | `schedule.test.js` (neu) | neuer Test, keine bestehende Erwartung geändert | Zeitplan aus der Ausschreibung (Stufe 4) |
| 19.12.2026 | `dayexport.test.js` (neu) | neuer Test, keine bestehende Erwartung geändert | Wettkampftag als Text und Ausdruck (Stufe 3) |
| 19.12.2026 | `teamlink.test.js` (neu), `run.js` | neuer Test; Syntaxprüfung zusätzlich für `public/teilen/team.js` – keine bestehende Erwartung geändert | Team-Link für den Wettkampftag (Stufe 2) |
| 19.12.2026 | `dayplan.test.js` (neu) | neuer Test, keine bestehende Erwartung geändert | Ablauf als Tages-Checkliste mit Zuständigen, Leitstand und Wettkampftag-Vorlage (Stufe 1) |
| 2026-12-14 | alle | Suite angelegt | Prüfung auf Bugs, Sicherheit, Datenschutz |
| 2026-12-14 | `features.test.js` „Heute“ | immer deutsche Zeit → Systemzeit des Geräts als Standard, eigene Zeitzone einstellbar; Server: eigene Zone → Gerätezone → Berlin | Entscheidung Inhaber |
| 2026-12-14 | `security.test.js` Testdaten | Beträge 987/876/765/654/55 → 98761/87651/76541/65431/13579, Prüfungen unverändert | Fehlalarm: „55“ usw. kam zufällig in Zeitstempeln vor (z. B. 15:55); 5-stellige Zahlen kommen in Zeitstempeln nie vor |
| 2026-12-14 | `security.test.js` (neu) | Kalender ohne Ansprechpartner/Kontaktdaten | Entscheidung Inhaber: keine Namen im Kalender |
| 2026-12-14 | `next.test.js`, `mail.test.js` Testdaten | echter Name → erfundener Name „Max Mustermann“, Prüfungen unverändert | Regel 5 (nur erfundene Daten), Vorbereitung zum Weitergeben |
| 2026-12-14 | `setup.test.js` (neu) | Einrichtung für andere | Weitergabe per `npm run setup`; `access.test.js` unverändert, prüft weiter die lokale `worker/wrangler.jsonc` |
| 2026-12-14 | `foreign.test.js` (neu) | Auslandspauschalen | Entscheidung Inhaber: Ländertabelle, BMF-Regel |
| 2026-12-15 | `setup.test.js` (erweitert) | Deploy-Button: `wrangler.jsonc` im Hauptordner ohne persönliche Werte, ohne Access-Werte bricht `scripts/button-deploy.mjs` ab, Prüfung vor dem Veröffentlichen lehnt unvollständige/unsichere Werte ab | Entscheidung Inhaber: Deploy-Button (nur Planer); `access.test.js` unverändert |
| 2026-12-15 | `extra.test.js` (neu) | Weitere Einnahmen | Wunsch Inhaber |
| 2026-12-15 | `guests.test.js` (neu) | Mit Personen teilen | Entscheidung Inhaber: Link je Person, nur Links als Dateien, eintragen/abhaken/eigene löschen |
| 2026-12-15 | `core.test.js`, `security.test.js`, `guests.test.js` | Alte Checklisten-Freigabe (`/api/events/:id/share`) entfernt; dieselben Prüfungen (Hash nie im Browser, keine Leaks, Sperre auch parallel, Reset, kein Einschleusen per PUT/Import, nichts im Druck) laufen jetzt über einen Personen-Link; neu: alte Freigabe liefert 404, alte `share`-Felder aus Sicherungen werden verworfen | Entscheidung Inhaber: Server-Teil entfernen, Tests anpassen erlaubt |
| 2026-12-15 | `security.test.js`, `guests.test.js` | Ergänzt (Prüfung): kein Serverfehler bei JSON ohne Objekt; Name entfernter Personen an Einträgen gelöscht; gemeinsame Listen in Sicherung, Import und Rückgängig | Audit-Funde, nur Ergänzungen |
| 2026-12-15 | `docs.test.js`, `guests.test.js` | Dokumente/Ordner für Eingeladene nur mit Freigabe je Link (neue Felder `folderGuest`, `folder2Guest`, `guest`); Test-Event gibt Ordner + Zeitplan frei, nicht freigegebener Vertrag/zweiter Ordner dürfen nicht sichtbar sein | Entscheidung Inhaber: nur mit Freigabe |
| 2026-12-15 | `core.test.js`, `security.test.js` | Fehlalarme behoben, Prüfungen unverändert: Testpreis 999 → 97531 (zufällige Event-IDs enthielten manchmal „999“); „falscher Abo-Link“ ändert das letzte Zeichen jetzt immer (vorher wirkungslos, wenn es schon „A“ war) | Fehlalarm-Korrektur |
| 2026-12-15 | `guests.test.js` | Ergänzt: Checkliste je Person (nicht zeigen / nur lesen / abhaken), Name der Vorlage, Abhaken ändert nur „erledigt“, ohne Recht oder Sitzung 403, auch unveränderte Vorlagen-Listen | Entscheidung Inhaber |
| 2026-12-15 | `docs.test.js`, `guests.test.js` | Neue Felder `folderName`, `folder2Name` (Name je Ordner) in der erwarteten Form; ergänzt: eigener Ordner-Name und Vertical-Life-Link auf der geteilten Seite | Entscheidung Inhaber |
| 2026-12-15 | `eventextras.test.js` (neu) | Weitere Einnahmen je Event (Rolle & Vergütung): Säubern (max. 10, 0–100.000 €, doppelte IDs), Summe, Saison; nie in Teilen, ICS oder Druck ohne Preise | Entscheidung Inhaber |
| 2026-12-15 | `docs.test.js` | Verschärft: Druck-Prüfungen nutzen jetzt die Vorlage mit `__DATA__` – vorher prüften sie eine leere Seite und konnten nie anschlagen | Prüfung wirksam gemacht |
| 2026-12-17 | `multiuser.test.js` (neu) | Clon mit mehreren Personen (`MULTI_USER`): jede Person sieht/ändert/importiert/exportiert nur ihren eigenen Bereich (echte SQLite statt D1), eigener Planer (ohne Bereich) unberührt, Google im Clon überall 404, Clon-Konfiguration kann den eigenen Planer/die eigene Datenbank nie überschreiben | Entscheidung Inhaber: Clon mit einer Datenbank für alle, getrennte Daten, Updates per Befehl |
| 2026-12-17 | `multiuser.test.js` (erweitert) | Clon-Konfiguration ohne `observability: false` wird abgelehnt; Datenschutz-Hinweis nennt die OpenStreetMap-Kartendienste; Clon bietet kein Teilen an | Entscheidung Inhaber nach Datenschutz-Prüfung, nur Ergänzungen |
| 2026-12-18 | `roles.test.js` (neu) | Eigene Rollen: Säubern (ID-Format, Namen eindeutig, max. 20, eingebaute nicht umbenennbar), eigene Vorlage je Rolle, Vergütung mit Satz der eigenen Rolle, gelöschte Rolle = „Rolle offen“, keine Rollen-ID in Kalender/CSV, im Clon je Person getrennt | Wunsch Inhaber: eigene Rollen (z. B. Trainer) und eigene Checklisten-Vorlagen |
| 2026-12-18 | `invites.test.js` (neu) | Termin-Einladungen über den Briefkasten: nur freigegebene Teile verlassen den Planer (nie Preise, Notizen, Rechnung, Reisekosten, Checkliste, Rückblick, private Dokumente; Kontakte nur mit Häkchen), Personenliste ohne E-Mail/Bereich, nur Empfänger kann annehmen, Vergütung aus eigenem Konto, Änderungen nur mit Bestätigung, Absage/Zurückziehen, Briefkasten-Code fasst nur `post_*` an, Briefkasten ist nie die eigene Datenbank | Wunsch Inhaber: Termine untereinander teilen, Planer und Clon nur über Einladungen verbunden |
| 2026-12-18 | `invites.test.js` (erweitert) | Nach Datenschutz- und Tempo-Prüfung: PDF (mit und ohne Preise) ohne Einladungsdaten, Briefkasten je Anfrage genau eine Datenbank-Runde (auch bei 15 Einladungen), vergangene Einladungen werden gelöscht, höchstens 50 Einladungen je Event, keine Zeitstempel zu Personen; Tabellen-Prüfung erkennt jetzt auch JOIN | Wunsch Inhaber: Datenschutz und flüssiger Betrieb, nur Ergänzungen |
| 2026-12-19 | `invites.test.js` (erweitert) | Ausfall-Fall: Ist die Clon-Datenbank weg oder die POST-Bindung entfernt, laufen Laden, Einstellungen, Event anlegen/ändern/löschen im eigenen Planer weiter; nur Einladen schlägt sauber fehl | Sicherheitsprüfung auf Wunsch Inhaber („läuft meine Instanz weiter, wenn der Clon abgeschaltet wird?“), nur Ergänzung |
