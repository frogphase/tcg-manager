// cardFilters.js – gemeinsame Filter für Kartenlisten: Set, Typ, Seltenheit, Element.
// Jeder Filter ist eine Reihe Tipp-Knöpfe (antippen = an, nochmal = aus). Mehrere Knöpfe in
// einem Filter heißen "eins davon reicht" (z. B. Fire oder Water).
// Name, Kartentext und Schlagworte sucht das gemeinsame Suchfeld der Ansicht (queryInput),
// siehe searchEntries in logic/filter.js.
// Wird von "Suche → Suchen", "Sammlung → Karten" und "Deck → Hinzufügen" benutzt, damit alle
// dieselben Filter haben. Ein neuer Filter kommt nur hier in die Liste FILTERS.
// Die Filter sind einklappbar: Neben dem Namensfeld steht ein Knopf "Filter (2)", der zeigt,
// wie viele Filter gesetzt sind. Zugeklappt bleibt am Handy Platz für die Trefferliste.
// Ganz oben steht der Knopf "★ Nur Favoriten" (Karten mit Stern, siehe logic/tags.js).
// Die eigentliche Filterlogik steht in logic/filter.js (filterEntries).

import { getFilterOptions } from '../logic/filter.js';
import { elementLabel } from './cardList.js';
import { loadCardTags, getTagMap } from './cardTags.js';
import { loadPrices, getPriceOf } from './cardPrices.js';
import { SORT_KEYS, SORT_LABELS } from '../logic/sort.js';
import { cheapestCardPrices } from '../logic/prices.js';

// Ein Eintrag pro Filter:
//   key     = Name des Kriteriums für filterEntries() (Wert: Liste der gewählten Werte)
//   label   = Überschrift der Knopfreihe
//   options = macht aus getFilterOptions() die Liste [{ value, label }]
// Reihenfolge = Reihenfolge im Filterbereich: oft benutzte zuerst, Sets (lange Namen) zuletzt
const FILTERS = [
  {
    key: 'element', label: 'Element',
    options: ({ elements }) => elements.map((element) => ({ value: element, label: elementLabel(element) })),
  },
  {
    key: 'type', label: 'Typ',
    options: ({ types }) => types.map((type) => ({ value: type, label: type })),
  },
  {
    key: 'rarity', label: 'Seltenheit',
    options: ({ rarities }) => rarities.map((rarity) => ({ value: rarity, label: rarity })),
  },
  {
    key: 'setCode', label: 'Set',
    options: ({ sets }) => sets.map((set) => ({ value: set.code, label: set.name })),
  },
];

// Baut die Filter in den Platzhalter container.
// onChange wird bei jedem Tipp auf einen Filterknopf aufgerufen.
// options:
//   queryInput – das Suchfeld der Ansicht; der Knopf "Filter" kommt rechts daneben
//   extras     – weitere Auswahllisten der Ansicht (z. B. Herkunft in der Sammlung). Sie wandern
//                mit in den einklappbaren Bereich und zählen mit. Ihre eigenen "change"-Listener
//                bleiben in der Ansicht; "Zurücksetzen" löst bei ihnen ein "change" aus.
// Rückgabe:
//   fill(entries)  – Knöpfe aus diesen Karten bauen (bisherige Auswahl bleibt, falls möglich)
//   criteria()     – gewählte Werte, z. B. { setCode: ['ALP'], rarity: [], element: ['Fire', 'Water'], tagsByCard, favoritesOnly }
//   isActive()     – ist mindestens ein Filter gesetzt?
//   reset()        – alle Filter leeren, ohne onChange aufzurufen (z. B. beim Öffnen eines anderen Decks)
// Im Bereich steht außerdem die Auswahl "Sortieren" (siehe sortEntries in logic/sort.js).
// Sie zählt nicht als Filter und bleibt beim Zurücksetzen erhalten. ownedOf = (entry) → Anzahl im
// Besitz; nur wenn die Ansicht sie mitgibt (Sammlung), gibt es "Anzahl, meiste zuerst".
export function createCardFilters(container, onChange, { queryInput = null, extras = [], ownedOf = null } = {}) {
  container.classList.add('card-filters');

  // Pro Filter: Überschrift und eine Reihe Knöpfe. selected[i] = gewählte Werte des Filters i
  const selected = FILTERS.map(() => new Set());
  const chipRows = FILTERS.map((filter) => {
    const chips = document.createElement('div');
    chips.className = 'chip-row';
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', filter.label);
    return chips;
  });
  const groups = FILTERS.map((filter, i) => {
    const group = document.createElement('div');
    group.className = 'chip-group';
    const title = document.createElement('div');
    title.className = 'chip-group-title';
    title.textContent = filter.label;
    group.append(title, chipRows[i]);
    return group;
  });

  // Knöpfe eines Filters neu bauen. Nicht mehr vorhandene Werte fallen aus der Auswahl.
  function buildChips(i, options) {
    const values = new Set(options.map((option) => option.value));
    for (const value of selected[i]) {
      if (!values.has(value)) selected[i].delete(value);
    }
    chipRows[i].replaceChildren(...options.map(({ value, label }) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.textContent = label;   // textContent: Werte aus den Daten nie als HTML
      chip.setAttribute('aria-pressed', String(selected[i].has(value)));
      chip.addEventListener('click', () => {
        if (selected[i].has(value)) selected[i].delete(value);
        else selected[i].add(value);
        chip.setAttribute('aria-pressed', String(selected[i].has(value)));
        updateToggle();
        onChange();
      });
      return chip;
    }));
    groups[i].hidden = options.length === 0;
  }

  // Knopf "★ Nur Favoriten": ein einzelner Tipp-Knopf (an/aus), immer sichtbar
  let favoritesOnly = false;
  const favoriteChip = document.createElement('button');
  favoriteChip.type = 'button';
  favoriteChip.className = 'chip';
  favoriteChip.textContent = '★ Nur Favoriten';
  favoriteChip.setAttribute('aria-pressed', 'false');
  favoriteChip.addEventListener('click', () => {
    favoritesOnly = !favoritesOnly;
    favoriteChip.setAttribute('aria-pressed', String(favoritesOnly));
    updateToggle();
    onChange();
  });
  const favoriteRow = document.createElement('div');
  favoriteRow.className = 'chip-row';
  favoriteRow.append(favoriteChip);
  const favoriteGroup = document.createElement('div');
  favoriteGroup.className = 'chip-group';
  favoriteGroup.append(favoriteRow);

  // Zusätzliche Auswahllisten der Ansicht: nur die Anzeige auf dem Knopf aktualisieren
  for (const extra of extras) {
    extra.addEventListener('change', updateToggle);
  }

  // Auswahl "Sortieren"
  const sortSelect = document.createElement('select');
  sortSelect.className = 'sort-select';
  for (const key of SORT_KEYS) {
    if (key === 'owned' && !ownedOf) continue;
    const option = document.createElement('option');
    option.value = key;
    option.textContent = SORT_LABELS[key];
    sortSelect.append(option);
  }
  sortSelect.addEventListener('change', () => {
    updateToggle();
    onChange();
  });
  const sortLabel = document.createElement('label');
  sortLabel.className = 'field sort-field';
  sortLabel.append('Sortieren', sortSelect);

  // Preis einer Karte zum Sortieren: ihr günstigster Standard-Druck (wie beim Deckwert)
  const priceOf = (entry) => cheapestCardPrices(entry.printings, getPriceOf).get(entry.card.id) ?? null;

  const resetButton = document.createElement('button');
  resetButton.type = 'button';
  resetButton.className = 'filter-reset';
  resetButton.textContent = 'Filter zurücksetzen';
  resetButton.addEventListener('click', () => {
    const changedExtras = extras.filter((extra) => extra.value !== '');
    reset();
    // Die Ansicht reagiert auf ihre eigenen Listen selbst (z. B. Herkunft neu berechnen)
    changedExtras.forEach((extra) => extra.dispatchEvent(new Event('change')));
    onChange();
  });

  // Einklappbarer Bereich mit allen Filtern. Startet zugeklappt.
  const panel = document.createElement('div');
  panel.className = 'filter-panel';
  panel.id = `${container.id || 'card'}-filter-panel`;
  panel.hidden = true;
  panel.append(sortLabel, favoriteGroup, ...groups, ...extras, resetButton);
  container.replaceChildren(panel);

  // Knopf "Filter" neben dem Namensfeld (ohne Namensfeld: über dem Bereich)
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'filter-toggle';
  toggle.setAttribute('aria-controls', panel.id);
  toggle.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    updateToggle();
  });
  if (queryInput) {
    // Namensfeld und Knopf in eine gemeinsame Zeile setzen
    const queryRow = document.createElement('div');
    queryRow.className = 'query-row';
    queryInput.replaceWith(queryRow);
    queryRow.append(queryInput, toggle);
  } else {
    container.prepend(toggle);
  }

  // Wie viele Knöpfe sind an (plus gesetzte Zusatzlisten wie die Herkunft)?
  function activeCount() {
    return selected.reduce((sum, set) => sum + set.size, 0) + (favoritesOnly ? 1 : 0) +
      extras.filter((select) => select.value !== '').length;
  }

  // Beschriftung des Knopfs: "Filter", "Filter (2)"; Pfeil zeigt auf- oder zugeklappt
  function updateToggle() {
    const count = activeCount();
    // Andere Sortierung als "Name": kleiner Pfeil ⇅ auf dem Knopf, damit man es nicht vergisst
    const sorted = sortSelect.value !== 'name';
    toggle.textContent = `${count > 0 ? `Filter (${count})` : 'Filter'}${sorted ? ' ⇅' : ''} ${panel.hidden ? '▾' : '▴'}`;
    toggle.title = sorted ? `Sortiert: ${SORT_LABELS[sortSelect.value]}` : '';
    toggle.classList.toggle('has-active', count > 0 || sorted);
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    resetButton.hidden = count === 0;
  }

  function reset() {
    selected.forEach((set) => set.clear());
    favoritesOnly = false;
    favoriteChip.setAttribute('aria-pressed', 'false');
    chipRows.forEach((chips) => {
      chips.querySelectorAll('.chip').forEach((chip) => chip.setAttribute('aria-pressed', 'false'));
    });
    extras.forEach((select) => { select.value = ''; });
    updateToggle();
  }

  updateToggle();

  // Eigene Schlagworte laden (einmal für alle Ansichten). Sind sie da oder haben sie sich
  // geändert, Liste neu zeichnen. Ausnahme: Änderung im Bearbeiten-Baustein, während kein
  // gesucht wird. Dann ändert sich die Trefferliste nicht, und die aufgeklappte
  // Karte bleibt beim Eintippen weiterer Schlagworte offen und im Fokus.
  loadCardTags();
  window.addEventListener('card-tags-updated', (event) => {
    if (event.detail?.source === 'editor' && (queryInput?.value ?? '').trim() === '') return;
    onChange();
  });

  // Kartenpreise laden (einmal für alle Ansichten); sind sie da oder neu, Liste neu zeichnen,
  // damit die aufgeklappte Karte die Preise zeigt.
  loadPrices();
  window.addEventListener('prices-updated', () => onChange());

  return {
    fill(entries) {
      const options = getFilterOptions(entries);
      FILTERS.forEach((filter, i) => buildChips(i, filter.options(options)));
      updateToggle();   // eine Auswahl kann beim Füllen weggefallen sein
    },
    criteria() {
      return {
        ...Object.fromEntries(FILTERS.map((filter, i) => [filter.key, [...selected[i]]])),
        tagsByCard: getTagMap(),   // das Suchfeld findet auch eigene Schlagworte
        favoritesOnly,
        sort: { key: sortSelect.value, priceOf, ownedOf: ownedOf ?? (() => 0) },
      };
    },
    isActive() {
      return activeCount() > 0;
    },
    reset,
  };
}
