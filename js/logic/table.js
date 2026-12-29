// table.js – reine Funktionen für den Tisch: Wo liegt welche Karte?
// Kein Zugriff auf Anzeige oder Speicher.
//
// Der Tisch hat eigene Maßeinheiten ("Tisch-Pixel"). Bei Zoom 100 % ist eine Einheit ein Pixel.
// Philipps Schema: Minions nach Kosten, dann die anderen Spells (auch nach Kosten), Sites separat.

import { compareText, compareElements } from './sort.js';
import { defaultSection, DECK_SECTIONS, MAX_CARD_QUANTITY_IN_DECK } from './decks.js';
import { COST_CURVE_MAX } from './deckStats.js';

// Maße einer Karte (Seitenverhältnis der Kartenbilder). Sites liegen quer.
export const CARD_WIDTH = 146;
export const CARD_HEIGHT = 204;

// Unsichtbares Raster, in das Karten einrasten. Alle Abstände unten sind Vielfache davon.
export const GRID = 22;
export const STACK_STEP = 2 * GRID;      // so viel bleibt von einer überdeckten Karte sichtbar (Kopf mit Namen)
const COLUMN = 7 * GRID;                 // Karte (146) + 8 Abstand
const ROW = 10 * GRID;                   // Karte (204) + 16 Abstand
const SITE_COLUMN = 10 * GRID;           // quer liegende Karte: Breite 204, Höhe 146
const SITE_ROW = 7 * GRID;
const COLUMN_GAP = COLUMN - CARD_WIDTH;
const TITLE_HEIGHT = 2 * GRID;           // Platz für eine Bereichs-Überschrift
const BLOCK_GAP = 24;                    // Mindestabstand zwischen den Bereichen

// Grenzen für gespeicherte Tische (wie in der Online-Datenbank, supabase/008_deck_tables.sql)
export const MAX_TABLE_NAME_LENGTH = 60;
export const MAX_TABLE_CARDS = 300;
export const MAX_TABLE_LABELS = 40;
const MAX_POSITION = 100000;

const snap = (value) => Math.round(value / GRID) * GRID;
const snapUp = (value) => Math.ceil(value / GRID) * GRID;

// Zu welchem Bereich auf dem Tisch gehört ein Eintrag des Decks?
// 'avatar' | 'minions' | 'spells' | 'sites' | 'collection' (Sideboard)
export function tableGroup(row) {
  if (row.section === 'collection') return 'collection';
  // Unbekannte Karte (fehlt in den Kartendaten): Dann zählt nur der Abschnitt im Deck
  const section = row.card ? defaultSection(row.card) : row.section;
  if (section === 'avatar') return 'avatar';
  if (section === 'atlas') return 'sites';
  return row.card?.type === 'Minion' ? 'minions' : 'spells';
}

// Spalte einer Karte: 0 … 6, 7 (= "7+") oder null, wenn die Karte keine Kosten hat
const costColumn = (card) =>
  (Number.isFinite(card?.cost) ? Math.min(COST_CURVE_MAX, Math.max(0, card.cost)) : null);

const costLabel = (cost) =>
  (cost === null ? '–' : cost === COST_CURVE_MAX ? `${COST_CURVE_MAX}+` : String(cost));

// Innerhalb einer Spalte: Kosten, dann Element, dann Name. Karten ohne Kosten ans Ende.
function compareRows(a, b) {
  return (a.card?.cost ?? 999) - (b.card?.cost ?? 999) ||
    compareElements(a.card?.elements ?? [], b.card?.elements ?? []) ||
    compareText(a.card?.name ?? a.card_id, b.card?.name ?? b.card_id);
}

const countCards = (rows) => rows.reduce((sum, row) => sum + row.quantity, 0);

// Deck-Einträge nach Tisch-Bereich, jeweils sortiert, und die Anzahl Karten pro Bereich:
// { rows: { avatar: [...], … }, counts: { avatar: 1, … } }. Jede Zeile bekommt ihre Karte und ihre Stelle in cards (index) dazu.
export function groupTableCards(cards, cardsById) {
  const rows = { avatar: [], minions: [], spells: [], sites: [], collection: [] };
  cards.forEach((c, index) => {
    const row = { ...c, index, card: cardsById.get(c.card_id) ?? null };
    rows[tableGroup(row)].push(row);
  });
  const counts = {};
  for (const [group, list] of Object.entries(rows)) {
    list.sort(compareRows);
    counts[group] = countCards(list);
  }
  return { rows, counts };
}

// ===== Bereiche (Blöcke) =====
// Ein Block = { items, labels, width, height } mit Positionen ab seiner eigenen Ecke links oben.
// Die Reihenfolge in items ist auch die Stapel-Reihenfolge: spätere liegen über früheren.

// Eine Beschriftung gilt für ein Rechteck. Gezählt werden darin die Karten ihres Bereichs (und
// ihrer Kosten), siehe labelTexts. So stimmt die Zahl auch, wenn man Karten wegschiebt.
const titleLabel = (group, width, height) => ({ kind: 'title', group, cost: null, x: 0, y: 0, width, height });

const upright = (row, x, y) => ({ ...row, x, y });

// Spalten nach Kosten, darin überlappend gestapelt. columns = Kosten, die eine Spalte bekommen.
function costBlock(group, rows, columns) {
  const items = [];
  const labels = [];
  const top = 3 * GRID;
  const longest = Math.max(...columns.map((cost) => rows.filter((row) => costColumn(row.card) === cost).length));
  const width = columns.length * COLUMN - COLUMN_GAP;
  const height = top + (longest - 1) * STACK_STEP + CARD_HEIGHT;
  columns.forEach((cost, index) => {
    const stack = rows.filter((row) => costColumn(row.card) === cost);
    if (stack.length === 0) return;
    const x = index * COLUMN;
    labels.push({ kind: 'cost', group, cost, x, y: 34, width: CARD_WIDTH, height: height - 34 });
    stack.forEach((row, i) => items.push(upright(row, x, top + i * STACK_STEP)));
  });
  return { items, labels: [titleLabel(group, width, height), ...labels], width, height };
}

// Karten in Reihen nebeneinander, ohne Überlappung
// (hasSites: In der Collection können auch quer liegende Sites sein, dann breitere Spalten)
function gridBlock(group, rows, columnCount, isSite, hasSites = isSite) {
  const stepX = hasSites ? SITE_COLUMN : COLUMN;
  const stepY = isSite ? SITE_ROW : ROW;
  const items = rows.map((row, i) =>
    upright(row, (i % columnCount) * stepX, TITLE_HEIGHT + Math.floor(i / columnCount) * stepY));
  const width = Math.min(rows.length, columnCount) * stepX - (hasSites ? 16 : 8);
  const height = TITLE_HEIGHT + Math.ceil(rows.length / columnCount) * stepY - (isSite ? 8 : 16);
  return { items, labels: [titleLabel(group, width, height)], width, height };
}

// Setzt die Bereiche nach einem bestimmten Muster zusammen.
//   layout = { spellsBeside, siteColumns, sitesRight }
//     spellsBeside: andere Spells rechts neben statt unter den Minions
//     sitesRight:   Avatar und Sites rechts daneben statt darunter
//     siteColumns:  wie viele Sites nebeneinander
function arrange(rows, layout) {
  const items = [];
  const labels = [];
  let width = 0;
  let height = 0;

  const put = (block, x, y) => {
    items.push(...block.items.map((item) => ({ ...item, x: item.x + x, y: item.y + y })));
    labels.push(...block.labels.map((label) => ({ ...label, x: label.x + x, y: label.y + y })));
    width = Math.max(width, x + block.width);
    height = Math.max(height, y + block.height);
  };
  const right = () => (width > 0 ? snapUp(width + BLOCK_GAP) : 0);
  const below = () => (height > 0 ? snapUp(height + BLOCK_GAP) : 0);

  const columnsOf = (list) => [...new Set(list.map((row) => costColumn(row.card)))]
    .sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
  if (layout.spellsBeside) {
    if (rows.minions.length > 0) put(costBlock('minions', rows.minions, columnsOf(rows.minions)), 0, 0);
    if (rows.spells.length > 0) put(costBlock('spells', rows.spells, columnsOf(rows.spells)), right(), 0);
  } else {
    // Untereinander: beide benutzen dieselben Spalten, damit gleiche Kosten untereinander liegen
    const columns = columnsOf([...rows.minions, ...rows.spells]);
    if (rows.minions.length > 0) put(costBlock('minions', rows.minions, columns), 0, 0);
    if (rows.spells.length > 0) put(costBlock('spells', rows.spells, columns), 0, below());
  }

  // Avatar und Sites; rechts daneben liegt der Avatar über den Sites, darunter links von ihnen
  let x = layout.sitesRight ? right() : 0;
  let y = layout.sitesRight ? 0 : below();
  if (rows.avatar.length > 0) {
    const block = gridBlock('avatar', rows.avatar, layout.sitesRight ? 2 : 1, false);
    put(block, x, y);
    if (layout.sitesRight) y += snapUp(block.height + BLOCK_GAP);
    else x += snapUp(block.width + BLOCK_GAP);
  }
  if (rows.sites.length > 0) put(gridBlock('sites', rows.sites, layout.siteColumns, true), x, y);

  if (rows.collection.length > 0) {
    const hasSites = rows.collection.some((row) => row.card && defaultSection(row.card) === 'atlas');
    const columnCount = Math.max(hasSites ? 3 : 5, Math.floor((width + COLUMN_GAP) / (hasSites ? SITE_COLUMN : COLUMN)));
    put(gridBlock('collection', rows.collection, columnCount, false, hasSites), 0, below());
  }
  return { items, labels, width, height };
}

// Legt ein Deck nach dem Schema auf den Tisch, passend zur Form der Fläche (screen = { width, height }):
// Es probiert mehrere Muster durch und nimmt das, bei dem die Karten am größten zu sehen sind.
// Liefert { cards, labels }: cards in derselben Reihenfolge wie übergeben, mit neuen Positionen,
// labels = [{ kind: 'title' | 'cost', group, cost, x, y, width, height }].
export function sortedTable(cards, cardsById, screen) {
  const { rows } = groupTableCards(cards, cardsById);
  let best = null;
  let bestScale = -1;
  for (const spellsBeside of [false, true]) {
    for (const sitesRight of [false, true]) {
      for (let siteColumns = 1; siteColumns <= 8; siteColumns++) {
        const table = arrange(rows, { spellsBeside, sitesRight, siteColumns });
        const scale = Math.min(screen.width / Math.max(1, table.width), screen.height / Math.max(1, table.height));
        if (scale > bestScale) {
          best = table;
          bestScale = scale;
        }
      }
    }
  }
  const byIndex = new Map(best.items.map((item) => [item.index, item]));
  return {
    cards: cards.map((c, index) => ({
      card_id: c.card_id, section: c.section, quantity: c.quantity,
      x: byIndex.get(index).x, y: byIndex.get(index).y,
    })),
    labels: best.labels,
  };
}

// ===== Gespeicherte Tische =====

const isPosition = (n) => Number.isFinite(n) && Math.abs(n) <= MAX_POSITION;

// Bereinigt die Karten eines Tisches (Daten vom Server oder aus einem Backup).
// Anders als im Deck darf dieselbe Karte an mehreren Stellen liegen.
export function normalizeTableCards(cards) {
  if (!Array.isArray(cards)) return [];
  return cards
    .filter((c) => typeof c?.card_id === 'string' && c.card_id.length > 0 && c.card_id.length <= 100 &&
      DECK_SECTIONS.includes(c.section) && Number.isInteger(c.quantity) && c.quantity >= 1 &&
      isPosition(c.x) && isPosition(c.y))
    .slice(0, MAX_TABLE_CARDS)
    .map((c) => ({
      card_id: c.card_id,
      section: c.section,
      quantity: Math.min(MAX_CARD_QUANTITY_IN_DECK, c.quantity),
      x: Math.round(c.x),
      y: Math.round(c.y),
    }));
}

const GROUP_TITLES = {
  avatar: 'Avatar', minions: 'Minions', spells: 'Andere Spells', sites: 'Sites', collection: 'Collection',
};

export function normalizeTableLabels(labels) {
  if (!Array.isArray(labels)) return [];
  return labels
    .filter((l) => (l?.kind === 'title' || l?.kind === 'cost') && Object.hasOwn(GROUP_TITLES, l.group) &&
      [l.x, l.y, l.width, l.height].every(isPosition))
    .slice(0, MAX_TABLE_LABELS)
    .map((l) => ({
      kind: l.kind,
      group: l.group,
      cost: Number.isInteger(l.cost) ? l.cost : null,
      x: Math.round(l.x), y: Math.round(l.y), width: Math.round(l.width), height: Math.round(l.height),
    }));
}

// Bereinigt den Namen eines Tisches. Wirft einen Fehler, wenn er ungültig ist.
export function cleanTableName(name) {
  const trimmed = String(name ?? '').trim();
  const length = [...trimmed].length;
  if (length < 1 || length > MAX_TABLE_NAME_LENGTH) {
    throw new Error(`Der Name des Tisches muss 1 bis ${MAX_TABLE_NAME_LENGTH} Zeichen lang sein.`);
  }
  return trimmed;
}

// ===== Karten auf dem Tisch =====

// Ergänzt jede Karte um das, was die Anzeige braucht: Kartendaten, Bereich, Größe.
export function tableItems(cards, cardsById) {
  return cards.map((c) => {
    const card = cardsById.get(c.card_id) ?? null;
    const group = tableGroup({ ...c, card });
    // Sites liegen quer, auch in der Collection
    const sideways = group === 'sites' || (card !== null && defaultSection(card) === 'atlas');
    return {
      ...c, card, group, sideways,
      width: sideways ? CARD_HEIGHT : CARD_WIDTH,
      height: sideways ? CARD_WIDTH : CARD_HEIGHT,
    };
  });
}

// Beschriftungen mit aktueller Anzahl. Liegt keine passende Karte mehr darunter, fällt sie weg.
export function labelTexts(labels, items) {
  return labels.map((label) => {
    const count = items.reduce((sum, item) => {
      const middle = item.x + item.width / 2;
      const inside = middle >= label.x && middle <= label.x + label.width &&
        // Der Kopf der Karte zählt; unten etwas Luft, weil Stapel durch neue Karten länger werden
        item.y >= label.y && item.y <= label.y + label.height + STACK_STEP;
      const fits = item.group === label.group &&
        (label.kind === 'title' || costColumn(item.card) === label.cost);
      return inside && fits ? sum + item.quantity : sum;
    }, 0);
    const text = label.kind === 'title'
      ? `${GROUP_TITLES[label.group]} (${count})`
      : `Kosten ${costLabel(label.cost)}: ${count}`;
    return { ...label, text, count };
  }).filter((label) => label.count > 0);
}

// Rechteck, in dem alles liegt: { x, y, width, height }
export function tableBounds(items, labels = []) {
  const boxes = [...items, ...labels.map((l) => ({ x: l.x, y: l.y, width: CARD_WIDTH, height: GRID }))];
  if (boxes.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x, y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  };
}

// Legt die Karte an Stelle index auf (x, y) ab. Liefert die neue Liste (Reihenfolge bleibt).
//   - Sie rastet ins Raster ein, neben einem Stapel genau in dessen Spalte.
//   - Auf einem Stapel abgelegt, reiht sie sich ein: Die Karten darunter rücken nach unten.
//   - Der Stapel, aus dem sie kommt, rückt zusammen.
// items = Ergebnis von tableItems (für die Größen).
export function moveTableCard(items, index, x, y) {
  const moved = { ...items[index] };
  const others = items.map((item, i) => (i === index ? null : { ...item }));
  const sameColumn = (columnX) => others
    .filter((o) => o && o.sideways === moved.sideways && o.x === columnX)
    .sort((a, b) => a.y - b.y);

  // Alter Stapel: alles, was dicht unter der Karte lag, rückt um einen Schritt auf
  let previous = moved.y;
  for (const other of sameColumn(moved.x)) {
    if (other.y <= moved.y) continue;
    if (other.y - previous > STACK_STEP) break;
    previous = other.y;
    other.y -= STACK_STEP;
  }

  // Neue Stelle: Raster, oder die Spalte einer Karte, die sie fast deckungsgleich überlappt
  let newX = snap(x);
  let newY = snap(y);
  const near = others
    .filter((o) => o && o.sideways === moved.sideways &&
      Math.abs(o.x - x) <= 2 * GRID && Math.abs(o.y - y) < moved.height)
    .sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
  if (near) newX = near.x;

  const column = sameColumn(newX);
  const above = column.filter((o) => o.y <= newY && newY - o.y < STACK_STEP).at(-1);
  if (above) newY = above.y + STACK_STEP;
  let last = newY;
  for (const other of column) {
    if (other === above || other.y < newY) continue;
    if (other.y - last >= STACK_STEP) break;
    other.y = last + STACK_STEP;
    last = other.y;
  }
  others[index] = { ...moved, x: newX, y: newY };
  return toTableCards(others);
}

// Nimmt die Karte an Stelle index vom Tisch; ihr Stapel rückt zusammen.
export function removeTableCard(items, index) {
  // Weit weg schieben und dann weglassen: So gilt dieselbe Regel fürs Zusammenrücken
  return moveTableCard(items, index, MAX_POSITION, MAX_POSITION).filter((_, i) => i !== index);
}

// Legt ein Exemplar einer Karte auf den Tisch. Liegt sie dort schon, steigt die Anzahl.
// Sonst kommt sie rechts neben die zuletzt hingelegte Karte, bzw. in eine neue Reihe unter
// alles andere. last = { index, x, y } der zuletzt hingelegten Karte oder null; wurde sie
// inzwischen verschoben, beginnt eine neue Reihe.
// Liefert { cards, index } (index = Stelle der Karte in cards).
export function addTableCard(tableCards, card, cardsById, last = null) {
  const section = defaultSection(card);
  const existing = tableCards.findLastIndex((c) => c.card_id === card.id && c.section === section);
  if (existing >= 0) {
    return {
      cards: tableCards.map((c, i) => (i === existing ? { ...c, quantity: c.quantity + 1 } : c)),
      index: existing,
    };
  }

  const items = tableItems(tableCards, cardsById);
  const [added] = tableItems([{ card_id: card.id, section, quantity: 1, x: 0, y: 0 }], cardsById);
  const bounds = tableBounds(items);
  if (items.length > 0) {
    added.x = snap(bounds.x);
    added.y = snapUp(bounds.y + bounds.height + BLOCK_GAP);
  }
  const before = last && items[last.index];
  if (before && before.x === last.x && before.y === last.y) {
    const x = before.x + (before.sideways ? SITE_COLUMN : COLUMN);
    const right = x + added.width;
    const isFree = !items.some((o) => x < o.x + o.width && right > o.x &&
      before.y < o.y + o.height && before.y + added.height > o.y);
    if (isFree && right <= bounds.x + Math.max(bounds.width, 5 * COLUMN)) {
      added.x = x;
      added.y = before.y;
    }
  }
  return { cards: [...tableCards, ...toTableCards([added])], index: tableCards.length };
}

// Nur die Felder, die gespeichert werden
export const toTableCards = (items) =>
  items.map(({ card_id, section, quantity, x, y }) => ({ card_id, section, quantity, x, y }));

// ===== Deck und Tisch vergleichen =====

const cardKey = (c) => `${c.section}|${c.card_id}`;

function countByKey(cards) {
  const counts = new Map();
  for (const c of cards) counts.set(cardKey(c), (counts.get(cardKey(c)) ?? 0) + c.quantity);
  return counts;
}

// Liegen auf dem Tisch genau die Karten des Decks?
export function sameCards(tableCards, deckCards) {
  const a = countByKey(tableCards);
  const b = countByKey(deckCards);
  return a.size === b.size && [...a].every(([key, count]) => b.get(key) === count);
}

// Was ändert sich am Deck, wenn es die Karten des Tisches bekommt?
// Liefert { added, removed }, jeweils [{ name, quantity }] nach Namen sortiert.
export function deckChanges(tableCards, deckCards, cardsById) {
  const onTable = countByKey(tableCards);
  const inDeck = countByKey(deckCards);
  const added = [];
  const removed = [];
  const seen = new Set();
  for (const c of [...tableCards, ...deckCards]) {
    const key = cardKey(c);
    if (seen.has(key)) continue;
    seen.add(key);
    const difference = (onTable.get(key) ?? 0) - (inDeck.get(key) ?? 0);
    const entry = { name: cardsById.get(c.card_id)?.name ?? 'Unbekannte Karte', quantity: Math.abs(difference) };
    if (difference > 0) added.push(entry);
    if (difference < 0) removed.push(entry);
  }
  const byName = (a, b) => a.name.localeCompare(b.name, 'de');
  return { added: added.sort(byName), removed: removed.sort(byName) };
}

// Übernimmt den Stand des Decks: Vorhandene Karten bleiben liegen (mit neuer Anzahl),
// entfernte verschwinden, neue kommen in eine Reihe unter alles andere.
export function applyDeckToTable(tableCards, deckCards, cardsById) {
  const open = countByKey(deckCards);
  const result = [];
  for (const c of tableCards) {
    const left = open.get(cardKey(c)) ?? 0;
    if (left === 0) continue;
    // Liegt eine Karte an mehreren Stellen, bekommt die letzte den Rest
    const isLast = !tableCards.slice(tableCards.indexOf(c) + 1).some((o) => cardKey(o) === cardKey(c));
    const quantity = isLast ? left : Math.min(left, c.quantity);
    open.set(cardKey(c), left - quantity);
    result.push({ ...c, quantity });
  }
  const bounds = tableBounds(tableItems(result, cardsById));
  const added = deckCards.filter((c) => (open.get(cardKey(c)) ?? 0) > 0)
    .map((c) => ({ card_id: c.card_id, section: c.section, quantity: open.get(cardKey(c)), x: 0, y: 0 }));
  let x = snap(bounds.x);
  let y = result.length > 0 ? snapUp(bounds.y + bounds.height + BLOCK_GAP) : 0;
  const maxWidth = Math.max(bounds.width, 5 * COLUMN);
  for (const item of tableItems(added, cardsById)) {
    if (x > bounds.x && x + item.width > bounds.x + maxWidth) {
      x = snap(bounds.x);
      y += ROW;
    }
    result.push({ ...toTableCards([item])[0], x, y });
    x += item.sideways ? SITE_COLUMN : COLUMN;
  }
  return result;
}

// ===== Ausschnitt (Zoom und Verschieben) =====
// view = { scale, x, y }: Punkt (px, py) auf dem Tisch liegt am Bildschirm bei (px·scale + x, py·scale + y).

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 2.5;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// bounds = Ergebnis von tableBounds, screen = { width, height } der Fläche in Pixeln.

// "Alles zeigen": größter Zoom, bei dem der ganze Tisch mit Rand in die Fläche passt, mittig.
// Höchstens 100 %, damit wenige Karten nicht riesig werden.
export function fitView(bounds, screen, margin = 12) {
  const scale = clamp(Math.min(
    (screen.width - 2 * margin) / Math.max(1, bounds.width),
    (screen.height - 2 * margin) / Math.max(1, bounds.height)), MIN_SCALE, 1);
  return {
    scale,
    x: (screen.width - bounds.width * scale) / 2 - bounds.x * scale,
    y: Math.max(margin, (screen.height - bounds.height * scale) / 2) - bounds.y * scale,
  };
}

// Zoomt um factor, der Punkt (px, py) am Bildschirm bleibt dabei an seiner Stelle.
export function zoomAt(view, factor, px, py) {
  const scale = clamp(view.scale * factor, MIN_SCALE, MAX_SCALE);
  const real = scale / view.scale;
  return { scale, x: px - (px - view.x) * real, y: py - (py - view.y) * real };
}

// Hält den Tisch erreichbar: Ein Stück davon (keep Pixel) bleibt immer in der Fläche.
export function keepInReach(view, bounds, screen, keep = 60) {
  return {
    scale: view.scale,
    x: clamp(view.x, keep - (bounds.x + bounds.width) * view.scale, screen.width - keep - bounds.x * view.scale),
    y: clamp(view.y, keep - (bounds.y + bounds.height) * view.scale, screen.height - keep - bounds.y * view.scale),
  };
}
