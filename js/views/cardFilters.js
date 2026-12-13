// cardFilters.js – gemeinsame Filter für Kartenlisten: Auswahllisten (Set, Typ, Seltenheit, Element)
// und ein Suchfeld für den Kartentext (Regeltext, Keywords wie "submerge", Untertypen, eigene Schlagworte).
// Wird von "Suche → Suchen", "Sammlung → Karten" und "Deck → Hinzufügen" benutzt, damit alle
// dieselben Filter haben. Ein neuer Filter kommt nur hier in die Liste FILTERS.
// Die Filter sind einklappbar: Neben dem Namensfeld steht ein Knopf "Filter (2)", der zeigt,
// wie viele Filter gesetzt sind. Zugeklappt bleibt am Handy Platz für die Trefferliste.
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
// options:
//   queryInput – das Namensfeld der Ansicht; der Knopf "Filter" kommt rechts daneben
//   extras     – weitere Auswahllisten der Ansicht (z. B. Herkunft in der Sammlung). Sie wandern
//                mit in den einklappbaren Bereich und zählen mit. Ihre eigenen "change"-Listener
//                bleiben in der Ansicht; "Zurücksetzen" löst bei ihnen ein "change" aus.
// Rückgabe:
//   fill(entries)  – Auswahllisten aus diesen Karten füllen (bisherige Auswahl bleibt, falls möglich)
//   criteria()     – gewählte Werte, z. B. { setCode: 'ALP', rarity: '', element: 'fire', text: 'submerge' }
//   isActive()     – ist mindestens ein Filter gesetzt?
//   reset()        – alle Filter leeren, ohne onChange aufzurufen (z. B. beim Öffnen eines anderen Decks)
export function createCardFilters(container, onChange, { queryInput = null, extras = [] } = {}) {
  container.classList.add('card-filters');

  const row = document.createElement('div');
  row.className = 'filter-row';
  const selects = FILTERS.map((filter) => {
    const select = document.createElement('select');
    select.setAttribute('aria-label', filter.label);
    select.addEventListener('change', () => {
      updateToggle();
      onChange();
    });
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
  textInput.addEventListener('input', () => {
    updateToggle();
    onChange();
  });

  // Zusätzliche Auswahllisten der Ansicht: nur die Anzeige auf dem Knopf aktualisieren
  for (const extra of extras) {
    extra.addEventListener('change', updateToggle);
  }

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
  panel.append(row, textInput, ...extras, resetButton);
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

  // Wie viele Filter sind gesetzt? (Leere Textfelder und "Alle …" zählen nicht)
  function activeCount() {
    return [...selects, ...extras].filter((select) => select.value !== '').length +
      (textInput.value.trim() !== '' ? 1 : 0);
  }

  // Beschriftung des Knopfs: "Filter", "Filter (2)"; Pfeil zeigt auf- oder zugeklappt
  function updateToggle() {
    const count = activeCount();
    toggle.textContent = `${count > 0 ? `Filter (${count})` : 'Filter'} ${panel.hidden ? '▾' : '▴'}`;
    toggle.classList.toggle('has-active', count > 0);
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    resetButton.hidden = count === 0;
  }

  function reset() {
    [...selects, ...extras].forEach((select) => { select.value = ''; });
    textInput.value = '';
    updateToggle();
  }

  updateToggle();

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
      updateToggle();   // eine Auswahl kann beim Füllen weggefallen sein
    },
    criteria() {
      return {
        ...Object.fromEntries(FILTERS.map((filter, i) => [filter.key, selects[i].value])),
        text: textInput.value,
        tagsByCard: getTagMap(),   // das Kartentext-Feld findet auch eigene Schlagworte
      };
    },
    isActive() {
      return activeCount() > 0;
    },
    reset,
  };
}
