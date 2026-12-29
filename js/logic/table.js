// table.js – reine Funktionen für den Tisch: Wo liegt welche Karte?
// Kein Zugriff auf Anzeige oder Speicher.
//
// Der Tisch hat eigene Maßeinheiten ("Tisch-Pixel"). Bei Zoom 100 % ist eine Einheit ein Pixel.
// Philipps Schema: Minions nach Kosten, dann die anderen Spells (auch nach Kosten), Sites separat.

import { compareText, compareElements } from './sort.js';
import { defaultSection } from './decks.js';
import { COST_CURVE_MAX } from './deckStats.js';

// Maße einer Karte (Seitenverhältnis der Kartenbilder). Sites liegen quer.
export const CARD_WIDTH = 146;
export const CARD_HEIGHT = 204;

const GAP = 12;             // Abstand zwischen Karten nebeneinander
const STACK_STEP = 44;      // so viel bleibt von einer überdeckten Karte sichtbar (Kopf mit Namen)
const LABEL_HEIGHT = 34;    // Platz für eine Beschriftung über den Karten
const BLOCK_GAP = 36;       // Abstand zwischen den Bereichen

const COLUMN = CARD_WIDTH + GAP;
const SITE_COLUMN = CARD_HEIGHT + GAP;   // quer liegende Karte: Breite = CARD_HEIGHT
const SITE_ROW = CARD_WIDTH + GAP;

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
// { rows: { avatar: [...], … }, counts: { avatar: 1, … } }. Jede Zeile bekommt ihre Karte dazu.
export function groupTableCards(cards, cardsById) {
  const rows = { avatar: [], minions: [], spells: [], sites: [], collection: [] };
  for (const c of cards) {
    const row = { ...c, card: cardsById.get(c.card_id) ?? null };
    rows[tableGroup(row)].push(row);
  }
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

const title = (text, rows) => ({ text: `${text} (${countCards(rows)})`, x: 0, y: 0, kind: 'title' });

const upright = (row, x, y) => ({ ...row, x, y, width: CARD_WIDTH, height: CARD_HEIGHT, sideways: false });
const sideways = (row, x, y) => ({ ...row, x, y, width: CARD_HEIGHT, height: CARD_WIDTH, sideways: true });

// Spalten nach Kosten, darin überlappend gestapelt. columns = Kosten, die eine Spalte bekommen.
function costBlock(name, rows, columns) {
  const items = [];
  const labels = [title(name, rows)];
  const top = 2 * LABEL_HEIGHT;
  let height = 0;
  columns.forEach((cost, index) => {
    const stack = rows.filter((row) => costColumn(row.card) === cost);
    if (stack.length === 0) return;
    const x = index * COLUMN;
    labels.push({ text: `Kosten ${costLabel(cost)}: ${countCards(stack)}`, x, y: LABEL_HEIGHT, kind: 'cost' });
    stack.forEach((row, i) => items.push(upright(row, x, top + i * STACK_STEP)));
    height = Math.max(height, top + (stack.length - 1) * STACK_STEP + CARD_HEIGHT);
  });
  return { items, labels, width: columns.length * COLUMN - GAP, height };
}

// Karten in Reihen nebeneinander, ohne Überlappung
function gridBlock(name, rows, columnCount, isSite) {
  const stepX = isSite ? SITE_COLUMN : COLUMN;
  const stepY = isSite ? SITE_ROW : CARD_HEIGHT + GAP;
  const place = isSite ? sideways : upright;
  const items = rows.map((row, i) =>
    place(row, (i % columnCount) * stepX, LABEL_HEIGHT + Math.floor(i / columnCount) * stepY));
  return {
    items,
    labels: [title(name, rows)],
    width: Math.min(rows.length, columnCount) * stepX - GAP,
    height: LABEL_HEIGHT + Math.ceil(rows.length / columnCount) * stepY - GAP,
  };
}

// Setzt die Bereiche nach einem bestimmten Muster zusammen.
//   layout = { spellsBeside, siteColumns, sitesRight }
//     spellsBeside: andere Spells rechts neben statt unter den Minions
//     sitesRight:   Avatar und Sites rechts daneben statt darunter
//     siteColumns:  wie viele Sites nebeneinander
function arrange({ rows, counts }, layout) {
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
  const right = () => (width > 0 ? width + BLOCK_GAP : 0);
  const below = () => (height > 0 ? height + BLOCK_GAP : 0);

  const columnsOf = (list) => [...new Set(list.map((row) => costColumn(row.card)))]
    .sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
  if (layout.spellsBeside) {
    if (rows.minions.length > 0) put(costBlock('Minions', rows.minions, columnsOf(rows.minions)), 0, 0);
    if (rows.spells.length > 0) put(costBlock('Andere Spells', rows.spells, columnsOf(rows.spells)), right(), 0);
  } else {
    // Untereinander: beide benutzen dieselben Spalten, damit gleiche Kosten untereinander liegen
    const columns = columnsOf([...rows.minions, ...rows.spells]);
    if (rows.minions.length > 0) put(costBlock('Minions', rows.minions, columns), 0, 0);
    if (rows.spells.length > 0) put(costBlock('Andere Spells', rows.spells, columns), 0, below());
  }

  // Avatar und Sites; rechts daneben liegt der Avatar über den Sites, darunter links von ihnen
  let x = layout.sitesRight ? right() : 0;
  let y = layout.sitesRight ? 0 : below();
  if (rows.avatar.length > 0) {
    const block = gridBlock('Avatar', rows.avatar, layout.sitesRight ? 2 : 1, false);
    put(block, x, y);
    if (layout.sitesRight) y += block.height + BLOCK_GAP;
    else x += block.width + BLOCK_GAP;
  }
  if (rows.sites.length > 0) put(gridBlock('Sites', rows.sites, layout.siteColumns, true), x, y);

  if (rows.collection.length > 0) {
    const columnCount = Math.max(5, Math.floor((width + GAP) / COLUMN));
    put(gridBlock('Collection', rows.collection, columnCount, false), 0, below());
  }
  return { items, labels, width, height, counts };
}

// Legt ein Deck nach dem Schema auf den Tisch, passend zur Form der Fläche (screen = { width, height }):
// Es probiert mehrere Muster durch und nimmt das, bei dem die Karten am größten zu sehen sind.
// Liefert { items, labels, width, height, counts }.
//   items  = [{ card_id, section, quantity, card, x, y, width, height, sideways }]
//   labels = [{ text, x, y, kind: 'title' | 'cost' }]
export function sortedTable(cards, cardsById, screen) {
  const groups = groupTableCards(cards, cardsById);
  let best = null;
  let bestScale = -1;
  for (const spellsBeside of [false, true]) {
    for (const sitesRight of [false, true]) {
      for (let siteColumns = 1; siteColumns <= 8; siteColumns++) {
        const table = arrange(groups, { spellsBeside, sitesRight, siteColumns });
        const scale = Math.min(screen.width / Math.max(1, table.width), screen.height / Math.max(1, table.height));
        if (scale > bestScale) {
          best = table;
          bestScale = scale;
        }
      }
    }
  }
  return best;
}

// ===== Ausschnitt (Zoom und Verschieben) =====
// view = { scale, x, y }: Punkt (px, py) auf dem Tisch liegt am Bildschirm bei (px·scale + x, py·scale + y).

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 2.5;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// "Alles zeigen": größter Zoom, bei dem der ganze Tisch mit Rand in die Fläche passt, mittig.
// Höchstens 100 %, damit wenige Karten nicht riesig werden.
export function fitView(table, screen, margin = 12) {
  const scale = clamp(Math.min(
    (screen.width - 2 * margin) / Math.max(1, table.width),
    (screen.height - 2 * margin) / Math.max(1, table.height)), MIN_SCALE, 1);
  return {
    scale,
    x: (screen.width - table.width * scale) / 2,
    y: Math.max(margin, (screen.height - table.height * scale) / 2),
  };
}

// Zoomt um factor, der Punkt (px, py) am Bildschirm bleibt dabei an seiner Stelle.
export function zoomAt(view, factor, px, py) {
  const scale = clamp(view.scale * factor, MIN_SCALE, MAX_SCALE);
  const real = scale / view.scale;
  return { scale, x: px - (px - view.x) * real, y: py - (py - view.y) * real };
}

// Hält den Tisch erreichbar: Ein Stück davon (keep Pixel) bleibt immer in der Fläche.
export function keepInReach(view, table, screen, keep = 60) {
  return {
    scale: view.scale,
    x: clamp(view.x, keep - table.width * view.scale, screen.width - keep),
    y: clamp(view.y, keep - table.height * view.scale, screen.height - keep),
  };
}
