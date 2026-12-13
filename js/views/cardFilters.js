// cardFilters.js – gemeinsame Filter für Kartenlisten: Auswahllisten (Set, Typ, Seltenheit, Element)
// und ein Suchfeld für den Kartentext (Regeltext, Keywords wie "submerge", Untertypen, eigene Schlagworte).
// Wird von "Suche → Suchen" und "Sammlung → Karten" benutzt, damit beide immer
// dieselben Filter haben. Ein neuer Filter kommt nur hier in die Liste FILTERS.
// Die eigentliche Filterlogik steht in logic/filter.js (filterEntries).

import { getFilterOptions } from '../logic/filter.js';
import { elementLabel } from './cardList.js';
import { fillSelect } from './ui.js';
import { loadCardTags, getTagMap } from './cardTags.js';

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
    key: 'type', label: 'Typ', all: 'Alle Typen',
    options: ({ types }) => types.map((type) => ({ value: type, label: type })),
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

// Baut die Filter in den Platzhalter container.
// onChange wird bei jeder geänderten Auswahl und jeder Eingabe im Textfeld aufgerufen.
// Rückgabe:
//   fill(entries)  – Auswahllisten aus diesen Karten füllen (bisherige Auswahl bleibt, falls möglich)
//   criteria()     – gewählte Werte, z. B. { setCode: 'ALP', rarity: '', element: 'fire', text: 'submerge' }
//   isActive()     – ist mindestens ein Filter gesetzt?
export function createCardFilters(container, onChange) {
  container.classList.add('card-filters');

  const row = document.createElement('div');
  row.className = 'filter-row';
  const selects = FILTERS.map((filter) => {
    const select = document.createElement('select');
    select.setAttribute('aria-label', filter.label);
    select.addEventListener('change', onChange);
    return select;
  });
  row.replaceChildren(...selects);

  // Suche im Kartentext: eigenes Feld, damit die Namenssuche schnell und eindeutig bleibt
  const textInput = document.createElement('input');
  textInput.type = 'search';
  textInput.placeholder = 'Kartentext oder Schlagwort …';
  textInput.setAttribute('aria-label', 'Im Kartentext suchen');
  textInput.autocomplete = 'off';
  textInput.setAttribute('enterkeyhint', 'search');   // Android-Tastatur zeigt eine Lupe
  textInput.addEventListener('input', onChange);

  container.replaceChildren(row, textInput);

  // Eigene Schlagworte laden (einmal für alle Ansichten). Sind sie da oder haben sie sich
  // geändert, Liste neu zeichnen. Ausnahme: Änderung im Bearbeiten-Baustein, während kein
  // Kartentext gesucht wird. Dann ändert sich die Trefferliste nicht, und die aufgeklappte
  // Karte bleibt beim Eintippen weiterer Schlagworte offen und im Fokus.
  loadCardTags();
  window.addEventListener('card-tags-updated', (event) => {
    if (event.detail?.source === 'editor' && textInput.value.trim() === '') return;
    onChange();
  });

  return {
    fill(entries) {
      const options = getFilterOptions(entries);
      FILTERS.forEach((filter, i) => fillSelect(selects[i], filter.all, filter.options(options)));
    },
    criteria() {
      return {
        ...Object.fromEntries(FILTERS.map((filter, i) => [filter.key, selects[i].value])),
        text: textInput.value,
        tagsByCard: getTagMap(),   // das Kartentext-Feld findet auch eigene Schlagworte
      };
    },
    isActive() {
      return selects.some((select) => select.value !== '') || textInput.value.trim() !== '';
    },
  };
}
