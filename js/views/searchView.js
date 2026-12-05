// searchView.js – Darstellung der Ansicht "Suche".
// Liest die Eingaben, ruft die Filterlogik auf und baut die Ergebnisliste.
// Eine Karte antippen klappt ihre Drucke mit +/- Buttons auf.
// Daten kommen nur über storage.js, Filtern/Sortieren/Zählen nur über logic/.

import { getAllCards, getAllPrintings, getCollection, changeQuantity } from '../storage.js';
import { buildSearchEntries, getFilterOptions, filterEntries } from '../logic/filter.js';
import { quantitiesByPrinting, countOwned } from '../logic/stats.js';

const PAGE_SIZE = 100; // so viele Treffer auf einmal anzeigen

let entries = [];             // alle Karten, für die Suche aufbereitet
let quantities = new Map();   // printing_id → Anzahl in meiner Sammlung
let expandedCardId = null;    // welche Karte gerade aufgeklappt ist (höchstens eine)
let visibleLimit = PAGE_SIZE;

// Kurzer Zugriff auf die HTML-Elemente der Ansicht
const el = (id) => document.getElementById(id);

// Hilfsfunktion: Element mit Klasse und Text erzeugen (Text per textContent → Schutz vor XSS)
function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

// Anzeige-Texte für Werte aus den Daten, die nicht selbsterklärend sind
const ELEMENT_LABELS = { None: 'Ohne Element' };
const elementLabel = (element) => ELEMENT_LABELS[element] ?? element;

// "PreconstructedDeck" → "Preconstructed Deck"
const productLabel = (product) => product?.replace(/([a-z])([A-Z])/g, '$1 $2');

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
  const allOption = make('option', '', allLabel);
  allOption.value = '';

  const optionEls = options.map(({ value, label }) => {
    const option = make('option', '', label);
    option.value = value;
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

// Zeigt die Besitz-Anzahl neben dem Kartennamen (ausgeblendet bei 0).
function updateOwnedBadge(badge, count) {
  badge.textContent = count;
  badge.hidden = count === 0;
  badge.setAttribute('aria-label', `${count} in meiner Sammlung`);
}

// Baut einen Listeneintrag für eine Karte.
function renderEntry(entry) {
  const { card, sets, printings } = entry;
  const isExpanded = card.id === expandedCardId;

  const item = make('li', 'card-item');

  // Der ganze Kopf ist ein Button: große Touch-Fläche zum Auf-/Zuklappen.
  // aria-expanded sagt Screenreadern, ob die Karte aufgeklappt ist.
  const header = make('button', 'card-header');
  header.type = 'button';
  header.setAttribute('aria-expanded', String(isExpanded));

  const nameRow = make('div', 'card-name-row');
  const badge = make('span', 'owned-badge');
  updateOwnedBadge(badge, countOwned(printings, quantities));
  nameRow.append(make('span', 'card-name', card.name), badge);

  // Zweite Zeile: Typ · Seltenheit · Element(e) · Kosten (nur was vorhanden ist)
  const details = make('div', 'card-details', [
    card.type,
    card.rarity,
    card.elements.map(elementLabel).join(', '),
    card.cost !== null ? `Kosten ${card.cost}` : null,
  ].filter(Boolean).join(' · '));

  const setLine = make('div', 'card-sets', sets.map((set) => set.name).join(', '));

  header.append(nameRow, details, setLine);
  header.addEventListener('click', () => {
    expandedCardId = isExpanded ? null : card.id;
    render();
  });

  item.append(header);
  if (isExpanded) {
    item.append(renderPrintings(entry, badge));
  }
  return item;
}

// Liste der Drucke einer Karte mit +/- Buttons.
// badge = Besitz-Anzeige im Kartenkopf, wird nach jeder Änderung aktualisiert.
function renderPrintings(entry, badge) {
  const container = make('div', 'printing-panel');
  const list = make('ul', 'printing-list');
  // role="alert": Fehlermeldungen werden von Screenreadern sofort vorgelesen
  const errorEl = make('p', 'error');
  errorEl.setAttribute('role', 'alert');

  for (const printing of entry.printings) {
    const row = make('li', 'printing-row');

    // Variante (z. B. "blue" bei der Spielmarke Frog) nur anzeigen, wenn vorhanden
    const label = [printing.set_name, printing.finish, printing.variant].filter(Boolean).join(' · ');
    const info = make('div', 'printing-info');
    info.append(
      make('div', 'printing-title', label),
      make('div', 'printing-sub', [productLabel(printing.product), printing.artist].filter(Boolean).join(' · '))
    );

    const minus = make('button', 'qty-button', '−');
    const qty = make('span', 'qty');
    const plus = make('button', 'qty-button', '+');
    minus.type = plus.type = 'button';
    minus.setAttribute('aria-label', `Eins weniger: ${label}`);
    plus.setAttribute('aria-label', `Eins mehr: ${label}`);

    const showQuantity = (q) => {
      qty.textContent = q;
      minus.disabled = q === 0;
    };
    showQuantity(quantities.get(printing.id) ?? 0);

    // Speichert die Änderung und aktualisiert danach nur die betroffenen Anzeigen
    // (kein Neuaufbau der ganzen Liste → Scrollposition bleibt, schnelles Tippen klappt).
    const change = async (delta) => {
      try {
        const newQuantity = await changeQuantity(printing.id, delta);
        if (newQuantity === 0) {
          quantities.delete(printing.id);
        } else {
          quantities.set(printing.id, newQuantity);
        }
        showQuantity(newQuantity);
        updateOwnedBadge(badge, countOwned(entry.printings, quantities));
        errorEl.textContent = '';
        // Signal an andere Ansichten (z. B. "Meine Sammlung" in Schritt 6)
        window.dispatchEvent(new CustomEvent('collection-changed'));
      } catch (error) {
        console.error('Sammlung konnte nicht geändert werden:', error);
        errorEl.textContent = `Speichern fehlgeschlagen: ${error.message}`;
      }
    };
    minus.addEventListener('click', () => change(-1));
    plus.addEventListener('click', () => change(+1));

    const controls = make('div', 'qty-controls');
    controls.append(minus, qty, plus);
    row.append(info, controls);
    list.append(row);
  }

  container.append(list, errorEl);
  return container;
}

// ===== Zustände =====

function showStatus(text, type = '') {
  const status = el('search-status');
  status.className = type;
  status.textContent = text;
}

// Noch keine Kartendaten: Hinweis mit Link zu den Einstellungen
function showEmptyState() {
  const link = make('a', '', 'Einstellungen');
  link.href = '#einstellungen';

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
