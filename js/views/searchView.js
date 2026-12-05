// searchView.js – Darstellung der Ansicht "Suche".
// Liest die Eingaben, ruft die Filterlogik auf und baut die Ergebnisliste.
// Daten kommen nur über storage.js, Filtern/Sortieren nur über logic/.

import { getAllCards, getAllPrintings } from '../storage.js';
import { buildSearchEntries, getFilterOptions, filterEntries } from '../logic/filter.js';

const PAGE_SIZE = 100; // so viele Treffer auf einmal anzeigen

let entries = [];        // alle Karten, für die Suche aufbereitet
let visibleLimit = PAGE_SIZE;

// Kurzer Zugriff auf die HTML-Elemente der Ansicht
const el = (id) => document.getElementById(id);

// Anzeige-Texte für Werte aus den Daten, die nicht selbsterklärend sind
const ELEMENT_LABELS = { None: 'Ohne Element' };
const elementLabel = (element) => ELEMENT_LABELS[element] ?? element;

// ===== Daten laden =====

async function loadData() {
  showStatus('Kartendaten werden geladen …');
  el('search-results').replaceChildren();
  el('search-more').hidden = true;

  try {
    const [cards, printings] = await Promise.all([getAllCards(), getAllPrintings()]);

    if (cards.length === 0) {
      entries = [];
      showEmptyState();
      return;
    }

    entries = buildSearchEntries(cards, printings);
    fillFilterOptions(getFilterOptions(entries));
    render();
  } catch (error) {
    console.error('Kartendaten konnten nicht geladen werden:', error);
    showStatus(`Fehler beim Laden der Kartendaten: ${error.message}`, 'error');
  }
}

// ===== Filter-Auswahllisten =====

// Füllt eine Auswahlliste neu. Eine bisherige Auswahl bleibt erhalten, falls es sie noch gibt.
function fillSelect(select, allLabel, options) {
  const previous = select.value;

  const allOption = document.createElement('option');
  allOption.value = '';
  allOption.textContent = allLabel;

  const optionEls = options.map(({ value, label }) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    return option;
  });

  select.replaceChildren(allOption, ...optionEls);
  select.value = options.some((o) => o.value === previous) ? previous : '';
}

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
  el('search-results').replaceChildren(...shown.map(renderEntry));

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

// Baut einen Listeneintrag. Alle Texte per textContent (Schutz vor XSS).
function renderEntry({ card, sets }) {
  const item = document.createElement('li');
  item.className = 'card-item';

  const name = document.createElement('div');
  name.className = 'card-name';
  name.textContent = card.name;

  // Zweite Zeile: Typ · Seltenheit · Element(e) · Kosten (nur was vorhanden ist)
  const details = document.createElement('div');
  details.className = 'card-details';
  details.textContent = [
    card.type,
    card.rarity,
    card.elements.map(elementLabel).join(', '),
    card.cost !== null ? `Kosten ${card.cost}` : null,
  ].filter(Boolean).join(' · ');

  const setLine = document.createElement('div');
  setLine.className = 'card-sets';
  setLine.textContent = sets.map((set) => set.name).join(', ');

  item.append(name, details, setLine);
  return item;
}

// ===== Zustände =====

function showStatus(text, type = '') {
  const status = el('search-status');
  status.className = type;
  status.textContent = text;
}

// Noch keine Kartendaten: Hinweis mit Link zu den Einstellungen
function showEmptyState() {
  const link = document.createElement('a');
  link.href = '#einstellungen';
  link.textContent = 'Einstellungen';

  const status = el('search-status');
  status.className = '';
  status.replaceChildren('Noch keine Kartendaten vorhanden. Lade sie in den ', link, '.');
}

// ===== Start =====

export function initSearchView() {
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

  loadData();
}
