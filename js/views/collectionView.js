// collectionView.js – Darstellung der Ansicht "Meine Sammlung".
// Zeigt alle Karten, von denen ich mindestens ein Exemplar besitze.
// Daten kommen nur über storage.js, Filtern/Zählen nur über logic/.

import { getAllCards, getAllPrintings, getCollection } from '../storage.js';
import { buildSearchEntries, filterEntries } from '../logic/filter.js';
import {
  quantitiesByPrinting, countOwned, totalCopies, countOwnedCards, findUnknownPrintings,
} from '../logic/stats.js';
import { renderCardItem, make } from './cardList.js';
import { showSetProgressView, hideSetProgressView, initSetProgressView } from './setProgressView.js';
import { showSourcesView, hideSourcesView, initSourcesView } from './sourcesView.js';

const PAGE_SIZE = 100;

let entries = [];             // alle Karten (aufbereitet), um Namen und Drucke zu kennen
let ownedEntries = [];        // nur die Karten, die ich besitze
let quantities = new Map();   // printing_id → Anzahl
let expandedCardId = null;
let visibleLimit = PAGE_SIZE;

// "dirty"-Flags: Muss beim nächsten Anzeigen neu geladen werden?
let cardDataDirty = true;     // Kartendaten noch nie geladen oder neu importiert
let collectionDirty = true;   // Sammlung geändert (auch hier selbst: dann verschwinden 0er-Karten)

const el = (id) => document.getElementById(id);
const formatNumber = (n) => n.toLocaleString('de-DE');

// ===== Daten laden =====

async function refresh() {
  showStatus('Sammlung wird geladen …');
  try {
    if (cardDataDirty) {
      const [cards, printings] = await Promise.all([getAllCards(), getAllPrintings()]);
      entries = buildSearchEntries(cards, printings);
      cardDataDirty = false;
    }
    quantities = quantitiesByPrinting(await getCollection());
    collectionDirty = false;

    ownedEntries = entries.filter((entry) => countOwned(entry.printings, quantities) > 0);
    render();
  } catch (error) {
    console.error('Sammlung konnte nicht geladen werden:', error);
    el('collection-results').replaceChildren();
    showStatus(`Fehler beim Laden der Sammlung: ${error.message}`, 'error');
  }
}

// ===== Anzeige =====

function renderSummary() {
  const cards = countOwnedCards(ownedEntries, quantities);
  const copies = totalCopies(quantities);
  el('collection-summary').textContent =
    `${formatNumber(cards)} verschiedene ${cards === 1 ? 'Karte' : 'Karten'} · ` +
    `${formatNumber(copies)} ${copies === 1 ? 'Exemplar' : 'Exemplare'}`;

  // Keine stillen Fehler: Einträge ohne passende Kartendaten sichtbar melden
  const unknown = findUnknownPrintings(entries, quantities);
  const warning = el('collection-warning');
  warning.hidden = unknown.length === 0;
  warning.textContent = (unknown.length === 1
    ? 'Achtung: 1 Sammlungseintrag gehört zu einem Druck, der in den Kartendaten fehlt, und wird'
    : `Achtung: ${formatNumber(unknown.length)} Sammlungseinträge gehören zu Drucken, die in den Kartendaten fehlen, und werden`) +
    ' hier nicht angezeigt. Aktualisiere die Kartendaten in den Einstellungen.';
}

function render() {
  renderSummary();

  if (entries.length === 0 && quantities.size > 0) {
    showStatus('Keine Kartendaten vorhanden. Lade sie in den Einstellungen, um deine Sammlung zu sehen.');
    el('collection-results').replaceChildren();
    el('collection-more').hidden = true;
    return;
  }

  if (ownedEntries.length === 0) {
    showEmptyState();
    el('collection-results').replaceChildren();
    el('collection-more').hidden = true;
    return;
  }

  const results = filterEntries(ownedEntries, { query: el('collection-query').value });
  const shown = results.slice(0, visibleLimit);

  el('collection-results').replaceChildren(...shown.map((entry) =>
    renderCardItem(entry, {
      quantities,
      isExpanded: entry.card.id === expandedCardId,
      onToggle: () => {
        expandedCardId = entry.card.id === expandedCardId ? null : entry.card.id;
        render();
      },
      source: 'collection',
      onChange: renderSummary, // Zusammenfassung oben sofort mitzählen
    })
  ));

  showStatus(results.length === 0 ? 'Keine Karte in deiner Sammlung passt zum Suchbegriff.' : '');

  const remaining = results.length - shown.length;
  el('collection-more').hidden = remaining <= 0;
  el('collection-more').textContent = `Weitere anzeigen (${formatNumber(remaining)} übrig)`;
}

function showStatus(text, type = '') {
  const status = el('collection-status');
  // Nur die Klasse "error" schalten; className = … würde auch "list-status" entfernen
  status.classList.toggle('error', type === 'error');
  status.textContent = text;
}

// Leere Sammlung: Hinweis mit Link zur Suche
function showEmptyState() {
  const link = make('a', '', 'Suche');
  link.href = '#suche';

  const status = el('collection-status');
  status.classList.remove('error');
  status.replaceChildren('Deine Sammlung ist noch leer. Füge Karten über die ', link, ' hinzu.');
}

// ===== Start und Anzeigen =====

// Wird von app.js aufgerufen, wenn die Ansicht sichtbar wird.
//   param = 'sets' → Reiter "Sets" (Set-Fortschritt), 'quellen' → Reiter "Quellen",
//           sonst Reiter "Karten"
//   sub   = Set-Code bei #sammlung/sets/<Set-Code>, Quellen-ID bei #sammlung/quellen/<ID>
// Lädt nur neu, wenn sich seit dem letzten Mal etwas geändert hat.
export function showCollectionView(param, sub) {
  const tab = param === 'sets' || param === 'quellen' ? param : 'karten';
  const tabIds = { karten: 'collection-tab-cards', sets: 'collection-tab-sets', quellen: 'collection-tab-sources' };

  // Aktiven Reiter markieren (aria-current="page": auch für Screenreader)
  for (const [name, id] of Object.entries(tabIds)) {
    if (name === tab) el(id).setAttribute('aria-current', 'page');
    else el(id).removeAttribute('aria-current');
  }

  el('collection-cards-panel').hidden = tab !== 'karten';
  if (tab !== 'sets') hideSetProgressView();
  if (tab !== 'quellen') hideSourcesView();
  if (tab === 'sets') {
    showSetProgressView(sub);
    return;
  }
  if (tab === 'quellen') {
    showSourcesView(sub);
    return;
  }

  if (cardDataDirty || collectionDirty) {
    refresh();
  }
}

export function initCollectionView() {
  initSetProgressView();   // Reiter "Sets" gehört zu dieser Ansicht
  initSourcesView();       // Reiter "Quellen" auch
  el('collection-query').addEventListener('input', () => {
    visibleLimit = PAGE_SIZE;
    render();
  });

  el('collection-more').addEventListener('click', () => {
    visibleLimit += PAGE_SIZE;
    render();
  });

  window.addEventListener('carddata-changed', () => {
    cardDataDirty = true;
  });

  // Jede Änderung (auch eigene) merken. Eigene Änderungen sind schon angezeigt,
  // Karten mit Anzahl 0 verschwinden aber erst beim nächsten Öffnen der Ansicht.
  window.addEventListener('collection-changed', (event) => {
    collectionDirty = true;
    // Änderung von außen (Abgleich, Anmeldung …) während die Ansicht sichtbar ist → sofort neu laden
    if (event.detail?.source !== 'collection' && !el('view-sammlung').hidden &&
        !el('collection-cards-panel').hidden) {
      refresh();
    }
  });
}
