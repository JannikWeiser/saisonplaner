# Zeitplanrechner

Eigenständige Browser-App unter **zeitplan.comptools.cloud**: berechnet einen Wettkampf-Zeitplan (Klettern) nach dem **DAV Nationalen Regelwerk Klettern 27.1** und prüft ihn gegen die Regeln. Später Grundlage für einen Showcaller-Modus.

## Grundsätze

- **Speichern:** immer im Browser (`localStorage`, Präfix `zp:`). Wer zusätzlich im Saisonplaner eingetragen ist, speichert automatisch auch dort (siehe unten). Alle anderen: nur im Browser, Weitergabe per Datei. Keine Personendaten, keine Preise.
- **Netzwerk** nur in `sync.js` und nur zur eigenen Adresse (`/api/…`, gleiche Herkunft, keine Umleitungen). Keine CDNs, keine Schriften von außen.
- **Strenge CSP** (`default-src 'self'`, ausgeliefert von `worker/src/zeitplan.mjs`): kein Inline-Script, kein `style=`, keine `on…=`-Handler, kein `eval`. Nutzertext wird immer maskiert (`ZP.esc`).
- **Zugang** nur über Cloudflare Access (Worker prüft das Token).
- Aussehen wie der Saisonplaner (Design-System Teal, Hell/Dunkel, Systemschrift). Getestet bei 375 px und Desktop; Druck auf A4 schwarz-weiß (nur der berechnete Zeitplan).

## Dateien (`zeitplan/public`)

| Datei | Inhalt |
|---|---|
| `index.html` | Seite (nur eigene Skripte/CSS) |
| `calc.js` | Rechenlogik ohne DOM, UMD: Browser `window.ZP`, Node `require` (Tests) |
| `app.js` | Oberfläche, Speichern, Export/Import, Kopieren, Drucken |
| `sync.js` | Verbindung zum Saisonplaner (`window.ZPSync`, UMD; prüft alle Antworten) |
| `app.css` | Aussehen, Mobil, Druck |
| `theme.js` | Hell/Dunkel vor dem ersten Zeichnen (`zp:theme`) |
| `icon.svg` | Symbol |

Tests: `tests/zeitplan.test.js` (läuft mit `node tests/run.js`). Lokal ansehen: `python3 -m http.server 8741` in `zeitplan/public`.

## Bedienung

- Kopfzeile: gespeicherte Zeitpläne wählen, **+ Neu**, **Als Text kopieren**, **Drucken**, **Mehr** (Duplizieren, Exportieren, Importieren, Für den Planer exportieren, Beispiel, Darstellung, Löschen mit Rückfrage).
- Ein Zeitplan hat **Tage** (Datum, Beginn). Je Tag laufen **Blöcke** nacheinander: **Runden** (Dauer wird berechnet) oder **Programmpunkte** (Text + Dauer, z. B. Technical Meeting, Siegerehrung).
- Jeder Block hat ein Feld **Beginn** (leer = direkt im Anschluss). Mit eingetragener Uhrzeit beginnt er genau dann; der Rechner zeigt die **Lücke** oder **Überschneidung** zum Block davor (Kennzeichen „Start“). Daneben der Haken **fest**: nur feste Punkte gehen mit `"fix": true` in den Planer und bleiben dort beim Verschieben stehen (🔒); eine Startzeit ohne „fest“ rückt mit. Gespeichert als `fix` (Uhrzeit) und `soft: true` (= nicht fest); alte Zeitpläne ohne `soft` bleiben fest. Neu eingetragene Uhrzeiten sind zunächst nicht fest.
- Runde aufklappen: Format, Runde, Kategorien mit Starterzahl, Vorgaben (alle änderbar), „Zeiten rund um die Runde“ und **So gerechnet**.
- Mehrere Kategorien in einer Runde: *gleichzeitig* (eigene Routen/Wände/Bahnen → längste zählt), *nacheinander* (Summe) oder *abwechselnd an einer Wand* (nur World-Series-Finale und Speed-Finale). Ab 3 Kategorien bei „gleichzeitig“: **auf k Bereichen** – die Kategorien laufen in der Reihenfolge der Liste, jede auf dem Bereich, der zuerst frei wird.
- Beginnen Kategorien zu verschiedenen Zeiten (nacheinander oder auf weniger Bereichen), wählst du die **Besichtigung**: je Kategorie (direkt vor ihrem Start, Standard), je Durchgang (bei k Bereichen starten jeweils k Kategorien gemeinsam, wenn der vorige Durchgang ganz fertig ist, mit einer gemeinsamen Besichtigung) oder gemeinsam vorab (einmal für alle, spätere Kategorien ohne eigene Besichtigung). **Präsentation:** vor jedem späteren Start (Standard) oder **nur einmal am Anfang** für alle – dann starten spätere Kategorien direkt. **Ergebnis + Einspruchsfrist** steht je Kategorie-Ende (gleiches Ende zusammengefasst, z. B. „– U15 W, U15 M“), auch wenn Kategorien gleichzeitig, aber unterschiedlich lange klettern. Aufwärmen/Isolation gibt es **je Runde nur einmal** (ab dem ersten Start of Play); dazu eine Zeile „Herren klettert 11:32–12:52“ (auch im Text und im Planer-Export). Lead 4.5 und Jugend 20:00 werden **je Kategorie** geprüft.
- **Eigene Vorgaben:** „Als meine Vorgabe merken“ speichert die Einstellungen einer Runde (nur Zahlen, keine Namen) für neue Runden mit gleichem Format und gleicher Runde (`zp:vorgaben`, wird wie ein Import geprüft). „Eigene Vorgabe löschen“ → wieder Regelwerk.
- Rechts (mobil: Reiter „Zeitplan“) die Zeitleiste je Tag mit Unterzeilen und Warnungen.
- Warnungen lassen sich mit ✕ ausblenden (in der Zeitleiste und am Punkt). Der Zeitplan merkt sich das (Feld `hide`, wird mit gespeichert, exportiert und im Saisonplaner abgelegt). Schlüssel = Punkt + Art der Warnung; Zahlen zählen nicht mit, damit eine Überschneidung nicht bei jeder Minute wieder erscheint. Am Punkt „Wieder anzeigen“, unter der Zeitleiste „Alle wieder anzeigen“. Ausgeblendete Warnungen erscheinen nicht im Ausdruck.

## Formeln

Alle Zeiten in Minuten; die Dauer einer Runde wird auf ganze Minuten aufgerundet.
Runde = Besichtigung + Präsentation + Pause nach Präsentation + Kletterteil. Start of Play = Beginn + Besichtigung + Präsentation + Pause.

**Lead** (Anhang A) – Vorgaben: Kletterzeit 6, Wechsel 2, Quali 2 Routen (Flash, Besichtigung 0), Halbfinale/Finale 1 Route (On Sight, Besichtigung 6), Reinigung alle 20 mit 5 min.
- Dauer je Route = n × (Kletterzeit + Wechsel) + Reinigungen × Reinigungsdauer; Reinigungen = ⌈n / Intervall⌉ − 1, nur bei mehr als 22 Startenden (4.3), in gleichmäßigen Abständen. Die volle Kletterzeit ist ein **Höchstwert** – real meist kürzer.
- 2 Routen: laufen gleichzeitig, Route 2 versetzt um ⌊n/2⌋ (2.1). Für jede Person wird der Abstand „Ende Versuch Route A → Beginn Route B“ berechnet (Ende = Start + Kletterzeit), auch über das Listenende hinweg.
- Beispiel: 8 Finalist:innen → 8 × (6 + 2) = 64 min + 6 min Besichtigung.

**Bouldern Intervall** (Anhang C) – DM Quali/Halbfinale 5 min fix, Jugendcup 4 min fix, 15 s Pause.
- Ablauf: ein Intervall klettern, 15 s Pause, dann ein Intervall Ruhe (r = 1) – in der Zeit klettert schon die nächste Person. Person i ist an Boulder k in Rotation i + (k − 1) × (1 + r) (z. B. Rotation 3: Person 1 an Boulder 2, Person 3 an Boulder 1, Person 2 Pause).
- Rotationen = n + (B − 1) × (1 + r).
- Dauer = Rotationen × (Intervall + Pause). Beispiel: n = 20, B = 5, r = 1 → 28 × 5,25 = 147 min.

**Bouldern Finale** – 4 min max, Besichtigung 2 min je Boulder oder 8 min gesamt (4.9).
- World Series: Besichtigung + B × n × (4 + Wechsel 1); Damen/Herren abwechselnd an derselben Wand: n = alle zusammen. **Planungs-Höchstwert** (Intervalle enden früher, wenn alle fertig sind).
- Classic: wie Intervall mit 4 min (Höchstwert).

**Bouldern Flash / JAM**
- Flash: Boulder gesamt und Zahl der Sets; Aufteilung möglichst gleich, größere Sets zuerst (5 Boulder in 2 Sets = 3 + 2, 6 = 3 + 3, 4 = 2 + 2; 1 Set = alle nacheinander). Das Feld wird in gleich große Gruppen geteilt, auch bei ungleichen Sets. Alte Zeitpläne mit „Boulder je Set“ werden beim Laden umgerechnet.
- Flash, **versetzt** (Standard, Regelwerk „zufällig/versetzt“): alle Sets laufen gleichzeitig, Gruppe g beginnt an Set g. Je Set betritt pro Rotation eine Person Boulder 1; nach jedem Boulder r Ruheintervalle (Vorgabe 1: B1, Pause, B2, Pause, B3 – in der Pause klettert die nächste Person); nach einem Set mindestens 3 Intervalle Erholung (4.7 C). Abgeglichen mit einer echten Running Order (33 Startende, 2 × 3, 4:15 → 37 Rotationen, letzte 11:33–11:37 bei Start 09:00). Wird Rotation für Rotation nachgespielt. Beispiel 40 Personen, 2 × 3 Boulder, 4 min + 15 s, 1 Ruheintervall → 44 Rotationen ≈ 187 min (ohne Ruheintervall 42). Mit 3 + 2 Bouldern ebenfalls 44 Rotationen (das kleine Set ist früher frei, die Gruppe wartet auf Boulder 1 des großen Sets).
- Flash **nacheinander** (wählbar): Rotationen ≈ Summe je Set (n + (B − 1) × (1 + r)) + 3 × (s − 1) – **Näherung** (bei 40 Personen, 2 × 3, r = 1: 91 Rotationen).
- JAM: Gesamtdauer wird direkt eingegeben.

**Speed** (Anhang B)
- Quali: Läufe = ⌈Läufe je Person × n / Bahnen⌉ × Zeit pro Lauf (1 min). Je Person ein Lauf auf jeder Bahn (2.2): Speed 2 → 2, Speed 4 → 4 (beim Wechsel der Bahnen wird die Zahl angepasst).
- Finale: Quote 4–7 → 4, 8–15 → 8, ≥ 16 → 16, nur Speed 4: ≥ 32 → 32 (2.3).
- Races Speed 2: K.-o., nach dem Halbfinale kleines + großes Finale → 16/8/4 Races bei Quote 16/8/4.
- Races Speed 4 (wie Abbildung 3/4 im Regelwerk): je Race 4, die besten 2 kommen weiter (je zwei Races speisen eines der nächsten Phase), ein Finallauf → Quote 16: 4 + 2 + 1 = 7, Quote 32: 8 + 4 + 2 + 1 = 15. Namen wie in den Abbildungen: Vorrunde (nur Quote 32) → Viertelfinale → Halbfinale → Finale.
- Dauer = Races × Zeit pro Race + Pause zwischen den Phasen (3 min) + Präsentation. Präsentation (5 + 2 min) standardmäßig **vor den Medal Races** (B 4.5), wählbar „vor dem Halbfinale“ oder „vor Rundenbeginn“. Der Ablauf wird simuliert, um die kürzeste Pause einer Person zwischen zwei Races zu finden. Bei „abwechselnd“ werden die Phasen vom Ende her ausgerichtet, damit alle Medal Races zusammen am Schluss liegen; eine gemeinsame Präsentation.
- **Phasen als eigene Zeilen:** Achtelfinale, Viertelfinale, Halbfinale, Kleines Finale, Finale – bei mehreren Kategorien je Kategorie („Halbfinale – W“); gehen auch an den Planer. **Reihenfolge der Finals** (nur Speed 2, mehrere Kategorien, „abwechselnd“): *je Kategorie* kleines → großes Finale (Standard) oder *erst alle kleinen, dann alle großen Finals*. Die Pause Halbfinale → Finale wird wie alle Pausen nach B 4.2 C geprüft.

## Abgeleitete Zeiten je Runde (Unterzeilen)

- Qualifikation: „Aufwärmbereich öffnet“ Start of Play − 90 min (einstellbar), keine Isolation.
- Halbfinale/Finale: „Isolationszone öffnet“ (− 90 min) und „Isolationszone schließt“ (− 30 min, abschaltbar); Speed ohne Isolation. Je Runde nur ein Paar.
- Keine eigene Zeile „Routendemo spätestens“ (bewusst gestrichen, 22.12.2026). Bei Flash entfällt weiterhin die Isolation.
- Besichtigung, Präsentation (Finale 5 min) + mindestens 2 min Pause, Start of Play
- Ergebnis + Einspruchsfrist: 5 min, im Finale 2 min

## Regelprüfungen (orange, mit Fundstelle)

| Prüfung | Stufe | § |
|---|---|---|
| Aufwärmbereich bzw. Isolationszone öffnet < 60 min vor Start of Play | Fehler | 6.4 A |
| … < 90 min | Hinweis | 6.4 A |
| Isolationszone schließt später als 30 min vorher | Fehler | 6.4 B |
| Pause nach der Präsentation < 2 min | Fehler | 6.4 C |
| Finale ohne Präsentation | Hinweis | Lead 4.6 / Boulder 4.8 / Speed B 4.5 |
| < 60 min zwischen Ergebnis (inkl. Einspruchsfrist) und Start der nächsten Runde derselben Kategorie und Disziplin am selben Tag (je Kategorie) | Fehler (Lead), Hinweis (sonst) | Lead 4.5 |
| Lead, 2 Routen: < 50 min zwischen den Routen | Fehler | Lead 4.4 |
| Reinigung nach mehr als 22 Startenden | Fehler (> 20: Hinweis) | Lead 4.3 |
| Lead-Kletterzeit > 6 min | Hinweis | Lead 2.1 |
| Jugendkategorie (beginnt mit „U“ + Zahl oder enthält „Jugend“) endet nach 20:00 (je Kategorie) | Fehler | 6.5 |
| Speed: < 5 min Pause einer Person zwischen zwei Races/Läufen | Fehler | Speed B 4.2 C |
| Speed-Quali: Läufe je Person ≠ Zahl der Bahnen | Hinweis | Speed B 2.2 |
| Speed-Finale mit weniger als 4 Startenden | Fehler | Speed B 2.3 |
| Bouldern: Pause nach dem Intervall < 15 s | Hinweis | Boulder 4.4 |
| Flash mit Sets: < 3 Erholungsintervalle | Fehler | Boulder 4.7 C |
| Einspruchsfrist kürzer als 5 min (Finale 2 min) | Hinweis | Lead 9.2 / Boulder 9.1 |
| Eingetragener Beginn (fest oder nicht) überschneidet den Block davor | Fehler | – |
| Tag geht über Mitternacht | Fehler | – |

## Annahmen (wo das Regelwerk schweigt)

- Lead 4.5 wird ab **Ende der Einspruchsfrist** gemessen (Regelwerk: ab Veröffentlichung der Ergebnisse) – bewusst vorsichtig, weil die Startliste der nächsten Runde erst danach steht (7.5 B).
- Bei 2 Lead-Routen wird für die 50-min-Prüfung die volle Kletterzeit angesetzt.
- Flash-Sets laufen nacheinander (Näherung). World-Series- und Classic-Finale sind Höchstwerte.
- „Ergebnis“ = Ende des Kletterteils; Verarbeitung der Ergebnisse ist nicht eingerechnet.

## Eigenständig und jederzeit entfernbar

Der Rechner ist ein eigenes Produkt: eigener Worker (`zeitplanrechner`, `worker/src/zeitplan.mjs`), eigene Konfiguration (`worker/wrangler.zeitplan.jsonc`, nicht im Repo), eigene Dateien (`zeitplan/`). Er nutzt die **Datenbank des Planers mit** (spart eine D1-Datenbank), aber nur seine **eigene Tabelle `zeitplaene`** (`worker/src/zeitplanstore.mjs` schreibt nie in `items`/`kv`; der Test prüft das). Ohne Datenbank-Bindung läuft er nur im Browser.

Komplett entfernen:
1. `cd worker && npx wrangler delete -c wrangler.zeitplan.jsonc` (Worker + Adresse zeitplan.comptools.cloud weg)
2. In Cloudflare Zero Trust die Access-Anwendung „Zeitplanrechner“ und ihre Richtlinie löschen
3. Tabelle löschen: `npx wrangler d1 execute saisonplaner --remote --command "DROP TABLE IF EXISTS zeitplaene"`
4. Planer: in `worker/wrangler.jsonc` die Zeile `ZEITPLAN_ORIGIN` löschen; in `worker/src/index.js` den Block `/api/zeitplan-links`, in `public/app.js` `loadZeitplanLinks`/`zeitplanLinks`, in `public/index.html` `#ev-zeitplan`, `#nav-zeitplan`, `#more-zeitplan` und die Hilfetexte in `public/help.js` entfernen; Planer deployen
5. Ordner `zeitplan/`, `worker/src/zeitplan*.mjs`, `worker/wrangler.zeitplan*.jsonc`, `tests/zeitplan*.test.js` und das Skript `zeitplan:deploy` löschen

Deploy: `cd worker && npm run zeitplan:deploy` (führt vorher alle Tests aus).

## Verbindung zum Saisonplaner (Vorschlag A, entschieden 21.12.2026)

- Beim Start fragt der Rechner `GET /api/me`. Antwort `{ planer: true }` → Saisonplaner-Modus; sonst (oder 404, z. B. lokal) → nur im Browser. Oben steht jeweils: „Im Saisonplaner gespeichert“, „Speichert …“, „Nur lokal gespeichert“ (Server nicht erreichbar, wird erneut versucht) oder „Nur in diesem Browser“.
- Im Saisonplaner-Modus wird jede Änderung nach 0,8 s hochgeladen (`PUT /api/zeitplaene/<id>` mit `{ zeitplan, eventId, base }`). `base` = Stand, auf dem die Änderung beruht; ist der Server weiter (anderes Gerät) → 409 → Rückfrage „deine Fassung speichern“ oder „andere Fassung laden“.
- Ein neuer Browser legt beim ersten Öffnen das Beispiel an. Liegen im Saisonplaner schon Zeitpläne und ist das Beispiel unverändert, wird es nicht hochgeladen, sondern verworfen, und der zuletzt geänderte Zeitplan öffnet sich (`ZPSync.dropAutoExample`). So entsteht nicht je Gerät eine Kopie.
- Offline-Änderungen bleiben in `zp:dirty` und gehen beim nächsten Verbinden hoch. `zp:srv` merkt sich den Server-Stand je Zeitplan; was dort gelöscht wurde, verschwindet auch lokal (außer bei eigenen ungespeicherten Änderungen).
- Feld „Veranstaltung im Saisonplaner“: Auswahl aus `GET /api/events`; die Verknüpfung (`eventId`) wird nicht mit „Exportieren“ weitergegeben, nicht dupliziert und nicht importiert.
- Link aus dem Planer: `zeitplan.comptools.cloud/#<id>` öffnet genau diesen Zeitplan.
- **Server-Seite (seit 21.12.2026):** `worker/src/zeitplan.mjs` + `zeitplanstore.mjs`. Nur `PLANER_EMAILS` speichern (sonst `{ planer: false }`, alles andere 403). Nicht-GET nur mit Header `X-Zeitplan: 1` und gleicher Herkunft; PUT nur JSON, höchstens 200 KB, höchstens 200 Zeitpläne; vor dem Speichern `ZP.sanitize`. Konflikt: anderer Stand → 409 (atomar). `/api/events` liefert nur ID, Name, Datum der Planer-Events ab 60 Tagen zurück. Ohne Datenbank-Bindung → 404 → Rechner nur im Browser.
- **Im Planer** (nur eigener, nicht Clon): `GET /api/zeitplan-links` (nur wenn `ZEITPLAN_ORIGIN` gesetzt, liest nur ID/Name/Stand/Event aus `zeitplaene`). Anzeige „⏱ Zeitplan ↗“ in der Event-Liste und im Event unter „Dokumente & Ordner“; öffnet den Rechner im eigenen Fenster. Test: `tests/zeitplanapi.test.js`.
- **Zeitplan im Event (seit 22.12.2026):** `GET /api/zeitplan-plan/<id>` (gleiche Bedingungen, nur verknüpfte Zeitpläne, liefert nur Name und die gerechneten Punkte `ZP.toPlanItems`). Im Event unter „Dokumente & Ordner“ → „Zeitplan ansehen“ (Vorschau, lädt erst beim Aufklappen) und „In Ablauf übernehmen …“; im Ablauf-Tab zusätzlich „Aus Zeitplanrechner …“. Gleicher Auswahldialog wie beim PDF: Haken je Punkt, Zieltag (gleiches Datum, sonst n-ter Wettkampftag), schon vorhandene Punkte abgewählt. Übernommen werden Uhrzeit, Dauer (bis) und „fest“ (🔒, bleibt bei „Ab hier verschieben“ stehen); die Runden-To-dos (davor/danach) hängen sich an wie beim PDF-Import. Kein automatischer Abgleich: Änderungen im Rechner erneut übernehmen. Der Planer prüft die Antwort selbst (`Lib.zpPlanClean`). „Ergebnis + Einspruchsfrist“ geht nur mit, wenn Kategorien einer Runde unterschiedlich enden.

## Export für den Planer

`ZP.toPlanItems(zeitplan)` → Datei „planer-zeitplan-….json“:

```json
{ "version": 1, "name": "…", "days": [ { "date": "2027-05-08", "start": "08:00",
  "items": [ { "t": "08:00", "dur": 30, "text": "Technical Meeting", "fix": true } ] } ] }
```

Enthält je Tag alle Blöcke und zusätzlich (Dauer 0) „Aufwärmbereich öffnet“ bzw. „Isolationszone öffnet/schließt“, chronologisch.

## Import

JSON-Datei bis 200 KB; unbekannte Felder fallen weg, Zahlen werden auf erlaubte Bereiche begrenzt, Texte gekürzt, höchstens 7 Tage, 60 Blöcke je Tag, 8 Kategorien je Runde. Ein Import legt immer einen **neuen** Zeitplan an (überschreibt nichts).
