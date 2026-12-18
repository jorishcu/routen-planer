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
  Im Detailfenster führt ein Knopf zur Website der Quelle (direkt zur Meldung, wenn die Quelle eine eigene
  Seite dafür hat, sonst zu ihrer Übersicht), ein zweiter zeigt die Stelle in Google Maps.
- **Filter:** „Nur meine Strecke“ zeigt nur Meldungen auf deinen Straßen (auch Umleitungen über sie);
  „Mit Umgebung“ zeigt zusätzlich Stellen daneben und Straßen, die deine Strecke kreuzen. Die Wahl wird gemerkt.
- **Widersprüche** werden angezeigt, z. B. „TomTom: freie Fahrt – Stadt Hamburg: Baustellenampel“.
- **Ausgefallene oder veraltete Quellen** werden gemeldet. Die App zeigt nie einfach „alles frei“, wenn eine Quelle fehlt.
- **Verlauf der Checks** je Strecke (für die zweiwöchige Testphase).
- **Link zu Google Maps** mit Start, Zwischenzielen und Ziel.
- **Karte nach Wunsch:** Stil Automatisch, Hell, Dunkel, Bunt, Klassisch (OpenStreetMap) oder Satellit, dazu
  **Live-Verkehr** als Farbschicht (grün bis rot). Umschalten über den Knopf „Kartenstil“ auf der Karte oder in den
  Einstellungen; die Wahl wird gemerkt.
  - Mit dem freiwilligen **CARTO-Schlüssel** (privat kostenlos, https://carto.com/basemaps/apikey/) kommen Hell,
    Dunkel und Bunt von CARTO. Ohne ihn kommen Hell und Dunkel von TomTom; Bunt gibt es nur mit CARTO.
  - Satellit und Live-Verkehr laufen über den TomTom-Schlüssel (kostenlos bis 50.000 Kartenkacheln pro Tag).
  - Ganz ohne Schlüssel zeigt die App OpenStreetMap.
- **Meldungen als kompakte Liste mit Symbolen** (Sperrung, Ampel, Baustelle, Stau, Unfall, Wetter …). Zeile antippen:
  die Karte springt dorthin. ⓘ antippen: ein Fenster erklärt in einfachen Worten, was los ist, und zeigt, was jede
  Quelle meldet (mit Link zur Quelle). Besonderheiten stehen als kurzes Stichwort mit Warnschild in der Zeile
  („Quellen uneinig“, „Ende unklar“, „Nicht bestätigt“, „Lage ungenau“) und werden im Fenster erklärt.
- Hell- und Dunkelmodus folgen dem Gerät.
- Läuft auf dem Handy im Browser und lässt sich zum Home-Bildschirm hinzufügen.

Noch **nicht** enthalten: Benachrichtigungen vor der Abfahrt und automatische Checks zu festen Zeiten.
Möglicher nächster Schritt: ein zeitgesteuerter GitHub-Actions-Job, der die Strecke morgens prüft und eine
Nachricht schickt (der TomTom-Schlüssel läge dann als GitHub-Secret dort).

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

## Online nutzen (GitHub Pages)

Die App läuft komplett im Browser – es gibt keinen eigenen Server. GitHub Pages stellt sie kostenlos bereit:

**https://jorishcu.github.io/routen-planer/**

Einrichtung (einmalig): Im Repository unter **Settings → Pages** bei „Build and deployment“
**Deploy from a branch**, Branch **main**, Ordner **/docs** wählen und speichern. Nach 1–2 Minuten ist die Seite online.

Auf dem Handy: Seite öffnen und „Zum Home-Bildschirm hinzufügen“ – dann startet sie wie eine App.

### TomTom-Schlüssel eintragen

1. Auf https://my.tomtom.com anmelden (kostenlos registrieren, falls nötig). Unter **„API & SDK Keys“** auf
   **„My first API key“** tippen – damit ist der Schlüssel kopiert (er wird nur gekürzt angezeigt).
2. Empfohlen: beim Schlüssel über das Menü **„…“** die erlaubte Domain `jorishcu.github.io` eintragen, damit er nur auf deiner Seite funktioniert.
3. In der App auf **⚙ Einstellungen** gehen, Schlüssel einfügen, **Speichern**. Die App prüft ihn sofort.

Der Schlüssel wird **nur in deinem Browser** gespeichert – nicht im Code und nicht auf GitHub. Auf jedem Gerät
musst du ihn einmal eintragen.

Ohne Schlüssel läuft die App auch, aber ohne Live-Verkehr und ohne neue Strecken. Die Beispielstrecke lässt sich
trotzdem mit den übrigen Quellen prüfen.

### Wo die Daten liegen

Strecken und Checks werden im Browser des jeweiligen Geräts gespeichert. Unter **Einstellungen → Daten sichern**
kannst du sie als Datei herunterladen und auf einem anderen Gerät wieder einlesen.

## Lokal ausprobieren

```bash
npm install
npm start          # http://localhost:8080
```

Hinweis: Der Dienst aus Schleswig-Holstein (LBV.SH) antwortet nur Seiten mit `https://`-Adresse. Lokal unter
`http://localhost` erscheint er deshalb als „Ausgefallen“; online auf GitHub Pages funktioniert er.

## Tests

```bash
npm test
```

Die Tests prüfen das Lesen der Quellen (mit gekürzten echten Antworten in `test/fixtures`), die Geometrie,
das Zusammenfassen doppelter Meldungen, die Widerspruchs-Erkennung sowie Strecken, Einstellungen und Sicherung
(mit nachgebautem TomTom).

## Wie der Check entscheidet

- **Auf deiner Strecke:** Meldung liegt höchstens ca. 30 m von der Strecke entfernt (bei Linien: ein Stück
  von mindestens 20–80 m verläuft *in Fahrtrichtung* auf der Strecke – eine Linie quer darüber zählt nicht). Manche Quellen (Hamburg, MV) liefern nur einen Punkt pro
  Baustelle. Nennt die Meldung eine Straße deiner Strecke, zählt sie bis 1,5 km Entfernung als
  „auf einer Straße deiner Strecke (genaue Lage unsicher)“.
- **Andere Straße:** Nennt die Meldung eine andere Straßennummer als deine Strecke (z. B. „K79 · Brückenneubau“
  an einer Fahrt über die A1) oder eine Gemeindestraße („G“), und kreuzt sie die Strecke nur, steht sie unter
  „In der Nähe“ – meist ist das eine Brücke über deine Strecke. Lange gemeinsame Stücke (ab 300 m) bleiben
  „auf deiner Strecke“.
- **Zeitfenster:** Bei der Autobahn GmbH stehen Zeiten oft nur im Text („20.12.26 von 12:00 bis 14:00 Uhr“).
  Diese Fenster werden gelesen; außerhalb davon gilt die Meldung als „geplant“, nicht als aktuell.
- **Gleiche Meldung:** gleiche Art (z. B. Bau/Sperrung), höchstens ca. 250 m auseinander und gleiches Ende
  (oder gleiche Straße). Meldungen mit verschiedenen Straßennummern werden nie zusammengelegt.
- **Ampel:** Hinweise wie „Ampel“, „Lichtsignalanlage“, „Blockabfertigung“, „einspurig“, „wechselseitig“.
- **Ampelfarben des Ergebnisses:**
  - **rot:** Sperrung auf der Strecke, Unwetter oder über 10 min Verzögerung
  - **gelb:** Baustelle, Ampel, Stau oder Wetterwarnung auf der Strecke, 3–10 min Verzögerung, oder TomTom schickt dich heute woanders lang
  - **grün:** nichts gefunden **und** alle Quellen haben geantwortet
  - **grau („unsicher“):** nichts gefunden, aber mindestens eine Quelle fehlte oder war veraltet
- **Zeitraum:** aktuelle Meldungen und geplante der nächsten 14 Tage.

## Aufbau

```
docs/                 die Web-App (wird von GitHub Pages ausgeliefert)
  index.html, app.js, style.css    Oberfläche
  ui/map.js           Kartenstile, Ebenen-Knopf, Live-Verkehr, Symbole der Meldungen
  ui/icons.js         Symbole (SVG)
  ui/explain.js       Erklärungen in einfacher Sprache (Meldungen, Widersprüche, Quellen)
  core/
    service.js        Strecken verwalten, Routen berechnen, Checks starten
    check.js          der Check: Quellen abfragen, auf Strecke beziehen, zusammenfassen, bewerten
    store.js          Speichern im Browser (localStorage), Sicherung
    geo.js            Abstände, Strecken-Index, Vereinfachen
    time.js           Datumsformate der Quellen
    tomtom.js         TomTom: Adresssuche, Route, Verkehrsmeldungen
    sources/          eine Datei je Quelle – neue Quellen hier ergänzen (siehe sources/index.js)
  vendor/leaflet/     Kartenbibliothek Leaflet (BSD-2-Lizenz)
scripts/serve.mjs     kleiner Server zum lokalen Ausprobieren
test/                 automatische Tests
```
