# Sorcery Collection Manager

Eine kleine Web-App (PWA) zum Verwalten der eigenen Kartensammlung für das Sammelkartenspiel **Sorcery: Contested Realm**. Gebaut fürs Smartphone, funktioniert auch offline.

> **Inoffizielles Fan-Projekt.** Kostenlos und nicht mit Erik's Curiosa verbunden.
> Sorcery: Contested Realm ist eine Marke von Erik's Curiosa Limited.
> Kartendaten stammen aus der öffentlichen [Sorcery-API](https://api.sorcerytcg.com/).
> Kartenbilder © Erik's Curiosa Limited, bereitgestellt über [Kairos Archive](https://kairosarchive.net).

## Funktionen

- Kartendaten von der offiziellen API laden
- Karten suchen und filtern (Name, Set, Typ, Seltenheit, Element, Kartentext wie „submerge“), in der Suche und in der eigenen Sammlung
- Eigene Schlagworte pro Karte, z. B. „removal“, und Suche danach
- Favoriten: Karten mit einem Stern markieren (auch fehlende) und danach filtern
- Eigene Sammlung pflegen: Anzahl pro Druck (Set, Finish, Variante) mit +/−
- Schnellerfassung: Set, Finish und Herkunft einmal wählen, dann nur noch Namen tippen (z. B. „3 pathf“ für 3 Stück)
- Herkunft der Karten: Quellen wie „Booster-Display vom 2.12.“ oder „Tausch mit Max“ anlegen, Karten zuordnen und die Sammlung danach filtern
- Ansicht „Meine Sammlung“ mit Set-Fortschritt („Was fehlt mir noch?“) als Liste oder Sammelordner
- Kartenbilder als Vorschau und Großansicht
- Decks: anlegen und bearbeiten, mit Regelprüfung und Reiter „Fehlt mir“, Deckliste als Text kopieren (z. B. für Sorcery Online)
- Tagebuch: Spieleabende, Turniere oder Käufe schnell mit Datum, Titel und Typ (farbiges Etikett) eintragen; optional Ort, Deck (mit eingefrorenem Stand der Liste), Matches, Platzierung, Kauf/Herkunft und Notiz
- Backup: Export und Import von Sammlung, Decks, Quellen, Schlagworten und Tagebuch als JSON-Datei
- Installierbar und offline nutzbar (PWA)
- Optional mit Konto: Sammlung und Decks online abgleichen, Sammlungen und Decks von Freunden ansehen und mit der eigenen vergleichen

## Daten und Datenschutz

Ohne Anmeldung bleibt die Sammlung lokal im Browser (IndexedDB). Die App lädt dann nur Kartendaten von der Sorcery-API und Kartenbilder von Kairos Archive, schickt aber keine eigenen Daten weg.

Wer sich anmeldet, gleicht Sammlung und Decks mit einer Online-Datenbank ([Supabase](https://supabase.com/)) ab. Änderungen ohne Internet werden vorgemerkt und später hochgeladen. Alle angemeldeten Nutzer können die Sammlungen, Decks, Quellen, Schlagworte, Tagebücher und Anzeigenamen der anderen sehen, ändern kann jeder nur seine eigenen. Konten werden vom Betreiber angelegt, eine Registrierung in der App gibt es nicht.

## Lokal starten

Voraussetzung: Node.js. Im Projektordner:

```
npx serve -l tcp://127.0.0.1:3000
```

Dann `http://localhost:3000` öffnen. Ein lokaler Server ist nötig, weil der Browser JavaScript-Module und Service Worker nicht über `file://` lädt.

## Technik

HTML, CSS und JavaScript ohne Framework und ohne Build-Schritt. Zum Speichern dient IndexedDB über die Bibliothek [idb](https://github.com/jakearchibald/idb) (ISC-Lizenz, liegt in `js/vendor/`). Für die Online-Funktionen kommt [supabase-js](https://github.com/supabase/supabase-js) dazu (MIT-Lizenz, ebenfalls als lokale Kopie in `js/vendor/`).

Die Datenbank-Tabellen und Zugriffsregeln (Row Level Security) stehen in `supabase/` und werden einmalig im SQL Editor von Supabase ausgeführt: zuerst `schema.sql`, dann `002_decks.sql`, dann `003_sources.sql`, dann `004_card_tags.sql`, dann `005_diary.sql`, dann `006_diary_kind.sql`, dann `007_diary_price.sql`.
