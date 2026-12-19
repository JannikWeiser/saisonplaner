# Saisonplaner im eigenen Cloudflare-Konto einrichten

Der Planer läuft danach komplett in **deinem** Cloudflare-Konto, im kostenlosen Tarif. Niemand sonst, auch nicht der Autor, hat Zugriff auf deine Daten. Du bist selbst Betreiber deiner Installation (auch im Sinne des Datenschutzes).

Es gibt zwei Wege:

| | **Weg A: Deploy-Button** | **Weg B: Setup im Terminal** |
|---|---|---|
| Du brauchst | Cloudflare-Konto, GitHub-Konto, Browser | Cloudflare-Konto, Computer mit Node.js 20+ |
| Zugangsschutz (Access) | von Hand im Dashboard, Werte in GitHub eintragen | automatisch per API-Token oder von Hand |
| Teilen-Seite, Kalender-Abo | erst ohne, später mit einer Zeile nachrüsten | sofort dabei |
| Updates | neue Version in die eigene GitHub-Kopie holen, Cloudflare baut selbst | Code neu laden, `npm run deploy` |

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/JannikWeiser/saisonplaner)

> **Warum nicht nur ein Klick?** Der Planer ist absichtlich komplett gesperrt, solange kein Zugangsschutz (Cloudflare Access) eingerichtet ist – auch für jemanden, der die Adresse kennt. Access kann kein Button anlegen. Bei Weg A wird deshalb nichts veröffentlicht, bevor die Access-Werte eingetragen sind; bei Weg B richtet das Setup Access selbst ein.

Für beide Wege zuerst **Schritt 1 und 2** (workers.dev-Adresse, Zero Trust). Dann weiter mit Weg A oder Schritt 3 (Weg B).

---

## Schritt 1: workers.dev-Adresse festlegen

1. Im Cloudflare-Dashboard links **Workers & Pages** öffnen (Menü: *Compute (Workers)* → *Workers & Pages*).
2. Beim ersten Mal fragt Cloudflare nach einer **Subdomain**, z. B. `meinname`. Deine Adressen heißen dann
   - Planer: `https://saisonplaner.meinname.workers.dev`
   - Teilen-Seite: `https://saisonplaner-teilen.meinname.workers.dev`
3. Wenn es schon eine gibt: Sie steht auf der Übersichtsseite rechts unter „Subdomain“. Merken.

## Schritt 2: Zero Trust (Cloudflare Access) einschalten

Einmalig pro Konto.

1. Im Dashboard links **Zero Trust** öffnen.
2. Einen **Team-Namen** wählen, z. B. `meinname`. Daraus wird die Team-Domain `meinname.cloudflareaccess.com`.
3. Den Tarif **Free** wählen (bis 50 Personen kostenlos). Cloudflare fragt dabei unter Umständen nach einer Zahlungsmethode. Im Free-Tarif wird nichts berechnet.
4. Anmeldeverfahren: „One-time PIN“ (Einmal-Code per Mail) ist von Anfang an eingeschaltet. Mehr braucht es nicht.

## Schritt 3: Setup starten (Weg B)

Im Terminal im Ordner des Planers:

```bash
npm run setup
```

Das Setup

1. öffnet den Browser für die Anmeldung bei Cloudflare („Allow“ klicken),
2. fragt nach **deiner E-Mail-Adresse**: Nur mit ihr kommt man später hinein,
3. richtet Access ein (Variante **a** oder **b**, siehe unten),
4. fragt, ob eine wöchentliche Sicherung per Mail eingerichtet werden soll (optional, Schritt 6),
5. legt die Datenbank an (auf Wunsch nur in der EU), schreibt die Konfiguration, legt die Tabellen an,
6. führt alle Tests aus und veröffentlicht beide Worker. Schlägt ein Test fehl, wird nichts veröffentlicht.

Die erzeugte Konfiguration (`worker/wrangler.jsonc`, `worker/wrangler.teilen.jsonc`) enthält deine Werte. Sie bleibt auf deinem Computer und darf nicht veröffentlicht werden (steht in `.gitignore`). Ein zweites `npm run setup` überschreibt sie nie.

### 3a: Access automatisch (empfohlen)

Du legst einen eigenen API-Token an, der nur Access verwalten darf. Das Setup benutzt ihn einmal und speichert ihn nicht.

1. Rechts oben auf das Profil → **Profil** → **API-Token** → **Token erstellen** → **Benutzerdefiniertes Token** („Create Custom Token“).
2. Name: `Saisonplaner Setup`. Berechtigungen (alle unter **Konto/Account**):
   - **Access: Apps and Policies** → **Bearbeiten (Edit)**
   - **Access: Organizations, Identity Providers, and Groups** → **Lesen (Read)**
   - **Workers Scripts** → **Lesen (Read)** (damit das Setup deine Subdomain selbst findet, sonst fragt es danach)
3. Kontoressourcen: nur dein Konto. Gültigkeit: z. B. 1 Tag.
4. Token kopieren und im Setup einfügen, wenn es danach fragt. (Alternativ vorher als Umgebungsvariable `CF_ACCESS_TOKEN` setzen.)
5. Nach dem Setup kannst du den Token wieder löschen.

Das Setup legt dann in Zero Trust an:

- eine Richtlinie **„Saisonplaner – nur ich“**: erlauben, nur deine E-Mail-Adresse, Sitzung 24 Stunden,
- eine Anwendung **„Saisonplaner“** für `saisonplaner.<subdomain>.workers.dev` mit dieser Richtlinie.

### 3b: Access von Hand

Das Setup zeigt dir die genaue Adresse an und wartet, bis du fertig bist.

1. **Zero Trust** → **Access** → **Applications** → **Add an application** → **Self-hosted**.
2. Name: `Saisonplaner`, Sitzungsdauer: `24 hours`.
3. Öffentlicher Hostname / Domain: Subdomain `saisonplaner`, Domain `<deine-subdomain>.workers.dev` (also `saisonplaner.meinname.workers.dev`).
4. Richtlinie hinzufügen: Name `nur ich`, Aktion **Allow**, Include → **Emails** → deine E-Mail-Adresse. Nur diese eine Regel.
5. Speichern. Dann in der Anwendung (Übersicht bzw. „Overview“) den Wert **Application Audience (AUD) Tag** kopieren (64 Zeichen) und im Setup einfügen.
6. Die **Team-Domain** (`meinname.cloudflareaccess.com`) steht unter **Zero Trust → Settings** (je nach Version unter „Custom Pages“ oder „Team name and domain“). Ebenfalls im Setup einfügen.

**Wichtig:** Die Teilen-Seite `saisonplaner-teilen…` bekommt **keine** Access-Anwendung. Sie ist öffentlich, zeigt aber nur die Seiten für eingeladene Personen, den Team-Link für den Wettkampftag und das Kalender-Abo, jeweils mit eigenem Link und Passwort und ohne Preise.

## Weg A: Deploy-Button

1. Oben auf **Deploy to Cloudflare** klicken und bei Cloudflare anmelden.
2. **GitHub verbinden** (Cloudflare darf ein Repo in deinem Konto anlegen). Cloudflare legt dort eine **Kopie** des Planers an.
3. Im Einrichtungsdialog:
   - Worker-Name **`saisonplaner`** lassen (muss so heißen).
   - Datenbank (D1): neue Datenbank **`saisonplaner`** anlegen lassen.
   - Build- und Deploy-Befehl wie vorgeschlagen lassen (`npm run build`, `npm run deploy`).
   - Felder für ACCESS_… / ALLOWED_EMAILS / SHARE_ORIGIN, falls angezeigt: leer lassen.
   - **Create and deploy** klicken.
4. Der erste Build **bricht ab** mit „Noch nicht veröffentlicht – die Zugangsdaten fehlen“. Das ist richtig so: Ohne Zugangsschutz geht nichts online.
5. **Access-Anwendung anlegen** wie in Schritt 3b beschrieben (Domain `saisonplaner.<subdomain>.workers.dev`, Richtlinie nur deine E-Mail). AUD-Wert und Team-Domain kopieren.
6. In **GitHub** deine Kopie öffnen → Datei **`wrangler.jsonc`** (im Hauptordner) → Stift-Symbol (Bearbeiten). Bei `vars` eintragen:
   ```jsonc
   "ACCESS_TEAM_DOMAIN": "https://meinteam.cloudflareaccess.com",
   "ACCESS_AUD": "<64 Zeichen aus der Access-Anwendung>",
   "ALLOWED_EMAILS": "deine@adresse.de",
   ```
   Unten **Commit changes** klicken.
7. Cloudflare baut jetzt von selbst neu: Tests, Tabellen anlegen, veröffentlichen. Den Fortschritt siehst du unter **Workers & Pages → saisonplaner → Deployments/Builds**. Danach weiter mit **Schritt 4**.

**Datenschutz:** In deiner GitHub-Kopie steht jetzt deine E-Mail-Adresse. Stelle das Repo auf **privat**: GitHub → Repo → **Settings** → ganz unten **Change visibility** → **Private**.

### Teilen-Seite nachrüsten (Weg A)

„Mit Personen teilen“ und das Kalender-Abo brauchen einen zweiten, öffentlichen Worker. In `wrangler.jsonc` deiner GitHub-Kopie eintragen:

```jsonc
"SHARE_ORIGIN": "https://saisonplaner-teilen.<subdomain>.workers.dev"
```

Beim nächsten Build veröffentlicht Cloudflare die Teilen-Seite mit (gleiche Datenbank). Für sie **keine** Access-Anwendung anlegen. Schlägt das fehl, Fehlermeldung im Build ansehen; alternativ einmal Weg B im Terminal (`npm run setup`) – er findet Datenbank und Access-Anwendung wieder.

### Updates (Weg A)

Deine Kopie ist ein eigenes Repo. Eine neue Version holst du einmalig per Terminal (oder mit GitHub Desktop):

```bash
git clone https://github.com/<dein-konto>/<deine-kopie>.git
cd <deine-kopie>
git pull https://github.com/JannikWeiser/saisonplaner.git main
git push
```

Bei einem Konflikt in `wrangler.jsonc` deine eigenen Werte behalten. Nach dem Push baut Cloudflare von selbst.

## Schritt 4: Öffnen

`https://saisonplaner.<subdomain>.workers.dev` öffnen → E-Mail-Adresse eingeben → Code aus der Mail eingeben. Fertig.

Wenn statt des Planers „Kein Zugang“ erscheint: Die E-Mail in Access und im Setup muss dieselbe sein, und die AUD muss zur Anwendung passen. Nochmal einrichten: die beiden `wrangler*.jsonc` im Ordner `worker` löschen und `npm run setup` erneut starten (Datenbank und Access-Anwendung werden wiederverwendet).

## Schritt 5: Google Kalender (optional)

Im Planer unter **Einstellungen → Google** die Client-ID und das Secret eines eigenen Google-OAuth-Clients eintragen:

1. <https://console.cloud.google.com> → neues Projekt → **APIs & Dienste** → **Google Calendar API** aktivieren (für Aufgaben zusätzlich **Google Tasks API**).
2. **OAuth-Zustimmungsbildschirm** einrichten (Typ „Extern“, dich selbst als Testnutzer eintragen).
3. **Anmeldedaten → OAuth-Client-ID → Webanwendung**, autorisierte Weiterleitungs-URI: `https://saisonplaner.<subdomain>.workers.dev/oauth/callback`.

## Schritt 6: Sicherung per Mail (optional)

Nur bei Weg B (Setup im Terminal).

Geht nur mit einer **eigenen Domain**, die bei Cloudflare liegt:

1. Domain → **Email** → **Email Routing** einschalten.
2. Unter **Zieladressen** die Adresse eintragen und bestätigen, an die die Sicherung gehen soll.
3. Im Setup „Sicherung einrichten“ mit **j** beantworten: Absender ist eine Adresse auf deiner Domain (z. B. `planer@deinedomain.de`), Empfänger die bestätigte Adresse.
4. Im Planer unter **Einstellungen → Daten** ein Backup-Passwort setzen. Die Sicherung ist damit verschlüsselt.

Ohne diesen Schritt funktioniert alles andere genauso. Sicherungen gehen dann über „Sicherung herunterladen“ in den Einstellungen.

---

## Updates (Weg B)

Neue Version des Codes holen (die eigenen `worker/wrangler*.jsonc` behalten), dann:

```bash
cd worker
npm install
npm run migrate
npm run deploy
```

`npm run deploy` führt vorher alle Tests aus und veröffentlicht nur, wenn sie bestehen.

## Clon für mehrere Personen (optional)

Wer den Planer zusätzlich anderen anbieten will (jede Person mit eigenen, getrennten Daten), richtet im Ordner `worker` mit `npm run clone:einrichten` eine zweite Installation ein: eigene Adresse, eigene D1-Datenbank, eigene Access-Anwendung, in deren Richtlinie nur die eingeladenen E-Mail-Adressen stehen. Weitere Personen: `npm run clone:einladen -- name@beispiel.de`. Updates: `npm run clone:deploy`. Details in der README unter „Clon für mehrere Personen“. Google und Mail-Sicherung sind im Clon abgeschaltet. Die Access-Anwendung des Clons muss als Anmeldeverfahren „One-time PIN“ haben (falls im Konto noch nicht vorhanden: Zero Trust → Integrations → Identity providers → One-time PIN hinzufügen und in der Clon-Anwendung unter Login methods nur dieses auswählen), sonst brauchen Eingeladene ein eigenes Cloudflare-Konto.

## Kosten und Grenzen (Free-Tarif)

| Dienst | Grenze (kostenlos) | Bedarf des Planers |
|---|---|---|
| Workers | 100.000 Anfragen pro Tag | wenige Hundert |
| D1 | 5 GB, 5 Mio. Lesezugriffe pro Tag | wenige MB |
| Zero Trust Access | 50 Personen | 1 Person |
| Email Routing | kostenlos | 1 Mail pro Woche |

## Sicherheit in Kürze

- Ohne Access-Werte (`ACCESS_AUD`, Team-Domain) und ohne freigegebene E-Mail ist **alles gesperrt**. Das Setup schreibt keine Konfiguration ohne diese Werte.
- Der Worker prüft bei jeder Anfrage zusätzlich selbst das Access-Token (Signatur, Anwendung, Aussteller, Ablauf, E-Mail). Selbst eine falsch eingestellte Access-Regel lässt also niemand anderen hinein.
- Preise, Notizen und Kontakte erscheinen nie auf der Teilen-Seite, im Team-Link, im Kalender-Abo oder im „PDF zum Teilen“. Das Hotel sehen Eingeladene nur, wenn du es je Person freigibst.
- Nach 5 falschen Passwörtern (Kalender-Abo: 10) ist der Link 15 Minuten gesperrt. Passwörter liegen nur als Hash (PBKDF2) in der Datenbank.

## Deinstallieren

Im Dashboard löschen: die Worker `saisonplaner` und `saisonplaner-teilen` (Workers & Pages), die D1-Datenbank `saisonplaner` (Storage & Databases → D1) und die Access-Anwendung „Saisonplaner“ samt Richtlinie (Zero Trust → Access). Falls eingerichtet, ebenso den Clon (Worker und Datenbank `saisonplaner-team`, seine Access-Anwendung).
