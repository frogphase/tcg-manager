// cardFilters.js – gemeinsame Filterzeile (Set, Seltenheit, Element) für Kartenlisten.
// Wird von "Suche → Suchen" und "Sammlung → Karten" benutzt, damit beide immer
// dieselben Filter haben. Ein neuer Filter kommt nur hier in die Liste FILTERS.
// Die eigentliche Filterlogik steht in logic/filter.js (filterEntries).

import { getFilterOptions } from '../logic/filter.js';
import { elementLabel } from './cardList.js';
import { fillSelect } from './ui.js';

// Ein Eintrag pro Auswahlliste:
//   key     = Name des Kriteriums für filterEntries()
//   label   = Beschriftung für Screenreader
//   all     = Text des Eintrags "alle"
//   options = macht aus getFilterOptions() die Liste [{ value, label }]
const FILTERS = [
  {
    key: 'setCode', label: 'Set', all: 'Alle Sets',
    options: ({ sets }) => sets.map((set) => ({ value: set.code, label: set.name })),
  },
  {
    key: 'rarity', label: 'Seltenheit', all: 'Alle Seltenheiten',
    options: ({ rarities }) => rarities.map((rarity) => ({ value: rarity, label: rarity })),
  },
  {
    key: 'element', label: 'Element', all: 'Alle Elemente',
    options: ({ elements }) => elements.map((element) => ({ value: element, label: elementLabel(element) })),
  },
];

// Baut die Filterzeile in den Platzhalter container.
// onChange wird bei jeder geänderten Auswahl aufgerufen.
// Rückgabe:
//   fill(entries)  – Auswahllisten aus diesen Karten füllen (bisherige Auswahl bleibt, falls möglich)
//   criteria()     – gewählte Werte, z. B. { setCode: 'ALP', rarity: '', element: 'fire' }
//   isActive()     – ist mindestens ein Filter gesetzt?
export function createCardFilters(container, onChange) {
  container.classList.add('filter-row');

  const selects = FILTERS.map((filter) => {
    const select = document.createElement('select');
    select.setAttribute('aria-label', filter.label);
    select.addEventListener('change', onChange);
    return select;
  });
  container.replaceChildren(...selects);

  return {
    fill(entries) {
      const options = getFilterOptions(entries);
      FILTERS.forEach((filter, i) => fillSelect(selects[i], filter.all, filter.options(options)));
    },
    criteria() {
      return Object.fromEntries(FILTERS.map((filter, i) => [filter.key, selects[i].value]));
    },
    isActive() {
      return selects.some((select) => select.value !== '');
    },
  };
}
