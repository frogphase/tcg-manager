// app.js – Startpunkt der App.
// Schaltet zwischen den Ansichten um. Die gewählte Ansicht steht im Hash der Adresse
// (z. B. index.html#sammlung). Vorteil: Die Zurück-Taste von Android springt zur vorherigen Ansicht.
// Manche Ansichten haben einen Zusatz nach einem Schrägstrich, z. B. #freunde/<id> oder #decks/<id>,
// manche einen zweiten: #freunde/<Freund>/<Deck>.
//
// Außerdem stößt app.js den Abgleich mit dem Server an (beim Start, nach dem Anmelden,
// wenn das Netz zurückkommt und wenn die App wieder in den Vordergrund kommt).

import { initSearchView, showSearchView } from './views/searchView.js';
import { initCollectionView, showCollectionView } from './views/collectionView.js';
import { initDeckView, showDeckView } from './views/deckView.js';
import { initTableView, showTableView } from './views/tableView.js';
import { initFriendsView, showFriendsView } from './views/friendsView.js';
import { initDiaryView, showDiaryView } from './views/diaryView.js';
import { initSettingsView } from './views/settingsView.js';
import { registerServiceWorker } from './pwa.js';
import { onAuthChange } from './auth.js';
import { requestSync } from './storage.js';

const DEFAULT_VIEW = 'suche';

// Ansichten ohne eigenen Punkt in der Leiste unten: Welcher Punkt soll dort leuchten?
// (Freunde erreicht man über die Optionen, den Tisch über ein Deck.)
const NAV_PARENT = {
  freunde: 'einstellungen',
  tisch: 'decks',
};

// Was beim Sichtbarwerden einer Ansicht passieren soll (z. B. geänderte Daten nachladen)
const onShow = {
  suche: showSearchView,
  sammlung: showCollectionView,
  decks: showDeckView,
  tisch: showTableView,
  tagebuch: showDiaryView,
  freunde: showFriendsView,
};

// Zeigt die Ansicht mit dem Namen viewName und blendet alle anderen aus.
// param = Zusatz aus der Adresse (z. B. die ID eines Freundes) oder null,
// sub   = zweiter Zusatz (z. B. die ID eines Decks dieses Freundes) oder null.
function showView(viewName, param, sub) {
  let target = document.getElementById(`view-${viewName}`);

  // Unbekannter Hash (z. B. Tippfehler in der Adresse) → Startansicht zeigen
  if (!target) {
    viewName = DEFAULT_VIEW;
    param = null;
    sub = null;
    target = document.getElementById(`view-${viewName}`);
  }

  // Alle Ansichten ausblenden, nur die gewünschte einblenden
  document.querySelectorAll('main > section').forEach((section) => {
    section.hidden = section !== target;
  });

  // Überschrift aus dem data-title-Attribut der Ansicht übernehmen
  document.getElementById('view-title').textContent = target.dataset.title;

  // Aktiven Navigationspunkt markieren (aria-current hilft auch Screenreadern)
  const navView = NAV_PARENT[viewName] ?? viewName;
  document.querySelectorAll('.bottom-nav a').forEach((link) => {
    if (link.dataset.view === navView) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  });

  onShow[viewName]?.(param, sub);
}

// Einen Zusatz aus der Adresse entschlüsseln ("%20" → Leerzeichen). Fehlt er → null.
function decodePart(part) {
  try {
    return part ? decodeURIComponent(part) : null;
  } catch {
    return null;   // kaputte Kodierung in der Adresse: Zusatz ignorieren
  }
}

// Liest den Hash aus der Adresse:
// "#freunde/abc"     → { view: 'freunde', param: 'abc', sub: null }
// "#freunde/abc/xyz" → { view: 'freunde', param: 'abc', sub: 'xyz' }
function currentRoute() {
  const [view, param, sub] = location.hash.slice(1).split('/');
  const decodedParam = decodePart(param);
  return {
    view: view || DEFAULT_VIEW,
    param: decodedParam,
    sub: decodedParam ? decodePart(sub) : null,
  };
}

function showCurrentRoute() {
  const { view, param, sub } = currentRoute();
  showView(view, param, sub);
}

// Bei jedem Wechsel des Hashes (Klick auf Navigation oder Zurück-Taste) neu anzeigen
window.addEventListener('hashchange', showCurrentRoute);

// ===== Abgleich anstoßen =====

// Netz wieder da → gleich abgleichen
window.addEventListener('online', () => requestSync(0));

// App wieder im Vordergrund (z. B. nach dem Wechsel aus einer anderen App) → abgleichen
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') requestSync(0);
});

// An- und Abmeldung: Bei einem Nutzerwechsel zeigen alle Ansichten eine andere Sammlung
// und andere Decks. Bei jeder Meldung (auch beim Start) abgleichen.
try {
  onAuthChange((user, { changed }) => {
    if (changed) {
      window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source: 'auth' } }));
      window.dispatchEvent(new CustomEvent('decks-changed', { detail: { source: 'auth' } }));
      window.dispatchEvent(new CustomEvent('card-tags-changed', { detail: { source: 'auth' } }));
      window.dispatchEvent(new CustomEvent('diary-changed', { detail: { source: 'auth' } }));
      window.dispatchEvent(new CustomEvent('tables-changed', { detail: { source: 'auth' } }));
    }
    requestSync(0);
  });
} catch (error) {
  // z. B. Supabase-Bibliothek nicht geladen. Die lokale App läuft trotzdem;
  // den Fehler zeigt der Bereich "Online" in den Einstellungen.
  console.error('Anmeldung nicht verfügbar:', error);
}

// ===== Start =====
// Offline-Modus anmelden, Ansichten vorbereiten und die passende anzeigen.
// Das Ergebnis der Anmeldung des Service Workers zeigt die Einstellungsansicht an.
const serviceWorkerReady = registerServiceWorker();
initSearchView();
initCollectionView();
initDeckView();
initTableView();
initDiaryView();
initFriendsView();
initSettingsView(serviceWorkerReady);
showCurrentRoute();
// Gleich beim Start abgleichen (bzw. offline den Stand anzeigen), ohne auf die erste
// Meldung der Anmeldung zu warten (die kann offline lange dauern, siehe accountView.js)
requestSync(0);
