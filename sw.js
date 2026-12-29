// sw.js – Service Worker: macht die App offline nutzbar.
// Muss im Hauptordner liegen, weil ein Service Worker nur Dateien in seinem Ordner
// und darunter kontrollieren darf.
//
// Strategie "Netzwerk zuerst":
// - Online: immer die neueste Version vom Server holen und nebenbei im Cache ablegen.
// - Offline (oder Server antwortet nicht innerhalb von 3 Sekunden): Version aus dem Cache.
// Vorteil: Neue Versionen der App kommen automatisch an, ohne Versionsnummern hochzuzählen.

const CACHE_NAME = 'sorcery-app';
const NETWORK_TIMEOUT_MS = 3000;

// Kartenbilder (Kairos Archive) liegen in einem eigenen Cache. Sie stehen NICHT in APP_FILES:
// Es sind über 3000 Bilder, gespeichert wird nur, was man sich angesehen hat.
// Strategie "Cache zuerst": Die Bildadressen ändern sich nie (neues Motiv = neue Adresse),
// ein gespeichertes Bild ist also immer aktuell.
const IMAGE_CACHE = 'card-images';
const IMAGE_ORIGIN = 'https://api.kairosarchive.net';
const IMAGE_PATH_PREFIX = '/images/';
const MAX_IMAGES = 2000;   // Obergrenze, damit der Speicher auf dem Handy nicht endlos wächst

// Alle Dateien der App, die schon bei der Installation gespeichert werden.
// WICHTIG: Jede neue Datei hier eintragen! Fehlt eine Datei auf dem Server,
// schlägt die Installation fehl (cache.addAll ist "alles oder nichts").
// './' steht für index.html. index.html selbst steht bewusst NICHT in der Liste: Manche Server
// (z. B. unser Testserver "serve") leiten /index.html auf / um, und eine umgeleitete Antwort
// darf der Browser offline nicht für einen Seitenaufruf verwenden.
const APP_FILES = [
  './',
  './manifest.json',
  './css/style.css',
  './js/app.js',
  './js/pwa.js',
  './js/storage.js',
  './js/cardImport.js',
  './js/cardImages.js',
  './js/cardLinks.js',
  './js/backup.js',
  './js/config.js',
  './js/supabaseClient.js',
  './js/auth.js',
  './js/remoteStore.js',
  './js/vendor/idb.js',
  './js/vendor/supabase.js',
  './js/logic/filter.js',
  './js/logic/sort.js',
  './js/logic/stats.js',
  './js/logic/sync.js',
  './js/logic/compare.js',
  './js/logic/decks.js',
  './js/logic/deckStats.js',
  './js/logic/deckImport.js',
  './js/logic/table.js',
  './js/logic/sets.js',
  './js/logic/quickAdd.js',
  './js/logic/sources.js',
  './js/logic/tags.js',
  './js/logic/diary.js',
  './js/logic/prices.js',
  './js/views/cardList.js',
  './js/views/cardFilters.js',
  './js/views/cardTags.js',
  './js/views/cardPrices.js',
  './js/views/searchView.js',
  './js/views/quickAddView.js',
  './js/views/collectionView.js',
  './js/views/setProgressView.js',
  './js/views/sourcesView.js',
  './js/views/deckView.js',
  './js/views/deckEditor.js',
  './js/views/deckParts.js',
  './js/views/tableView.js',
  './js/views/tablePicker.js',
  './js/views/tableDeckPanel.js',
  './js/views/friendsView.js',
  './js/views/friendDeckView.js',
  './js/views/diaryView.js',
  './js/views/diaryParts.js',
  './js/views/settingsView.js',
  './js/views/accountView.js',
  './js/views/ui.js',
  './js/views/imageViewer.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
];

// Installation: alle App-Dateien in den Cache laden.
// cache: 'reload' umgeht den normalen Browser-Zwischenspeicher, damit wirklich die aktuelle Version kommt.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_FILES.map((url) => new Request(url, { cache: 'reload' }))))
      // Neue Version sofort aktivieren, statt zu warten, bis alle Tabs geschlossen sind
      .then(() => self.skipWaiting())
  );
});

// Aktivierung: Caches mit anderem Namen (z. B. von früheren Versionen) löschen
// und sofort die Kontrolle über offene Seiten übernehmen.
// Der Bilder-Cache bleibt erhalten, sonst wären nach jedem App-Update alle Bilder weg.
const KEEP_CACHES = [CACHE_NAME, IMAGE_CACHE];
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names.filter((name) => !KEEP_CACHES.includes(name)).map((name) => caches.delete(name))
      ))
      .then(() => self.clients.claim())
  );
});

// Wartet höchstens ms Millisekunden auf ein Promise, sonst Fehler.
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Zeitüberschreitung')), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); }
    );
  });
}

async function networkFirst(event) {
  const request = event.request;
  const cache = await caches.open(CACHE_NAME);

  // Netzwerk-Anfrage starten; erfolgreiche Antworten im Cache aktualisieren.
  // cache: 'no-cache' = beim Server nachfragen, ob sich die Datei geändert hat, statt den
  // normalen Browser-Zwischenspeicher zu nehmen. GitHub Pages erlaubt dem Browser sonst,
  // Dateien bis zu 10 Minuten ungeprüft wiederzuverwenden. Dann passte nach einem Update
  // z. B. die neue index.html nicht zum alten JavaScript. Unveränderte Dateien kosten
  // dabei kaum Daten (der Server antwortet nur "unverändert").
  const networkPromise = fetch(request, { cache: 'no-cache' }).then(async (response) => {
    if (response.ok) {
      try {
        // clone(): Eine Antwort kann nur einmal gelesen werden – eine Kopie für den Cache
        await cache.put(request, response.clone());
      } catch (error) {
        // z. B. Speicher voll: Die Antwort ist trotzdem gut, nur nicht gespeichert
        console.warn('Konnte nicht im Cache speichern:', request.url, error);
      }
    }
    return response;
  });

  // Browser bitten, den Service Worker nicht zu beenden, bevor das Speichern fertig ist
  // (auch wenn die Seite schon vorher eine Antwort aus dem Cache bekommen hat).
  event.waitUntil(networkPromise.catch(() => {}));

  try {
    return await withTimeout(networkPromise, NETWORK_TIMEOUT_MS);
  } catch {
    // Offline oder zu langsam: aus dem Cache antworten.
    // ignoreSearch: "?x=1" an der Adresse spielt keine Rolle.
    // Bei Seitenaufrufen (navigate) notfalls die Startseite './' liefern.
    const cached = await cache.match(request, { ignoreSearch: true }) ||
      (request.mode === 'navigate' ? await cache.match('./') : undefined);

    if (cached) {
      return cached;
    }
    // Nichts im Cache: doch auf das Netzwerk warten (liefert dessen Antwort oder Fehler)
    return networkPromise;
  }
}

// Löscht die ältesten Bilder, wenn mehr als MAX_IMAGES gespeichert sind.
// cache.keys() liefert die Einträge in der Reihenfolge, in der sie gespeichert wurden.
async function trimImageCache(cache) {
  const keys = await cache.keys();
  const excess = keys.length - MAX_IMAGES;
  if (excess > 0) {
    await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)));
  }
}

async function imageCacheFirst(event) {
  const request = event.request;
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }

  // Nicht gespeichert: laden. Scheitert das (offline), meldet fetch einen Fehler,
  // und die Seite zeigt ihren eigenen Hinweis bzw. Platzhalter.
  const response = await fetch(request);
  // Nur vollständige CORS-Antworten speichern. Eine "undurchsichtige" Antwort (type "opaque",
  // entsteht ohne crossorigin am <img>) rechnet Chrome mit mehreren MB an.
  if (response.ok && response.type === 'cors') {
    event.waitUntil(
      cache.put(request, response.clone())
        .then(() => trimImageCache(cache))
        .catch((error) => console.warn('Bild konnte nicht gespeichert werden:', request.url, error))
    );
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (event.request.method !== 'GET') {
    return;
  }

  // Kartenbilder vom Kairos Archive: "Cache zuerst" im eigenen Bilder-Cache
  if (url.origin === IMAGE_ORIGIN && url.pathname.startsWith(IMAGE_PATH_PREFIX)) {
    event.respondWith(imageCacheFirst(event));
    return;
  }

  // Sonst nur eigene Dateien behandeln. Anfragen an andere Server (z. B. die Karten-API)
  // lässt der Service Worker unverändert durch.
  if (url.origin !== self.location.origin) {
    return;
  }

  event.respondWith(networkFirst(event));
});
