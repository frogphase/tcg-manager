// tablePicker.js – Kartenauswahl am Tisch (tableView.js): Karten suchen, filtern und mit einem
// Tipp auf den Tisch legen. Liegt im Hochformat unter dem Tisch, im Querformat rechts daneben,
// damit man beim Aussuchen sieht, was schon da ist.
// Diese Datei speichert nichts. Sie meldet eine angetippte Karte über onAdd zurück.

import { searchEntries } from '../logic/filter.js';
import { canAddCopy, copiesInDeck, copyLimit, defaultSection } from '../logic/decks.js';
import { displayPrinting } from '../logic/sets.js';
import { imageUrl } from '../cardImages.js';
import { make, withTextMatchDivider } from './cardList.js';
import { createCardFilters } from './cardFilters.js';
import { openImageViewer } from './imageViewer.js';

const PAGE_SIZE = 60;   // so viele Treffer auf einmal

// state = { entries, tableCards, owned (Map card_id → Anzahl), quantities (Map printing_id → Anzahl) }
let state = null;
let onAdd = () => {};
let filters = null;
let filledFor = null;    // für welche entries die Filter gefüllt sind
let limit = PAGE_SIZE;
let ownedOnly = null;    // Auswahlliste "Alle Karten / Nur eigene"

const el = (id) => document.getElementById(id);

export const isPickerOpen = () => !el('table-picker').hidden;

export function setPickerOpen(open) {
  el('table-picker').hidden = !open;
  if (open) render();
}

// Neuer Stand vom Tisch. Nur sichtbar neu aufbauen; tileOnly = nur die Zahlen haben sich geändert.
export function setPickerState(newState) {
  const sameEntries = state?.entries === newState.entries;
  state = newState;
  if (!isPickerOpen()) return;
  if (sameEntries && filledFor === state.entries) refreshTiles();
  else render();
}

// Zeile über den Treffern, z. B. "Arctic Fox liegt auf dem Tisch (×2)" mit "Rückgängig"
export function showPickerFeedback(text, onUndo = null) {
  const feedback = el('table-picker-feedback');
  feedback.replaceChildren(text);
  if (!onUndo) return;
  const undo = make('button', 'link-button', 'Rückgängig');
  undo.type = 'button';
  undo.addEventListener('click', onUndo);
  feedback.append(' · ', undo);
}

function render() {
  if (!state) return;
  const status = el('table-picker-status');
  const list = el('table-picker-results');
  if (state.entries.length === 0) {
    const link = make('a', '', 'Optionen');
    link.href = '#einstellungen';
    status.replaceChildren('Noch keine Kartendaten vorhanden. Lade sie in den ', link, '.');
    list.replaceChildren();
    el('table-picker-more').hidden = true;
    return;
  }
  if (filledFor !== state.entries) {
    filledFor = state.entries;
    filters.fill(state.entries);
  }

  const pool = ownedOnly.value === 'owned'
    ? state.entries.filter((entry) => (state.owned.get(entry.card.id) ?? 0) > 0)
    : state.entries;
  const { results, nameCount } = searchEntries(pool, {
    search: el('table-picker-query').value,
    ...filters.criteria(),
  });
  const shown = results.slice(0, limit);
  list.replaceChildren(...withTextMatchDivider(shown.map(renderTile), nameCount, results.length));
  status.textContent = results.length === 0 ? 'Keine Karte gefunden. Suchbegriff oder Filter ändern.'
    : `${results.length.toLocaleString('de-DE')} ${results.length === 1 ? 'Karte' : 'Karten'}` +
      ' · Antippen legt hin, gedrückt halten zeigt groß';
  const remaining = results.length - shown.length;
  el('table-picker-more').hidden = remaining <= 0;
  el('table-picker-more').textContent = `Weitere anzeigen (${remaining.toLocaleString('de-DE')} übrig)`;
}

// Eine Karte in der Auswahl: Bild, darunter der Name
function renderTile(entry) {
  const { card } = entry;
  const printing = displayPrinting({ printings: entry.printings }, state.quantities);
  const isSite = defaultSection(card) === 'atlas';

  const button = make('button', 'picker-card');
  button.type = 'button';
  const picture = make('span', 'picker-picture');
  const url = imageUrl(printing, 'small');
  if (url) {
    const img = document.createElement('img');
    img.crossOrigin = 'anonymous';   // für den Offline-Speicher, siehe cardList.js
    img.loading = 'lazy';
    img.decoding = 'async';
    img.draggable = false;
    img.alt = '';
    if (isSite) {
      img.addEventListener('load', () => {
        img.classList.add(img.naturalHeight > img.naturalWidth ? 'is-turned' : 'is-wide');
      });
    }
    img.addEventListener('error', () => img.remove());
    img.src = url;
    picture.append(img);
  }
  button.append(picture, make('span', 'picker-name', card.name));

  button.addEventListener('click', () => onAdd(card));
  // Gedrückt halten (Handy) oder rechte Maustaste: Karte groß ansehen, ohne sie hinzulegen
  button.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    openImageViewer({ smallUrl: url, largeUrl: imageUrl(printing, 'large'), caption: card.name });
  });

  const item = make('li', 'picker-item');
  item.append(button);
  item.refresh = () => {
    const onTable = copiesInDeck(state.tableCards, card.id);
    const have = state.owned.get(card.id) ?? 0;
    const canAdd = canAddCopy(state.tableCards, card);
    const max = copyLimit(card);
    picture.querySelectorAll('.picker-count, .picker-owned').forEach((badge) => badge.remove());
    if (onTable > 0) picture.append(make('span', 'picker-count', `×${onTable}`));
    picture.append(make('span', have > 0 ? 'picker-owned' : 'picker-owned is-missing',
      have > 0 ? `hab ${have}` : 'fehlt'));
    button.disabled = !canAdd;
    button.setAttribute('aria-label', `${card.name} hinlegen. Auf dem Tisch: ${onTable}` +
      `${!canAdd && max !== undefined ? ` (höchstens ${max})` : ''}. In meiner Sammlung: ${have}`);
  };
  item.refresh();
  return item;
}

// Nur Zahlen und Sperren erneuern, damit Bilder und Scroll-Position bleiben
function refreshTiles() {
  for (const item of el('table-picker-results').children) item.refresh?.();
}

export function initTablePicker({ onAdd: addCallback, onClose }) {
  onAdd = addCallback;

  ownedOnly = document.createElement('select');
  ownedOnly.setAttribute('aria-label', 'Besitz');
  for (const [value, label] of [['', 'Alle Karten'], ['owned', 'Nur eigene Karten']]) {
    const option = make('option', '', label);
    option.value = value;
    ownedOnly.append(option);
  }

  const restart = () => {
    limit = PAGE_SIZE;
    if (isPickerOpen()) render();
  };
  const query = el('table-picker-query');
  const scroller = el('table-picker').querySelector('.table-picker-scroll');
  query.addEventListener('input', () => {
    restart();
    scroller.scrollTop = 0;
  });
  // Eingabetaste: Handy-Tastatur schließen, damit man die Treffer sieht
  query.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') query.blur();
  });
  ownedOnly.addEventListener('change', restart);
  filters = createCardFilters(el('table-picker-filters'), restart, { queryInput: query, extras: [ownedOnly] });
  // Der Filter-Bereich klappt über den Treffern auf: dorthin blättern
  query.parentElement.querySelector('button').addEventListener('click', () => { scroller.scrollTop = 0; });
  el('table-picker-more').addEventListener('click', () => {
    limit += PAGE_SIZE;
    render();
  });
  el('table-picker-close').addEventListener('click', onClose);
}
