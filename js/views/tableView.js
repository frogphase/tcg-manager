// tableView.js – Ansicht "Tisch" (#tisch/deck/<Deck-ID>): alle Karten eines Decks als Bilder auf
// einen Blick, sortiert nach Minions (nach Kosten), anderen Spells und Sites.
// Mit dem Finger verschieben, mit zwei Fingern (oder Mausrad, − / +) zoomen, Antippen zeigt groß.
// Diese Ansicht liest nur, sie ändert am Deck nichts. Wo welche Karte liegt, rechnet logic/table.js.

import { getDeck, getAllCards, getAllPrintings, getCollection } from '../storage.js';
import { ownedCardCounts, copiesInDeck } from '../logic/decks.js';
import { displayPrinting } from '../logic/sets.js';
import { sortPrintings } from '../logic/sort.js';
import { costCurve } from '../logic/deckStats.js';
import { sortedTable, fitView, zoomAt, keepInReach } from '../logic/table.js';
import { imageUrl } from '../cardImages.js';
import { make } from './cardList.js';
import { openImageViewer } from './imageViewer.js';

const TAP_TOLERANCE = 8;     // so viele Pixel darf der Finger wackeln, ohne dass es als Ziehen zählt
const NEAR_FROM = 0.55;      // ab diesem Zoom sind Kartennamen lesbar → kleine Marken unter dem Namen
const SHARP_FROM = 1.3;      // ab so vielen echten Pixeln pro Tisch-Pixel das schärfere Bild laden

const el = (id) => document.getElementById(id);

let deckId = null;           // welches Deck liegt auf dem Tisch?
let loadToken = 0;           // gegen veraltete Antworten, wie in deckView.js
let data = null;             // { deck, cardsById, printingsByCard, quantities, owned }
let table = null;            // Ergebnis von sortedTable
let tableScreen = null;      // für welche Flächengröße { width, height } table berechnet ist
let view = null;             // Ausschnitt { scale, x, y }
let isFitted = true;         // zeigt der Ausschnitt gerade "alles"? Dann bei neuer Größe neu einpassen

// ===== Daten laden =====

function setStatus(text, isError = false) {
  const status = el('table-status');
  status.className = `list-status table-status${isError ? ' error' : ''}`;
  status.textContent = text;
  status.hidden = !text;
}

async function load() {
  const token = ++loadToken;
  try {
    const [deck, cards, printings, collection] = await Promise.all([
      getDeck(deckId), getAllCards(), getAllPrintings(), getCollection(),
    ]);
    if (token !== loadToken) return;

    if (!deck) {
      clearTable();
      setStatus('Dieses Deck gibt es nicht (mehr).');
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
      printingsByCard,
      quantities,
      owned: ownedCardCounts(collection, printings),
    };
    render();
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Tisch konnte nicht geladen werden:', error);
    clearTable();
    setStatus(`Tisch konnte nicht geladen werden: ${error.message}`, true);
  }
}

function clearTable() {
  data = null;
  table = null;
  view = null;
  el('table-name').textContent = '';
  el('table-counts').textContent = '';
  el('table-curve').replaceChildren();
  el('table-world').replaceChildren();
}

// ===== Kopf: Zähler und kleine Kostenkurve =====

function renderHead() {
  const { deck, cardsById } = data;
  const { counts } = table;
  el('table-name').textContent = deck.name;
  const parts = [`${counts.minions} Minions`, `${counts.spells} andere Spells`, `${counts.sites} Sites`];
  if (counts.avatar !== 1) parts.push(counts.avatar === 0 ? 'kein Avatar' : `${counts.avatar} Avatare`);
  if (counts.collection > 0) parts.push(`${counts.collection} Collection`);
  el('table-counts').textContent = parts.join(' · ');

  const { buckets, total } = costCurve(deck.cards, cardsById);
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
}

// ===== Karten =====

function renderCard(item) {
  const name = item.card?.name ?? 'Unbekannte Karte';
  const printing = displayPrinting(
    { printings: data.printingsByCard.get(item.card_id) ?? [] }, data.quantities);
  const missing = Math.max(0,
    copiesInDeck(data.deck.cards, item.card_id) - (data.owned.get(item.card_id) ?? 0));

  const button = make('button', 'table-card');
  button.type = 'button';
  button.setAttribute('aria-label',
    `${item.quantity}× ${name}${missing > 0 ? `, fehlt ${missing}` : ''}: Bild ansehen`);
  button.style.left = `${item.x}px`;
  button.style.top = `${item.y}px`;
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
    item.sharpen = () => {
      item.sharpen = null;
      img.src = imageUrl(printing, 'normal');
    };
  }
  // Marken oben rechts bzw. links: Dieser Streifen bleibt auch im Stapel sichtbar
  if (item.quantity > 1) button.append(make('span', 'table-card-count', `×${item.quantity}`));
  if (missing > 0) button.append(make('span', 'table-card-missing', `fehlt ${missing}`));

  button.addEventListener('click', () => openImageViewer({
    smallUrl,
    largeUrl: imageUrl(printing, 'large'),
    caption: `${item.quantity}× ${name}${missing > 0 ? ` – fehlt ${missing}` : ''}`,
  }));
  return button;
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

function render() {
  tableScreen = screenSize();
  table = sortedTable(data.deck.cards, data.cardsById, tableScreen);
  renderHead();
  el('table-world').replaceChildren(...table.labels.map(renderLabel), ...table.items.map(renderCard));

  if (table.items.length === 0) setStatus('Noch keine Karten im Deck.');
  else if (data.cardsById.size === 0) setStatus('Es fehlen die Kartendaten. Lade sie in den Optionen.');
  else setStatus('');

  if (isFitted || !view) showAll();
  else setView(view);   // Abgleich im Hintergrund: Ausschnitt behalten
}

// ===== Ausschnitt =====

function setView(next) {
  view = keepInReach(next, table, screenSize());
  el('table-world').style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  el('table-world').classList.toggle('is-near', view.scale >= NEAR_FROM);
  el('table-zoom').textContent = `${Math.round(view.scale * 100)} %`;
  scheduleSharpen();
}

function showAll() {
  if (!table) return;
  isFitted = true;
  setView(fitView(table, screenSize()));
}

function zoomBy(factor, x, y) {
  if (!table) return;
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
    if (!table || el('view-tisch').hidden) return;
    const screen = screenSize();
    for (const item of table.items) {
      const left = item.x * view.scale + view.x;
      const top = item.y * view.scale + view.y;
      const visible = left < screen.width && top < screen.height &&
        left + item.width * view.scale > 0 && top + item.height * view.scale > 0;
      if (visible) item.sharpen?.();
    }
  }, 250);
}

// ===== Finger und Maus =====
// Pointer-Events melden Finger, Maus und Stift auf dieselbe Weise. pointers merkt sich, wo die
// aufgesetzten Finger gerade sind: einer verschiebt den Tisch, zwei zoomen (und verschieben).

const pointers = new Map();
let startPoint = null;       // wo der erste Finger aufgesetzt hat
let isDragging = false;      // hat sich der Finger weit genug bewegt?

function localPoint(event) {
  const box = el('table-area').getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

function handlePointerDown(event) {
  if (!table || (event.pointerType === 'mouse' && event.button !== 0)) return;
  if (pointers.size === 0) {
    startPoint = localPoint(event);
    isDragging = false;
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
  }
  // Ab jetzt gehören alle Bewegungen dieses Fingers dem Tisch, auch außerhalb der Fläche
  const area = el('table-area');
  if (!area.hasPointerCapture(event.pointerId)) area.setPointerCapture(event.pointerId);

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

function handlePointerEnd(event) {
  pointers.delete(event.pointerId);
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

// ===== Schnittstelle zu app.js =====

// Adresse: #tisch/deck/<Deck-ID>
export function showTableView(kind, id) {
  pointers.clear();
  if (kind !== 'deck' || !id) {
    deckId = null;
    loadToken++;
    clearTable();
    el('table-back').href = '#decks';
    setStatus('Öffne ein Deck und tippe dort auf „Auf dem Tisch ansehen“.');
    return;
  }
  el('table-back').href = `#decks/${encodeURIComponent(id)}`;
  if (id !== deckId) {
    deckId = id;
    clearTable();
    setStatus('Tisch wird gedeckt …');
  }
  isFitted = true;
  load();
}

export function initTableView() {
  const area = el('table-area');
  area.addEventListener('pointerdown', handlePointerDown);
  area.addEventListener('pointermove', handlePointerMove);
  area.addEventListener('pointerup', handlePointerEnd);
  area.addEventListener('pointercancel', handlePointerEnd);
  // Finger/Maus ohne Ziehen aus der Fläche heraus: sonst bliebe er für immer "aufgesetzt"
  area.addEventListener('pointerleave', handlePointerEnd);
  area.addEventListener('click', handleClickCapture, true);
  area.addEventListener('wheel', handleWheel, { passive: false });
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

  // Handy gedreht oder Fenster geändert: neu anordnen, wenn sich die Form deutlich ändert
  new ResizeObserver(() => {
    const { width, height } = screenSize();
    if (!data || !table || width === 0 || height === 0) return;
    const shapeChange = (width / height) / (tableScreen.width / tableScreen.height);
    if (shapeChange > 1.25 || shapeChange < 0.8) {
      isFitted = true;
      render();
    } else if (isFitted) showAll();
    else setView(view);
  }).observe(area);

  const reload = () => {
    if (deckId && !el('view-tisch').hidden) load();
  };
  window.addEventListener('decks-changed', reload);
  window.addEventListener('collection-changed', reload);
  window.addEventListener('carddata-changed', reload);
}
