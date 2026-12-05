// app.js – Startpunkt der App.
// Schaltet zwischen den Ansichten um. Die gewählte Ansicht steht im Hash der Adresse
// (z. B. index.html#sammlung). Vorteil: Die Zurück-Taste von Android springt zur vorherigen Ansicht.

import { initSearchView, showSearchView } from './views/searchView.js';
import { initCollectionView, showCollectionView } from './views/collectionView.js';
import { initSettingsView } from './views/settingsView.js';
import { registerServiceWorker } from './pwa.js';

const DEFAULT_VIEW = 'suche';

// Was beim Sichtbarwerden einer Ansicht passieren soll (z. B. geänderte Daten nachladen)
const onShow = {
  suche: showSearchView,
  sammlung: showCollectionView,
};

// Zeigt die Ansicht mit dem Namen viewName und blendet alle anderen aus.
function showView(viewName) {
  let target = document.getElementById(`view-${viewName}`);

  // Unbekannter Hash (z. B. Tippfehler in der Adresse) → Startansicht zeigen
  if (!target) {
    viewName = DEFAULT_VIEW;
    target = document.getElementById(`view-${viewName}`);
  }

  // Alle Ansichten ausblenden, nur die gewünschte einblenden
  document.querySelectorAll('main > section').forEach((section) => {
    section.hidden = section !== target;
  });

  // Überschrift aus dem data-title-Attribut der Ansicht übernehmen
  document.getElementById('view-title').textContent = target.dataset.title;

  // Aktiven Navigationspunkt markieren (aria-current hilft auch Screenreadern)
  document.querySelectorAll('.bottom-nav a').forEach((link) => {
    if (link.dataset.view === viewName) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  });

  onShow[viewName]?.();
}

// Liest den Hash aus der Adresse ("#sammlung" → "sammlung")
function currentViewFromHash() {
  return location.hash.slice(1) || DEFAULT_VIEW;
}

// Bei jedem Wechsel des Hashes (Klick auf Navigation oder Zurück-Taste) neu anzeigen
window.addEventListener('hashchange', () => showView(currentViewFromHash()));

// Beim Start: Offline-Modus anmelden, Ansichten vorbereiten und die passende anzeigen.
// Das Ergebnis der Anmeldung zeigt die Einstellungsansicht an.
const serviceWorkerReady = registerServiceWorker();
initSearchView();
initCollectionView();
initSettingsView(serviceWorkerReady);
showView(currentViewFromHash());
