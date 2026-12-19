# Planung: persönliche Ansicht und Team-/Gesamtplanung

Warum der Planer so aufgebaut ist, wie er ist, und wohin er sich entwickeln könnte. Stand: 19.12.2026.

## Ausgangslage
- Der Saisonplaner ist ein **persönliches Werkzeug für eine Person**: Termine, Honorare, Hotel, Material, Rechnung. Das ist die Hauptansicht.
- Jede Installation läuft im eigenen Cloudflare-Konto (siehe [INSTALL.md](INSTALL.md)). Daten werden zwischen Installationen nie geteilt.
- Dazu kommt die Arbeit **mit Teams**:
  - Als Delegate schreibt man die Officialmail.
  - Als Jurypräsident oder Lehrgangsleiter schreibt man dem Team per WhatsApp oder Mail, wer was macht und wann es losgeht.
- Denkbar ist später eine übergeordnete Event-Verwaltung, an der mehrere Personen mitarbeiten.

## Optionen

| | A: Alles in einer Mehrbenutzer-App | B: Team-Reiter im Saisonplaner (eine Person) | C: Eigene Gesamtplanungs-App, getrennt |
|---|---|---|---|
| Aufwand | sehr hoch | gering | hoch |
| Datenschutz | riskant: Preise und private Daten liegen neben fremden Zugängen, ein Rechtefehler legt alles offen | sehr gut: nichts verlässt den eigenen Zugang | gut: eigene Datenbank, eigener Zugang, keine Preise |
| Bedienung | wird schnell überladen | bleibt schlank, ein Reiter mehr | jede App bleibt einfach |
| Cloudflare kostenlos | Access bis 50 Personen, D1 und Worker reichen, aber Rechteprüfung pro Anfrage nötig | unverändert | zweiter Worker und zweite D1, beides kostenlos |

## Entscheidung
**Umgesetzt ist B. C nur bei echtem Bedarf. Nie A.**

1. **Stufe 1 (umgesetzt): Team-Reiter im Saisonplaner**, nur für die eine Person hinter Cloudflare Access.
   - **Personen:** privates Verzeichnis mit Name, übliche Position, E-Mail, Telefon und Notiz.
     - Es füllt sich automatisch aus den eigenen Teams.
     - Es erscheint in keinem Export außer der eigenen Sicherung.
   - **Anstehende Teams:** alle kommenden Einsätze mit Teamstand: wer fehlt, wer hat noch keine Aufgabe, wo fehlen Zimmer.
   - **Pro Event „Team & Nachrichten“** mit drei Bereichen:
     1. **Team:** Position, Name, Aufgabe, E-Mail, Zimmer mit An- und Abreise.
     2. **Ablauf:** Zeitplan pro Tag (z. B. 08:15 Teambriefing, 09:00 Halle offen) plus Treffpunkt.
     3. **Nachricht:** Officialmail, Zimmerliste ans Hotel und eigene Vorlagen für WhatsApp oder Mail.
   - **Eigene Vorlagen** stehen in den Einstellungen und arbeiten mit Platzhaltern wie {aufgaben}, {ablauf}, {treffpunkt}. Mitgeliefert werden:
     - Team-Briefing
     - Vorstellungsrunde
     - Ablauf-Update
   - **Zum Versenden** kopiert man den fertigen Text und fügt ihn selbst in WhatsApp oder Outlook ein.
     - Der Planer verschickt nichts und gibt keine Daten an Dritte weiter.
     - Es gibt keinen WhatsApp-Link mit Text in der Adresse.

2. **Stufe 2 (nur wenn wirklich gebraucht): eigene App „Eventplanung“ (Variante C).**
   - **Technik:** eigener Worker, eigene D1-Datenbank, eigene Access-Regel mit Liste erlaubter E-Mails. Kostenlos bis 50 Personen.
   - **Inhalt:** Event, Zeitplan, Team, Aufgaben, Zimmer. Bewusst **ohne Honorare und ohne private Notizen**.
   - **Rollen:** Organisator (bearbeiten) und Teammitglied (nur das eigene Event lesen).
   - **Verbindung zum Saisonplaner:** nur in eine Richtung und nur auf Knopfdruck.
     - Der Saisonplaner kann den eigenen Einsatz (Datum, Rolle, Zeiten) aus der Eventplanung übernehmen.
     - Umgekehrt fließt nie etwas automatisch.
   - **Vorteil:** Stufe 1 hat die Datenfelder (team, plan, Vorlagen) schon so angelegt, dass sie sich später 1:1 übertragen lassen.
   - **Wann:** erst, wenn wirklich mehrere Personen an denselben Events mitarbeiten sollen. Bis dahin ist das Kopieren in WhatsApp schneller und sicherer.

3. **Stand Dezember 2026: Stufe 2 ist nicht nötig geworden.** Was davon gebraucht wurde, steckt in kleinen, getrennten Bausteinen, ohne Preise und ohne Rechteverwaltung:
   - **Team-Link** für den Wettkampftag: ein Link + Passwort fürs Team, zeigt nur Ablauf, Namen und Positionen; das Team hakt eigene To-dos ab und kommentiert eigene Punkte. Schaltet sich 2 Tage nach dem Event ab.
   - **Clon** (eigene Installation, eigene Datenbank) für andere Personen mit je eigenen, getrennten Daten.
   - **Termin-Einladungen** vom Planer in den Clon: nur angehakte Teile, nur in eine Richtung, Annehmen auf Knopfdruck.

## Cloudflare-Grenzen (kostenloser Plan) und was das heißt
- **Workers:** 100.000 Anfragen pro Tag. Eine Person braucht wenige Hundert.
- **D1:** 5 GB Speicher, 5 Mio. Lesezugriffe pro Tag, 2 MB pro Datensatz.
  - Ein Event mit 80 Personen und Ablauf hat etwa 30 KB.
  - Das Personenverzeichnis (max. 500 Personen) hat etwa 150 KB.
- **Access:** bis 50 Personen kostenlos. Relevant erst für Stufe 2.
- **Mail-Versand (Sicherung):** nur an die eigene, bestätigte Adresse. Ein Versand an Teams aus dem Planer ist bewusst nicht vorgesehen.

## Datenschutz-Regeln (gelten für alles Neue)
- Team und Ablauf verlassen den Planer nur bewusst: Team-Link und Tag als Text/Ausdruck (Name und Position, nie Telefon, E-Mail, Zimmer), Termin-Einladungen (nur angehakte Teile).
- Personenverzeichnis und Vorlagen sowie Team und Ablauf darüber hinaus erscheinen nicht in folgenden Ausgaben:
  - Personen-Link (Mit Personen teilen)
  - Jahres-Ausdruck (mit oder ohne Preise)
  - Google-Kalender und Google-Aufgaben
  - Kalenderdatei
  - Excel/CSV
- Sie erscheinen nur in der eigenen Sicherung, der verschlüsselten Mail-Sicherung und im Datenexport.
- Telefonnummern und E-Mails werden nur im Planer gespeichert und nur auf Klick kopiert.

## Bewusst weggelassen (gegen Überladung)
- automatischer Versand aus dem Planer
- WhatsApp-Anbindung
- Zusagen oder Rückmeldungen von Teammitgliedern (Ausnahme seit 19.12.2026: im Team-Link eigene To-dos abhaken und Kommentare zu eigenen Punkten)
- Schichtpläne pro Minute
- Rechteverwaltung
