# Sorcery Collection Manager

## Projektziel
Eine Web-App (PWA) zur Verwaltung meiner Kartensammlung des TCG **Sorcery: Contested Realm**.
Hauptsächlich genutzt auf dem Android-Smartphone, auch offline.

**Phase 1 (fertig):** rein offline, nur für mich. Daten liegen lokal auf dem Handy.
**Phase 2 (begonnen):** online mit Login und Social-Funktionen über Supabase. Login, Online-Abgleich der Sammlung, Decks und des Tagebuchs sowie Sammlungen und Decks von Freunden ansehen gibt es schon. Tauschkarten anbieten fehlt noch.

Die App muss weiterhin ohne Anmeldung und ohne Internet voll nutzbar bleiben.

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
- Lokale Datenspeicherung: IndexedDB über die Bibliothek `idb` (lokale Kopie in `js/vendor/`)
- Online (Phase 2): Supabase für Login und Online-Datenbank, über `supabase-js` (lokale Kopie in `js/vendor/`, wird in `index.html` als klassisches Skript geladen, nicht als Modul)
- Hosting: GitHub Pages
- Versionierung: Git + GitHub

## Architektur-Regeln (wichtig!)
1. **Datenzugriff nur über `storage.js`.**
   Der Rest der App ruft ausschließlich Funktionen aus `storage.js` auf (z. B. `getCollection()`, `changeQuantity()`, `getDecks()`, `updateDeck()`) und weiß nicht, wo die Daten liegen.
   Lokal speichert `storage.js` in IndexedDB. Für den Online-Teil benutzt nur `storage.js` die Datei `remoteStore.js` (alle Anfragen an Supabase).
   Anmelden und Abmelden laufen über `auth.js`. Nur `storage.js`, `remoteStore.js` und `auth.js` greifen auf `supabaseClient.js` zu.
   Der Abgleich: Lokale Änderungen werden sofort in IndexedDB gespeichert, als „noch hochzuladen“ markiert und später mit dem Server abgeglichen (auch nach Offline-Phasen). Die reine Abgleich-Logik steht in `js/logic/sync.js`.
2. **Kartendaten und Sammlung trennen.**
   - `cards`: alle existierenden Karten mit ihren Spielwerten (Name, Typ, Seltenheit, Element, Kosten, Regeltext usw.), aus der API importiert
   - `printings`: jeder einzelne Druck einer Karte (Set, Finish Standard/Foil/Rainbow, Künstler usw.), aus der API importiert
   - `collection`: was ich besitze (eigene ID, `user_id`, `printing_id`, Anzahl, `source_id`, Zustand, Notiz).
     Ein Eintrag pro Druck **und Herkunft**: 2× aus dem Display + 1× aus einem Tausch = zwei Einträge.
     `source_id` = null bedeutet „Herkunft unbekannt“.
     Foil ist kein eigenes Feld: Standard und Foil sind in der API getrennte Drucke, das Finish ergibt sich aus dem Druck.
     Zustand (`condition`) und Notiz (`note`) gibt es in den Daten, aber noch nicht in der Oberfläche.
   - `sources`: Quellen, also woher Karten stammen (eigene ID, `user_id`, Art als freier Text, optional Set, Name, optional Datum, Notiz), z. B. „Booster-Display · Arthurian Legends · Display vom 2.12.“.
     **Jede Quelle gehört zu genau einem Tagebuch-Eintrag** (`diary_entries.source_id`): Name, Datum und Notiz pflegt man im Tagebuch, `storage.js` übernimmt sie automatisch in die Quelle (`sourceMirror` in `logic/diary.js`); nur Art und Set gehören der Quelle selbst. Eine neue Quelle (z. B. über „+ Neue Quelle“ beim Erfassen) legt einen schlichten Eintrag an; im Tagebuch macht der Baustein „Karten aus diesem Eintrag“ jeden Eintrag (Kauf, Event, Tausch …) zur Herkunft. Quellen ohne Eintrag (ältere Daten, alte Backups) bekommen beim Abgleich bzw. Start einmalig einen, mit der ID der Quelle als Eintrags-ID (so entstehen auf zwei Geräten keine Doppelten). Eintrag löschen löscht die Quelle mit (Karten → „Herkunft unbekannt“); Quelle löschen lässt den Eintrag stehen. Fällt eine Quelle weg, werden ihre Karten zu einem schon vorhandenen Eintrag „unbekannt“ desselben Drucks dazugezählt (`planMoveToUnknown`), sonst entstünden Doppelte, die der Abgleich auf die größere Anzahl zusammenlegt.
     Minus ohne bestimmte Quelle nimmt zuerst ein Exemplar ohne Herkunft, sonst das zuletzt hinzugefügte. Das „+“ in der Suche bucht auf „unbekannt“, nur „Erfassen“ benutzt die dort gewählte Herkunft.
   - `card_tags`: eigene Schlagworte (eigene ID, `user_id`, `card_id`, `tags` als Liste), ein Datensatz pro Nutzer und **Karte** (nicht Druck). Kleinbuchstaben, ohne Komma, max. 30 Zeichen, max. 20 pro Karte. Das Schlagwort „★“ bedeutet Favorit.
   - `decks`: eigene Decks (eigene ID, `user_id`, Name, Notiz, Kartenliste). Ein Deck verweist auf **Karten** (`card_id`), nicht auf Drucke: `[{ card_id, section, quantity }]` mit `section` = `avatar`, `spellbook`, `atlas` oder `collection`.
   - `deck_tables` (lokal Store `tables`): Tische für den Deckbau (eigene ID, `user_id`, Name, `deck_id` = Ausgangsdeck oder null, `cards` = `[{ card_id, section, quantity, x, y }]`, `labels` = Beschriftungen der letzten Sortierung). Anders als im Deck darf dieselbe Karte mehrfach liegen. Tische sind privat: Freunde können sie nicht lesen.
   - `diary_entries` (lokal Store `diary`): Tagebuch. Pflicht sind nur Datum (`entry_date`) und Titel, alles andere ist optional: Typ (`kind`: `play`, `event`, `purchase`, `trade`, `other`; feste Liste in `logic/diary.js`, Farben in `style.css`, die Datenbank prüft nur die Länge), Preis (`price` in Euro, numeric(10,2), nur beim Typ Kauf; Eingabe „119,90“), Ort/Event (`place`), Deck (`deck_id` plus `deck_snapshot` = eingefrorener Stand `{ name, taken_at, cards }`), Matches (`[{ result: win|loss|draw, opponent }]`), Platzierung, Herkunft (`source_id`, Verweis auf `sources`, siehe oben) und Notiz.
     Das Deck bleibt immer aktuell; der Stand im Eintrag wird nur beim Wählen eines Decks oder per „Durch aktuellen Deck-Stand ersetzen“ neu eingefroren und bleibt auch nach dem Löschen des Decks erhalten. `deck_id` hat deshalb in der Datenbank keine Verweis-Regel.
3. **Stabile, eindeutige IDs.**
   Karten und Drucke behalten die IDs aus der Datenquelle. Sammlungseinträge bekommen eigene, eindeutige IDs (z. B. UUIDs), damit sie später sauber zu Supabase hochgeladen werden können.
4. **`user_id` von Anfang an.**
   Jeder Sammlungseintrag hat eine `user_id`, auch wenn es vorerst nur einen lokalen Nutzer gibt.
5. **Export/Import als JSON**: Backup und Umzugsweg zugleich. Das Backup enthält Sammlung, Decks, Quellen, Schlagworte, Tagebuch und Tische (Format-Version 6), ein Import ersetzt alles gemeinsam. Ältere Versionen lassen sich weiter laden.
6. Keine hartcodierten Werte, wo sie sich ändern können (Sets, Seltenheiten usw. kommen aus den Daten).
7. Saubere Trennung: reine Hilfsfunktionen (Filtern, Zählen, Sortieren) getrennt von Darstellung und Speicherung.

## Sicherheit
- **Fremde Daten nie als HTML einsetzen (Schutz vor XSS).** Alles aus der API, aus importierten Backup-Dateien und aus Nutzereingaben kommt per `textContent` bzw. `createElement` in die Seite, nie per `innerHTML`, `insertAdjacentHTML` o. Ä.
- Abhängigkeiten klein halten. Fremden Code nur nach Durchsicht ins Projekt übernehmen, als lokale Kopie in `js/vendor/` mit Lizenzdatei.
- Keine Geheimnisse (Passwörter, private Schlüssel) ins Repository. Es ist öffentlich.
  In `js/config.js` stehen nur die Supabase-URL und der öffentliche Publishable key. Der Secret key (`service_role`) und das Datenbank-Passwort gehören nie ins Repository.
- Der Schutz der Online-Daten liegt in den Zugriffsregeln der Datenbank (Row Level Security, RLS), nicht in der App. Jede neue Tabelle braucht RLS-Regeln.
- Lokaler Testserver nur für den eigenen PC: `npx serve -l tcp://127.0.0.1:3000`. Handy-Test per USB-Port-Weiterleitung (`chrome://inspect`).

## Design
- Mobile-first, gut bedienbar mit einer Hand
- Große Touch-Flächen (z. B. +/- Buttons für die Anzahl)
- Schnelle Suche ist wichtiger als hübsche Animationen
- Eigene Lade- und Fehlerzustände, keine stillen Fehler
- Schutz vor Fehltipps: In aufgeklappten Karten (Suche, Sammlung, Sets) sind −/+ gesperrt, bis man „Anzahl ändern“ antippt (gilt für diese Karte, bis sie zugeklappt wird). Nach jedem −/+ erscheint unten kurz ein Hinweis mit „Rückgängig“, das auch die Herkunft wiederherstellt (`cardList.js`, `changeQuantityWithUndo`/`undoQuantityChange` in `storage.js`). „Erfassen“ bleibt ohne Sperre.

## Funktionen – Reihenfolge
**MVP (fertig):**
1. Kartendaten importieren
2. Karten durchsuchen und filtern (Name, Set, Seltenheit, Element)
3. Karten zur Sammlung hinzufügen und entfernen, Anzahl ändern
4. Ansicht „Meine Sammlung“
5. Export/Import als JSON
6. PWA: offline nutzbar, installierbar

**Danach:**
- [x] Decks (Regelprüfung, Editor mit Reiter „Fehlt mir“, Deckliste kopieren für Sorcery Online)
- [x] Deck aus Text einfügen (Deck-Übersicht): liest Decklisten von Curiosa (Überschriften nach Kartenart, „1Druid“) und Sorcery Online, Vorschau mit unbekannten Namen, legt ein neues Deck an (`logic/deckImport.js`)
- [x] Kartenbilder (über Kairos Archive, siehe „Kartendaten“): Vorschaubilder, Großansicht, Bild-Cache im Service Worker; Vorschaubild auch in der zugeklappten Liste (Suche, Sammlung), abschaltbar in Optionen → Anzeige (pro Gerät, `meta`-Eintrag `listThumbs`)
- [x] Set-Fortschritt („Was fehlt mir noch?“): Reiter „Sets“ in der Sammlung, Sammelordner und Liste
- [x] Schnellerfassung: Reiter „Erfassen“ in der Suche, um einen Kartenstapel schnell einzutragen
- [x] Herkunft der Karten: Reiter „Quellen“ in der Sammlung, Filter „Herkunft“, Aufschlüsselung pro Druck, Sammelzuordnung, aktive Herkunft beim Erfassen
- [x] Volltextsuche: Ein Suchfeld für Name, Kartentext (Regeltext, Keywords, Untertypen) und Schlagworte; mehrere Wörter (Leerzeichen oder Komma) müssen alle vorkommen. Namenstreffer stehen oben, darunter nach einer Trennzeile die Treffer aus Text und Schlagworten (`searchEntries` in `logic/filter.js`). „Erfassen“ sucht nur im Namen
- [x] Einklappbare Filter: Knopf „Filter (n)“ neben dem Suchfeld; Suche, Sammlung und Deck → Hinzufügen benutzen alle denselben Filter-Baustein (`cardFilters.js`). Element, Typ, Seltenheit und Set sind Tipp-Knöpfe mit Mehrfachauswahl („eins davon reicht“); die Herkunft in der Sammlung bleibt Einfachauswahl
- [x] Eigene Schlagworte (Tags) pro Karte, z. B. „removal“: Tabelle `card_tags` (ein Datensatz pro Nutzer und Karte mit Liste), Bearbeiten in der aufgeklappten Karte, Suche über das gemeinsame Suchfeld
- [x] Favoriten: Stern-Knopf in der aufgeklappten Karte (auch für fehlende Karten), ★ vor dem Namen in der Liste, Filter-Knopf „★ Nur Favoriten“ (`cardFilters.js`). Gespeichert als besonderes Schlagwort „★“ in `card_tags` (`FAVORITE_TAG` in `logic/tags.js`), daher ohne eigene Tabelle, mit Abgleich und Backup; wird nicht als `#`-Schlagwort angezeigt und zählt zu den 20 pro Karte
- [x] Link „Auf Curiosa ansehen (FAQ)“ in der aufgeklappten Karte (offizielle Kartenseite, nur verlinkt, keine Texte übernommen)
- [x] Deck-Statistik: Reiter „Statistik“ im Deck (auch aufklappbar bei Decks von Freunden): Kostenkurve des Spellbooks mit Durchschnitt, pro Element benötigte Schwellen der Spells und gelieferte Symbole der Sites (Warnung, wenn keine Site ein gebrauchtes Element liefert), Verteilung der Kartentypen (`logic/deckStats.js`, Darstellung in `deckParts.js`)
- [x] Tagebuch (Reiter „Tagebuch“ unten, wie ein Film-Tagebuch): Schnell-Eintrag mit Datum, Titel und optionalem Typ (farbiges Etikett in der Liste). Antippen öffnet eine Leseansicht (`#tagebuch/<id>`), „Bearbeiten“ das Formular (`#tagebuch/<id>/bearbeiten`) mit aufklappbaren optionale Bausteine (Ort/Event, Deck mit eingefrorenem Stand und „seitdem geändert“, Matches S/N/U, Platzierung, „Karten aus diesem Eintrag“ = Herkunft mit Art und Set, Notiz). Die Übersicht zeigt die Karten aus diesem Eintrag; „Karten erfassen“ öffnet die Schnellerfassung mit dieser Herkunft. Freunde sehen das Tagebuch nur lesend (`logic/diary.js`, `views/diaryView.js`, `views/diaryParts.js`)
- [x] Kartenpreise (Cardmarket, Euro): Knopf „Preise laden“ in den Optionen holt über die Edge Function `cardmarket-prices` (`supabase/functions/`) den täglichen Sorcery-Preisführer von Cardmarket (Spiel-Nummer 25; Cardmarket erlaubt Browsern keinen direkten Abruf, kein CORS). `logic/prices.js` ordnet über Set (automatisch aus den Namen erkannt) + Kartenname zu, Foil bekommt den Foil-Preis, Rainbow keinen. Gespeichert pro Gerät als `meta`-Eintrag `prices` (nicht im Backup, nicht im Abgleich). Angezeigt: Trend pro Druck in der aufgeklappten Karte, Wert der Sammlung, Deckwert und Kosten der fehlenden Karten (je Karte der günstigste Standard-Druck). Zwischenspeicher für die Oberfläche: `views/cardPrices.js`
- [x] Sortieren: Auswahl „Sortieren“ oben im Filter-Bereich (Suche, Sammlung, Deck → Hinzufügen): Name, Preis (teuerste/günstigste), Kosten, Seltenheit, Element, Set (neueste; Promo-Drucke zählen nur ohne Booster-/Starterdeck-Druck), in der Sammlung auch Anzahl. Sortiert innerhalb von Namens- und Texttreffern, Karten ohne Wert ans Ende; nicht gespeichert, zählt nicht als Filter, „⇅“ auf dem Filter-Knopf (`sortEntries` in `logic/sort.js`). In der Liste steht „ab x €“ (günstigster Standard-Druck)
- [x] Tisch (Arbeitsansicht für den Deckbau, Vorbild Canvas von „Play Sorcery Online“). Ziel: Tisch leer oder mit einem vorhandenen Deck beginnen, Karten frei verschieben (keine benannten Haufen), automatisch sortieren, am Ende alle Karten zu einem Deck machen (neues Deck oder das Ausgangsdeck aktualisieren, nie von selbst überschreiben).
  - [x] Schritt 1: Deck auf dem Tisch ansehen (`#tisch/deck/<id>`): Minions nach Kosten, andere Spells, Sites; Zähler, kleine Kostenkurve, Zoom. Die Anordnung passt sich der Bildschirmform an (`logic/table.js`, `views/tableView.js`)
  - [x] Schritt 2: Karten verschieben (Raster, Stapel machen Platz bzw. rücken zusammen), „Sortieren“, Rückgängig; Tische speichern und abgleichen (Liste „Tische“ unter den Decks, `#tisch/<id>`). „Auf den Tisch legen“ im Deck öffnet den zuletzt benutzten Tisch dieses Decks; gespeichert wird erst beim ersten Verschieben. Hat das Deck inzwischen andere Karten, bietet der Tisch „Übernehmen“ an
  - [x] Schritt 3: „Leeren Tisch beginnen“ (`#tisch/neu`, gespeichert mit der ersten Karte); „+ Karten“ öffnet die Kartenauswahl (`views/tablePicker.js`): dieselbe Suche und Filter wie überall, dazu „Nur eigene Karten“; Antippen legt hin, gedrückt halten zeigt groß. Karte auf dem Tisch antippen: −/+ und „Vom Tisch nehmen“, oder zum unteren Streifen ziehen. Der Hinweis auf ein geändertes Deck erscheint nur, wenn das Deck nach dem Tisch geändert wurde
  - [x] Schritt 4: „Zum Deck machen“ (`views/tableDeckPanel.js`): neues Deck aus allen Karten (der Tisch gehört danach zu diesem Deck, `deck_id`) oder das verbundene Deck aktualisieren, mit Vorschau „Kommt dazu / Fällt weg“ und „Rückgängig“. Ein Deck wird nie von selbst überschrieben
- [ ] Tagebuch später: Versionsverlauf pro Deck (alle Stände aus dem Tagebuch), Siegquote pro Deck, Fotos
- [ ] Wunschliste
- [ ] Tauschliste (Vorbereitung für Phase 2)
- [ ] Zustand und Notiz eines Sammlungseintrags bearbeiten
- [ ] Karten per Handykamera scannen (OCR des Kartennamens, Fuzzy-Abgleich mit der Kartendatenbank, Bestätigung durch mich)

**Phase 2:**
- [x] Supabase: Login, Sammlung und Decks online
- [x] Upload der lokalen Sammlung
- [x] Sammlungen und Decks von Freunden ansehen und mit der eigenen Sammlung vergleichen
- [ ] Tauschkarten anbieten
- [ ] Echte Freundesliste (bisher sieht jeder angemeldete Nutzer alle anderen)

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

## Online-Teil (Supabase)
- Konten lege ich selbst im Supabase-Dashboard an. Es gibt keine Registrierung in der App und keine Mails.
- Alle angemeldeten Nutzer dürfen Profile, Sammlungen, Decks, Quellen, Schlagworte und Tagebücher aller anderen lesen („Freunde“; Tische nicht), ändern darf jeder nur seine eigenen Daten.
- Die Tabellen und Zugriffsregeln stehen als SQL in `supabase/` und werden einmalig im SQL Editor von Supabase ausgeführt, in der Reihenfolge der Dateinamen (`schema.sql`, dann `002_decks.sql`, dann `003_sources.sql`, dann `004_card_tags.sql`, dann `005_diary.sql`, dann `006_diary_kind.sql`, dann `007_diary_price.sql`, dann `008_deck_tables.sql`). Neue Änderungen kommen als weitere nummerierte Datei dazu (`009_….sql`). Diese Dateien gehören nicht zur App und stehen nicht in `sw.js`.
- Edge Functions liegen in `supabase/functions/<name>/index.ts` und werden im Dashboard (Edge Functions → Via Editor) per Kopieren angelegt, mit „Verify JWT“ aus (der Publishable key ist kein JWT). Bisher: `cardmarket-prices` (Adresse im Dashboard: `smooth-worker`, steht in `remoteStore.js`).
- Die Grenzen (z. B. maximale Länge von Namen und Notizen, Anzahl der Einträge) stehen sowohl in der Datenbank als auch in der App. Wer sie ändert, ändert beide Stellen.

## Ordnerstruktur
```
index.html, manifest.json, sw.js   (sw.js muss im Hauptordner liegen)
css/style.css
js/app.js            Start, Wechsel zwischen den Ansichten (über den Hash der Adresse), Abgleich anstoßen
js/pwa.js            Service Worker registrieren
js/storage.js        einziger Datenzugriff (IndexedDB lokal, über remoteStore.js online)
js/remoteStore.js    alle Anfragen an Supabase (nur von storage.js benutzt)
js/auth.js           Anmelden, Abmelden, Passwort ändern
js/supabaseClient.js Verbindung zu Supabase
js/config.js         Supabase-URL und öffentlicher Publishable key
js/cardImport.js     API abrufen und ins eigene Format umwandeln (inkl. Bild-Zuordnung von Kairos Archive)
js/cardImages.js     einzige Stelle, die Bildadressen baut, und Bildnachweis
js/cardLinks.js      einzige Stelle, die Links zur offiziellen Kartenseite (curiosa.io, mit FAQ) baut
js/backup.js         Export/Import von Sammlung und Decks als JSON
js/logic/            reine Hilfsfunktionen (filter.js, sort.js, stats.js, sync.js, decks.js, compare.js,
                     sets.js, quickAdd.js, sources.js, tags.js, deckImport.js, deckStats.js, table.js, diary.js, prices.js)
js/views/            Darstellung (searchView.js, quickAddView.js, collectionView.js, setProgressView.js, sourcesView.js,
                     deckView.js, deckEditor.js, tableView.js, tablePicker.js, tableDeckPanel.js, diaryView.js, friendsView.js, friendDeckView.js, settingsView.js,
                     accountView.js) und gemeinsame Bausteine (cardList.js, cardFilters.js, cardTags.js, cardPrices.js, deckParts.js,
                     diaryParts.js, imageViewer.js, ui.js)
js/vendor/           Fremdbibliotheken als lokale Kopie mit Lizenz (idb, supabase-js)
supabase/            SQL für Tabellen und Zugriffsregeln, Edge Functions (nicht Teil der App)
icons/               App-Icons (192 und 512 px, maskable)
```
JavaScript als ES-Module (`import`/`export`), ohne Build-Tool.

## Offene Fragen
- Liefern wir zusätzlich eine Kopie der Kartendaten (`data/cards.json`) mit, damit auch der allererste Start offline klappt? (Bisher nicht.)
- Brauchen wir automatische Tests, z. B. für die reinen Hilfsfunktionen in `js/logic/`? (Bisher keine.)

## Arbeitsweise
- **Neue Dateien der App (JS, CSS, Icons) in `sw.js` in die Liste `APP_FILES` eintragen**, sonst fehlen sie offline. Umgekehrt: Gelöschte Dateien dort entfernen, sonst schlägt die Installation des Service Workers fehl.
- Nach jedem funktionierenden Schritt einen Git-Commit mit verständlicher Nachricht vorschlagen.
- Bei Fehlern zuerst die Ursache erklären, dann beheben.
- Code kommentieren, wo er nicht selbsterklärend ist (auf Deutsch).
