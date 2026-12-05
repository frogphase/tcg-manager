// pwa.js – meldet den Service Worker (sw.js) beim Browser an.
// Der Service Worker macht die App offline nutzbar und ist Voraussetzung fürs Installieren.

// Liefert ein Promise mit dem Ergebnis der Anmeldung:
// - erfüllt mit der Registrierung, wenn alles geklappt hat
// - abgelehnt mit einem Fehler, wenn der Browser es nicht kann oder die Anmeldung scheitert
// So kann die Einstellungsansicht den Zustand anzeigen (keine stillen Fehler).
export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    return Promise.reject(new Error(
      'Dieser Browser unterstützt keinen Offline-Modus, oder die Seite läuft nicht über https/localhost.'
    ));
  }
  return navigator.serviceWorker.register('./sw.js');
}
