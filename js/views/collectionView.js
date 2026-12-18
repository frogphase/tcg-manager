// collectionView.js – Darstellung der Ansicht "Meine Sammlung".
// Zeigt alle Karten, von denen ich mindestens ein Exemplar besitze.
// Daten kommen nur über storage.js, Filtern/Zählen nur über logic/.

import {
  getAllCards, getAllPrintings, getCollection, getSources, changeQuantity, changeQuantityWithUndo, undoQuantityChange, moveCopies,
} from '../storage.js';
import { buildSearchEntries, searchEntries } from '../logic/filter.js';
import {
  quantitiesByPrinting, countOwned, countCopies, totalCopies, countOwnedCards, findUnknownPrintings,
} from '../logic/stats.js';
import {
  sortSources, sourceGroups, groupFilterValue, filterBySource, filterSourceId,
} from '../logic/sources.js';
import { renderCardItem, make, withTextMatchDivider } from './cardList.js';
import { fillSelect } from './ui.js';
import { createCardFilters } from './cardFilters.js';
import { getPriceOf } from './cardPrices.js';
import { collectionValue, valueText } from '../logic/prices.js';
import { showSetProgressView, hideSetProgressView, initSetProgressView } from './setProgressView.js';
import { showSourcesView, hideSourcesView, initSourcesView } from './sourcesView.js';

const PAGE_SIZE = 100;

let entries = [];             // alle Karten (aufbereitet), um Namen und Drucke zu kennen
let ownedEntries = [];        // nur die Karten, die ich besitze
let quantities = new Map();   // printing_id → Anzahl (nur Einträge, die zum Herkunft-Filter passen)
let collection = [];          // alle Sammlungseinträge (mit Herkunft)
let sources = [];             // alle meine Quellen
let sourceNames = new Map();  // source_id → Name
let expandedCardId = null;
let filteredEntries = null;  // Treffer von Suchfeld und Filtern (null = noch nicht berechnet)
let openBreakdowns = new Set(); // printing_ids, deren Herkunft gerade aufgeklappt ist (bleibt nach −/+ offen)
let visibleLimit = PAGE_SIZE;
let filters = null;           // Filterzeile wie in der Suche (Set, Seltenheit, Element), siehe cardFilters.js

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
    await loadCollection();
    collectionDirty = false;
    fillSourceFilter();
    applySourceFilter();
    render();
  } catch (error) {
    console.error('Sammlung konnte nicht geladen werden:', error);
    el('collection-results').replaceChildren();
    showStatus(`Fehler beim Laden der Sammlung: ${error.message}`, 'error');
  }
}

// Sammlung und Quellen (neu) laden
async function loadCollection() {
  [collection, sources] = await Promise.all([getCollection(), getSources()]);
  sources = sortSources(sources);
  sourceNames = new Map(sources.map((source) => [source.id, source.name]));
}

// Auswahl "Herkunft": alle, unbekannt, Gruppen (Art + Set) und einzelne Quellen
function fillSourceFilter() {
  const select = el('collection-source-filter');
  select.hidden = sources.length === 0;   // ohne Quellen gibt es nichts zu filtern
  const groups = sourceGroups(sources).map((group) => {
    const setName = group.set_code ? (setNameOf(group.set_code)) : null;
    return { value: groupFilterValue(group), label: `Alle: ${[group.kind, setName].filter(Boolean).join(' · ')}` };
  });
  fillSelect(select, 'Herkunft: alle', [
    { value: 'unknown', label: 'Herkunft unbekannt' },
    ...groups,
    ...sources.map((source) => ({ value: `source:${source.id}`, label: source.name })),
  ]);
}

// Set-Name zu einem Set-Code aus den Kartendaten (oder der Code selbst)
function setNameOf(code) {
  for (const entry of entries) {
    const set = entry.sets.find((s) => s.code === code);
    if (set) return set.name;
  }
  return code;
}

// Anzahlen nach dem Herkunft-Filter neu berechnen
function applySourceFilter() {
  const filter = el('collection-source-filter').value;
  quantities = quantitiesByPrinting(filterBySource(collection, filter, sources));
  ownedEntries = entries.filter((entry) => countOwned(entry.printings, quantities) > 0);
  // Auswahllisten nur mit Sets, Seltenheiten und Elementen füllen, die es hier auch gibt
  filters.fill(ownedEntries);
}

// −/+ in der Sammlung: ändert die Herkunft, die zum Filter passt (alle: Minus-Regel).
// Danach alles neu berechnen, weil sich auch die Aufschlüsselung ändert.
async function changeFromCollection(printing, delta, sourceId = filterSourceId(el('collection-source-filter').value)) {
  await changeQuantity(printing.id, delta, sourceId === undefined ? {} : { sourceId });
  await afterChange();
  return quantities.get(printing.id) ?? 0;
}

// −/+ im Kartenkopf-Bereich (cardList.js): wie changeFromCollection, mit „Rückgängig“,
// das genau die Herkunft wiederherstellt, die sich geändert hat.
async function changeWithUndo(printing, delta) {
  const sourceId = filterSourceId(el('collection-source-filter').value);
  const { undo } = await changeQuantityWithUndo(printing.id, delta, sourceId === undefined ? {} : { sourceId });
  await afterChange();
  return {
    quantity: quantities.get(printing.id) ?? 0,
    undo: async () => {
      await undoQuantityChange(printing.id, undo);
      await afterChange();
      return quantities.get(printing.id) ?? 0;
    },
  };
}

async function afterChange() {
  await loadCollection();
  applySourceFilter();
  // Erst nach dem aktuellen Tipp neu aufbauen (die Zeile aktualisiert sich vorher selbst)
  queueMicrotask(render);
  window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source: 'collection' } }));
}

// Aufschlüsselung eines Drucks nach Herkunft, mit −/+ und "verschieben".
// Nur wenn es Quellen gibt und ich den Druck besitze.
// Standardmäßig zugeklappt: <details> zeigt nur eine Zeile "Herkunft ▸ 1× Display …",
// erst ein Tipp darauf öffnet die Knöpfe zum Ändern und Verschieben.
function renderSourceBreakdown(printing) {
  const own = collection.filter((e) => e.printing_id === printing.id);
  if (sources.length === 0 || own.length === 0) return null;

  const details = make('details', 'source-details');
  details.open = openBreakdowns.has(printing.id);
  // Offen/zu merken, damit die Herkunft nach einem Tipp auf −/+ (Liste wird neu gebaut) offen bleibt
  details.addEventListener('toggle', () => {
    if (details.open) openBreakdowns.add(printing.id);
    else openBreakdowns.delete(printing.id);
  });
  const box = make('div', 'source-breakdown');
  const errorEl = make('p', 'error');
  errorEl.setAttribute('role', 'alert');
  const run = async (action) => {
    try {
      await action();
    } catch (error) {
      console.error('Herkunft konnte nicht geändert werden:', error);
      errorEl.textContent = `Speichern fehlgeschlagen: ${error.message}`;
    }
  };
  const nameOf = (id) => (id ? sourceNames.get(id) ?? 'Unbekannte Quelle' : 'Herkunft unbekannt');

  // Eine Zeile pro Herkunft: "2× Display vom 2.12."  [−] [+]  [verschieben ▾]
  const sorted = [...own].sort((a, b) => nameOf(a.source_id).localeCompare(nameOf(b.source_id), 'de'));

  // Zugeklappte Zeile: "Herkunft" und kurz, woher die Exemplare stammen
  const summary = make('summary', 'source-summary');
  summary.append(
    make('span', 'source-summary-label', 'Herkunft'),
    make('span', 'source-summary-text',
      sorted.map((entry) => `${entry.quantity}× ${nameOf(entry.source_id ?? null)}`).join(', ')));
  details.append(summary, box);
  for (const entry of sorted) {
    const sourceId = entry.source_id ?? null;
    const line = make('div', 'source-line');
    const minus = make('button', 'qty-button qty-small', '−');
    const plus = make('button', 'qty-button qty-small', '+');
    minus.type = plus.type = 'button';
    minus.setAttribute('aria-label', `Eins weniger aus ${nameOf(sourceId)}`);
    plus.setAttribute('aria-label', `Eins mehr aus ${nameOf(sourceId)}`);
    minus.addEventListener('click', () => run(() => changeFromCollection(printing, -1, sourceId)));
    plus.addEventListener('click', () => run(() => changeFromCollection(printing, +1, sourceId)));

    const move = document.createElement('select');
    move.className = 'source-move';
    move.setAttribute('aria-label', `Alle aus ${nameOf(sourceId)} verschieben nach`);
    const targets = [null, ...sources.map((s) => s.id)].filter((id) => id !== sourceId);
    fillSelect(move, 'Verschieben …', targets.map((id) => ({ value: id ?? 'unknown', label: `→ ${nameOf(id)}` })));
    move.addEventListener('change', () => {
      const target = move.value === 'unknown' ? null : move.value;
      run(async () => {
        await moveCopies(printing.id, sourceId, target);
        await afterChange();
      });
    });

    line.append(make('span', 'source-line-name', `${entry.quantity}× ${nameOf(sourceId)}`), minus, plus, move);
    box.append(line);
  }

  // Exemplar aus einer weiteren Quelle hinzufügen
  const present = new Set(own.map((e) => e.source_id ?? null));
  const missing = sources.filter((s) => !present.has(s.id));
  if (missing.length > 0) {
    const add = document.createElement('select');
    add.className = 'source-move';
    add.setAttribute('aria-label', 'Ein Exemplar aus einer weiteren Quelle hinzufügen');
    fillSelect(add, '+ 1 aus weiterer Quelle …', missing.map((s) => ({ value: s.id, label: s.name })));
    add.addEventListener('change', () => run(() => changeFromCollection(printing, +1, add.value)));
    box.append(add);
  }
  box.append(errorEl);
  return details;
}

// ===== Anzeige =====

function renderSummary() {
  const cards = countOwnedCards(ownedEntries, quantities);
  const copies = totalCopies(quantities);
  // Suchfeld oder Filter schränken ein: "37 von 254 Karten · 60 von 424 Exemplaren"
  const shownCards = filteredEntries ? countOwnedCards(filteredEntries, quantities) : cards;
  if (filteredEntries && shownCards !== cards) {
    const shownCopies = countCopies(filteredEntries, quantities);
    el('collection-summary').textContent =
      `${formatNumber(shownCards)} von ${formatNumber(cards)} Karten · ` +
      `${formatNumber(shownCopies)} von ${formatNumber(copies)} Exemplaren`;
  } else {
    el('collection-summary').textContent =
      `${formatNumber(cards)} verschiedene ${cards === 1 ? 'Karte' : 'Karten'} · ` +
      `${formatNumber(copies)} ${copies === 1 ? 'Exemplar' : 'Exemplare'}`;
  }
  // Wert der angezeigten Karten (Cardmarket-Trend), nur wenn Preise geladen sind
  const value = collectionValue(filteredEntries ?? ownedEntries, quantities, getPriceOf);
  const text = valueText(value.total, value.unpriced, value.priced > 0);
  if (text) el('collection-summary').textContent += ` · Wert ${text}`;

  // Keine stillen Fehler: Einträge ohne passende Kartendaten sichtbar melden
  const unknown = findUnknownPrintings(entries, quantities);
  const warning = el('collection-warning');
  warning.hidden = unknown.length === 0;
  warning.textContent = (unknown.length === 1
    ? 'Achtung: 1 Sammlungseintrag gehört zu einem Druck, der in den Kartendaten fehlt, und wird'
    : `Achtung: ${formatNumber(unknown.length)} Sammlungseinträge gehören zu Drucken, die in den Kartendaten fehlen, und werden`) +
    ' hier nicht angezeigt. Aktualisiere die Kartendaten in den Einstellungen.';
}

// Hinweis über der Liste, solange eine Herkunft gewählt ist: Die Anzahlen zählen dann nur
// diese Herkunft (die Suche zählt immer alle). Sichtbar auch bei zugeklapptem Filter.
function renderSourceHint() {
  const select = el('collection-source-filter');
  const hint = el('collection-source-hint');
  hint.hidden = select.value === '';
  if (hint.hidden) {
    hint.replaceChildren();
    return;
  }
  const label = select.selectedOptions[0]?.textContent ?? '';
  const reset = make('button', 'source-filter-reset', 'Alle zeigen');
  reset.type = 'button';
  reset.addEventListener('click', () => {
    select.value = '';
    // Wie eine Auswahl von Hand: Anzahlen neu berechnen, Filter-Knopf aktualisieren
    select.dispatchEvent(new Event('change'));
  });
  hint.replaceChildren(
    make('span', 'source-filter-text', `Nur Herkunft „${label}“: Anzahlen zählen nur diese Exemplare.`),
    reset
  );
}

function render() {
  filteredEntries = null;
  renderSummary();
  renderSourceHint();

  if (entries.length === 0 && quantities.size > 0) {
    showStatus('Keine Kartendaten vorhanden. Lade sie in den Einstellungen, um deine Sammlung zu sehen.');
    el('collection-results').replaceChildren();
    el('collection-more').hidden = true;
    return;
  }

  if (ownedEntries.length === 0 && el('collection-source-filter').value) {
    showStatus('Aus dieser Herkunft ist keine Karte in deiner Sammlung.');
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

  const { results, nameCount } = searchEntries(ownedEntries, {
    search: el('collection-query').value,
    ...filters.criteria(),
  });
  filteredEntries = results;
  renderSummary();   // oben die gefilterte Anzahl zeigen
  const filter = el('collection-source-filter').value;
  const shown = results.slice(0, visibleLimit);

  el('collection-results').replaceChildren(...withTextMatchDivider(shown.map((entry) =>
    renderCardItem(entry, {
      quantities,
      isExpanded: entry.card.id === expandedCardId,
      onToggle: () => {
        expandedCardId = entry.card.id === expandedCardId ? null : entry.card.id;
        render();
      },
      source: 'collection',
      onChange: renderSummary, // Zusammenfassung oben sofort mitzählen
      // Bei einer Gruppe (z. B. "alle Booster-Displays") ist unklar, welche Quelle sich ändern
      // soll. Dann nur über die Aufschlüsselung darunter ändern.
      editable: !filter.startsWith('group:'),
      changeFn: changeWithUndo,
      renderExtra: renderSourceBreakdown,
    })
  ), nameCount, results.length));

  showStatus(results.length === 0 ? 'Keine Karte in deiner Sammlung passt zum Suchbegriff oder Filter.' : '');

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
  // Bei jeder Änderung an Suchfeld oder Filtern: wieder bei den ersten 100 Treffern anfangen
  const onFilterChange = () => {
    visibleLimit = PAGE_SIZE;
    render();
  };
  el('collection-query').addEventListener('input', onFilterChange);
  filters = createCardFilters(el('collection-filters'), onFilterChange, {
    queryInput: el('collection-query'),
    extras: [el('collection-source-filter')],   // Herkunft: nur in der Sammlung
    ownedOf: (entry) => countOwned(entry.printings, quantities),   // Sortieren nach Anzahl
  });

  el('collection-source-filter').addEventListener('change', () => {
    visibleLimit = PAGE_SIZE;
    applySourceFilter();
    render();
  });

  // Quellen geändert (angelegt, umbenannt, gelöscht, Abgleich) → beim nächsten Anzeigen neu laden
  window.addEventListener('sources-changed', () => {
    collectionDirty = true;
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
