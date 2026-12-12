// searchView.js – Darstellung der Ansicht "Suche".
// Liest die Eingaben, ruft die Filterlogik auf und baut die Ergebnisliste.
// Daten kommen nur über storage.js, Filtern/Sortieren/Zählen nur über logic/.

import { getAllCards, getAllPrintings, getCollection } from '../storage.js';
import { buildSearchEntries, getFilterOptions, filterEntries } from '../logic/filter.js';
import { quantitiesByPrinting } from '../logic/stats.js';
import { renderCardItem, make, elementLabel } from './cardList.js';
import { fillSelect } from './ui.js';
import { initQuickAddView, showQuickAddView } from './quickAddView.js';

const PAGE_SIZE = 100; // so viele Treffer auf einmal anzeigen

let entries = [];             // alle Karten, für die Suche aufbereitet
let quantities = new Map();   // printing_id → Anzahl in meiner Sammlung
let expandedCardId = null;    // welche Karte gerade aufgeklappt ist (höchstens eine)
let visibleLimit = PAGE_SIZE;
let collectionDirty = false;  // Sammlung wurde in einer anderen Ansicht geändert

// Kurzer Zugriff auf die HTML-Elemente der Ansicht
const el = (id) => document.getElementById(id);

// ===== Daten laden =====

async function loadData() {
  showStatus('Kartendaten werden geladen …');
  el('search-results').replaceChildren();
  el('search-more').hidden = true;

  try {
    const [cards, printings, collection] =
      await Promise.all([getAllCards(), getAllPrintings(), getCollection()]);

    if (cards.length === 0) {
      entries = [];
      showEmptyState();
      return;
    }

    entries = buildSearchEntries(cards, printings);
    quantities = quantitiesByPrinting(collection);
    collectionDirty = false;
    fillFilterOptions(getFilterOptions(entries));
    render();
  } catch (error) {
    console.error('Kartendaten konnten nicht geladen werden:', error);
    showStatus(`Fehler beim Laden der Kartendaten: ${error.message}`, 'error');
  }
}

// Nur die Anzahlen neu laden (z. B. nach Änderungen in "Meine Sammlung").
async function reloadQuantities() {
  try {
    quantities = quantitiesByPrinting(await getCollection());
    collectionDirty = false;
    render();
  } catch (error) {
    console.error('Sammlung konnte nicht geladen werden:', error);
    showStatus(`Fehler beim Laden der Sammlung: ${error.message}`, 'error');
  }
}

// ===== Filter-Auswahllisten =====

function fillFilterOptions({ sets, rarities, elements }) {
  fillSelect(el('filter-set'), 'Alle Sets',
    sets.map((set) => ({ value: set.code, label: set.name })));
  fillSelect(el('filter-rarity'), 'Alle Seltenheiten',
    rarities.map((rarity) => ({ value: rarity, label: rarity })));
  fillSelect(el('filter-element'), 'Alle Elemente',
    elements.map((element) => ({ value: element, label: elementLabel(element) })));
}

// ===== Ergebnisliste =====

function render() {
  const results = filterEntries(entries, {
    query: el('search-query').value,
    setCode: el('filter-set').value,
    rarity: el('filter-rarity').value,
    element: el('filter-element').value,
  });

  const shown = results.slice(0, visibleLimit);
  el('search-results').replaceChildren(...shown.map((entry) =>
    renderCardItem(entry, {
      quantities,
      isExpanded: entry.card.id === expandedCardId,
      onToggle: () => {
        expandedCardId = entry.card.id === expandedCardId ? null : entry.card.id;
        render();
      },
      source: 'search',
    })
  ));

  if (results.length === 0) {
    showStatus('Keine Karte gefunden. Suchbegriff oder Filter ändern.');
  } else if (results.length === 1) {
    showStatus('1 Karte');
  } else {
    showStatus(`${results.length.toLocaleString('de-DE')} Karten`);
  }

  // "Weitere anzeigen" nur, wenn es noch mehr Treffer gibt
  const remaining = results.length - shown.length;
  el('search-more').hidden = remaining <= 0;
  el('search-more').textContent = `Weitere anzeigen (${remaining.toLocaleString('de-DE')} übrig)`;
}

// ===== Zustände =====

function showStatus(text, type = '') {
  const status = el('search-status');
  // Nur die Klasse "error" schalten; className = … würde auch "list-status" entfernen
  status.classList.toggle('error', type === 'error');
  status.textContent = text;
}

// Noch keine Kartendaten: Hinweis mit Link zu den Einstellungen
function showEmptyState() {
  const link = make('a', '', 'Einstellungen');
  link.href = '#einstellungen';

  const status = el('search-status');
  status.classList.remove('error');
  status.replaceChildren('Noch keine Kartendaten vorhanden. Lade sie in den ', link, '.');
}

// ===== Start und Anzeigen =====

// Wird von app.js aufgerufen, wenn die Ansicht sichtbar wird.
//   param = 'erfassen' → Reiter "Erfassen" (Schnellerfassung), sonst Reiter "Suchen"
export function showSearchView(param) {
  const showQuickAdd = param === 'erfassen';

  // Aktiven Reiter markieren (aria-current="page": auch für Screenreader)
  const activeTab = el(showQuickAdd ? 'search-tab-quick' : 'search-tab-search');
  const otherTab = el(showQuickAdd ? 'search-tab-search' : 'search-tab-quick');
  activeTab.setAttribute('aria-current', 'page');
  otherTab.removeAttribute('aria-current');

  el('search-panel').hidden = showQuickAdd;
  el('quick-add-panel').hidden = !showQuickAdd;
  if (showQuickAdd) {
    showQuickAddView();
    return;
  }

  // Nur neu laden, wenn sich die Sammlung anderswo geändert hat
  if (collectionDirty && entries.length > 0) {
    reloadQuantities();
  }
}

export function initSearchView() {
  initQuickAddView();   // Reiter "Erfassen" gehört zu dieser Ansicht

  // Bei jeder Änderung an Suchfeld oder Filtern: wieder bei den ersten 100 Treffern anfangen
  const onFilterChange = () => {
    visibleLimit = PAGE_SIZE;
    render();
  };
  el('search-query').addEventListener('input', onFilterChange);
  el('filter-set').addEventListener('change', onFilterChange);
  el('filter-rarity').addEventListener('change', onFilterChange);
  el('filter-element').addEventListener('change', onFilterChange);

  el('search-more').addEventListener('click', () => {
    visibleLimit += PAGE_SIZE;
    render();
  });

  // Signal aus den Einstellungen: Kartendaten wurden neu importiert
  window.addEventListener('carddata-changed', loadData);

  // Signal: Sammlung wurde geändert. Eigene Änderungen sind schon angezeigt.
  // Kommt die Änderung von außen (andere Ansicht, Reiter "Erfassen", Abgleich, Anmeldung) und
  // der Reiter "Suchen" ist gerade sichtbar, sofort neu laden; sonst beim nächsten Anzeigen.
  window.addEventListener('collection-changed', (event) => {
    if (event.detail?.source === 'search') return;
    if (!el('view-suche').hidden && !el('search-panel').hidden && entries.length > 0) {
      reloadQuantities();
    } else {
      collectionDirty = true;
    }
  });

  loadData();
}
