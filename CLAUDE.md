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
   - `cards`: alle existierenden Karten (Name, Set, Seltenheit, Typ, Element, Bild usw.), aus einer externen Quelle importiert
   - `collection`: was ich besitze (eigene ID, Karten-ID, Anzahl, Foil ja/nein, Zustand, Notiz)
3. **Stabile, eindeutige IDs.**
   Karten behalten die IDs aus der Datenquelle. Sammlungseinträge bekommen eigene, eindeutige IDs (z. B. UUIDs), damit sie später sauber zu Supabase hochgeladen werden können.
4. **`user_id` von Anfang an.**
   Jeder Sammlungseintrag hat eine `user_id`, auch wenn es vorerst nur einen lokalen Nutzer gibt.
5. **Export/Import als JSON** gehört zu den ersten Funktionen. Das ist Backup und Umzugsweg zugleich.
6. Keine hartcodierten Werte, wo sie sich ändern können (Sets, Seltenheiten usw. kommen aus den Daten).
7. Saubere Trennung: reine Hilfsfunktionen (Filtern, Zählen, Sortieren) getrennt von Darstellung und Speicherung.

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
- Set-Fortschritt („Was fehlt mir noch?“)
- Wunschliste
- Tauschliste (Vorbereitung für Phase 2)
- Decks
- Karten per Handykamera scannen (OCR des Kartennamens, Fuzzy-Abgleich mit der Kartendatenbank, Bestätigung durch mich)

**Phase 2:**
- Supabase: Login, Sammlung online
- Upload der lokalen Sammlung
- Sammlungen mit Freunden vergleichen, Tauschkarten anbieten

## Offene Fragen
- Woher kommen die Kartendaten? (offizielle API, Community-Datenbank, CSV?) Bitte zuerst recherchieren und Optionen mit Vor- und Nachteilen vorstellen, auch zu Nutzungsbedingungen und Kartenbildern.

## Arbeitsweise
- Nach jedem funktionierenden Schritt einen Git-Commit mit verständlicher Nachricht vorschlagen.
- Bei Fehlern zuerst die Ursache erklären, dann beheben.
- Code kommentieren, wo er nicht selbsterklärend ist (auf Deutsch).
