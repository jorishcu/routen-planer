# Pendel-Check (routen-planer)

Eine Web-App, die vor der Fahrt prüft, was auf **deiner** Strecke los ist: Sperrungen, Baustellen (vor allem
Baustellenampeln und einspurige Regelungen), Stau, geplante Arbeiten und Wetterwarnungen. Sie fragt dafür
mehrere Quellen ab und zeigt das Ergebnis übersichtlich an.

## Was die App kann

- **Eigene Strecken anlegen:** Start und Ziel per Adresssuche oder per Tipp auf die Karte. Mit Zwischenzielen
  legst du fest, über welche Straßen du wirklich fährst. Rückweg mit einem Klick („Richtung umdrehen“).
- **Strecke prüfen** mit allen Quellen gleichzeitig.
- **Doppelte Meldungen** aus mehreren Quellen werden zusammengefasst und nur einmal gezeigt, mit allen Quellen.
- **Bei jeder Meldung:** Quelle, Stand der Meldung, Beginn/Ende, wie sie zur Strecke liegt
  („auf deiner Strecke“, „kreuzt“, „Umleitung über deine Strecke“, „250 m daneben“) und nach wie vielen km.
- **Widersprüche** werden angezeigt, z. B. „TomTom: freie Fahrt – Stadt Hamburg: Baustellenampel“.
- **Ausgefallene oder veraltete Quellen** werden gemeldet. Die App zeigt nie einfach „alles frei“, wenn eine Quelle fehlt.
- **Verlauf der Checks** je Strecke (für die zweiwöchige Testphase).
- **Link zu Google Maps** mit Start, Zwischenzielen und Ziel.
- Läuft auf dem Handy im Browser und lässt sich zum Home-Bildschirm hinzufügen.

Noch **nicht** enthalten: Benachrichtigungen vor der Abfahrt und automatische Checks zu festen Zeiten
(kommt als nächster Schritt).

## Quellen

| Quelle | Was | Gebiet |
|---|---|---|
| TomTom (Routing + Traffic API) | Live-Fahrzeit, Verzögerung, Stau, Unfälle, Sperrungen, Baustellen | überall, **API-Schlüssel nötig** |
| Geodienste Hamburg (WFS Baustellen) | Baustellen der Stadt und der Hamburger Energienetze | Hamburg |
| LBV.SH Baustelleninformationen (WFS) | Baustellen Schleswig-Holstein, Mecklenburg-Vorpommern, Niedersachsen, Autobahnen Nord, Hamburger Sperrungsmeldungen, Umleitungsstrecken SH | Norddeutschland |
| Autobahn GmbH (verkehr.autobahn.de) | Baustellen, Warnungen (Stau), Sperrungen | Autobahnen auf der Strecke |
| Deutscher Wetterdienst (GeoServer) | Amtliche Wetterwarnungen für die Gemeinden entlang der Strecke | Deutschland |

Alle Quellen außer TomTom sind offen und brauchen keinen Schlüssel. Lizenzhinweise stehen in der App unter
„Quellen & Lizenzen“ (z. B. LBV.SH: CC BY 4.0, Namensnennung nötig).

Eine Beispielstrecke (Bahnhof Bergedorf → Sternwarte Bergedorf) wird beim ersten Start angelegt. Du kannst sie löschen.

## Einrichten (Schritt für Schritt)

1. **Node.js** installieren (Version 20 oder neuer): https://nodejs.org
2. **TomTom-Schlüssel** holen: Auf https://developer.tomtom.com kostenlos registrieren, dann unter
   „API & SDK Keys“ einen Schlüssel anlegen. Der kostenlose Umfang reicht für den privaten Gebrauch.
3. Im Projektordner:
   ```bash
   npm install
   cp .env.example .env      # dann in .env den TOMTOM_API_KEY eintragen
   npm start
   ```
4. Im Browser http://localhost:3000 öffnen.

Ohne TomTom-Schlüssel läuft die App auch, aber ohne Live-Verkehr und ohne neue Strecken.
Die Beispielstrecke lässt sich trotzdem mit den übrigen Quellen prüfen.

**Wichtig:** Der API-Schlüssel steht nur in `.env` auf dem Server. Er kommt nie in den Browser und nie ins Repository.

## Im Internet betreiben (Hosting)

Damit du die App auf dem Handy nutzen kannst, muss sie auf einem Server laufen. Möglich ist jeder Anbieter,
der Node.js-Apps ausführt (z. B. ein kleiner eigener Server, Render, Fly.io, Railway). Dabei:

- `TOMTOM_API_KEY` und **`APP_PASSWORD`** als Umgebungsvariablen setzen (das Passwort schützt die App vor Fremden).
- Der Ordner `data/` (oder `DATA_DIR`) muss erhalten bleiben, sonst gehen Strecken und Verlauf verloren.
- Start-Befehl: `npm start`.

## Tests

```bash
npm test
```

Die Tests prüfen das Lesen der Quellen (mit gekürzten echten Antworten in `test/fixtures`), die Geometrie,
das Zusammenfassen doppelter Meldungen, die Widerspruchs-Erkennung und den Webserver (mit nachgebautem TomTom).

## Wie der Check entscheidet

- **Auf deiner Strecke:** Meldung liegt höchstens ca. 30 m von der Strecke entfernt (bei Linien: ein Stück
  von mindestens 20–80 m verläuft auf der Strecke). Manche Quellen (Hamburg, MV) liefern nur einen Punkt pro
  Baustelle. Nennt die Meldung eine Straße deiner Strecke, zählt sie bis 1,5 km Entfernung als
  „auf einer Straße deiner Strecke (genaue Lage unsicher)“.
- **Gleiche Meldung:** gleiche Art (z. B. Bau/Sperrung), höchstens ca. 250 m auseinander und gleiches Ende
  (oder gleiche Straße).
- **Ampel:** Hinweise wie „Ampel“, „Lichtsignalanlage“, „Blockabfertigung“, „einspurig“, „wechselseitig“.
- **Ampelfarben des Ergebnisses:**
  - **rot:** Sperrung auf der Strecke, Unwetter oder über 10 min Verzögerung
  - **gelb:** Baustelle, Ampel, Stau oder Wetterwarnung auf der Strecke, 3–10 min Verzögerung, oder TomTom schickt dich heute woanders lang
  - **grün:** nichts gefunden **und** alle Quellen haben geantwortet
  - **grau („unsicher“):** nichts gefunden, aber mindestens eine Quelle fehlte oder war veraltet
- **Zeitraum:** aktuelle Meldungen und geplante der nächsten 14 Tage.

## Aufbau

```
server/
  index.js        Webserver und Schnittstellen (/api/...)
  check.js        der Check: Quellen abfragen, auf Strecke beziehen, zusammenfassen, bewerten
  geo.js          Abstände, Strecken-Index, Vereinfachen
  time.js         Datumsformate der Quellen
  tomtom.js       TomTom: Adresssuche, Route, Verkehrsmeldungen
  store.js        Speichern in JSON-Dateien (data/)
  sources/        eine Datei je Quelle – neue Quellen hier ergänzen (siehe sources/index.js)
public/           Oberfläche (HTML, CSS, JavaScript, Leaflet-Karte)
test/             automatische Tests
```
