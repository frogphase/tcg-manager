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
  './js/views/cardList.js',
  './js/views/searchView.js',
  './js/views/collectionView.js',
  './js/views/deckView.js',
  './js/views/deckEditor.js',
  './js/views/deckParts.js',
  './js/views/friendsView.js',
  './js/views/friendDeckView.js',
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
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(
        names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name))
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

  // Netzwerk-Anfrage starten; erfolgreiche Antworten im Cache aktualisieren
  const networkPromise = fetch(request).then(async (response) => {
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

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Nur eigene Dateien behandeln. Anfragen an andere Server (z. B. die Karten-API)
  // und alles außer GET lässt der Service Worker unverändert durch.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  event.respondWith(networkFirst(event));
});
