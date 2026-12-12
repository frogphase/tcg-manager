# Sorcery Collection Manager

## Projektziel
Eine Web-App (PWA) zur Verwaltung meiner Kartensammlung des TCG **Sorcery: Contested Realm**.
Hauptsächlich genutzt auf dem Android-Smartphone, auch offline.

**Phase 1 (jetzt):** rein offline, nur für mich. Daten liegen lokal auf dem Handy.
**Phase 2 (später):** online mit Login und Social-Funktionen (Sammlungen mit Freunden vergleichen, Tauschkarten anbieten) über Supabase.

Alles, was wir jetzt bauen, soll den späteren Umstieg auf Phase 2 einfach machen.

## Über mich
- Ich bin Einsteiger mit Grundkenntnissen in HTML, CSS und JavaScript.
- Ich habe bereits mit Node.js, Express und SQLite ein Tippspiel gebaut.
- **Erkläre mir jeden Schritt, bevor du ihn umsetzt:** erst was und warum, dann der Code.
- Schlage zuerst einen Plan vor und warte auf mein OK, bevor du größere Änderungen machst.
- Arbeite in kleinen Schritten: eine Funktion pro Schritt, danach testen.
- Erkläre Fachbegriffe kurz, wenn sie zum ersten Mal vorkommen.

## Tech-Stack
- HTML, CSS, Vanilla JavaScript (kein Framework, kein Build-Tool, sofern nicht nötig)
- PWA: `manifest.json` + Service Worker für Offline-Nutzung und App-Icon
- Lokale Datenspeicherung: IndexedDB (gern mit einer kleinen Hilfsbibliothek wie `idb`, wenn du das begründest)
- Hosting: GitHub Pages
- Versionierung: Git + GitHub
- Später (Phase 2): Supabase für Login und Online-Datenbank

## Architektur-Regeln (wichtig!)
1. **Datenzugriff nur über `storage.js`.**
   Der Rest der App ruft ausschließlich Funktionen wie `getCollection()`, `addCard()`, `updateCard()`, `removeCard()` auf und weiß nicht, wo die Daten liegen.
   In Phase 2 wird nur diese Datei auf Supabase umgestellt.
2. **Kartendaten und Sammlung trennen.**
   - `cards`: alle existierenden Karten mit ihren Spielwerten (Name, Typ, Seltenheit, Element, Kosten, Regeltext usw.), aus der API importiert
   - `printings`: jeder einzelne Druck einer Karte (Set, Finish Standard/Foil/Rainbow, Künstler usw.), aus der API importiert
   - `collection`: was ich besitze (eigene ID, `user_id`, `printing_id`, Anzahl, Zustand, Notiz).
     Foil ist kein eigenes Feld: Standard und Foil sind in der API getrennte Drucke, das Finish ergibt sich aus dem Druck.
3. **Stabile, eindeutige IDs.**
   Karten und Drucke behalten die IDs aus der Datenquelle. Sammlungseinträge bekommen eigene, eindeutige IDs (z. B. UUIDs), damit sie später sauber zu Supabase hochgeladen werden können.
4. **`user_id` von Anfang an.**
   Jeder Sammlungseintrag hat eine `user_id`, auch wenn es vorerst nur einen lokalen Nutzer gibt.
5. **Export/Import als JSON** gehört zu den ersten Funktionen. Das ist Backup und Umzugsweg zugleich.
6. Keine hartcodierten Werte, wo sie sich ändern können (Sets, Seltenheiten usw. kommen aus den Daten).
7. Saubere Trennung: reine Hilfsfunktionen (Filtern, Zählen, Sortieren) getrennt von Darstellung und Speicherung.

## Sicherheit
- **Fremde Daten nie als HTML einsetzen (Schutz vor XSS).** Alles aus der API, aus importierten Backup-Dateien und aus Nutzereingaben kommt per `textContent` bzw. `createElement` in die Seite, nie per `innerHTML`, `insertAdjacentHTML` o. Ä.
- Abhängigkeiten klein halten. Fremden Code nur nach Durchsicht ins Projekt übernehmen, als lokale Kopie in `js/vendor/` mit Lizenzdatei.
- Keine Geheimnisse (Passwörter, private Schlüssel) ins Repository. Es ist öffentlich.
- Lokaler Testserver nur für den eigenen PC: `npx serve -l tcp://127.0.0.1:3000`. Handy-Test per USB-Port-Weiterleitung (`chrome://inspect`).

## Design
- Mobile-first, gut bedienbar mit einer Hand
- Große Touch-Flächen (z. B. +/- Buttons für die Anzahl)
- Schnelle Suche ist wichtiger als hübsche Animationen
- Eigene Lade- und Fehlerzustände, keine stillen Fehler

## Funktionen – Reihenfolge
**MVP:**
1. Kartendaten importieren
2. Karten durchsuchen und filtern (Name, Set, Seltenheit, Element)
3. Karten zur Sammlung hinzufügen und entfernen, Anzahl ändern
4. Ansicht „Meine Sammlung“
5. Export/Import als JSON
6. PWA: offline nutzbar, installierbar

**Danach:**
- Kartenbilder (über Kairos Archive, siehe „Kartendaten“)
- Set-Fortschritt („Was fehlt mir noch?“)
- Wunschliste
- Tauschliste (Vorbereitung für Phase 2)
- Decks
- Karten per Handykamera scannen (OCR des Kartennamens, Fuzzy-Abgleich mit der Kartendatenbank, Bestätigung durch mich)

**Phase 2:**
- Supabase: Login, Sammlung online
- Upload der lokalen Sammlung
- Sammlungen mit Freunden vergleichen, Tauschkarten anbieten

## Kartendaten (entschieden)
- Quelle: offizielle Sorcery-API `https://api.sorcerytcg.com/api/cards` (ein Abruf liefert alle Karten, CORS erlaubt, max. 30 Abrufe/Minute).
- Die API nicht live bei jeder Suche abfragen: Daten importieren, lokal speichern, gelegentlich per Button aktualisieren.
- Die API-Felder können sich ändern: Nur `cardImport.js` kennt das API-Format und wandelt es in unser eigenes Format um.
- **Kartenbilder (entschieden 2026-12-12): über Kairos Archive.** Die offizielle API liefert keine Bilder, und ihr privates CDN (cloudfront.net) darf **nicht** eingebunden werden.
  - Quelle: Kairos Archive (https://kairosarchive.net, Fan-Projekt). Es hostet die Bilder selbst und erlaubt das Einbinden mit Nennung von Erik's Curiosa. CORS erlaubt, Bild-Adressen sind dauerhaft, Verfügbarkeit „best effort“.
  - Bildadresse: `https://api.kairosarchive.net/images/<printing_id>.<image_hash>.<small|normal|large>.webp` (small 146 px ≈ 10 KB, normal 488 px ≈ 70 KB, large 672 px ≈ 100 KB).
  - Zuordnung: Die Datei `https://api.kairosarchive.net/v3/registry.json` (≈ 7 MB) enthält pro Druck denselben `slug` wie die offizielle API, dazu `printing_id` und `image_hash`. Nur `cardImport.js` kennt dieses Format und speichert pro Druck nur das Bild-Kürzel.
  - Nur **eine** Funktion baut Bildadressen. So lässt sich die Quelle später austauschen.
  - Bilder kommen **nicht** in `APP_FILES`; der Service Worker speichert sie bei Bedarf zwischen.
  - In der App sichtbar vermerken: „Kartenbilder © Erik's Curiosa Limited, bereitgestellt über Kairos Archive“.
  - Ausweichlösung, falls Kairos verschwindet: Der Verlag stellt die Bilder in einem offiziellen öffentlichen Ordner bereit („Host images yourself“ auf der API-Startseite), ein PNG pro Druck (≈ 500 KB), Dateiname = `slug` des Drucks. Dann selbst verkleinern (WebP) und über GitHub Pages hosten (≈ 3200 Bilder, Standard und Foil sind verschiedene Bilder).
    https://drive.google.com/drive/folders/17IrJkRGmIU9fDSTU2JQEU9JlFzb5liLJ
- Nutzungsbedingungen (sorcerytcg.com/community-use): App bleibt kostenlos, ohne Bezahlschranke, kein Sorcery-Logo, und sie wird sichtbar als inoffiziell gekennzeichnet, z. B. „Inoffizielles Fan-Projekt. Sorcery: Contested Realm ist eine Marke von Erik's Curiosa Limited.“

## Ordnerstruktur
```
index.html, manifest.json, sw.js   (sw.js muss im Hauptordner liegen)
css/style.css
js/app.js            Start und Wechsel zwischen den Ansichten
js/storage.js        einziger Datenzugriff (IndexedDB)
js/cardImport.js     API abrufen und ins eigene Format umwandeln
js/backup.js         Export/Import der Sammlung als JSON
js/logic/            reine Hilfsfunktionen (filter.js, sort.js, stats.js)
js/views/            Darstellung (searchView.js, collectionView.js, settingsView.js)
icons/               App-Icons (192 und 512 px)
```
JavaScript als ES-Module (`import`/`export`), ohne Build-Tool.

## Offene Fragen
- Nutzen wir die Bibliothek `idb` für IndexedDB? Entscheiden wir beim Schritt `storage.js`.
- Liefern wir zusätzlich eine Kopie der Kartendaten (`data/cards.json`) mit, damit auch der allererste Start offline klappt?

## Arbeitsweise
- **Neue Dateien der App (JS, CSS, Icons) in `sw.js` in die Liste `APP_FILES` eintragen**, sonst fehlen sie offline. Umgekehrt: Gelöschte Dateien dort entfernen, sonst schlägt die Installation des Service Workers fehl.
- Nach jedem funktionierenden Schritt einen Git-Commit mit verständlicher Nachricht vorschlagen.
- Bei Fehlern zuerst die Ursache erklären, dann beheben.
- Code kommentieren, wo er nicht selbsterklärend ist (auf Deutsch).
