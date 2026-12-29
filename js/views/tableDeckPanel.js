// tableDeckPanel.js – "Zum Deck machen" am Tisch (tableView.js): aus allen Karten auf dem Tisch
// ein neues Deck anlegen oder das Deck aktualisieren, mit dem der Tisch verbunden ist.
// Überschrieben wird ein Deck nur auf ausdrücklichen Wunsch, vorher steht hier, was sich ändert.
// Diese Datei speichert nichts, das macht tableView.js über die Rückrufe onCreate, onUpdate, onRestore.

import { checkDeck, problemText, MAX_DECK_NAME_LENGTH } from '../logic/decks.js';
import { deckChanges, sameCards } from '../logic/table.js';
import { make } from './cardList.js';
import { showMessage } from './ui.js';

let state = null;        // { table, deck (oder null), cardsById }
let callbacks = {};
let isBusy = false;      // es wird gerade gespeichert

const el = (id) => document.getElementById(id);

export const isDeckPanelOpen = () => !el('table-deck-panel').hidden;

export function setDeckPanelOpen(open) {
  el('table-deck-panel').hidden = !open;
  if (!open || !state) return;
  showForm();
  el('table-deck-name').value = suggestName();
  render();
}

// Neuer Stand vom Tisch. Den eingetippten Namen nicht anfassen.
export function setDeckPanelState(newState) {
  state = newState;
  if (isDeckPanelOpen()) render();
}

function showForm() {
  el('table-deck-form').hidden = false;
  el('table-deck-done').hidden = true;
  showMessage(el('table-deck-message'), '');
}

function suggestName() {
  const { table, deck } = state;
  // Zweites Deck aus demselben Tisch: nicht genauso nennen wie das erste
  if (deck && deck.name === table.name) return `${deck.name.slice(0, MAX_DECK_NAME_LENGTH - 2)} 2`;
  return table.name.replace(/^Tisch vom /, 'Deck vom ');
}

function render() {
  const { table, deck, cardsById } = state;
  const { problems } = checkDeck(table.cards, cardsById);
  el('table-deck-problems').replaceChildren(...problems.map((p) => make('li', '', problemText(p))));
  el('table-deck-check').hidden = problems.length === 0;

  const isSame = Boolean(deck) && sameCards(table.cards, deck.cards);
  el('table-deck-source').hidden = !deck;
  el('table-deck-update').hidden = isSame;
  el('table-deck-changes').hidden = isSame;
  if (deck) {
    el('table-deck-source-text').textContent = isSame
      ? `Das Deck „${deck.name}“ hat schon genau diese Karten.`
      : `Oder das Deck „${deck.name}“ auf diesen Stand bringen:`;
    const { added, removed } = deckChanges(table.cards, deck.cards, cardsById);
    const line = (label, list) => make('li', '',
      `${label}: ${list.map((c) => `${c.quantity}× ${c.name}`).join(', ')}`);
    const lines = [];
    if (added.length > 0) lines.push(line('Kommt dazu', added));
    if (removed.length > 0) lines.push(line('Fällt weg', removed));
    el('table-deck-changes').replaceChildren(...lines);
  }
  setBusy(isBusy);
}

function setBusy(busy) {
  isBusy = busy;
  const isEmpty = !state || state.table.cards.length === 0;
  el('table-deck-create').disabled = busy || isEmpty;
  el('table-deck-update').disabled = busy || isEmpty;
  el('table-deck-restore').disabled = busy;
}

// Führt eine Aktion aus. Schutz vor doppeltem Tippen, Fehler sichtbar im Bereich.
async function run(action) {
  if (isBusy || !state) return;
  setBusy(true);
  const message = el('table-deck-message');
  showMessage(message, '');
  try {
    await action();
  } catch (error) {
    console.error('Deck konnte nicht gespeichert werden:', error);
    showMessage(message, `Speichern fehlgeschlagen: ${error.message}`, 'error');
  } finally {
    setBusy(false);
  }
}

function showDone(text, deckId, canRestore) {
  el('table-deck-form').hidden = true;
  el('table-deck-done').hidden = false;
  el('table-deck-done-text').textContent = text;
  el('table-deck-open').href = `#decks/${encodeURIComponent(deckId)}`;
  el('table-deck-restore').hidden = !canRestore;
}

export function initDeckPanel(newCallbacks) {
  callbacks = newCallbacks;
  el('table-deck-name').maxLength = MAX_DECK_NAME_LENGTH;
  el('table-deck-create-form').addEventListener('submit', (event) => {
    event.preventDefault();
    run(async () => {
      const deck = await callbacks.onCreate(el('table-deck-name').value);
      showDone(`Deck „${deck.name}“ ist angelegt. Der Tisch bleibt stehen, du kannst weiterbasteln.`, deck.id, false);
    });
  });
  el('table-deck-update').addEventListener('click', () => run(async () => {
    const deck = await callbacks.onUpdate();
    showDone(`Deck „${deck.name}“ ist aktualisiert.`, deck.id, true);
  }));
  el('table-deck-restore').addEventListener('click', () => run(async () => {
    await callbacks.onRestore();
    showForm();
    showMessage(el('table-deck-message'), 'Das Deck hat wieder seine vorherigen Karten.', 'success');
  }));
  el('table-deck-close').addEventListener('click', callbacks.onClose);
}
