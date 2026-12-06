// deckView.js – Ansicht "Decks":
// - #decks         Liste der eigenen Decks, neues Deck anlegen
// - #decks/<id>    ein Deck: Kopf mit Regelprüfung, Reiter (siehe deckEditor.js),
//                  Name und Notiz ändern, löschen
// Daten nur über storage.js, Regeln und Texte der Prüfung nur über logic/decks.js.
//
// Speichern: Jede Änderung wird SOFORT angezeigt und dann in eine Warteschlange gestellt.
// Die Änderungen werden der Reihe nach gespeichert. So geht bei schnellem Tippen nichts
// verloren, und die Anzeige muss nicht auf die Datenbank warten.

import {
  getDecks, getDeck, createDeck, updateDeck, deleteDeck,
  getAllCards, getAllPrintings, getCollection,
} from '../storage.js';
import {
  checkDeck, sortDecks, problemText, isDeckable, ownedCardCounts, DECK_RULES, SECTION_LABELS,
} from '../logic/decks.js';
import { buildSearchEntries } from '../logic/filter.js';
import { make } from './cardList.js';
import { showMessage, lockButton } from './ui.js';
import { initDeckEditor, resetEditor, setEditorState } from './deckEditor.js';

// Kartendaten, einmal geladen: { cardsById, printings, entries (ohne Spielmarken) }
let cardData = null;
// Meine Sammlung als Map card_id → Anzahl; null = muss neu geladen werden
let owned = null;
let ownedVersion = 0;          // zählt Änderungen der Sammlung (gegen veraltete Ladeergebnisse)
let shownOwned = new Map();    // die Besitz-Zahlen, die der Editor gerade anzeigt

let currentDeckId = null;      // angezeigtes Deck (null = Liste)
let currentDeck = null;        // das Deck mit dem neuesten Stand (auch noch nicht Gespeichertes)
let formBaseline = null;       // { name, note } wie zuletzt angezeigt → erkennt ungespeicherte Eingaben
// Zähler gegen veraltete Antworten (wie in friendsView.js): Nur das zuletzt
// angestoßene Laden darf die Anzeige ändern.
let loadToken = 0;

// Warteschlange fürs Speichern
let saveChain = Promise.resolve();
let pendingSaves = 0;
let refreshWhenSaved = false;  // Neuladen wurde verschoben, bis alles gespeichert ist

const el = (id) => document.getElementById(id);

// ===== Daten laden =====

async function loadCardData() {
  if (!cardData) {
    const [cards, printings] = await Promise.all([getAllCards(), getAllPrintings()]);
    cardData = {
      cardsById: new Map(cards.map((card) => [card.id, card])),
      printings,
      entries: buildSearchEntries(cards, printings).filter((entry) => isDeckable(entry.card)),
    };
  }
  return cardData;
}

async function loadOwned(printings) {
  if (owned) return owned;
  const version = ownedVersion;
  const result = ownedCardCounts(await getCollection(), printings);
  // Hat sich die Sammlung während des Ladens geändert, nicht merken (beim nächsten Mal neu laden)
  if (version === ownedVersion) owned = result;
  return result;
}

// ===== Speichern =====

// Stellt eine Speicher-Aufgabe hinten an die Warteschlange. Liefert ihr Ergebnis.
function enqueueSave(task) {
  pendingSaves++;
  const result = saveChain.then(task);
  // Die Kette selbst darf nie "kaputt" sein, sonst liefen spätere Aufgaben nicht mehr
  saveChain = result.catch(() => {}).finally(() => {
    pendingSaves--;
    if (pendingSaves === 0 && refreshWhenSaved) {
      refreshWhenSaved = false;
      refreshVisible();
    }
  });
  return result;
}

// Der Editor meldet eine neue Kartenliste: sofort anzeigen, dann speichern
function handleCardsChange(newCards) {
  if (!currentDeck) return;
  currentDeck = { ...currentDeck, cards: newCards };
  renderDeckHead();
  setEditorState(editorState());

  const deckId = currentDeck.id;
  enqueueSave(() => updateDeck(deckId, { cards: newCards }))
    .then(() => {
      if (currentDeckId === deckId) el('deck-save-error').textContent = '';
    })
    .catch((error) => {
      console.error('Deck konnte nicht gespeichert werden:', error);
      if (currentDeckId === deckId) {
        el('deck-save-error').textContent = `Speichern fehlgeschlagen: ${error.message}`;
      }
      // Gespeicherten Stand wieder anzeigen, damit die Anzeige nicht lügt
      refreshVisible();
    });
}

// ===== Hilfen für die Anzeige =====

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
  currentDeck = null;
  formBaseline = null;
  el('deck-detail').hidden = true;
  el('deck-overview').hidden = false;

  try {
    // Erst warten, bis Änderungen gespeichert sind, damit die Liste sie schon zeigt
    await saveChain;
    const [decks, data] = await Promise.all([getDecks(), loadCardData()]);
    if (token !== loadToken) return;
    renderDeckList(decks, data.cardsById);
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

  // Anderes Deck als vorher: alte Anzeige, Meldungen und Reiter zurücksetzen
  if (!sameDeck) {
    currentDeck = null;
    formBaseline = null;
    el('deck-content').hidden = true;
    el('deck-settings').open = false;
    el('deck-save-error').textContent = '';
    showMessage(el('deck-edit-message'), '');
    showMessage(el('deck-delete-message'), '');
    resetEditor();
    setStatus(el('deck-status'), 'Deck wird geladen …');
  }

  try {
    const data = await loadCardData();
    const [deck, ownedCounts] = await Promise.all([getDeck(deckId), loadOwned(data.printings)]);
    if (token !== loadToken) return;

    // Während des Ladens wurde etwas geändert, das noch nicht gespeichert ist: Der geladene
    // Stand wäre veraltet. Erst nach dem Speichern neu laden.
    if (pendingSaves > 0) {
      refreshWhenSaved = true;
      return;
    }

    // Gelöscht (z. B. auf einem anderen Gerät), abgemeldet oder falsche Adresse
    if (!deck) {
      currentDeck = null;
      formBaseline = null;
      el('deck-content').hidden = true;
      setStatusWithLink(el('deck-status'), 'Dieses Deck gibt es nicht (mehr). ', 'Zu allen Decks', '#decks', '');
      return;
    }

    currentDeck = deck;
    setStatus(el('deck-status'), '');
    el('deck-content').hidden = false;
    renderDeckHead();
    fillForm();
    shownOwned = ownedCounts;
    setEditorState(editorState());
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Deck konnte nicht geladen werden:', error);
    setStatus(el('deck-status'), `Deck konnte nicht geladen werden: ${error.message}`, 'error');
  }
}

// Stand für deckEditor.js
function editorState() {
  return {
    deck: currentDeck,
    cardsById: cardData.cardsById,
    entries: cardData.entries,
    owned: shownOwned,
  };
}

// Kopf: Name, Zahlen, Prüfergebnis und (aufklappbar) die Probleme
function renderDeckHead() {
  const { cardsById } = cardData;
  el('deck-summary').textContent = currentDeck.name;

  const result = checkDeck(currentDeck.cards, cardsById);
  el('deck-counts').textContent = countsText(result.counts);

  const resultEl = el('deck-check-result');
  let problems = result.problems;
  if (cardsById.size === 0) {
    // Ohne Kartendaten nur die Zählregeln zeigen, nicht "unbekannte Karte" für jede Karte
    problems = problems.filter((p) => p.type !== 'unknown-card');
    const link = make('a', '', 'Einstellungen');
    link.href = '#einstellungen';
    resultEl.className = 'deck-check-result';
    resultEl.replaceChildren('Für die vollständige Prüfung fehlen die Kartendaten. Lade sie in den ', link, '.');
  } else if (result.valid) {
    resultEl.className = 'deck-check-result success';
    resultEl.textContent = '✓ spielbereit: Das Deck erfüllt alle Regeln.';
  } else {
    resultEl.className = 'deck-check-result problem';
    resultEl.textContent = `⚠ ${problemsText(problems.length)}`;
  }
  el('deck-problems').replaceChildren(...problems.map((p) => make('li', '', problemText(p))));
  el('deck-problems-details').hidden = problems.length === 0;
}

// Formular "Name und Notiz" füllen – aber nur, wenn dort nichts Ungespeichertes steht.
// Sonst würde ein Abgleich im Hintergrund die gerade getippte Eingabe überschreiben.
function fillForm() {
  const nameInput = el('deck-name');
  const noteInput = el('deck-note');
  const untouched = !formBaseline ||
    (nameInput.value === formBaseline.name && noteInput.value === formBaseline.note);
  if (untouched) {
    nameInput.value = currentDeck.name;
    noteInput.value = currentDeck.note;
  }
  formBaseline = { name: currentDeck.name, note: currentDeck.note };
}

async function handleSave(event) {
  event.preventDefault();
  const deckId = currentDeckId;
  const messageEl = el('deck-edit-message');
  const unlock = lockButton(el('deck-save-button'), 'Speichern …');
  showMessage(messageEl, '');

  try {
    const name = el('deck-name').value;
    const note = el('deck-note').value;
    const saved = await enqueueSave(() => updateDeck(deckId, { name, note }));
    // Inzwischen ein anderes Deck geöffnet? Dann nichts mehr anzeigen.
    if (currentDeckId !== deckId || !currentDeck) return;
    // Nur Name und Notiz übernehmen: Die Karten im Speicher können älter sein als die angezeigten
    currentDeck = { ...currentDeck, name: saved.name, note: saved.note };
    formBaseline = null;   // Formular mit den gespeicherten (bereinigten) Werten füllen
    renderDeckHead();
    fillForm();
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
  const name = currentDeck?.name ?? '';
  if (!window.confirm(`Deck „${name}“ wirklich löschen?\n\nDas lässt sich nicht rückgängig machen.`)) {
    return;
  }
  const messageEl = el('deck-delete-message');
  const unlock = lockButton(el('deck-delete-button'), 'Löschen …');
  showMessage(messageEl, '');

  try {
    await enqueueSave(() => deleteDeck(deckId));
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

// Zeigt das, was gerade offen ist, mit aktuellen Daten neu an.
// Wartet noch etwas aufs Speichern, wird erst danach neu geladen.
function refreshVisible() {
  if (el('view-decks').hidden) return;
  if (pendingSaves > 0) {
    refreshWhenSaved = true;
    return;
  }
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
  initDeckEditor({ onCardsChange: handleCardsChange });

  // Decks von außen geändert (Abgleich, Anmeldung, Hochladen) → neu anzeigen, falls sichtbar
  window.addEventListener('decks-changed', refreshVisible);

  // Sammlung geändert (andere Ansicht, Abgleich, Anmeldung) → "besitze"/"fehlt" neu berechnen
  window.addEventListener('collection-changed', () => {
    ownedVersion++;
    owned = null;
    refreshVisible();
  });

  // Neue Kartendaten → Nachschlage-Tabelle und Suche neu aufbauen
  window.addEventListener('carddata-changed', () => {
    cardData = null;
    owned = null;
    ownedVersion++;
    refreshVisible();
  });
}
