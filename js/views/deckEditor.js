// deckEditor.js – die drei Reiter der Deckseite:
// - Karten:      Inhalt des Decks nach Bereichen, Anzahl mit −/+, ⇄ verschiebt in die Collection
// - Hinzufügen:  Karten suchen und ins Deck legen
// - Fehlt mir:   Karten des Decks, die ich nicht (oft genug) besitze
// - Statistik:   Kostenkurve, Schwellen pro Element, Kartentypen
//
// Diese Datei speichert nichts selbst. Sie bekommt den aktuellen Stand von deckView.js
// (setEditorState) und meldet jede Änderung der Kartenliste über onCardsChange zurück.
// deckView.js speichert dann und ruft setEditorState mit dem neuen Stand auf.

import { searchEntries } from '../logic/filter.js';
import {
  groupDeckCards, changeDeckCard, moveDeckCard, moveTarget, canAddCopy, copyLimit,
  copiesInDeck, defaultSection, missingCards, SECTION_LABELS,
} from '../logic/decks.js';
import { compareText } from '../logic/sort.js';
import { make, cardDetailsText, withTextMatchDivider } from './cardList.js';
import { showMessage } from './ui.js';
import { copyDeckList, renderDeckStats } from './deckParts.js';
import { createCardFilters } from './cardFilters.js';
import { getPriceOf } from './cardPrices.js';
import { cheapestCardPrices, cardListValue, valueText, formatEuro } from '../logic/prices.js';

const ADD_PAGE_SIZE = 50;   // so viele Suchtreffer auf einmal

// state = { deck, cardsById, entries, owned }
//   entries = Sucheinträge (buildSearchEntries) ohne Spielmarken
//   owned   = Map card_id → Anzahl in meiner Sammlung
let state = null;
let onCardsChange = () => {};
let activeTab = 'cards';
let addLimit = ADD_PAGE_SIZE;
let filterOptionsFor = null;   // für welche entries die Auswahllisten gefüllt sind
let filters = null;            // dieselben Filter wie in der Suche, siehe cardFilters.js

const el = (id) => document.getElementById(id);
const formatNumber = (n) => n.toLocaleString('de-DE');

// ===== Gemeinsame Bausteine =====

// Kleiner quadratischer Button (−, +, ⇄)
function smallButton(label, ariaLabel, onClick, extraClass = '') {
  const button = make('button', `qty-button ${extraClass}`.trim(), label);
  button.type = 'button';
  button.setAttribute('aria-label', ariaLabel);
  button.title = ariaLabel;
  button.addEventListener('click', onClick);
  return button;
}

// Wie viele Exemplare dieser Karte fehlen mir für das Deck?
function missingFor(cardId) {
  const needed = copiesInDeck(state.deck.cards, cardId);
  return Math.max(0, needed - (state.owned.get(cardId) ?? 0));
}

// Hinweis mit Link zu den Einstellungen, wenn keine Kartendaten da sind
function cardDataHint(element, before) {
  const link = make('a', '', 'Einstellungen');
  link.href = '#einstellungen';
  element.replaceChildren(before, link, '.');
}

// Preis je Karte des Decks (günstigster Druck). Neu berechnet bei jedem Aufbau; das geht schnell.
function cardPrices() {
  return cheapestCardPrices(state.entries.flatMap((entry) => entry.printings), getPriceOf);
}

// ===== Reiter umschalten =====

function showTab(tab) {
  activeTab = tab;
  render();
}

function render() {
  if (!state) return;
  for (const tab of document.querySelectorAll('#deck-content .tab')) {
    const selected = tab.dataset.tab === activeTab;
    tab.setAttribute('aria-selected', String(selected));
    el(tab.getAttribute('aria-controls')).hidden = !selected;
  }
  // Nur den sichtbaren Reiter aufbauen, die anderen beim Umschalten
  if (activeTab === 'cards') renderCardsTab();
  if (activeTab === 'add') renderAddTab();
  if (activeTab === 'missing') renderMissingTab();
  if (activeTab === 'stats') renderDeckStats(el('deck-stats'), state.deck.cards, state.cardsById);
}

// ===== Reiter "Karten" =====

function renderCardsTab() {
  const status = el('deck-cards-status');
  // Leeres Deck: nichts zu kopieren
  el('deck-copy-button').hidden = state.deck.cards.length === 0;
  if (state.deck.cards.length === 0) {
    const button = make('button', 'link-button', 'Hinzufügen');
    button.type = 'button';
    button.addEventListener('click', () => showTab('add'));
    status.replaceChildren('Noch keine Karten im Deck. Such dir welche unter ', button, '.');
    el('deck-sections').replaceChildren();
    return;
  }
  // Deckwert: je Karte der günstigste Druck (Cardmarket-Trend); leer, solange keine Preise geladen sind
  const value = cardListValue(state.deck.cards, cardPrices());
  const text = valueText(value.total, value.unpriced);
  status.textContent = text ? `Deckwert ${text}, je Karte der günstigste Druck.` : '';
  const groups = groupDeckCards(state.deck.cards, state.cardsById);
  el('deck-sections').replaceChildren(...groups.map(renderSection));
}

function renderSection(group) {
  const wrapper = make('div', 'deck-section');
  const list = make('ul', 'card-list');
  list.append(...group.rows.map(renderDeckRow));
  wrapper.append(
    make('h3', 'deck-section-title', `${SECTION_LABELS[group.section]} (${formatNumber(group.count)})`),
    list);
  return wrapper;
}

// Eine Zeile im Reiter "Karten". row = { card_id, section, quantity, card (oder null) }
function renderDeckRow(row) {
  const { card_id: cardId, section, card } = row;
  const name = card?.name ?? cardId;

  const info = make('div', 'deck-card-info');
  info.append(
    make('div', 'card-name', name),
    make('div', 'card-details', card ? cardDetailsText(card) : 'Unbekannte Karte'));
  const missing = missingFor(cardId);
  if (missing > 0) info.append(make('span', 'missing-badge', `fehlt ${missing}`));

  // state.deck.cards erst beim Antippen lesen: immer der neueste Stand
  const minus = smallButton('−', `Eins weniger: ${name}`,
    () => onCardsChange(changeDeckCard(state.deck.cards, cardId, section, -1)));
  const plus = smallButton('+', `Eins mehr: ${name}`,
    () => onCardsChange(changeDeckCard(state.deck.cards, cardId, section, +1)));
  plus.disabled = !card || !canAddCopy(state.deck.cards, card, section);

  const target = moveTarget(card, section);
  const moveLabel = target === 'collection'
    ? `Ein Exemplar in die Collection: ${name}`
    : `Ein Exemplar zurück ins ${SECTION_LABELS[target] ?? 'Deck'}: ${name}`;
  const move = smallButton('⇄', moveLabel,
    () => onCardsChange(moveDeckCard(state.deck.cards, cardId, section, target)), 'move-button');
  move.disabled = !target;

  const controls = make('div', 'qty-controls');
  controls.append(minus, make('span', 'qty', String(row.quantity)), plus, move);

  const item = make('li', 'deck-card-row');
  item.append(info, controls);
  return item;
}

// ===== Deckliste kopieren =====

function handleCopy() {
  copyDeckList(state.deck.cards, state.cardsById, el('deck-copy-message'), el('deck-copy-text'));
}

// ===== Reiter "Hinzufügen" =====

function fillFilterOptions() {
  if (filterOptionsFor === state.entries) return;
  filterOptionsFor = state.entries;
  filters.fill(state.entries);
}

function renderAddTab() {
  const status = el('deck-add-status');
  if (state.entries.length === 0) {
    status.className = 'list-status';
    cardDataHint(status, 'Noch keine Kartendaten vorhanden. Lade sie in den ');
    el('deck-add-results').replaceChildren();
    el('deck-add-more').hidden = true;
    return;
  }

  const { results, nameCount } = searchEntries(state.entries, {
    search: el('deck-add-query').value,
    ...filters.criteria(),
  });
  const shown = results.slice(0, addLimit);
  el('deck-add-results').replaceChildren(
    ...withTextMatchDivider(shown.map((entry) => renderAddRow(entry.card)), nameCount, results.length));

  status.className = 'list-status';
  status.textContent = results.length === 0 ? 'Keine Karte gefunden. Suchbegriff oder Filter ändern.'
    : results.length === 1 ? '1 Karte'
      : `${formatNumber(results.length)} Karten`;

  const remaining = results.length - shown.length;
  el('deck-add-more').hidden = remaining <= 0;
  el('deck-add-more').textContent = `Weitere anzeigen (${formatNumber(remaining)} übrig)`;
}

// Eine Zeile im Reiter "Hinzufügen": Name, Werte, "im Deck · besitze", [+]
function renderAddRow(card) {
  const inDeck = copiesInDeck(state.deck.cards, card.id);
  const have = state.owned.get(card.id) ?? 0;

  const info = make('div', 'deck-card-info');
  info.append(
    make('div', 'card-name', card.name),
    make('div', 'card-details', cardDetailsText(card)),
    make('div', 'deck-card-meta', `im Deck: ${inDeck} · besitze: ${have}`));

  const section = defaultSection(card);
  const plus = smallButton('+', `Ins Deck (${SECTION_LABELS[section]}): ${card.name}`,
    () => onCardsChange(changeDeckCard(state.deck.cards, card.id, section, +1)));
  plus.disabled = !canAddCopy(state.deck.cards, card, section);

  const controls = make('div', 'qty-controls');
  if (plus.disabled) {
    const max = copyLimit(card);
    controls.append(make('span', 'limit-hint', max !== undefined ? `max. ${max}` : 'voll'));
  }
  controls.append(plus);

  const item = make('li', 'deck-card-row');
  item.append(info, controls);
  return item;
}

// ===== Reiter "Fehlt mir" =====

function missingSummary(total, different) {
  if (total === 1) return 'Dir fehlt 1 Karte.';
  if (different === 1) return `Dir fehlen ${total} Exemplare einer Karte.`;
  return `Dir fehlen ${formatNumber(total)} Karten (${formatNumber(different)} verschiedene).`;
}

function renderMissingTab() {
  const summary = el('deck-missing-summary');
  summary.className = 'summary';
  const list = el('deck-missing-list');

  if (state.cardsById.size === 0) {
    cardDataHint(summary, 'Für diese Übersicht fehlen die Kartendaten. Lade sie in den ');
    list.replaceChildren();
    return;
  }
  if (state.deck.cards.length === 0) {
    summary.textContent = 'Das Deck ist noch leer.';
    list.replaceChildren();
    return;
  }

  const missing = missingCards(state.deck.cards, state.owned)
    .map((m) => ({ ...m, name: state.cardsById.get(m.card_id)?.name ?? m.card_id }))
    .sort((a, b) => compareText(a.name, b.name));

  if (missing.length === 0) {
    summary.className = 'summary success';
    summary.textContent = 'Du besitzt alle Karten dieses Decks.';
    list.replaceChildren();
    return;
  }

  const total = missing.reduce((sum, m) => sum + m.missing, 0);
  const prices = cardPrices();
  const value = cardListValue(missing.map((m) => ({ card_id: m.card_id, quantity: m.missing })), prices);
  const text = valueText(value.total, value.unpriced);
  summary.textContent = missingSummary(total, missing.length) + (text ? ` Kosten ${text}.` : '');
  list.replaceChildren(...missing.map((m) => {
    const info = make('div', 'deck-card-info');
    const price = prices.get(m.card_id);
    info.append(
      make('div', 'card-name', m.name),
      make('div', 'card-details',
        `brauche ${m.needed} · habe ${m.owned}${price !== undefined ? ` · je ${formatEuro(price)}` : ''}`));
    const item = make('li', 'deck-card-row');
    item.append(info, make('span', 'missing-badge', `fehlt ${m.missing}`));
    return item;
  }));
}

// ===== Schnittstelle zu deckView.js =====

// Neues Deck geöffnet: zurück auf "Karten", Suche und Filter leeren
export function resetEditor() {
  activeTab = 'cards';
  showMessage(el('deck-copy-message'), '');
  el('deck-copy-text').hidden = true;
  el('deck-copy-text').value = '';
  addLimit = ADD_PAGE_SIZE;
  el('deck-add-query').value = '';
  filters.reset();
}

// Neuer Stand (Deck geladen oder geändert) → sichtbaren Reiter neu aufbauen
export function setEditorState(newState) {
  state = newState;
  fillFilterOptions();
  render();
}

export function initDeckEditor({ onCardsChange: callback }) {
  onCardsChange = callback;
  el('deck-copy-button').addEventListener('click', handleCopy);

  // Neue Preise geladen → sichtbaren Reiter neu aufbauen (Deckwert, Kosten der fehlenden Karten)
  window.addEventListener('prices-updated', render);

  for (const tab of document.querySelectorAll('#deck-content .tab')) {
    tab.addEventListener('click', () => showTab(tab.dataset.tab));
  }

  // Suche und Filter: wieder bei den ersten Treffern anfangen
  const onFilterChange = () => {
    addLimit = ADD_PAGE_SIZE;
    render();
  };
  el('deck-add-query').addEventListener('input', onFilterChange);
  filters = createCardFilters(el('deck-add-filters'), onFilterChange, { queryInput: el('deck-add-query') });
  el('deck-add-more').addEventListener('click', () => {
    addLimit += ADD_PAGE_SIZE;
    render();
  });
}
