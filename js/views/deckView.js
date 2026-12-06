// deckView.js – Ansicht "Decks":
// - #decks         Liste der eigenen Decks, neues Deck anlegen
// - #decks/<id>    ein Deck: Regelprüfung, Name und Notiz ändern, löschen
//                  (in D3 kommen hier die Karten des Decks dazu)
// Daten nur über storage.js, Regeln und Texte der Prüfung nur über logic/decks.js.

import { getDecks, getDeck, createDeck, updateDeck, deleteDeck, getAllCards } from '../storage.js';
import { checkDeck, sortDecks, problemText, DECK_RULES, SECTION_LABELS } from '../logic/decks.js';
import { make } from './cardList.js';
import { showMessage, lockButton } from './ui.js';

let cardsById = null;      // Map card_id → Karte; null = noch nicht geladen
let currentDeckId = null;  // angezeigtes Deck (null = Liste)
let formBaseline = null;   // { name, note } wie zuletzt angezeigt → erkennt ungespeicherte Eingaben
// Zähler gegen veraltete Antworten (wie in friendsView.js): Nur das zuletzt
// angestoßene Laden darf die Anzeige ändern.
let loadToken = 0;

const el = (id) => document.getElementById(id);

// Kartendaten einmal laden und nach ID nachschlagbar machen
async function loadCardIndex() {
  if (!cardsById) {
    const cards = await getAllCards();
    cardsById = new Map(cards.map((card) => [card.id, card]));
  }
  return cardsById;
}

// Statuszeile setzen. type: '' | 'error'
function setStatus(element, text, type = '') {
  element.className = `list-status ${type}`.trim();
  element.textContent = text;
}

// Statuszeile mit Link, z. B. "… in den Einstellungen …"
function setStatusWithLink(element, before, linkText, href, after) {
  const link = make('a', '', linkText);
  link.href = href;
  element.className = 'list-status';
  element.replaceChildren(before, link, after);
}

// "Avatar 1/1 · Spellbook 41/60 · Atlas 30/30" (+ Collection, wenn nicht leer)
function countsText(counts) {
  const parts = [
    `${SECTION_LABELS.avatar} ${counts.avatar}/${DECK_RULES.avatarCount}`,
    `${SECTION_LABELS.spellbook} ${counts.spellbook}/${DECK_RULES.spellbookMin}`,
    `${SECTION_LABELS.atlas} ${counts.atlas}/${DECK_RULES.atlasMin}`,
  ];
  if (counts.collection > 0) parts.push(`${SECTION_LABELS.collection} ${counts.collection}`);
  return parts.join(' · ');
}

const problemsText = (n) => `${n} ${n === 1 ? 'Problem' : 'Probleme'}`;

// ===== Liste der Decks =====

async function showDeckList() {
  const token = ++loadToken;
  currentDeckId = null;
  formBaseline = null;
  el('deck-detail').hidden = true;
  el('deck-overview').hidden = false;

  try {
    const [decks, byId] = await Promise.all([getDecks(), loadCardIndex()]);
    if (token !== loadToken) return;
    renderDeckList(decks, byId);
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Decks konnten nicht geladen werden:', error);
    setStatus(el('decks-status'), `Decks konnten nicht geladen werden: ${error.message}`, 'error');
  }
}

function renderDeckList(decks, byId) {
  // Ohne Kartendaten kennen wir Seltenheit und Typ nicht → nur Zahlen, kein ✓/⚠
  const hasCardData = byId.size > 0;
  const status = el('decks-status');
  if (decks.length === 0) {
    setStatus(status, 'Noch keine Decks. Lege oben dein erstes an.');
  } else if (!hasCardData) {
    setStatusWithLink(status, 'Für die Regelprüfung fehlen die Kartendaten. Lade sie in den ',
      'Einstellungen', '#einstellungen', '.');
  } else {
    setStatus(status, '');
  }
  el('deck-list').replaceChildren(...sortDecks(decks).map((deck) => deckItem(deck, byId, hasCardData)));
}

// Ein Deck in der Liste: ganze Zeile antippbar, Name + Prüfergebnis, darunter die Zahlen
function deckItem(deck, byId, hasCardData) {
  const result = checkDeck(deck.cards, byId);

  const nameRow = make('span', 'deck-name-row');
  nameRow.append(make('span', 'deck-name', deck.name));
  if (hasCardData) {
    nameRow.append(result.valid
      ? make('span', 'deck-badge ok', '✓ spielbereit')
      : make('span', 'deck-badge problem', `⚠ ${problemsText(result.problems.length)}`));
  }

  const link = make('a', 'deck-link');
  link.href = `#decks/${encodeURIComponent(deck.id)}`;
  link.append(nameRow, make('span', 'deck-counts', countsText(result.counts)));

  const item = make('li', 'deck-item');
  item.append(link);
  return item;
}

async function handleCreate(event) {
  // Formular nicht "abschicken" (würde die Seite neu laden), sondern selbst verarbeiten
  event.preventDefault();
  const messageEl = el('deck-create-message');
  const unlock = lockButton(el('deck-create-button'), 'Anlegen …');
  showMessage(messageEl, '');

  try {
    const deck = await createDeck(el('deck-create-name').value);
    el('deck-create-name').value = '';
    // Gleich das neue Deck öffnen (Zurück-Taste führt wieder zur Liste)
    location.hash = `decks/${encodeURIComponent(deck.id)}`;
  } catch (error) {
    console.error('Deck konnte nicht angelegt werden:', error);
    showMessage(messageEl, error.message, 'error');
  } finally {
    unlock();
  }
}

// ===== Ein einzelnes Deck =====

async function showDeckDetail(deckId) {
  const token = ++loadToken;
  const sameDeck = deckId === currentDeckId;
  currentDeckId = deckId;
  el('deck-overview').hidden = true;
  el('deck-detail').hidden = false;

  // Anderes Deck als vorher: alte Anzeige und Meldungen weg
  if (!sameDeck) {
    formBaseline = null;
    el('deck-content').hidden = true;
    showMessage(el('deck-edit-message'), '');
    showMessage(el('deck-delete-message'), '');
    setStatus(el('deck-status'), 'Deck wird geladen …');
  }

  try {
    const [deck, byId] = await Promise.all([getDeck(deckId), loadCardIndex()]);
    if (token !== loadToken) return;

    // Gelöscht (z. B. auf einem anderen Gerät), abgemeldet oder falsche Adresse
    if (!deck) {
      formBaseline = null;
      el('deck-content').hidden = true;
      setStatusWithLink(el('deck-status'), 'Dieses Deck gibt es nicht (mehr). ', 'Zu allen Decks', '#decks', '');
      return;
    }
    setStatus(el('deck-status'), '');
    renderDeckDetail(deck, byId);
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Deck konnte nicht geladen werden:', error);
    setStatus(el('deck-status'), `Deck konnte nicht geladen werden: ${error.message}`, 'error');
  }
}

function renderDeckDetail(deck, byId) {
  el('deck-content').hidden = false;
  el('deck-summary').textContent = deck.name;

  const result = checkDeck(deck.cards, byId);
  el('deck-counts').textContent = countsText(result.counts);

  const resultEl = el('deck-check-result');
  let problems = result.problems;
  if (byId.size === 0) {
    // Ohne Kartendaten nur die Zählregeln zeigen, nicht "unbekannte Karte" für jede Karte
    problems = problems.filter((p) => p.type !== 'unknown-card');
    const link = make('a', '', 'Einstellungen');
    link.href = '#einstellungen';
    resultEl.className = 'hint';
    resultEl.replaceChildren('Für die vollständige Prüfung fehlen die Kartendaten. Lade sie in den ', link, '.');
  } else if (result.valid) {
    resultEl.className = 'hint success';
    resultEl.textContent = 'Das Deck erfüllt alle Regeln und ist spielbereit.';
  } else {
    resultEl.className = 'hint error';
    resultEl.textContent = `${problemsText(problems.length)}:`;
  }
  el('deck-problems').replaceChildren(...problems.map((p) => make('li', '', problemText(p))));

  // Formular nur füllen, wenn dort nichts Ungespeichertes steht. Sonst würde ein
  // Abgleich im Hintergrund die gerade getippte Eingabe überschreiben.
  const nameInput = el('deck-name');
  const noteInput = el('deck-note');
  const untouched = !formBaseline ||
    (nameInput.value === formBaseline.name && noteInput.value === formBaseline.note);
  if (untouched) {
    nameInput.value = deck.name;
    noteInput.value = deck.note;
  }
  formBaseline = { name: deck.name, note: deck.note };
}

async function handleSave(event) {
  event.preventDefault();
  const deckId = currentDeckId;
  const messageEl = el('deck-edit-message');
  const unlock = lockButton(el('deck-save-button'), 'Speichern …');
  showMessage(messageEl, '');

  try {
    const saved = await updateDeck(deckId, { name: el('deck-name').value, note: el('deck-note').value });
    // Inzwischen ein anderes Deck geöffnet? Dann nichts mehr anzeigen.
    if (currentDeckId !== deckId) return;
    formBaseline = null;   // Formular mit den gespeicherten (bereinigten) Werten füllen
    renderDeckDetail(saved, await loadCardIndex());
    showMessage(messageEl, 'Gespeichert.', 'success');
  } catch (error) {
    console.error('Deck konnte nicht gespeichert werden:', error);
    showMessage(messageEl, error.message, 'error');
  } finally {
    unlock();
  }
}

async function handleDelete() {
  const deckId = currentDeckId;
  const name = formBaseline?.name ?? '';
  if (!window.confirm(`Deck „${name}“ wirklich löschen?\n\nDas lässt sich nicht rückgängig machen.`)) {
    return;
  }
  const messageEl = el('deck-delete-message');
  const unlock = lockButton(el('deck-delete-button'), 'Löschen …');
  showMessage(messageEl, '');

  try {
    await deleteDeck(deckId);
    // replace: Die Seite des gelöschten Decks verschwindet aus dem Verlauf,
    // die Zurück-Taste führt also nicht dorthin zurück.
    location.replace('#decks');
  } catch (error) {
    console.error('Deck konnte nicht gelöscht werden:', error);
    showMessage(messageEl, `Löschen fehlgeschlagen: ${error.message}`, 'error');
  } finally {
    unlock();
  }
}

// ===== Start und Anzeigen =====

// Zeigt das, was gerade offen ist, mit aktuellen Daten neu an
function refreshVisible() {
  if (el('view-decks').hidden) return;
  if (currentDeckId) {
    showDeckDetail(currentDeckId);
  } else {
    showDeckList();
  }
}

// Wird von app.js aufgerufen, wenn die Ansicht sichtbar wird.
// param = Deck-ID aus der Adresse (#decks/<id>) oder null für die Liste.
export function showDeckView(param) {
  if (param) {
    showDeckDetail(param);
  } else {
    showMessage(el('deck-create-message'), '');
    showDeckList();
  }
}

export function initDeckView() {
  el('deck-create-form').addEventListener('submit', handleCreate);
  el('deck-edit-form').addEventListener('submit', handleSave);
  el('deck-delete-button').addEventListener('click', handleDelete);

  // Decks von außen geändert (Abgleich, Anmeldung, Hochladen) → neu anzeigen, falls sichtbar
  window.addEventListener('decks-changed', refreshVisible);

  // Neue Kartendaten → Nachschlage-Tabelle neu aufbauen
  window.addEventListener('carddata-changed', () => {
    cardsById = null;
    refreshVisible();
  });
}
