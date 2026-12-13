// friendDeckView.js – ein Deck eines Freundes ansehen (#freunde/<Freund>/<Deck>).
// Nur lesen: keine Knöpfe zum Ändern. Dazu:
// - Regelprüfung wie bei eigenen Decks
// - pro Karte, wie viele ich selbst besitze ("Könnte ich das Deck nachbauen?")
// - "Deckliste kopieren" für den Import bei Sorcery Online
// Braucht Internet: Die Decks der Freunde liegen nur auf dem Server.
// friendsView.js entscheidet, wann diese Seite sichtbar ist.

import { getAllCards, getAllPrintings, getCollection, getFriendDecks } from '../storage.js';
import { groupDeckCards, missingCards, ownedCardCounts, copiesInDeck, SECTION_LABELS } from '../logic/decks.js';
import { make, cardDetailsText } from './cardList.js';
import { showMessage } from './ui.js';
import { renderCheckResult, copyDeckList, renderDeckStats } from './deckParts.js';

let cardData = null;    // { cardsById, printings }, einmal geladen
let shown = null;       // { friendId, deckId } der angezeigten Seite (null = nicht sichtbar)
let current = null;     // { deck, cardsById, owned } – das angezeigte Deck, fürs Kopieren
// Zähler gegen veraltete Antworten (wie in friendsView.js)
let loadToken = 0;

const el = (id) => document.getElementById(id);
const formatNumber = (n) => n.toLocaleString('de-DE');

async function loadCardData() {
  if (!cardData) {
    const [cards, printings] = await Promise.all([getAllCards(), getAllPrintings()]);
    cardData = { cardsById: new Map(cards.map((card) => [card.id, card])), printings };
  }
  return cardData;
}

function setStatus(text, type = '') {
  const status = el('friend-deck-status');
  status.className = `list-status ${type}`.trim();
  status.textContent = text;
}

// ===== Anzeigen =====

// Zeigt ein Deck eines Freundes. Wird von friendsView.js aufgerufen.
export async function showFriendDeck(friendId, deckId) {
  const token = ++loadToken;
  const sameDeck = shown?.friendId === friendId && shown?.deckId === deckId;
  shown = { friendId, deckId };
  el('friend-deck-detail').hidden = false;

  const back = el('friend-deck-back');
  back.href = `#freunde/${encodeURIComponent(friendId)}`;

  // Anderes Deck als vorher: alte Anzeige und Meldungen weg
  if (!sameDeck) {
    current = null;
    back.textContent = '← Zurück';
    el('friend-deck-content').hidden = true;
    showMessage(el('friend-deck-copy-message'), '');
    el('friend-deck-copy-text').hidden = true;
    el('friend-deck-copy-text').value = '';
  }
  setStatus('Deck wird geladen …');

  try {
    const data = await loadCardData();
    const [{ displayName, decks }, mine] = await Promise.all([getFriendDecks(friendId), getCollection()]);
    if (token !== loadToken) return;

    back.textContent = `← Zurück zu ${displayName}`;
    const deck = decks.find((d) => d.id === deckId);
    if (!deck) {
      current = null;
      el('friend-deck-content').hidden = true;
      setStatus(`Dieses Deck gibt es nicht (mehr). ${displayName} hat es vielleicht gelöscht.`);
      return;
    }

    current = { deck, cardsById: data.cardsById, owned: ownedCardCounts(mine, data.printings) };
    setStatus('');
    render(displayName);
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Deck des Freundes konnte nicht geladen werden:', error);
    el('friend-deck-content').hidden = true;
    setStatus(`Deck konnte nicht geladen werden: ${error.message}`, 'error');
  }
}

// Seite verlassen (anderer Teil der Freunde-Ansicht): ausblenden, laufendes Laden verwerfen
export function leaveFriendDeck() {
  loadToken++;
  shown = null;
  el('friend-deck-detail').hidden = true;
}

function render(displayName) {
  const { deck, cardsById } = current;
  el('friend-deck-content').hidden = false;
  el('friend-deck-summary').textContent = deck.name;
  el('friend-deck-owner').textContent = `Deck von ${displayName}`;
  renderCheckResult({
    counts: el('friend-deck-counts'),
    result: el('friend-deck-check-result'),
    problems: el('friend-deck-problems'),
    details: el('friend-deck-problems-details'),
  }, deck.cards, cardsById);

  const note = el('friend-deck-note');
  note.textContent = deck.note;      // textContent: Notiz des Freundes nie als HTML
  note.hidden = !deck.note.trim();

  renderMissingSummary();

  el('friend-deck-copy-button').hidden = deck.cards.length === 0;
  el('friend-deck-stats-details').hidden = deck.cards.length === 0;
  renderDeckStats(el('friend-deck-stats'), deck.cards, cardsById);
  const sections = el('friend-deck-sections');
  if (deck.cards.length === 0) {
    sections.replaceChildren(make('p', 'list-status', 'Das Deck ist noch leer.'));
    return;
  }
  sections.replaceChildren(...groupDeckCards(deck.cards, cardsById).map(renderSection));
}

// "Dir fehlen 12 Karten (5 verschiedene), um das Deck nachzubauen."
function renderMissingSummary() {
  const { deck, cardsById, owned } = current;
  const summary = el('friend-deck-missing');
  summary.className = 'summary friend-deck-missing';

  if (deck.cards.length === 0) {
    summary.textContent = '';
    return;
  }
  if (cardsById.size === 0) {
    const link = make('a', '', 'Einstellungen');
    link.href = '#einstellungen';
    summary.replaceChildren('Für den Vergleich mit deiner Sammlung fehlen die Kartendaten. Lade sie in den ', link, '.');
    return;
  }

  const missing = missingCards(deck.cards, owned);
  if (missing.length === 0) {
    summary.className += ' success';
    summary.textContent = 'Du besitzt alle Karten, um das Deck nachzubauen.';
    return;
  }
  const total = missing.reduce((sum, m) => sum + m.missing, 0);
  const cardsText = total === 1 ? '1 Karte'
    : missing.length === 1 ? `${total} Exemplare einer Karte`
      : `${formatNumber(total)} Karten (${formatNumber(missing.length)} verschiedene)`;
  summary.textContent = `Zum Nachbauen ${total === 1 ? 'fehlt' : 'fehlen'} dir ${cardsText}.`;
}

function renderSection(group) {
  const wrapper = make('div', 'deck-section');
  const list = make('ul', 'card-list');
  list.append(...group.rows.map(renderRow));
  wrapper.append(
    make('h3', 'deck-section-title', `${SECTION_LABELS[group.section]} (${formatNumber(group.count)})`),
    list);
  return wrapper;
}

// Eine Karte: links Name, Werte und "besitze: x", rechts die Anzahl im Deck.
// row = { card_id, section, quantity, card (oder null) }
function renderRow(row) {
  const { deck, owned } = current;
  const { card_id: cardId, card } = row;

  const have = owned.get(cardId) ?? 0;
  // Fehlende Exemplare über das ganze Deck gezählt (eine Karte kann in zwei Bereichen stehen)
  const missing = Math.max(0, copiesInDeck(deck.cards, cardId) - have);

  const info = make('div', 'deck-card-info');
  info.append(
    make('div', 'card-name', card?.name ?? cardId),
    make('div', 'card-details', card ? cardDetailsText(card) : 'Unbekannte Karte'),
    make('div', 'deck-card-meta', `besitze: ${have}`));
  if (missing > 0) info.append(make('span', 'missing-badge', `fehlt ${missing}`));

  const qty = make('span', 'deck-qty', `${row.quantity}×`);
  qty.setAttribute('aria-label', `${row.quantity} im Deck`);

  const item = make('li', 'deck-card-row');
  item.append(info, qty);
  return item;
}

// ===== Start =====

export function initFriendDeckView() {
  el('friend-deck-copy-button').addEventListener('click', () => {
    if (!current) return;
    copyDeckList(current.deck.cards, current.cardsById,
      el('friend-deck-copy-message'), el('friend-deck-copy-text'));
  });

  // Neue Kartendaten → beim nächsten Anzeigen neu laden
  window.addEventListener('carddata-changed', () => {
    cardData = null;
  });

  // Meine Sammlung geändert (z. B. Abgleich im Hintergrund) → "besitze"/"fehlt" neu berechnen
  window.addEventListener('collection-changed', (event) => {
    // Bei An-/Abmeldung baut friendsView.js die ganze Ansicht neu auf
    if (event.detail?.source === 'auth') return;
    if (shown && !el('view-freunde').hidden) showFriendDeck(shown.friendId, shown.deckId);
  });
}
