// tableView.js – Ansicht "Tisch": Karten als Bilder auf einen Blick und zum Verschieben.
// - #tisch/deck/<Deck-ID>  der Tisch zu diesem Deck. Gibt es noch keinen, liegt das Deck sortiert da;
//                          gespeichert wird erst, wenn man die erste Karte verschiebt.
// - #tisch/<Tisch-ID>      ein gespeicherter Tisch
// - #tisch/neu             ein leerer Tisch; gespeichert wird er mit der ersten Karte
// Karte ziehen = Karte verschieben, daneben ziehen = Tisch verschieben, zwei Finger = zoomen,
// antippen = groß ansehen, Anzahl ändern oder wegnehmen, nach unten ziehen = wegnehmen.
// Neue Karten kommen über „+ Karten“ (tablePicker.js). Das Deck selbst ändert sich dabei nicht,
// erst „Zum Deck machen“ (tableDeckPanel.js) legt ein neues Deck an oder aktualisiert das vorhandene.
// Wo welche Karte liegt, rechnet logic/table.js; gespeichert wird über storage.js.

import {
  getDeck, createDeck, updateDeck, getAllCards, getAllPrintings, getCollection,
  getTables, getTable, createTable, updateTable, deleteTable,
} from '../storage.js';
import { ownedCardCounts, copiesInDeck, canAddCopy, isDeckable } from '../logic/decks.js';
import { buildSearchEntries } from '../logic/filter.js';
import { displayPrinting } from '../logic/sets.js';
import { sortPrintings } from '../logic/sort.js';
import { costCurve } from '../logic/deckStats.js';
import {
  sortedTable, tableItems, labelTexts, tableBounds, moveTableCard, removeTableCard, addTableCard,
  groupTableCards,
  sameCards, applyDeckToTable, fitView, zoomAt, keepInReach, GRID,
} from '../logic/table.js';
import { imageUrl } from '../cardImages.js';
import { make } from './cardList.js';
import { showMessage } from './ui.js';
import { openImageViewer, closeImageViewer } from './imageViewer.js';
import {
  initTablePicker, setPickerState, setPickerOpen, isPickerOpen, showPickerFeedback,
} from './tablePicker.js';

import { initDeckPanel, setDeckPanelState, setDeckPanelOpen } from './tableDeckPanel.js';

const TAP_TOLERANCE = 8;     // so viele Pixel darf der Finger wackeln, ohne dass es als Ziehen zählt
const NEAR_FROM = 0.55;      // ab diesem Zoom sind Kartennamen lesbar → kleine Marken unter dem Namen
const SHARP_FROM = 1.3;      // ab so vielen echten Pixeln pro Tisch-Pixel das schärfere Bild laden
const EDGE = 36;             // so nah am Rand schiebt eine gezogene Karte den Tisch weiter
const TRASH_HEIGHT = 64;     // Streifen „Hier loslassen“, solange man eine Karte zieht
const BUTTONS_HEIGHT = 60;   // „Zum Deck machen“ und „+ Karten“ unten in der Fläche
const MAX_UNDO = 50;

const el = (id) => document.getElementById(id);

let route = null;            // was ist geöffnet? { deckId }, { tableId } oder { fresh: true }
let loadToken = 0;           // gegen veraltete Antworten, wie in deckView.js
let data = null;             // { deck (oder null), cardsById, entries, printingsByCard, quantities, owned }
let table = null;            // { id (null = noch nicht gespeichert), name, deck_id, cards, labels, updated_at }
let items = [];              // table.cards mit Größe und Kartendaten, gleiche Reihenfolge
let buttons = [];            // das Element zu jeder Karte, gleiche Reihenfolge
let bounds = null;           // Rechteck, in dem alles liegt
let undoStack = [];          // frühere Stände { cards, labels }
let replacedDeck = null;     // Deck vor dem letzten Aktualisieren { id, cards }, für „Rückgängig“
let lastAdded = null;        // zuletzt hingelegte Karte { index, x, y }: Die nächste kommt daneben
let sortedFor = null;        // Flächengröße, für die ein ungespeicherter Tisch sortiert ist
let view = null;             // Ausschnitt { scale, x, y }
let isFitted = true;         // zeigt der Ausschnitt gerade "alles"? Dann bei neuer Größe neu einpassen

// Speichern der Reihe nach, wie in deckView.js
let saveChain = Promise.resolve();
let pendingSaves = 0;
let changeCount = 0;         // zählt Änderungen: Ein vorher begonnenes Laden wäre veraltet
let reloadWhenIdle = false;

// ===== Daten laden =====

function setStatus(text, isError = false) {
  const status = el('table-status');
  status.className = `list-status table-status${isError ? ' error' : ''}`;
  status.textContent = text;
  status.hidden = !text;
}

// Der zuletzt benutzte Tisch zu einem Deck oder null
async function findTableOfDeck(deckId) {
  return (await getTables())
    .filter((t) => t.deck_id === deckId)
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0] ?? null;
}

async function load() {
  // Gerade wird etwas gezogen oder gespeichert: erst danach neu laden
  if (pendingSaves > 0 || drag) {
    reloadWhenIdle = true;
    return;
  }
  const token = ++loadToken;
  const changesBefore = changeCount;
  try {
    let saved = null;
    if (route.tableId) saved = await getTable(route.tableId);
    else if (route.deckId) saved = await findTableOfDeck(route.deckId);
    const deckId = saved ? saved.deck_id : route.deckId;
    const [deck, cards, printings, collection] = await Promise.all([
      deckId ? getDeck(deckId) : null, getAllCards(), getAllPrintings(), getCollection(),
    ]);
    if (token !== loadToken) return;
    if (changesBefore !== changeCount) {
      reloadWhenIdle = true;
      if (pendingSaves === 0 && !drag) reloadIfWaiting();
      return;
    }

    if (!saved && !deck && !route.fresh) {
      clearTable();
      setStatus(route.tableId ? 'Diesen Tisch gibt es nicht (mehr).' : 'Dieses Deck gibt es nicht (mehr).');
      return;
    }
    const printingsByCard = new Map();
    for (const printing of sortPrintings(printings)) {
      if (!printingsByCard.has(printing.card_id)) printingsByCard.set(printing.card_id, []);
      printingsByCard.get(printing.card_id).push(printing);
    }
    // Ein Druck kann mehrere Sammlungseinträge haben (einen pro Herkunft)
    const quantities = new Map();
    for (const entry of collection) {
      quantities.set(entry.printing_id, (quantities.get(entry.printing_id) ?? 0) + entry.quantity);
    }
    data = {
      deck,
      cardsById: new Map(cards.map((card) => [card.id, card])),
      entries: searchEntriesFor(cards, printings),
      printingsByCard,
      quantities,
      owned: ownedCardCounts(collection, printings),
    };

    if (saved) {
      // Auf einem anderen Gerät geändert: Die Schritte zum Rückgängigmachen passen nicht mehr
      const changed = !table || table.id !== saved.id || JSON.stringify([table.cards, table.labels]) !==
        JSON.stringify([saved.cards, saved.labels]);
      if (changed) undoStack = [];
      if (changed) lastAdded = null;
      table = {
        id: saved.id, name: saved.name, deck_id: saved.deck_id,
        cards: saved.cards, labels: saved.labels, updated_at: saved.updated_at,
      };
    } else {
      undoStack = [];
      lastAdded = null;
      const today = new Date().toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' });
      table = {
        id: null, name: deck?.name ?? `Tisch vom ${today}`, deck_id: deck?.id ?? null,
        cards: [], labels: [], updated_at: '',
      };
      if (deck) sortFresh();
    }
    render();
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Tisch konnte nicht geladen werden:', error);
    clearTable();
    setStatus(`Tisch konnte nicht geladen werden: ${error.message}`, true);
  }
}

// Sucheinträge für die Kartenauswahl. Das Aufbereiten dauert etwas, deshalb nur neu, wenn sich
// die Kartendaten wirklich geändert haben (siehe 'carddata-changed' unten).
let cachedEntries = null;
function searchEntriesFor(cards, printings) {
  cachedEntries ??= buildSearchEntries(cards, printings).filter((entry) => isDeckable(entry.card));
  return cachedEntries;
}

function reloadIfWaiting() {
  if (!reloadWhenIdle) return;
  reloadWhenIdle = false;
  if (route && !el('view-tisch').hidden) load();
}

function clearTable() {
  data = null;
  table = null;
  items = [];
  buttons = [];
  view = null;
  drag = null;
  undoStack = [];
  el('table-name').textContent = '';
  el('table-counts').textContent = '';
  el('table-curve').replaceChildren();
  el('table-world').replaceChildren();
  el('table-menu').hidden = true;
  el('table-menu-button').hidden = true;
  el('table-deck-changed').hidden = true;
  el('table-sort').disabled = true;
  el('table-undo').disabled = true;
  el('table-add').hidden = true;
  el('table-to-deck').hidden = true;
  togglePicker(false);
  toggleDeckPanel(false);
}

// Ein noch nicht gespeicherter Tisch: Deck passend zur Fläche sortiert hinlegen
function sortFresh() {
  sortedFor = screenSize();
  Object.assign(table, sortedTable(data.deck.cards, data.cardsById, sortedFor));
}

// ===== Ändern und speichern =====

function save(changes) {
  const target = table;
  pendingSaves++;
  changeCount++;
  const result = saveChain.then(async () => {
    if (target.id) return updateTable(target.id, changes);
    const created = await createTable({ ...target, ...changes });
    target.id = created.id;
    if (table === target) {
      route = { tableId: created.id };
      // Adresse anpassen, ohne die Ansicht neu zu laden
      history.replaceState(history.state, '', `#tisch/${encodeURIComponent(created.id)}`);
      el('table-menu-button').hidden = false;
    }
    return created;
  });
  saveChain = result.catch(() => {}).finally(() => {
    pendingSaves--;
    if (pendingSaves === 0 && !drag) reloadIfWaiting();
  });
  return result;
}

// Neuer Stand der Karten (verschoben, sortiert …): sofort zeigen, dann speichern
function commit(next, { canUndo = true } = {}) {
  if (canUndo) {
    undoStack.push({ cards: table.cards, labels: table.labels });
    if (undoStack.length > MAX_UNDO) undoStack.shift();
  }
  table.cards = next.cards;
  table.labels = next.labels;
  table.updated_at = new Date().toISOString();
  render();

  save({ cards: next.cards, labels: next.labels })
    .then(() => { el('table-save-error').textContent = ''; })
    .catch((error) => {
      console.error('Tisch konnte nicht gespeichert werden:', error);
      el('table-save-error').textContent = `Speichern fehlgeschlagen: ${error.message}`;
    });
}

function handleSort() {
  if (!table) return;
  commit(sortedTable(table.cards, data.cardsById, screenSize()));
  showAll();
}

function handleUndo() {
  lastAdded = null;
  showPickerFeedback('');
  const previous = undoStack.pop();
  if (previous) commit(previous, { canUndo: false });
}

function handleTakeDeck() {
  if (!data?.deck || !table) return;
  lastAdded = null;
  el('table-menu').hidden = true;
  commit({ cards: applyDeckToTable(table.cards, data.deck.cards, data.cardsById), labels: table.labels });
  showAll();
}

// Aus der Kartenauswahl angetippt: ein Exemplar hinlegen
function handleAdd(card) {
  if (!table || !canAddCopy(table.cards, card)) return;
  const { cards, index } = addTableCard(table.cards, card, data.cardsById, lastAdded);
  const isNew = cards.length > table.cards.length;
  if (isNew) lastAdded = { index, x: cards[index].x, y: cards[index].y };
  commit({ cards, labels: table.labels });
  showAll();   // Die neue Karte liegt vielleicht außerhalb des Ausschnitts
  buttons[index].classList.add('is-new');
  buttons[index].addEventListener('animationend', () => buttons[index]?.classList.remove('is-new'), { once: true });
  const count = cards[index].quantity;
  showPickerFeedback(`${card.name} liegt auf dem Tisch${count > 1 ? ` (×${count})` : ''}`, handleUndo);
}

function removeCard(index) {
  lastAdded = null;
  commit({ cards: removeTableCard(items, index), labels: table.labels });
}

function changeQuantity(index, delta) {
  const quantity = table.cards[index].quantity + delta;
  if (quantity < 1) {
    removeCard(index);
    return;
  }
  commit({
    cards: table.cards.map((c, i) => (i === index ? { ...c, quantity } : c)),
    labels: table.labels,
  });
}

function togglePicker(open) {
  setPickerOpen(open);
  el('view-tisch').classList.toggle('has-picker', open);
  if (!open) showPickerFeedback('');
}

// ===== Tisch zum Deck machen =====

function toggleDeckPanel(open) {
  setDeckPanelOpen(open);
  el('view-tisch').classList.toggle('has-deck-panel', open);
}

// Legt ein neues Deck aus allen Karten an. Der Tisch gehört danach zu diesem Deck, damit man
// es später vom selben Tisch aus aktualisieren kann. Ein altes Ausgangsdeck bleibt unberührt.
async function handleCreateDeck(name) {
  const target = table;
  const deck = await createDeck(name, target.cards);
  const changes = { deck_id: deck.id };
  // Nie benannter Tisch: heißt ab jetzt wie sein Deck, dann findet man ihn leichter wieder
  if (target.name.startsWith('Tisch vom ')) changes.name = deck.name;
  try {
    await save(changes);
    Object.assign(target, changes);
    if (table === target) {
      data.deck = deck;
      renderHead();
    }
  } catch (error) {
    // Das Deck gibt es trotzdem, also nicht als Fehlschlag melden (sonst legt man es doppelt an)
    console.error('Tisch konnte nicht mit dem Deck verbunden werden:', error);
    el('table-save-error').textContent = `Der Tisch konnte nicht gespeichert werden: ${error.message}`;
  }
  return deck;
}

async function handleUpdateDeck() {
  const target = table;
  const before = await getDeck(target.deck_id);
  if (!before) throw new Error('Das Deck gibt es nicht (mehr).');
  const deck = await updateDeck(before.id, { cards: target.cards });
  replacedDeck = { id: before.id, cards: before.cards };
  deckSaved(target, deck);
  return deck;
}

async function handleRestoreDeck() {
  const target = table;
  const deck = await updateDeck(replacedDeck.id, { cards: replacedDeck.cards });
  replacedDeck = null;
  // Den Tisch als neueren Stand merken, sonst käme der Hinweis „Das Deck wurde seitdem geändert“
  await save({ cards: target.cards });
  target.updated_at = new Date().toISOString();
  deckSaved(target, deck);
}

function deckSaved(target, deck) {
  changeCount++;   // Ein gerade laufendes Laden kennt den neuen Stand des Decks noch nicht
  if (table !== target) return;
  data.deck = deck;
  renderHead();
}

async function handleRename(event) {
  event.preventDefault();
  if (!table) return;
  const target = table;
  const message = el('table-menu-message');
  try {
    const saved = await save({ name: el('table-name-input').value });
    target.name = saved.name;
    if (table === target) {
      el('table-name').textContent = saved.name;
      el('table-name-input').value = saved.name;
      showMessage(message, 'Gespeichert.', 'success');
    }
  } catch (error) {
    showMessage(message, error.message, 'error');
  }
}

async function handleDelete() {
  if (!table?.id) return;
  const { id, name } = table;
  if (!window.confirm(`Tisch „${name}“ wirklich löschen?\n\nDein Deck bleibt erhalten.`)) return;
  try {
    await saveChain;
    await deleteTable(id);
    location.replace(el('table-back').getAttribute('href'));
  } catch (error) {
    console.error('Tisch konnte nicht gelöscht werden:', error);
    showMessage(el('table-menu-message'), `Löschen fehlgeschlagen: ${error.message}`, 'error');
  }
}

// ===== Kopf: Zähler und kleine Kostenkurve =====

function renderHead() {
  const { cardsById, deck } = data;
  const { counts } = groupTableCards(table.cards, cardsById);
  el('table-name').textContent = table.name;
  el('table-back').href = deck ? `#decks/${encodeURIComponent(deck.id)}` : '#decks';
  const parts = [`${counts.minions} Minions`, `${counts.spells} andere Spells`, `${counts.sites} Sites`];
  if (counts.avatar !== 1) parts.push(counts.avatar === 0 ? 'kein Avatar' : `${counts.avatar} Avatare`);
  if (counts.collection > 0) parts.push(`${counts.collection} Collection`);
  el('table-counts').textContent = parts.join(' · ');

  const { buckets, total } = costCurve(table.cards, cardsById);
  const chart = el('table-curve');
  chart.hidden = total === 0;
  chart.setAttribute('aria-label', 'Karten pro Kosten: ' + buckets.map((b) => `${b.label}: ${b.count}`).join(', '));
  const highest = Math.max(1, ...buckets.map((b) => b.count));
  chart.replaceChildren(...buckets.map((bucket) => {
    const bar = make('span', 'table-curve-bar');
    bar.style.height = `${(bucket.count / highest) * 100}%`;
    const area = make('span', 'table-curve-area');
    area.append(bar);
    const column = make('span', 'table-curve-column');
    column.title = `Kosten ${bucket.label}: ${bucket.count}`;
    column.append(area, make('span', 'table-curve-label', bucket.label));
    return column;
  }));

  el('table-menu-button').hidden = !table.id;
  if (el('table-menu').hidden) el('table-name-input').value = table.name;
  // Anbieten, den Stand des Decks zu holen: im Menü immer, wenn sich beide unterscheiden, als
  // Hinweis nur, wenn das Deck NACH dem Tisch geändert wurde (sonst ist der Tisch einfach weiter).
  const differs = Boolean(deck) && !sameCards(table.cards, deck.cards);
  el('table-take-deck-menu').hidden = !differs;
  el('table-deck-changed').hidden = !differs || !(deck.updated_at > table.updated_at);
  el('table-to-deck').hidden = table.cards.length === 0;
  setDeckPanelState({ table, deck, cardsById });
}

// ===== Karten =====

const printingOf = (item) => displayPrinting(
  { printings: data.printingsByCard.get(item.card_id) ?? [] }, data.quantities);

// Gleicher Schlüssel = das vorhandene Element passt noch (gleiche Karte, gleiches Bild)
const cardKeyOf = (item) =>
  JSON.stringify([item.section, item.card_id, item.card?.name, imageUrl(printingOf(item), 'small')]);

function createCard(item) {
  const name = item.card?.name ?? 'Unbekannte Karte';
  const printing = printingOf(item);

  const button = make('button', 'table-card');
  button.type = 'button';
  button.cardKey = cardKeyOf(item);
  button.style.width = `${item.width}px`;
  button.style.height = `${item.height}px`;

  // Der Name liegt unter dem Bild: sichtbar, solange (oder falls) es nicht geladen ist
  button.append(make('span', 'table-card-name', name));

  const smallUrl = imageUrl(printing, 'small');
  if (smallUrl) {
    const img = document.createElement('img');
    img.crossOrigin = 'anonymous';   // für den Offline-Speicher, siehe cardList.js
    img.decoding = 'async';
    img.draggable = false;
    img.alt = '';
    // Sites liegen quer. Ist das Bild selbst hochkant gespeichert, wird es gedreht.
    img.addEventListener('load', () => {
      img.classList.toggle('is-turned', item.sideways && img.naturalHeight > img.naturalWidth);
    });
    img.addEventListener('error', () => {
      // Schärferes Bild nicht verfügbar (z. B. offline): beim kleinen bleiben
      if (img.src !== smallUrl) img.src = smallUrl;
      else img.remove();
    });
    img.src = smallUrl;
    button.append(img);
    button.sharpen = () => {
      button.sharpen = null;
      img.src = imageUrl(printing, 'normal');
    };
  }

  button.addEventListener('click', () => openCard(button, name, smallUrl, imageUrl(printing, 'large')));
  return button;
}

// Was sich an einer Karte ändern kann: ihre Stelle in der Liste, die Anzahl, "fehlt"
function updateCard(button, item, index) {
  const name = item.card?.name ?? 'Unbekannte Karte';
  const missing = Math.max(0, copiesInDeck(table.cards, item.card_id) - (data.owned.get(item.card_id) ?? 0));
  button.dataset.index = index;
  button.setAttribute('aria-label',
    `${item.quantity}× ${name}${missing > 0 ? `, fehlt ${missing}` : ''}: ansehen, Pfeiltasten verschieben`);
  button.querySelectorAll('.table-card-count, .table-card-missing').forEach((badge) => badge.remove());
  // Marken oben rechts bzw. links: Dieser Streifen bleibt auch im Stapel sichtbar
  if (item.quantity > 1) button.append(make('span', 'table-card-count', `×${item.quantity}`));
  if (missing > 0) button.append(make('span', 'table-card-missing', `fehlt ${missing}`));
}

// Großansicht mit −/+ und "Vom Tisch nehmen"
function openCard(button, name, smallUrl, largeUrl) {
  const controls = make('div', 'table-card-controls');
  const count = make('span', 'qty');
  const have = make('p', 'table-card-have');
  const control = (label, ariaLabel, className, action) => {
    const element = make('button', className, label);
    element.type = 'button';
    element.setAttribute('aria-label', ariaLabel);
    element.addEventListener('click', () => {
      // Ein Abgleich im Hintergrund kann die Karte inzwischen entfernt haben
      if (buttons.includes(button)) action(Number(button.dataset.index));
      if (buttons.includes(button)) refresh();
      else closeImageViewer();
    });
    return element;
  };
  const minus = control('−', `Eins weniger: ${name}`, 'qty-button', (index) => changeQuantity(index, -1));
  const plus = control('+', `Eins mehr: ${name}`, 'qty-button', (index) => changeQuantity(index, +1));
  const remove = control('Vom Tisch nehmen', `Vom Tisch nehmen: ${name}`,
    'button button-secondary table-card-remove', removeCard);
  const refresh = () => {
    const item = items[Number(button.dataset.index)];
    count.textContent = item.quantity;
    minus.disabled = item.quantity <= 1;
    plus.disabled = !item.card || !canAddCopy(table.cards, item.card, item.section);
    have.textContent = `In deiner Sammlung: ${data.owned.get(item.card_id) ?? 0}`;
  };
  refresh();
  controls.append(minus, count, plus, remove, have);
  openImageViewer({ smallUrl, largeUrl, caption: name, controls });
}

function renderLabel(label) {
  const element = make('span', `table-label table-label-${label.kind}`, label.text);
  element.style.left = `${label.x}px`;
  element.style.top = `${label.y}px`;
  return element;
}

const screenSize = () => {
  const area = el('table-area');
  return { width: area.clientWidth, height: area.clientHeight };
};

// Weiter unten liegende Karten kommen nach vorn. So bleibt in jedem Stapel der Name sichtbar,
// egal in welcher Reihenfolge man die Karten hingelegt hat.
function placeButton(button, x, y) {
  button.style.left = `${x}px`;
  button.style.top = `${y}px`;
  button.style.zIndex = Math.round(y) + 200000;
}

// Karten, Anzahlen und Positionen auf den Stand von table bringen.
// Vorhandene Karten behalten ihr Element, damit die Bilder nicht flackern.
function render() {
  const reusable = new Map();
  for (const button of buttons) {
    reusable.set(button.cardKey, [...(reusable.get(button.cardKey) ?? []), button]);
  }
  items = tableItems(table.cards, data.cardsById);
  buttons = items.map((item, index) => {
    const button = reusable.get(cardKeyOf(item))?.shift() ?? createCard(item);
    updateCard(button, item, index);
    return button;
  });
  const world = el('table-world');
  const keep = new Set(buttons);
  for (const child of [...world.children]) if (!keep.has(child)) child.remove();
  for (const button of buttons) if (button.parentNode !== world) world.append(button);
  el('table-sort').disabled = items.length === 0;
  el('table-add').hidden = false;
  setPickerState({
    entries: data.entries, tableCards: table.cards, owned: data.owned, quantities: data.quantities,
  });

  if (items.length === 0 && data.cardsById.size > 0) setStatus('Der Tisch ist noch leer. Leg über „+ Karten“ los.');
  else if (data.cardsById.size === 0) setStatus('Es fehlen die Kartendaten. Lade sie in den Optionen.');
  else setStatus('');

  refreshPositions();
  if (isFitted || !view) showAll();
  else setView(view);   // Abgleich im Hintergrund: Ausschnitt behalten
}

// Nur Positionen, Beschriftungen und Zahlen erneuern; die Bilder bleiben stehen (kein Flackern)
function refreshPositions() {
  items = tableItems(table.cards, data.cardsById);
  items.forEach((item, index) => placeButton(buttons[index], item.x, item.y));
  const labels = labelTexts(table.labels, items);
  el('table-world').querySelectorAll('.table-label').forEach((label) => label.remove());
  el('table-world').prepend(...labels.map(renderLabel));
  bounds = tableBounds(items, labels);
  el('table-undo').disabled = undoStack.length === 0;
  renderHead();
}

// ===== Ausschnitt =====

function setView(next) {
  view = keepInReach(next, bounds, screenSize());
  const world = el('table-world');
  world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  world.classList.toggle('is-near', view.scale >= NEAR_FROM);
  scheduleSharpen();
}

function showAll() {
  if (!table) return;
  isFitted = true;
  // Im Hochformat liegen unten zwei Knöpfe über der Fläche: Dort soll keine Karte verschwinden
  const { width, height } = screenSize();
  const covered = height > width && !el('table-to-deck').hidden && !el('view-tisch').matches('.has-picker, .has-deck-panel');
  setView(fitView(bounds, { width, height: covered ? height - BUTTONS_HEIGHT : height }));
}

function zoomBy(factor, x, y) {
  if (!table || drag) return;
  isFitted = false;
  setView(zoomAt(view, factor, x, y));
}

function zoomCenter(factor) {
  const screen = screenSize();
  zoomBy(factor, screen.width / 2, screen.height / 2);
}

// Nah herangezoomt wären die kleinen Bilder unscharf: für die sichtbaren Karten das größere Bild
// laden (ca. 70 KB). Erst wenn der Ausschnitt kurz stillsteht, sonst lädt das Wischen zu viel.
let sharpenTimer = null;
function scheduleSharpen() {
  clearTimeout(sharpenTimer);
  if (view.scale * window.devicePixelRatio < SHARP_FROM) return;
  sharpenTimer = setTimeout(() => {
    if (!items.length || el('view-tisch').hidden) return;
    const screen = screenSize();
    for (const [index, item] of items.entries()) {
      const left = item.x * view.scale + view.x;
      const top = item.y * view.scale + view.y;
      const visible = left < screen.width && top < screen.height &&
        left + item.width * view.scale > 0 && top + item.height * view.scale > 0;
      if (visible) buttons[index].sharpen?.();
    }
  }, 250);
}

// ===== Finger und Maus =====
// Pointer-Events melden Finger, Maus und Stift auf dieselbe Weise. pointers merkt sich, wo die
// aufgesetzten Finger gerade sind: Einer verschiebt eine Karte (oder daneben den Tisch), zwei zoomen.

const pointers = new Map();
let startPoint = null;       // wo der erste Finger aufgesetzt hat
let startIndex = null;       // auf welcher Karte (Stelle in items), null = daneben
let isDragging = false;      // hat sich der Finger weit genug bewegt?
let drag = null;             // gezogene Karte: { index, grabX, grabY (Griffpunkt auf der Karte), point }
let edgeFrame = null;

function localPoint(event) {
  const box = el('table-area').getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

const toTable = (point) => ({ x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale });

function handlePointerDown(event) {
  if (!table || (event.pointerType === 'mouse' && event.button !== 0)) return;
  if (pointers.size === 0) {
    startPoint = localPoint(event);
    const button = event.target.closest('.table-card');
    startIndex = button ? Number(button.dataset.index) : null;
    isDragging = false;
  } else {
    cancelDrag();            // zweiter Finger: doch zoomen, die Karte bleibt, wo sie war
    startIndex = null;
  }
  if (pointers.size < 2) pointers.set(event.pointerId, localPoint(event));
}

// Mittelpunkt und Abstand der aufgesetzten Finger
function fingers() {
  const [a, b = a] = [...pointers.values()];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
}

function handlePointerMove(event) {
  if (!table || !pointers.has(event.pointerId)) return;
  const point = localPoint(event);
  if (!isDragging) {
    const moved = Math.hypot(point.x - startPoint.x, point.y - startPoint.y);
    if (pointers.size === 1 && moved < TAP_TOLERANCE) return;
    isDragging = true;
    if (pointers.size === 1 && startIndex !== null && items[startIndex]) startDrag();
  }
  // Ab jetzt gehören alle Bewegungen dieses Fingers dem Tisch, auch außerhalb der Fläche
  const area = el('table-area');
  if (!area.hasPointerCapture(event.pointerId)) area.setPointerCapture(event.pointerId);

  if (drag) {
    pointers.set(event.pointerId, point);
    drag.point = point;
    updateDrag();
    return;
  }
  const before = fingers();
  pointers.set(event.pointerId, point);
  const after = fingers();
  isFitted = false;
  let next = { ...view, x: view.x + after.x - before.x, y: view.y + after.y - before.y };
  if (before.distance > 0 && after.distance > 0) {
    next = zoomAt(next, after.distance / before.distance, after.x, after.y);
  }
  setView(next);
}

function handlePointerUp(event) {
  if (!pointers.delete(event.pointerId) || !drag) return;
  const { index, overTrash } = drag;
  const { x, y } = dragPosition();
  stopDrag();
  if (overTrash) {
    removeCard(index);
    return;
  }
  commit({ cards: moveTableCard(items, index, x, y), labels: table.labels });
}

// Der Browser hat abgebrochen (z. B. Anruf): Karte zurücklegen
function handlePointerCancel(event) {
  if (pointers.delete(event.pointerId)) cancelDrag();
}

// ----- Karte ziehen -----

function startDrag() {
  const item = items[startIndex];
  const grabbed = toTable(startPoint);
  drag = { index: startIndex, grabX: grabbed.x - item.x, grabY: grabbed.y - item.y, point: startPoint };
  buttons[startIndex].classList.add('is-dragged');
  edgeFrame = requestAnimationFrame(pushAtEdge);
  // Der Streifen zum Wegnehmen liegt direkt unter der Fläche (über den Knöpfen oder der
  // Kartenauswahl). Reicht die Fläche bis ganz unten, liegt er in ihrem unteren Rand.
  const body = el('table-body');
  const bottom = body.offsetHeight + el('table-tools').offsetHeight;
  drag.trashTop = Math.min(el('table-area').offsetHeight, bottom - TRASH_HEIGHT);
  const trash = el('table-trash');
  trash.style.top = `${drag.trashTop}px`;
  trash.style.height = `${TRASH_HEIGHT}px`;
  trash.hidden = false;
}

function dragPosition() {
  const { x, y } = toTable(drag.point);
  return { x: x - drag.grabX, y: y - drag.grabY };
}

function updateDrag() {
  const { x, y } = dragPosition();
  const button = buttons[drag.index];
  placeButton(button, x, y);
  button.style.zIndex = 999999;
  drag.overTrash = drag.point.y >= drag.trashTop;
  el('table-trash').classList.toggle('is-active', drag.overTrash);
}

// Karte am Rand der Fläche festgehalten: Tisch langsam weiterschieben (nur wenn dort noch etwas
// liegt oder man herangezoomt hat, sonst würde "alles zeigen" bei jedem Zug am Rand verrutschen)
function pushAtEdge() {
  if (!drag) return;
  const screen = screenSize();
  const push = (value, size) => {
    if (value < EDGE) return Math.min(EDGE, EDGE - value) / 4;
    if (value > size - EDGE) return -Math.min(EDGE, value - (size - EDGE)) / 4;
    return 0;
  };
  const dx = push(drag.point.x, screen.width);
  // Unten nicht schieben, dort will man die Karte vielleicht wegnehmen
  const dy = Math.max(0, push(drag.point.y, screen.height));
  if (!isFitted && (dx !== 0 || dy !== 0)) {
    setView({ ...view, x: view.x + dx, y: view.y + dy });
    updateDrag();
  }
  edgeFrame = requestAnimationFrame(pushAtEdge);
}

function stopDrag() {
  cancelAnimationFrame(edgeFrame);
  buttons[drag.index]?.classList.remove('is-dragged');
  el('table-trash').hidden = true;
  drag = null;
}

function cancelDrag() {
  if (!drag) return;
  const { index } = drag;
  stopDrag();
  placeButton(buttons[index], items[index].x, items[index].y);
  reloadIfWaiting();
}

// Nach dem Ziehen meldet der Browser manchmal noch ein "click" → soll kein Bild öffnen.
// event.detail === 0: Klick per Tastatur, der ist immer gewollt.
function handleClickCapture(event) {
  if (isDragging && event.detail !== 0) {
    event.preventDefault();
    event.stopPropagation();
  }
  isDragging = false;
}

function handleWheel(event) {
  event.preventDefault();
  const { x, y } = localPoint(event);
  // deltaMode 1 = Zeilen statt Pixel (Firefox)
  const delta = event.deltaMode === 1 ? event.deltaY * 30 : event.deltaY;
  zoomBy(Math.exp(-delta * 0.0015), x, y);
}

const ARROWS = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] };

function handleKeyDown(event) {
  const step = ARROWS[event.key];
  const button = event.target.closest('.table-card');
  if (!step || !button || !table || drag) return;
  event.preventDefault();
  const index = Number(button.dataset.index);
  // Weit genug, dass die Karte nicht gleich wieder in ihre alte Spalte einrastet
  const { x, y } = items[index];
  commit({
    cards: moveTableCard(items, index, x + step[0] * 1.5 * GRID, y + step[1] * 1.5 * GRID),
    labels: table.labels,
  });
}

// ===== Schnittstelle zu app.js =====

// Adresse: #tisch/deck/<Deck-ID>, #tisch/<Tisch-ID> oder #tisch/neu
export function showTableView(param, sub) {
  pointers.clear();
  if (drag) stopDrag();
  let next = null;
  if (param === 'deck') next = sub ? { deckId: sub } : null;
  else if (param === 'neu') next = { fresh: true };
  else if (param) next = { tableId: param };
  el('table-save-error').textContent = '';
  el('table-menu').hidden = true;
  if (!next) {
    route = null;
    loadToken++;
    clearTable();
    el('table-back').href = '#decks';
    setStatus('Welcher Tisch? Du findest deine Tische unter „Decks“.');
    return;
  }
  // Derselbe Tisch wie eben, nur über eine andere Adresse? Dann stehen lassen.
  const isSame = table?.id && (next.tableId === table.id || (next.deckId && next.deckId === table.deck_id));
  if (!isSame) {
    clearTable();
    el('table-back').href = next.deckId ? `#decks/${encodeURIComponent(next.deckId)}` : '#decks';
    setStatus('Tisch wird gedeckt …');
  }
  route = next;
  isFitted = true;
  load().then(() => {
    // Leerer neuer Tisch: gleich mit dem Aussuchen beginnen
    if (next.fresh && route === next && table && !table.id) togglePicker(true);
  });
}

export function initTableView() {
  const area = el('table-area');
  area.addEventListener('pointerdown', handlePointerDown);
  area.addEventListener('pointermove', handlePointerMove);
  area.addEventListener('pointerup', handlePointerUp);
  area.addEventListener('pointercancel', handlePointerCancel);
  // Finger/Maus ohne Ziehen aus der Fläche heraus: sonst bliebe er für immer "aufgesetzt"
  area.addEventListener('pointerleave', handlePointerCancel);
  area.addEventListener('click', handleClickCapture, true);
  area.addEventListener('wheel', handleWheel, { passive: false });
  area.addEventListener('keydown', handleKeyDown);
  // Langes Drücken auf ein Bild: nicht das Menü des Browsers öffnen, sonst reißt das Ziehen ab
  area.addEventListener('contextmenu', (event) => event.preventDefault());
  // Tastatur (Tab) auf eine Karte außerhalb des Ausschnitts: Der Browser scrollt die Fläche.
  // Das in eine Verschiebung des Tisches umrechnen.
  area.addEventListener('scroll', () => {
    const { scrollLeft, scrollTop } = area;
    if (scrollLeft === 0 && scrollTop === 0) return;
    area.scrollTo(0, 0);
    if (!table) return;
    isFitted = false;
    setView({ ...view, x: view.x - scrollLeft, y: view.y - scrollTop });
  });

  el('table-zoom-in').addEventListener('click', () => zoomCenter(1.4));
  el('table-zoom-out').addEventListener('click', () => zoomCenter(1 / 1.4));
  el('table-fit').addEventListener('click', showAll);
  el('table-sort').addEventListener('click', handleSort);
  el('table-undo').addEventListener('click', handleUndo);
  el('table-take-deck').addEventListener('click', handleTakeDeck);
  el('table-take-deck-menu').addEventListener('click', handleTakeDeck);
  el('table-add').addEventListener('click', () => togglePicker(true));
  el('table-to-deck').addEventListener('click', () => toggleDeckPanel(true));
  initDeckPanel({
    onCreate: handleCreateDeck,
    onUpdate: handleUpdateDeck,
    onRestore: handleRestoreDeck,
    onClose: () => toggleDeckPanel(false),
  });
  initTablePicker({ onAdd: handleAdd, onClose: () => togglePicker(false) });
  el('table-menu-button').addEventListener('click', () => {
    el('table-menu').hidden = !el('table-menu').hidden;
    el('table-name-input').value = table?.name ?? '';
    showMessage(el('table-menu-message'), '');
  });
  el('table-rename-form').addEventListener('submit', handleRename);
  el('table-delete').addEventListener('click', handleDelete);

  // Handy gedreht oder Fenster geändert. Ein noch nicht gespeicherter Tisch wird neu sortiert,
  // wenn sich die Form deutlich ändert; ein gespeicherter behält seine Anordnung.
  new ResizeObserver(() => {
    const { width, height } = screenSize();
    if (!data || !table || width === 0 || height === 0) return;
    const shapeChange = sortedFor && (width / height) / (sortedFor.width / sortedFor.height);
    if (!table.id && data.deck && pendingSaves === 0 && !drag && (shapeChange > 1.25 || shapeChange < 0.8)) {
      sortFresh();
      refreshPositions();
      showAll();
    } else if (isFitted) showAll();
    else setView(view);
  }).observe(area);

  const reload = () => {
    if (route && !el('view-tisch').hidden) load();
  };
  window.addEventListener('tables-changed', reload);
  window.addEventListener('decks-changed', reload);
  window.addEventListener('collection-changed', reload);
  window.addEventListener('carddata-changed', () => {
    cachedEntries = null;
    reload();
  });
}
