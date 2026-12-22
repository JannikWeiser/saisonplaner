# Saisonplaner

Ein kleines Programm für die Saisonplanung, lokal auf dem Mac oder als geschützte Cloud-Version fürs Handy: Events, Rollen, Vergütung, Hotel, Ansprechpartner, Blocker und Kollisionswarnungen. Dazu gibt es Exporte als PDF, CSV und Kalenderdatei und optional einen Abgleich mit Google Kalender.

**Kurzanleitung zur Bedienung** (eine A4-Seite mit Screenshots): `docs/Saisonplaner-Kurzanleitung.pdf` (Quelle `docs/anleitung.html`, Bilder in `docs/bilder/`, aufgenommen mit erfundenen Beispieldaten).

## Starten

Doppelklick auf **Saisonplaner.app** (oder `Saisonplaner.command`). Der Planer öffnet sich im Browser unter `http://127.0.0.1:4827`.

- Im Hintergrund läuft ein kleiner Node-Server. Er beendet sich von selbst etwa 15 Sekunden nach dem Schließen des Browser-Tabs (spätestens nach 4 Minuten ohne offenen Tab).
- Die App lässt sich ins Dock ziehen. Sie muss im selben Ordner wie `server.js` liegen bleiben.
- Voraussetzung: Node.js (ist installiert). Es werden keine weiteren Pakete benötigt.

## Sicherheit

- Der Server hört nur auf `127.0.0.1`. Andere Geräte im WLAN oder im Internet können ihn nicht erreichen.
- Datenschutz-Hinweise: `public/datenschutz.html` (Planer) und auf jeder Team- und Teilen-Seite; sie beschreiben, was dort wirklich gespeichert wird (auch Abhaken und Kommentare).
- Anfragen über 2 MB werden abgelehnt, bevor der Server sie einliest.
- Anfragen mit fremdem Host-Namen werden abgelehnt (Schutz gegen DNS-Rebinding). Schreibende Anfragen funktionieren nur aus der App selbst (eigener Header und Origin-Prüfung). Eine strenge Content-Security-Policy ist gesetzt.
- Die Daten liegen in `data/planer.json` (nur für deinen Benutzer lesbar). Bei jedem Start wird eine Sicherung in `data/backups/` angelegt (die letzten 40 bleiben).
- Kalender (ICS und Google) bekommen **nie** Preise, Notizen oder den Rechnungsstatus.
- Das „PDF zum Teilen“ enthält keine Preise, keine Notizen, keine Ansprechpartner und statt der Blocker-Gründe nur „Nicht verfügbar“.

## Exporte

Menü **Export**. Jede Datei wird heruntergeladen und zusätzlich im Exportordner abgelegt (Standard: `exports/`, einstellbar).

- **PDF mit Preisen**: Seite 1 ist die Jahresübersicht wie in der Excel, danach folgen die Liste aller Termine sowie Einnahmen und Blocker.
- **PDF zum Teilen**: dasselbe ohne vertrauliche Angaben.
- **CSV**: alle Felder, mit Semikolon getrennt, öffnet direkt in Excel.
- **Reisekosten PDF / Excel**: Verpflegungspauschalen und Fahrtkosten des Jahres (siehe unten).
- **Kalenderdatei (.ics)**, ausführlich oder nur Name & Ort: Jeder Termin hat eine feste ID. Wird die Datei erneut importiert, aktualisiert der Kalender den Termin, statt ihn doppelt anzulegen. Gelöschte Events verschwinden beim Import aber nicht. Dafür ist der Google-Abgleich besser.

**Tipp fürs Handy:** Als Exportordner einen Ordner in iCloud Drive eintragen, z. B. `~/Library/Mobile Documents/com~apple~CloudDocs/Saisonplanung`. Dann liegt jedes neue PDF automatisch auch auf dem iPhone (Dateien-App).

## Google Kalender

In den Einstellungen gibt es eine Schritt-für-Schritt-Anleitung (einmalig, kostenlos). Der Planer legt in deinem Google-Konto einen eigenen Kalender **„Saisonplanung“** an und gleicht ihn ab:

- beim Start,
- wenige Sekunden nach jeder Änderung,
- beim Beenden,
- und manuell über „Jetzt synchronisieren“.

Die Berechtigung reicht nur für Kalender, die der Planer selbst angelegt hat. Deine anderen Termine kann er weder sehen noch ändern. Änderungen, die du direkt in Google am Kalender „Saisonplanung“ machst, werden beim nächsten Abgleich überschrieben. Bearbeitet wird immer im Planer.

Was in den Kalender kommt (Zusagen immer, optional Anfragen, Kalenderinfos und Blocker), stellst du in den Einstellungen ein.

## Rechenlogik

- Vergütung = Tagessatz × Wettkampftage + Aufbau-Tagessatz × Aufbautage + Pauschale „Anreise am Vortag“.
- Die Standardsätze kommen aus der Preistabelle (Einstellungen). Pro Event lassen sie sich überschreiben (das Feld wird dann farbig hinterlegt). „Standard“ setzt den Wert zurück.
- Aufbautage liegen direkt vor dem ersten Wettkampftag.

## Warnungen

Warnungen gibt es nur für Zusagen und Anfragen, Kalenderinfos lösen keine aus:

- **Tag geblockt** (rot): Das Event liegt auf einem Blocker. Bei einem „unsicheren“ Blocker gibt es nur einen orangen Hinweis.
- **Gleicher Tag** (rot): Zwei Events (inkl. Aufbautage) liegen am selben Tag.
- **Gleiches Wochenende** (orange): Zwei Events liegen am selben Samstag/Sonntag.
- **Wochenenden in Folge** (Hinweis): Kommst du mit einem Event auf 4 oder mehr Wochenenden mit Zusage hintereinander, zeigt der Event-Dialog einen Hinweis, und bei der Zusage steht er in der Rückfrage. Er blockiert nichts.

## Dateien

| Pfad | Inhalt |
|---|---|
| `server.js` | lokaler Server (startet `core.js`) |
| `core.js` | Server-Logik für lokal und Cloud: Daten, Exporte, Google-Abgleich, Teilen |
| `public/` | Oberfläche (`app.js`, `app.css`), Showcaller (`showcaller.js`, Live-Bildschirm `showlive.js`), gemeinsame Logik (`lib.js`), Hilfe-Texte (`help.js`), Druckansicht, Datenschutz (`datenschutz.html`), Team-, Teilen- und Bedien-Link-Seiten (`teilen/`) |
| `worker/` | Cloud: Cloudflare Worker, Datenbank-Anbindung, Teilen-Worker, Setup- und Clon-Befehle |
| `tests/` | automatische Tests (siehe unten) |
| `data/` | deine Daten, Backups, Google-Zugang (`google.json`) |
| `tools/import-excel-2027.js` | einmaliger Import aus der Excel (nur lokal, nicht im Repo; überschreibt nur mit `--force`) |

## Cloud-Version (Handy und unterwegs)

**Einrichten im eigenen Cloudflare-Konto:** per Deploy-Button (ohne Terminal) oder `npm run setup`, Schritt für Schritt in [INSTALL.md](INSTALL.md).

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/JannikWeiser/saisonplaner)

 Sie läuft als Cloudflare Worker mit einer D1-Datenbank im kostenlosen Tarif. Der Code liegt in `worker/`, die Oberfläche ist dieselbe wie lokal (`public/`), die Logik steckt gemeinsam in `core.js`.

- **Zugang:** Cloudflare Access (Zero Trust Free), Richtlinie nur für die eigene E-Mail-Adresse, Sitzung 24 Stunden. Zusätzlich prüft der Worker selbst das Access-Token (Signatur, AUD, Aussteller, Ablauf) und die E-Mail-Adresse aus `ALLOWED_EMAILS`. Fehlen die Access-Werte, ist alles gesperrt.
- **Abgemeldet:** Läuft die Access-Sitzung ab, während der Tab offen ist, erscheint spätestens nach 2 Minuten (oder sofort beim Zurückkehren in den Tab bzw. beim Speichern) der Hinweis „Du wurdest abgemeldet“ mit **Neu anmelden**. Der Knopf lädt die Seite neu und führt zur Access-Anmeldung. Ein gerade offenes Event wird vorher nur in diesem Tab zwischengespeichert (sessionStorage), nach der Anmeldung wieder geöffnet und muss dann nur noch gespeichert werden. Ungespeicherte Einstellungen gehen dabei verloren (der Hinweis sagt das).
- **PDF:** über den Druckdialog des Browsers („Als PDF sichern“).
- **Google:** Abgleich nach jeder Änderung, unterbrochene oder fällige Abgleiche holt ein Cron alle 20 Minuten nach. Für Google wird ein OAuth-Client vom Typ **Webanwendung** gebraucht, mit der Weiterleitungs-URI `https://<Adresse des Planers>/oauth/callback` (siehe INSTALL.md).
- **Daten:** Lokale und Cloud-Version sind getrennte Datenbestände. Übertragen geht über „Sicherung herunterladen“ und „Sicherung einspielen“ in den Einstellungen.

Befehle (im Ordner `worker/`):

```bash
npm run setup     # einmalig: im eigenen Cloudflare-Konto einrichten (INSTALL.md)
npm run dev       # lokal testen, ohne Access, mit simulierter Datenbank
npm run deploy    # veröffentlichen
npm run migrate   # Datenbank-Schema aktualisieren
```

### Clon für mehrere Personen (eine Datenbank, getrennte Daten)

Eine zweite Installation im selben Cloudflare-Konto, zu der man andere per Einladung lässt. Alle nutzen eine Datenbank, jede Person sieht und ändert aber nur ihre eigenen Daten: Der Worker leitet aus der angemeldeten E-Mail einen festen Bereich ab (`t_` + Hash), und jede Abfrage läuft nur in diesem Bereich (`worker/src/store.mjs`, geprüft in `tests/multiuser.test.js`). Der eigene Planer bleibt davon unberührt.

- **Nicht im Clon:** Google Kalender/Aufgaben, Sicherung per Mail, Teilen-Seite und Kalender-Abo. Sicherungen lädt jede Person selbst herunter (Einstellungen → Daten).
- **Hinweis beim ersten Login:** Nur du siehst deine Daten; wer die Installation betreibt, könnte technisch in die Datenbank schauen.
- **Keine gespeicherten Protokolle:** Workers Logs sind im Clon aus (`observability.enabled: false`), damit Adressen und Suchbegriffe der Eingeladenen nicht im Cloudflare-Log landen. `clone:deploy` lehnt eine Konfiguration ohne diese Einstellung ab.
- **Kartendienste:** Ortssuche und Kilometer-Berechnung fragen OpenStreetMap-Dienste an (ohne Name/E-Mail); der Hinweis beim ersten Login sagt das.
- **Updates:** nur per Befehl, nicht automatisch. Vorher laufen alle Tests.

Befehle (im Ordner `worker/`, Konfiguration in `worker/wrangler.clone.jsonc`, nicht im Repo):

```bash
npm run clone:einrichten                      # einmalig: Datenbank, Access-Anwendung (AUD), Konfiguration, veröffentlichen
npm run clone:einladen -- name@beispiel.de    # Zugang geben (Access-Richtlinie + ALLOWED_EMAILS), veröffentlicht neu
npm run clone:entfernen -- name@beispiel.de   # Zugang wegnehmen; mit --daten-loeschen auch die Daten der Person
npm run clone:liste                           # Eingeladene und Zahl ihrer Termine
npm run clone:deploy                          # neuen Stand des Planers in den Clon übernehmen
```

Ohne `CF_ACCESS_TOKEN` (API-Token mit „Access: Apps and Policies – Edit“) zeigt `clone:einladen`/`clone:entfernen`, welche Adresse in der Access-Richtlinie im Dashboard nachzutragen ist. Der Worker lässt nur Adressen hinein, die in **beiden** stehen.

**Anmeldung für Eingeladene:** Die Access-Anwendung des Clons braucht als Anmeldeverfahren **One-time PIN** (Einmal-Code per Mail), sonst können sich Eingeladene ohne eigenes Cloudflare-Konto nicht anmelden. Gibt es im Konto schon ein anderes Verfahren (z. B. „Cloudflare“), unter Zero Trust → Integrations → Identity providers „One-time PIN“ hinzufügen und in der Clon-Anwendung unter Login methods nur „One-time PIN“ auswählen. Der eigene Planer bleibt bei seinem Verfahren.

## Checklisten (wiederkehrende Aufgaben pro Rolle)

- **Eigene Rollen** (z. B. Trainer): Einstellungen → Preistabelle → **+ Rolle**. Jede eigene Rolle hat Namen, Tagessatz, Aufbau-Tagessatz und eine eigene Checklisten-Vorlage (eigener Reiter unter Checklisten-Vorlagen). Umbenennen geht jederzeit; löschen nur, solange kein Event die Rolle nutzt. Höchstens 20 eigene Rollen. Die eingebauten Rollen bleiben unverändert. Im Clon hat jede Person ihre eigenen Rollen und Vorlagen.

- Jedes Event (Zusage oder Anfrage) bekommt automatisch die Checkliste seiner Rolle. Für **Event Delegate** und **Jurypräsident** sind Punkte mitgeliefert; für **DAV-Schiedsrichter, VAR/Technik, Livestream** und **Sonstiges** legst du sie selbst an (z. B. „Fahrkarte buchen – 21 Tage vor dem Wettkampf“). Rollen ohne Punkte bekommen keine Liste. Die Vorlagen stehen in den **Einstellungen → Checklisten-Vorlagen**. Änderungen gelten für alle Checklisten, die noch nicht angefasst wurden.
- Fristen sind **Spätestens-Termine**. Sie werden aus dem ersten Wettkampftag (WK) oder dem **Meldeschluss** (Feld im Event) berechnet. Abhaken geht jederzeit vorher.
- Im Event-Dialog: abhaken, Text ändern, Datum verschieben (der Punkt bleibt an WK bzw. Meldeschluss gekoppelt), eigene Punkte hinzufügen, Punkte löschen. Bei bestehenden Events wird das sofort gespeichert.
- Ansicht **To-dos**: alle offenen Punkte deiner anstehenden Zusagen nach Frist (überfällig, diese Woche, nächste 4 Wochen, später) oder die komplette Liste eines einzelnen Events. Die Zahl am Reiter zeigt die überfälligen Punkte.
- Termine wie das **Briefing Schiedsrichter** stehen zuerst auf „Termin offen“ (Zeitraum ab WK − 7, also die Woche davor). Sobald du im Event Datum und Uhrzeit einträgst, kommt der Termin in die ICS-Datei und den Google-Kalender. „Termin offen“ nimmt ihn wieder heraus.

### Mit Personen teilen
Im Event unter **Mit Personen teilen** einen Namen eingeben und **Einladen**: Die Person bekommt einen eigenen Link und ein zufälliges Passwort (wird nur einmal angezeigt – Link und Passwort getrennt schicken). Sie sieht Event, Datum, Ort, die Checkliste mit Namen der Vorlage (z. B. „Checkliste Jurypräsident“; je Person einstellbar: **nicht zeigen**, **nur lesen** oder **abhaken erlaubt**), eine **gemeinsame Liste** (ihr könnt beide eintragen; abhaken, eigene Einträge löschen), Halle und Vertical-Life-Link oben beim Event, von „Dokumente & Ordner“ nur die Ordner (mit dem Namen, den du ihnen gibst) und Links mit Haken **„Für Eingeladene“** (Standard: aus – Verträge, Buchungen oder Ordner mit Rechnungen nicht freigeben) und – nur wenn „Hotel zeigen“ angehakt ist – Hotelname und Adresse (nie den Buchungslink). Nie: Preise, Notizen, Kontakte, Rechnung, Reisekosten, Links anderer Personen.

Je Person einzeln: Hotel an/aus, **Neues Passwort** (beendet offene Anmeldungen sofort, hebt eine Sperre auf), **Entfernen** (Link sofort tot). Nach dem Passwort bleibt im Browser der Person nur eine 12-Stunden-Anmeldung für diesen Tab, kein Cookie und nicht das Passwort. 5 Fehlversuche sperren den Link 15 Minuten. Die gemeinsame Liste verwaltest du im Event mit (alles löschen möglich); sie wird mit dem Event gelöscht. Auf der Seite der Person steht ein Datenschutzhinweis mit deinem Namen aus Einstellungen → **Deine Angaben** als Verantwortlichem – bitte dort ausfüllen. Hat die Person ihr Passwort vergessen, steht auf ihrer Seite, dass sie sich an dich wenden soll; „Neues Passwort“ erzeugt ein neues, gut lesbares (z. B. `h7kq-2mxp-wd9r`), der Link bleibt gleich.

Technik: Geteilte Links laufen über einen **eigenen Worker** `saisonplaner-teilen` (`https://saisonplaner-teilen.<subdomain>.workers.dev`, Code in `worker/src/share.js`, Konfiguration `worker/wrangler.teilen.jsonc`). Er beantwortet nur `/teilen/…` und das Kalender-Abo und liest dieselbe Datenbank. Mit eigener Domain: in `worker/wrangler.teilen.jsonc` unter `routes` z. B. `{ "pattern": "orga.deine-domain.de", "custom_domain": true }` eintragen und `SHARE_ORIGIN` im Planer auf diese Adresse setzen. Wichtig: Die Access-Anwendung darf nur die Planer-Adresse schützen, nicht `*.deine-domain.de`. Der Planer selbst bleibt komplett hinter Cloudflare Access, ohne Ausnahme. `npm run deploy` im Ordner `worker` veröffentlicht beide Worker. (Die frühere Freigabe „Teilen (nur lesen)“ für die Checkliste allein ist seit 15.12.2026 aus dem Planer genommen.)

## Termin-Einladungen zwischen Personen (Cloud)

Einen Termin an eine andere Person schicken, die ihn in ihren **eigenen** Saisonplaner übernimmt – Hotel, Halle, Team und Ablauf muss sie nicht abtippen.

- **Einladen:** Event öffnen → „Kolleg:innen einladen“ → Person(en) ankreuzen → ankreuzen, was mitgeht → „Einladen“. Immer dabei: Name, Datum, Halle, Ort, Meldeschluss, Vertical-Life-Link. Wählbar: Hotel (Name, Adresse), Team (Name, Position, Aufgabe, Zimmer), Ablauf und Dokumente (nur Dokumente mit „Für Eingeladene“), Kontakte (E-Mails im Team, Ansprechpartner des Veranstalters – standardmäßig aus). **Nie:** Preise, Vergütung, Rechnung, Notizen, Reisekosten, Checkliste, Rückblick. Eingeladene stehen sofort mit Namen im eigenen Team.
- **Annehmen:** Oben erscheint „Einladungen“. Die Person wählt ihre Rolle und Zusage/Angefragt; Tagessatz und Checkliste kommen aus ihrem eigenen Planer. Ablehnen meldet nichts zurück.
- **Änderungen:** Speichert die einladende Person geänderte geteilte Teile, sieht die eingeladene Person im Event „… hat geändert – übernehmen?“ und wählt die Teile. Nichts wird still überschrieben; Rolle, Status, Tagessatz, Notizen und Checkliste bleiben immer. Änderungen fließen nur von der einladenden zur eingeladenen Person.
- **Absage:** Event gelöscht oder Einladung zurückgezogen → Hinweis „Abgesagt“, die Person löscht oder behält den Termin.
- **Personenliste:** Alle Personen mit Namen unter „Deine Angaben“ (ohne Namen: nicht sichtbar, nicht einladbar). Gezeigt wird nur der Name, nie die E-Mail.
- **Technik:** Briefkasten in der Clon-Datenbank, nur Tabellen `post_members` und `post_invites` (`worker/src/post.mjs`, legt sie selbst an). Der eigene Planer bindet die Clon-Datenbank als `POST` ein und schreibt dort nur die freigegebenen Daten hinein; der Clon hat keinen Zugriff auf die Datenbank des eigenen Planers. Ohne `POST`-Bindung (lokale Version, andere Installationen) ist die Funktion aus. Wer aus dem Clon entfernt wird, verschwindet aus der Liste (`clone:entfernen`, mit `--daten-loeschen` auch seine Einladungen). Abgelehnte Einladungen und Absagen behalten nur Name und Datum. Einladungen zu Events, die seit 30 Tagen vorbei sind, löscht der Briefkasten selbst (abgelehnte nach einem Jahr); höchstens 50 Einladungen je Event. Der Briefkasten kostet je Seitenaufruf genau eine zusätzliche Datenbank-Runde, auch bei vielen Einladungen. PDFs enthalten keine Einladungs-Verknüpfung.

## Einsatzübersicht (Schiedsrichter-Excel in OneDrive)

- Jede Zusage hat im Event den Bereich **Einsatzübersicht**: Ebene, Disziplin, Land/Ort, Rolle, Kommentar, Dauer. Leere Felder nehmen einen Vorschlag (Ebene und Disziplin aus dem Namen, Ort aus „Ort“, Rolle aus der Planer-Rolle, Dauer = Wettkampftage). Eine Vorschau zeigt die fertige Zeile.
- Sobald ein Einsatz vorbei ist, steht er in den **To-dos** unter „In Einsatzübersicht eintragen“ (zählt auch in der roten Zahl am Reiter).
- **Zeile kopieren** → Excel öffnen (Link steht in den Einstellungen unter „Daten“) → im eigenen Blatt in Spalte A der ersten freien Zeile einfügen → im Planer abhaken.
- Der Planer schreibt bewusst nicht selbst in die Datei: Sie liegt im privaten OneDrive einer anderen Person, und Microsofts Schnittstelle zum gezielten Bearbeiten einzelner Zellen unterstützt das nicht. Ganze Datei überschreiben könnte Einträge anderer Schiedsrichter zerstören.

## Dokumente & Ordner pro Event
Im Event unter „Dokumente & Ordner“: bis zu zwei Ordner-Links (OneDrive, Google Drive; der Knopf zeigt den Anbieter) und beliebig viele benannte Links (Ausschreibung, Zeitplan, Startliste …). Nur https-Links. Die Dateien bleiben in OneDrive/Drive, der Planer speichert nur den Link – es gibt keinen Zugriff auf das Konto. In der Wochenansicht erscheinen die Links als Buttons, in der Liste der Ordner. Nicht in Freigaben, Kalender oder Druck; „Duplizieren“ und „Fürs nächste Jahr“ übernehmen sie nicht. Rechnungen und Belege gehören ins Buchhaltungsprogramm.

## Rückblick nach dem Event
Im Event (nur Zusagen) unter „Rückblick“: Sterne 1–5, „Lief gut“, „Besser machen“. Bis 3 Wochen nach einem Event erinnert die Wochenansicht daran („Wie war …?“, mit „Überspringen“). „Fürs nächste Jahr“ übernimmt „Besser machen“ als „Vom letzten Mal (Jahr): …“ in die Notizen. Der Rückblick erscheint nicht in Freigaben, Kalender oder Druck.

## Darstellung
Einstellungen → Darstellung: Automatisch (wie das System), Hell oder Dunkel – pro Gerät gespeichert. Farben, Schrift und Abstände folgen dem gemeinsamen Design-System (`../Design-System/DESIGN.md`, Teal). Geprüft auf Handy, Tablet, Rechner und Ultra-Wide (Inhalt höchstens 1800 px breit, Kopfzeile bündig). Bedienbar per Tastatur (sichtbarer Fokus) und mit Bildschirmleser (alle Felder benannt). „Kopieren“-Knöpfe haben einen Ausweichweg, falls der Browser (z. B. Safari) die Zwischenablage verweigert.


**Privat-Modus** (Auge oben rechts, am Rechner auch Taste **P**): für den Blick über die Schulter. Die Kennzahlen-Karten (Zusagen, Anfragen, Einnahmen, Rechnungen, Warnungen) und die Warnungsliste verschwinden, Beträge werden unscharf: Spalte „Betrag“ in der Liste, Beträge bei „Rechnung schreiben“ in den To-dos, die ganze Ansicht Finanzen, die Preistabelle in den Einstellungen und im Event „Rolle & Vergütung“. Im Event zeigt ein Antippen der unscharfen Beträge sie bis zum Schließen. Unscharfe Felder lassen sich nicht bearbeiten, auch nicht per Tab-Taste. Der Modus bleibt pro Gerät gespeichert, bis du das Auge wieder antippst. Er ist ein Sichtschutz am Bildschirm, kein Zugriffsschutz, und ändert nichts an Exporten oder Teilen-Links.

**Bereiche** (Einstellungen → Darstellung & Bereiche): „Fahrt & Reisekosten“ und „Material & Verleih“ lassen sich ausblenden – im Event-Dialog, in Finanzen, Export, Woche, Tagesansicht und To-dos. Standard: beide sichtbar. Daten bleiben beim Ausblenden erhalten.

## Tagesansicht (Event-Tag)
In der Woche hat jedes Event den Knopf „Tagesansicht“; läuft ein Event heute, steht oben ein Hinweis „Heute: …“. Die Ansicht zeigt für einen Tag: Zeit, Halle und Hotel mit Navigation, Ordner und Dokumente, den Ablauf aus „Team & Nachrichten“, das Team an diesem Tag mit Anrufen/Mail (Telefon aus der Personenliste), offene To-dos zum Abhaken, Material und Notizen. Oben lassen sich die Tage (Anreise, Aufbau, Wettkampf) wechseln; am Event-Tag ist automatisch „heute“ gewählt.

## Hilfe-Modus

Das **„?“** oben rechts (und in jedem Fenster, Taste **?**) schaltet den Hilfe-Modus ein. Knöpfe, die nicht selbsterklärend sind, werden markiert; ein Tipp darauf zeigt eine kurze Erklärung, statt die Aktion auszulösen. Der Modus ist sicher zum Erkunden: Auch alle anderen Knöpfe, Häkchen und Felder lösen nichts aus (kurzer Hinweis); nur Reiter, Menüs und Fenster öffnen/schließen bleiben bedienbar. Beenden mit „Beenden“ (unten), „Hilfe beenden“ (im Fenster), „?“ oder Esc – Esc schließt dabei nie das Fenster. Die Texte stehen in `public/help.js`; der Test prüft, dass jede Erklärung zu einem vorhandenen Knopf gehört.

## Wettkampftag: Ablauf, To-dos und Tagesübersicht
- **Ablauf pro Tag** (Event → Team & Nachrichten → Ablauf): Jeder Tag hat einen **Beginn** (Wettkampfbeginn) und Punkte. **◷ Programmpunkte** (z. B. 09:00 Halle offen) landen wie bisher über {ablauf} in WhatsApp und Mails. **☐ To-dos** (z. B. Funkgeräte verteilen) sind zum Abhaken und gehen nie in Mails, Einladungen, Druck oder Kalender.
- **Zeiten** fest (08:00), „± Beginn“ in Minuten (−60 = eine Stunde vor dem Beginn; verschiebt sich der Beginn, wandern sie mit) oder ohne Uhrzeit.
- **Zuständig**: **Ich** (du selbst in deiner Rolle im Event; im Team-Link, Text und Ausdruck steht dein Name mit Rolle, abhaken kannst nur du), eine Person aus dem Team des Events oder eine **Position** (z. B. „Routenrichter“ = alle mit dieser Position).
- **Vorlage je Rolle**: Einstellungen → Checklisten-Vorlagen → Rolle → **Wettkampftag (Ablauf)**. Als Position „Ich“ eintragen, um dir selbst Punkte zuzuweisen. Im Event am ersten Wettkampftag „Vorlage … einfügen“; weitere Tage mit **Tag kopieren nach …** (ohne Häkchen).
- **Tagesübersicht** (aus Tagesansicht, „Heute“-Karte in der Woche oder dem Ablauf): fürs Handy. Oben „Jetzt / als Nächstes“, darunter der Stand (x von y erledigt, überfällig), Filter nach Person oder Position mit offenen Punkten, große Felder zum Abhaken. Häkchen werden sofort gespeichert, getrennt vom übrigen Event: Ein gleichzeitig offenes Event-Formular kann sie nicht zurücksetzen.

- **Team-Link** (im Ablauf-Tab): ein Link mit Passwort für das ganze Team, nur Cloud. „Team-Link freischalten“ erzeugt Link und Passwort; das Passwort wird nur einmal angezeigt, Link und Passwort am besten getrennt schicken. Das Team wählt seinen Namen aus dem Team des Events, sieht den ganzen Ablauf mit Zuständigen und hakt **eigene** To-dos ab (direkt zugewiesen oder über die Position). Sichtbar sind nur Event, Datum, Halle, Namen und Positionen. Nie: Preise, Notizen, Kontaktdaten, Zimmer, Hotel. Wer was abgehakt hat, siehst nur du in der Tagesübersicht („✓ 10:13 · Anna“). „Neues Passwort“ meldet alle ab, „Ausschalten“ sperrt sofort; zwei Tage nach dem Event schaltet sich der Link von selbst ab. Sperre nach 5 falschen Passwörtern für 15 Minuten.

- **Vorbereitung je Disziplin** (Einstellungen → Checklisten-Vorlagen → Vorbereitung, Reiter Alle Disziplinen / Bouldern / Lead / Speed / Para): Diese Punkte kommen zur Checkliste der Rolle dazu, wenn das Event die Disziplin hat – nur bei Rollen mit eigener Checkliste, nur für neue Checklisten. Vorbelegt am Vorabend: Bouldern „Bouldercheck“; Lead „Routentopos prüfen“; Speed „Route checken“, „Autobelays prüfen“, „Zeitmessung und Fehlstart-Erkennung testen“; alle drei „Positionen Kameras prüfen“.
- **Standardpunkte je Disziplin** (Einstellungen → Checklisten-Vorlagen → Wettkampftag): neben „Je Rolle“ eigene Punkte für Alle Disziplinen, Bouldern, Lead, Speed, Para. Die Disziplin kommt aus dem Feld Disziplin des Events, sonst aus dem Namen. „Vorlage … einfügen“ nimmt Rolle und Disziplin zusammen. Zeitangabe **vor / nach jeder Runde**: Der Punkt kommt automatisch direkt vor bzw. hinter jede Qualifikation, jedes Halbfinale und Finale im Ablauf (beim Zeitplan-Import, beim Einfügen der Vorlage oder wenn du eine Runde einträgst) und steht dort als „davor“ / „danach“, immer direkt an seiner Runde. Zusätzlich **nach jedem Finale** (nur hinter Finals). Vorbelegt für alle Disziplinen: „Uhr prüfen“ vor jeder Runde; nach jeder Runde „Ergebnislisten veröffentlichen“, „Einspruchsfrist beachten“, „Startliste nächste Runde erstellen“ (entfällt nach einem Finale); nach jedem Finale „Ergebnisse finalisieren“. Lead zusätzlich vor jeder Runde: „Topos veröffentlichen (Quali vor dem Start, Halbfinale/Finale erst nach der Besichtigung)“; bei Bouldern und Lead zusätzlich „Startlisten und Tablets verteilen“ davor und „… einsammeln“ danach. Vorbelegungen lassen sich ändern oder leeren. Löschst du eine Runde, gehen ihre Davor- und Danach-Punkte mit. Bestehende Abläufe werden nicht nachträglich ergänzt.
- **Ab hier verschieben** (Verspätung): In der Tagesübersicht die Uhrzeit eines Punkts antippen, Minuten wählen (−15 bis +60 oder eigene, minus = früher). Dieser Punkt und alle späteren des Tages rücken mit (bis zum nächsten festen Punkt, siehe unten); „± Beginn“-Punkte behalten den Bezug, Davor- und Danach-Punkte bleiben an ihrer Runde, Häkchen und Kommentare bleiben. Die Vorschau zeigt die neuen Zeiten, danach gibt es „Rückgängig“. Über Mitternacht geht es nicht. Wurde der Ablauf inzwischen woanders geändert, lädt der Planer neu, statt zu überschreiben. Das Team sieht die neuen Zeiten im Team-Link spätestens nach einer Minute.
- **Ende (bis)** je Punkt (Ablauf, Feld neben der Uhrzeit): z. B. Runde 10:00 bis 13:00. Überall steht dann „10:00–13:00“; die Tagesübersicht zeigt bei „Jetzt“ „bis 13:00, noch 25 min“ bzw. „sollte 13:00 enden“. Beim Zeitplan aus der Ausschreibung wird „10:00 – 13:00“ automatisch zum Ende.
- **Feste Punkte** (Schloss im Ablauf, dann „🔒 fest“): z. B. Siegerehrung oder Livestream. „Ab hier verschieben“ endet am nächsten festen Punkt – er und alles danach bleiben stehen. Rutscht etwas davor über ihn hinaus (Beginn oder Ende), warnt die Vorschau und der Hinweis danach. Tippst du einen festen Punkt selbst an, rückt er mit. Die Tagesübersicht zeigt am Wettkampftag einen Countdown bis zum nächsten festen Punkt.
- **Verzug**: Nach dem Verschieben steht die ursprüngliche Zeit durchgestrichen neben der neuen (auch im Team-Link), und oben „15 Min hinter Plan“ (bezogen auf den laufenden bzw. nächsten Punkt). „Plan neu festlegen“ macht die jetzigen Zeiten zum Plan.
- **Je Person drucken** (in der Tagesübersicht): ein A4-Blatt pro Person bzw. Position mit eigenen Punkten an diesem Tag – das Programm des Tages zur Orientierung und nur die eigenen To-dos (fett); To-dos anderer und ohne Zuständige fehlen. „Ich“ bekommt ein eigenes Blatt; eine Position ohne Person im Team bekommt ein Positionsblatt. Ist oben ein Filter gewählt, heißt der Knopf „Für … drucken“ und druckt nur dieses Blatt. Wie beim Tagesausdruck nur Namen und Positionen, keine Kontaktdaten, Zimmer, Preise oder Kommentare.
- **Kommentare** zu jedem Punkt (in der Tagesübersicht „+ Kommentar“): Du kannst überall schreiben und alle Kommentare löschen. Im Team-Link schreibt nur, wer für den Punkt zuständig ist (direkt oder über die Position), und löscht nur eigene Kommentare; lesen kann das ganze Team. Höchstens 20 je Punkt, je 500 Zeichen. Kommentare stehen nicht im Text, im Ausdruck oder im Export ohne Preise.
- **Tag als Text / Tag drucken** (in der Tagesübersicht, für den gewählten Tag): Der Text enthält den ganzen Tag mit Uhrzeiten, ☐ To-dos und Zuständigen, dazu den Team-Link, solange er an ist (das Passwort nie). Fertig zum Einfügen in WhatsApp oder eine Mail. Der Ausdruck (A4) zeigt Ablauf mit Zuständigen und das Team nur mit Name und Position, ohne Telefonnummern, E-Mail oder Zimmer.

- **Zeitplan aus der Ausschreibung** (Ablauf-Tab → „Zeitplan aus Ausschreibung …“): Link zum Infosheet aus dav.results.info einfügen (Adresse beginnt mit https://d1n1qj9geboqnb.cloudfront.net/dav/public/) oder die PDF-Datei wählen. Der Planer erkennt Tage und Uhrzeiten unter „Zeitplan“ und zeigt eine Vorschau pro Tag; du wählst ab, was nicht in den Ablauf soll, und übernimmst den Rest als Programmpunkte. Das PDF wird nur im Browser gelesen (pdf.js liegt im Planer); der Planer-Server holt nur Infosheets genau dieser Adresse, höchstens 10 MB.
- **Zeitplan aus dem Zeitplanrechner** (nur im eigenen Planer, wenn der Zeitplanrechner eingerichtet ist): Ist ein Zeitplan mit dem Event verknüpft, steht im Event unter „Dokumente & Ordner“ „Zeitplan ansehen“ (alle Punkte mit Uhrzeit, 🔒 = fest) und „In Ablauf übernehmen …“, im Ablauf-Tab „Aus Zeitplanrechner …“. Du wählst wie beim PDF aus, welche Punkte an welchen Tag kommen; Uhrzeit, Ende und „fest“ kommen mit. Ändert sich der Zeitplan später, übernimmst du ihn erneut (schon vorhandene Punkte sind dann abgewählt).

## Showcaller (sekundengenauer Ablauf je Runde)

Getrennt vom Tagesablauf: Im Tagesablauf bleibt z. B. „18:00 Lead Finale“ eine Zeile, der Showcaller zerlegt die Runde in Schritte. Öffnen: Tagesübersicht → „Showcaller“ oder im Ablauf „Showcaller →“ (Adresse `#show?e=<Event>`). Gibt es im eigenen Planer und im Clon.

- **Runden:** je Event bis zu 8 Runden (Titel, Tag, Beginn), je Runde bis zu 400 Schritte (insgesamt 1.200). Schritt = Thema (Besichtigung, Präsentation, Vorstellung, Klettern, Lauf, Wechsel, Reinigung, Pause, Ergebnis, Siegerehrung, Sonstiges – farbig markiert, im Live-Bildschirm über dem Schritt), Text, Dauer (m:ss), optional „🔒 fest um“ (Uhrzeit, bis zu der gewartet wird) und ein Hinweis (Ansage, wer wo klettert). Schritte einfügen, löschen, Sekunden ändern; gespeichert wird automatisch (eigener Stand, kein Konflikt mit dem Event-Formular).
- **Generator:** Format, Kategorien mit Anzahl und optional Namen in Startreihenfolge, Zeiten (vorbelegt nach Regelwerk 27.1), bei mehreren Kategorien gleichzeitig/abwechselnd/nacheinander.
  - *Lead-Finale:* Besichtigung → Präsentation → Pause → je Startplatz Klettern + Wechsel → Ergebnis & Einspruchsfrist.
  - *Boulder World Series:* Besichtigung (2 min je Boulder oder gesamt) → je Boulder jede Person nacheinander, Damen/Herren abwechselnd.
  - *Boulder Rotation (Intervall/Classic):* Rotationen = n + (B − 1) × (1 + Ruheintervalle); der Hinweis zeigt je Rotation, wer an welchem Boulder ist.
  - *Speed-Finale:* Quote 4/8/16 (Speed 4 auch 32), je Lauf Vorstellung, Lauf, Ergebnis, Wechsel; Speed 2 mit kleinem und großem Finale, Präsentation vor den Medal Races (wählbar). Mit Namen in Quali-Reihenfolge stehen im ersten Durchgang die Paarungen (1–16, 8–9 …).
  - *Aus dem Zeitplanrechner* (nur eigener Planer, wenn ein Zeitplan verknüpft ist): Runde wählen → Format, Kategorien, Zeiten, Tag und Beginn werden übernommen; Namen und Sekunden ergänzt man danach.
- **Live:** großer Countdown des aktuellen Schritts (letzte 10 s orange, überzogen rot mit „+0:12“), „Als Nächstes“, Verzug („1:30 hinter Plan“) gegen den geplanten Beginn, voraussichtliches Ende, Puffer bis zum nächsten festen Punkt. Knöpfe Weiter, Zurück, Pause, ±30 s; Tasten Leertaste/→ (Weiter), ← (Zurück), P (Pause). Wird die Runde nicht am geplanten Tag gestartet (Probelauf), zählt der Verzug ab dem tatsächlichen Start. Der Bildschirm bleibt an, solange eine Runde läuft. Drücken zwei Personen gleichzeitig Weiter, zählt es nur einmal. Drucken: Ablauf der Runde als A4.
- **Bedien-Link** (nur eigener Planer, wie der Team-Link): eigener Link + Passwort (nur als Hash), für z. B. Moderation oder Wettkampfleitung. Sieht nur Eventname und Feinablauf, kann nur bedienen (Weiter, Zurück, Pause, ±30 s), nichts ändern; keine Preise, Notizen, Kontakte, Team, Hotel, Tagesablauf. Sitzung 12 h im Tab, Sperre nach 5 Fehlversuchen, „Neues Passwort“ beendet Sitzungen, aus 2 Tage nach dem Event. Seite: `orga…/teilen/show/<Link>`.
- Später geplant (bewusst noch nicht drin): Mitlese-Ansicht fürs Team, Soll/Ist-Protokoll.

## Handy-Ansicht
Unter 700 px Breite (Handy) gibt es unten eine Navigationsleiste mit fünf Reitern: Woche, Jahr, Liste, To-dos und **Mehr** (Team, Geld & Reisekosten, Einstellungen, Blocker, alle Exporte). Im Event sind Nebensachen (Hotel, Ansprechpartner, Fahrt & Steuer, Material, Kalenderzeiten, Einsatzübersicht, leere Checkliste) eingeklappt und zeigen eine Zeile Zusammenfassung; antippen klappt sie auf. Die Einstellungen sind am Handy aufklappbare Karten. Startseite ist **Woche**: was diese Woche zu erledigen ist und die nächsten Einsätze mit Navigation zur Halle und zum Hotel. Das Jahr erscheint als Monatsliste (mit „+ Blocker“ und „Wochenende frei halten“), die Liste als Karten, Dialoge im Vollbild. Es ist eine normale Webseite, keine App-Installation. Die Zahl am Reiter „Woche“ zeigt, was in den nächsten 7 Tagen fällig ist.

## Material und Verleih
Einstellungen → Material: eigenes Material mit Anzahl, Puffertage vor und nach dem Event sowie Verleih an andere. Im Event wählt man das Material aus und hakt „eingepackt“ und „zurück“ ab. Wird mehr verplant als vorhanden ist, erscheint eine rote Warnung. Die To-dos zeigen „Material packen“ (7 Tage vorher), „Material zurück?“ und „Rechnung schreiben“ (nach dem Event, solange die Rechnung offen ist).

## Frei halten, Zusage-Check, nächstes Jahr
- **Frei halten** (Blocker-Art oder „Wochenende frei halten“ im Tagesmenü): wird ein Event dort geplant, gibt es eine gelbe Warnung.
- **Zusage-Check**: Beim Wechsel auf „Zusage“ fragt der Planer nach, wenn sich etwas überschneidet.
- **Fürs nächste Jahr** im Event: legt einen Entwurf am gleichen Wochentag im Folgejahr an, Status „Angefragt“.

## Saisonvergleich
Finanzen → Saisonvergleich: Einsätze, Einsatztage, Wochenenden, Einnahmen, Rollen, Ebenen und Disziplinen pro Jahr (nur Zusagen). Die Saison 2026 wurde aus der Einsatzübersicht übernommen. Die Beträge sind aus den aktuellen Tagessätzen berechnet und können im Event korrigiert werden.

## Google Aufgaben (optional)
Einstellungen → Google → „To-dos als Google Aufgaben“. Das legt eine eigene Liste „Saisonplaner“ an mit offenen Checklistenpunkten, „Rechnung schreiben“ und „Einsatzübersicht eintragen“, jeweils mit Fälligkeit und ohne Preise. Abhaken in Google wird übernommen (spätestens nach einer Stunde, sofort mit „Jetzt synchronisieren“).
Einmalig: In der Google Cloud Console (Projekt des Kalender-Clients) unter „APIs & Dienste → Bibliothek“ die **Google Tasks API** aktivieren und danach im Planer „Neu verbinden“.

## Team & Nachrichten
Wie das System aufgebaut ist und warum (persönliche Ansicht vs. spätere Gesamtplanung): siehe [PLANUNG.md](PLANUNG.md).

**Reiter „Team“**
- **Anstehende Einsätze:** Teamstand pro Event, z. B. „3 ohne Aufgabe“ oder „Zimmer ohne Daten“. Ein Klick öffnet „Team & Nachrichten“.
- **Personen:** privates Verzeichnis mit Position, E-Mail, Telefon und Notiz. Es füllt sich automatisch aus deinen Teams.
- **Nachrichten-Vorlagen** für WhatsApp oder Mail:
  - Mitgeliefert: Team-Briefing, Vorstellungsrunde, Ablauf-Update.
  - Platzhalter wie {aufgaben}, {ablauf}, {treffpunkt}, {zimmer} füllt der Planer pro Event; *Sternchen* werden in WhatsApp fett.

**Pro Event „Team & Nachrichten“** (auch im Event-Dialog):
- **Team:** Position, Name, Aufgabe, E-Mail, Zimmer.
- **Ablauf:** Treffpunkt und Zeiten pro Tag.
- **Nachricht:** Officialmail, Zimmerliste ans Hotel oder eine Vorlage. Den Vorlagentext kannst du pro Event anpassen.
- **Kopieren:** „Text kopieren“ für WhatsApp, „Mail kopieren“ mit Tabellen für Outlook. Der Planer verschickt selbst nichts.

### Officialmail
Unter „Team & Nachrichten …“ → „Nachricht“ → Officialmail (das Event muss gespeichert sein):
- **Team & Zimmer:** Position, Name, E-Mail und Zimmer (EZ/DZ) mit An- und Abreise; die Nächte rechnet der Planer. Namen aus früheren Events werden mit E-Mail und Position vorgeschlagen, ein ganzes Team lässt sich aus einem anderen Event übernehmen. Alles wird sofort gespeichert.
- **Inhalt:** Abschnitte an- und abwählen, mit ↑↓ umsortieren, Anrede, Einleitung, Athletenlink, Helferkoordination, ÖPNV und Anfahrt eintragen. Halle, Hotel, Datum und die Route Hotel → Halle kommen automatisch aus dem Event.
- **Vorschau und Prüfung:** Rechts (am Handy im Tab „Vorschau“) steht die fertige Mail. Darüber warnt der Planer bei fehlenden Angaben, Zimmern ohne gültige Daten, einem falschen Jahr in der Einleitung oder einem anderen Eventnamen im Text.
- **Mail kopieren** kopiert die Mail mit Tabellen für Outlook und Gmail. Außerdem gibt es „Betreff kopieren“, „Empfänger kopieren“ (für BCC) und „Im Mailprogramm öffnen“.
- **Zimmerliste ans Hotel:** zweite Mailart mit Zimmern pro Person und pro Nacht.
- **Dein eigenes Zimmer:** im Event unter **Hotel** → „Mein Zimmer“ (EZ/DZ) mit Check-in und Check-out, unabhängig von den Wettkampftagen (z. B. Event 22.–23.01., Zimmer 19.–24.01.). Es steht dann in Zimmerübersicht und Zimmerliste, mit deinem Namen aus **Einstellungen → Deine Angaben** und deiner Rolle als Position. Stehst du mit diesem Namen schon im Team, wird dein Zimmer dort eingetragen statt doppelt. Check-in/-out stehen auch im Kalendereintrag.
- **Textbausteine** (Betreff-Muster, Regelwerk-Links je Disziplin, Meldelisten, Verpflegung, Gruß) stehen in den Einstellungen.
- „Fürs nächste Jahr“ übernimmt Team, Ablauf und Texte, verschiebt Zimmer- und Ablaufdaten und leert den Athletenlink.
- Personenverzeichnis und Vorlagen bleiben im Planer (und in deiner Sicherung). Team und Ablauf gehen nur dorthin, wo du sie bewusst weitergibst: Team-Link und Tag als Text/Ausdruck (nur Name und Position), Termin-Einladungen (nur mit Häkchen). Nie im Personen-Link, im Jahres-Ausdruck, Kalender, Google-Aufgaben oder Excel.

## Wöchentliche Sicherung per Mail
Einstellungen → Daten → Backup-Passwort setzen. Danach schickt der Cloud-Planer einmal pro Woche eine **verschlüsselte** Sicherung (AES-256-GCM, Schlüssel per PBKDF2 aus dem Passwort im Browser abgeleitet) von einer Adresse auf der eigenen Domain (Cloudflare Email Routing, optional bei `npm run setup`) an die bestätigte Adresse. Der Server speichert nur den abgeleiteten Schlüssel, nie das Passwort. Wiederherstellen: „Sicherung einspielen …“ → Datei aus der Mail wählen → Passwort eingeben. Ohne Passwort lässt sich die Sicherung nicht öffnen.

## Schutz vor Datenverlust
- **Paralleles Bearbeiten:** Wurde ein Event inzwischen woanders geändert (anderes Gerät, Abhaken in Google), fragt der Planer vor dem Speichern, statt still zu überschreiben.
- **Löschen und Import rückgängig:** Nach dem Löschen eines Events und nach „Sicherung einspielen“ erscheint „Rückgängig“. Der Stand vor dem letzten Import bleibt gespeichert.
- **Einstellungen:** Ungespeicherte Änderungen bleiben erhalten, eine Leiste „Ungespeicherte Änderungen“ bleibt sichtbar, und beim Schließen des Tabs kommt eine Warnung.
- **Sicherungen:** wöchentlich verschlüsselt per Mail. Die Woche-Ansicht erinnert daran, wenn das Passwort fehlt oder eine Sicherung fehlschlägt. Zusätzlich hält Cloudflare D1 einen Verlauf der Datenbank (Time Travel).
- **PDF zum Teilen:** enthält auch intern keine Tagessätze mehr.

## Kalender: zwei Versionen, Apple Kalender
- **Ausführlich**: jeder Tag ein Termin mit Uhrzeit, Halle, Hotel, Checklisten-Termine, Blocker (wenn eingestellt). Keine Namen oder Kontaktdaten anderer Personen (Ansprechpartner, Team).
- **Nur Name & Ort**: ein mehrtägiger **Ganztagstermin** je Event, ohne Uhrzeiten, nur Eventname und Stadt. Er reicht vom Anreisetag (Vortag oder früherer Check-in des eigenen Zimmers) bis einschließlich zum letzten Tag; geht das eigene Zimmer über den letzten Tag hinaus, bis einschließlich zum Check-out-Tag. Gut auch zum Teilen mit Familie. Die ausführliche Fassung behält die Uhrzeiten je Tag.

Wo: Google (Einstellungen → Google Kalender → „Nur Name & Ort“), Kalenderdatei (Export) und **Apple-Kalender-Abo** (Einstellungen → Kalender, nur in der Cloud). Das Abo liegt auf dem Teilen-Worker unter einem geheimen Link und braucht zusätzlich Benutzername `planer` und ein zufälliges Passwort (HTTP Basic). Das Passwort wird nur beim Einrichten angezeigt und nur als Hash gespeichert; „Neues Passwort“ macht das alte sofort ungültig, „Abschalten“ löscht den Link. Nach 10 falschen Passwörtern ist das Abo 15 Minuten gesperrt. Preise, Notizen und Reisekosten sind nie enthalten.

## Reisekosten (Steuer)
Im Event unter **Fahrt & Steuer** (nur Zusagen): gefahrene Pkw-km (hin und zurück), Bahntickets, Flüge, Sonstiges (Taxi, ÖPNV, Parken), was erstattet wurde, gestellte Mahlzeiten. Abfahrt und Rückkehr kommen automatisch aus Anreise/Aufbau bis letzter Tag und lassen sich überschreiben.

Rechnung (Inland, Standardsätze – anpassbar, siehe unten): 14 € für An- und Abreisetag sowie eintägige Einsätze über 8 Stunden, 28 € je vollem Tag. Gestellte Mahlzeiten kürzen: Frühstück 5,60 € (ab dem zweiten Reisetag), Mittag- und Abendessen je 11,20 € an Einsatztagen. Pkw 0,30 € je km, Tickets mit dem tatsächlichen Preis. Auslandsreisen: Land im Event wählen (siehe unten). „Fürs nächste Jahr“ und „Duplizieren“ übernehmen nur Land, km und Mahlzeiten, keine Tickets.

### Weitere Einnahmen

Im Event unter **Rolle & Vergütung** gibt es zusätzlich **„+ Weitere Einnahme“** (Bezeichnung + Betrag, z. B. Materialpauschale). Sie zählt in die Summe des Events und damit in Finanzen, Liste, CSV und Rechnungserinnerung; im Druck ohne Preise fehlt sie.
Unter **Finanzen → Weitere Einnahmen** lassen sich Einnahmen ohne Event erfassen (z. B. Kurse, Schulungen, Vorträge): Datum, Bezeichnung, Betrag und Status. „Fest“ zählt in den Einnahmen des Monats und im Saisonvergleich mit (eigene Zeile „davon weitere“), „Möglich“ wie eine Anfrage. Der Schnitt pro Einsatztag rechnet nur mit Events. Im PDF mit Preisen stehen sie in einer eigenen Liste; nie im Kalender, beim Teilen oder im PDF ohne Preise.

### Wettkämpfe im Ausland
Im Event unter **Fahrt & Steuer → Land** das Zielland wählen (Standard: Deutschland/Inland). Dann gilt an allen Reisetagen die Verpflegungspauschale dieses Landes (BMF: Anreise = Land, das vor 24 Uhr erreicht wird; Abreise = letzter Tätigkeitsort), gestellte Mahlzeiten kürzen um 20 % bzw. 40 % des dortigen vollen Tagessatzes. km-Pauschale wie im Inland.

Die Sätze stehen unter Einstellungen → **Auslandspauschalen**, vorausgefüllt aus dem BMF-Schreiben vom 05.12.2025 (ab 01.01.2026) für Österreich, Schweiz, Italien, Frankreich, Tschechien, Polen, Niederlande, Belgien und Luxemburg (inkl. Städte mit eigenem Satz). Weitere Länder aus der BMF-Tabelle ergänzen; neue Jahreswerte als neue Zeile mit gleichem Namen und neuem „gültig ab“. Fehlt für ein gewähltes Land ein Satz (oder liegt die Reise vor dem ersten hinterlegten Datum), zeigt der Planer einen Hinweis. PDF und Excel nennen Land und angewendete Sätze. Übernachtungspauschalen gibt es nicht – Hotelkosten laufen über das Buchhaltungsprogramm.

### Pauschalen ändern (gültig ab)
Einstellungen → **Pauschalen (Reisekosten)**: je Zeile „gültig ab“, voller Tag, An-/Abreisetag, € je km und die Kürzungen für Frühstück bzw. Mittag/Abend in Prozent der vollen Tagespauschale. Ändert sich ein Satz: „+ Neuer Satz“, Datum und neue Werte eintragen, alte Zeilen stehen lassen. Jeder Reisetag wird mit dem Satz seines Datums gerechnet, die km mit dem Satz am Abfahrtstag (bei Tagesreisen je Tag). Vergangene Jahre bleiben so unverändert; das Löschen einer Zeile, die schon gilt, fragt nach. PDF und Excel nennen die angewendeten Sätze (bei einem Wechsel im Jahr beide Zeiträume) und je Reise den km-Satz.

Übersicht unter **Finanzen → Reisekosten**, Export als PDF (mit Tagesliste) und Excel (zwei Blätter, Summen als Formeln). Keine Steuerberatung.

### Übernachtung oder Tagesreise
- **Mit Übernachtung** (Hotel im Event nicht „Nicht nötig“): eine Reise von Check-in bis Check-out des eigenen Zimmers, sonst Anreise am Vortag bzw. erster Aufbautag bis letzter Wettkampftag. An- und Abreisetag 14 €, volle Tage dazwischen 28 €, km einmal hin und zurück.
- **Ohne Übernachtung:** jeder Einsatztag (inkl. Aufbau) ist eine eigene Tagesreise: 14 € je Tag (über 8 Std. Abwesenheit), je Tag eine Fahrt hin und zurück. Haken „Tagesreisen unter 8 Std.“ setzt die Pauschale auf 0.
- **Auffälligkeiten** (nur im Planer, nicht in PDF/Excel): „Außergewöhnlich frühe Anreise“ bzw. „späte Abreise“, wenn Check-in mehr als einen Tag vor dem ersten Einsatztag liegt (bzw. Check-out mehr als einen Tag danach) – steuerlich nur, wenn beruflich veranlasst; und „Übernachtung vergessen?“ bei Tagesreisen über 500 km hin und zurück.

### Fahrtstrecke und km-Pauschale
- **Heimatadresse** unter Einstellungen → Deine Angaben (zusammen mit deinem Namen).
- Im Event unter „Fahrt & Steuer“ → **Berechnen**: kürzeste der vorgeschlagenen Autorouten (OpenStreetMap/OSRM) von der Heimatadresse zur Halle (Adresse, sonst Hallenname + Ort, sonst Ort), auf ganze km gerundet, **hin und zurück** als „Pkw km“ eingetragen. Der Link „Route ansehen“ öffnet die Strecke zum Nachprüfen in Google Maps. Die km lassen sich von Hand überschreiben.
- In Finanzen → Reisekosten: **„fehlende Strecken berechnen“** trägt die km für alle Reisen ohne km und ohne Ticket auf einmal ein.
- **Zurücksetzen:** im Event „km zurücksetzen“ (wirksam nach Speichern); in Finanzen → Reisekosten „Berechnete km zurücksetzen“ für das ganze Jahr – von Hand eingetragene km und Tickets bleiben.
- **Bahn- oder Flugticket** ersetzt die km-Pauschale (die km bleiben stehen, zählen aber nicht). Tickets, Taxi/ÖPNV/Parken stehen nur **nachrichtlich** in Liste, PDF und Excel – sie sind Ausgaben im Buchhaltungstool und zählen nicht zur Summe.

## Tests
`node tests/run.js` prüft Funktionen, Zugang, Sicherheit und Datenschutz (Details und Regeln in `tests/TESTS.md`). Läuft automatisch vor jedem Deploy – schlägt ein Test fehl, wird nicht veröffentlicht. Bestehende Tests werden nicht angepasst, um Code durchzubringen; der Code wird repariert.

## Zeitzone
Einstellungen → Deine Angaben → **Zeitzone für „heute“**: Standard ist die Systemzeit des Geräts. Sie bestimmt, ab wann ein neuer Tag beginnt (Fälligkeiten, To-dos, Google Aufgaben). Der Server läuft in UTC und nimmt deshalb die eingestellte Zone, sonst die zuletzt vom Browser gemeldete Gerätezone, sonst Europe/Berlin. Termine im Kalender bleiben in deutscher Zeit.
