# Sorcery Collection Manager

Eine kleine Web-App (PWA) zum Verwalten der eigenen Kartensammlung für das Sammelkartenspiel **Sorcery: Contested Realm**. Gebaut fürs Smartphone, funktioniert auch offline.

> **Inoffizielles Fan-Projekt.** Kostenlos und nicht mit Erik's Curiosa verbunden.
> Sorcery: Contested Realm ist eine Marke von Erik's Curiosa Limited.
> Kartendaten stammen aus der öffentlichen [Sorcery-API](https://api.sorcerytcg.com/).

## Funktionen

- Kartendaten von der offiziellen API laden
- Karten suchen und filtern (Name, Set, Seltenheit, Element)
- Eigene Sammlung pflegen: Anzahl pro Druck (Set, Finish, Variante) mit +/−
- Ansicht „Meine Sammlung“
- Backup: Export und Import der Sammlung als JSON-Datei
- Installierbar und offline nutzbar (PWA)

Die Sammlung wird nur lokal im Browser gespeichert (IndexedDB). Es werden keine Daten an einen Server geschickt.

## Lokal starten

Voraussetzung: Node.js. Im Projektordner:

```
npx serve -l tcp://127.0.0.1:3000
```

Dann `http://localhost:3000` öffnen. Ein lokaler Server ist nötig, weil der Browser JavaScript-Module und Service Worker nicht über `file://` lädt.

## Technik

HTML, CSS und JavaScript ohne Framework und ohne Build-Schritt. Zum Speichern dient IndexedDB über die Bibliothek [idb](https://github.com/jakearchibald/idb) (ISC-Lizenz, liegt in `js/vendor/`). Für die Online-Funktionen kommt [supabase-js](https://github.com/supabase/supabase-js) dazu (MIT-Lizenz, ebenfalls als lokale Kopie in `js/vendor/`).
