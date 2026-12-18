// sort.js – reine Sortierfunktionen. Kein Zugriff auf Anzeige oder Speicher.

// Vergleicht zwei Texte nach deutscher Sortierung (Groß-/Kleinschreibung egal).
// Für array.sort(): negativ = a zuerst, positiv = b zuerst.
export function compareText(a, b) {
  return (a ?? '').localeCompare(b ?? '', 'de', { sensitivity: 'base' });
}

// Sortiert Objekte nach ihrem Namen. Liefert eine neue Liste, die alte bleibt unverändert.
export function sortByName(items, getName = (item) => item.name) {
  return [...items].sort((a, b) => compareText(getName(a), getName(b)));
}

// Erzeugt eine Rang-Funktion aus einer festen Reihenfolge.
// Unbekannte Werte bekommen den letzten Rang (landen also hinten).
function rankIn(order) {
  return (value) => {
    const index = order.indexOf(value);
    return index === -1 ? order.length : index;
  };
}

// Reihenfolge der Seltenheiten im Spiel (von häufig nach selten).
// Das ist nur die SORTIERUNG: Welche Seltenheiten es gibt, kommt aus den Daten.
const rarityRank = rankIn(['Ordinary', 'Exceptional', 'Elite', 'Unique']);

export function sortRarities(rarities) {
  return [...rarities].sort(compareRarity);
}

// Vergleicht zwei Seltenheiten (für array.sort). Fehlende Seltenheit (null, z. B. Avatare) kommt ans Ende.
export function compareRarity(a, b) {
  return rarityRank(a) - rarityRank(b) || compareText(a, b);
}

// Reihenfolge der Elemente beim Sortieren: einzelne Elemente, dann mehrere, dann "ohne Element".
// Auch das ist nur die Sortierung; unbekannte Elemente landen hinter den bekannten.
const elementRank = rankIn(['Air', 'Earth', 'Fire', 'Water']);

function elementsRank(elements) {
  if (elements.length === 0 || elements.includes('None')) return 100;   // ohne Element: ganz hinten
  if (elements.length > 1) return 50;                                   // mehrere Elemente
  return elementRank(elements[0]);
}

// Vergleicht die Element-Listen zweier Karten (für array.sort).
export function compareElements(a, b) {
  return elementsRank(a) - elementsRank(b) || compareText(a.join(','), b.join(','));
}

// Reihenfolge der Finishes. Auch hier nur die Sortierung, unbekannte Werte hinten.
const finishRank = rankIn(['Standard', 'Foil', 'Rainbow']);

export function sortFinishes(finishes) {
  return [...finishes].sort((a, b) => finishRank(a) - finishRank(b) || compareText(a, b));
}

// Sortiert die Drucke einer Karte: nach Set (Set-Code = zeitlich), dann Finish,
// dann Produkt, dann Slug (unterscheidet Varianten wie foot_soldier_1/_2/_3).
export function sortPrintings(printings) {
  return [...printings].sort((a, b) =>
    compareText(a.set_code, b.set_code) ||
    finishRank(a.finish) - finishRank(b.finish) ||
    compareText(a.product, b.product) ||
    compareText(a.slug, b.slug)
  );
}

// ===== Trefferlisten sortieren =====
// Sortierarten für Suche, Sammlung und Deck → Hinzufügen. "owned" gibt es nur in der Sammlung.
export const SORT_KEYS = ['name', 'price-desc', 'price-asc', 'cost', 'rarity', 'element', 'set', 'owned'];
export const SORT_LABELS = {
  name: 'Name A–Z',
  'price-desc': 'Preis, teuerste zuerst',
  'price-asc': 'Preis, günstigste zuerst',
  cost: 'Kosten, niedrig zuerst',
  rarity: 'Seltenheit, seltene zuerst',
  element: 'Element',
  set: 'Set, neueste zuerst',
  owned: 'Anzahl, meiste zuerst',
};

// Vergleicht zwei Zahlen; null (kein Wert, z. B. kein Preis) kommt immer ans Ende.
// direction = 1 aufsteigend, -1 absteigend
function compareNullable(a, b, direction) {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return (a - b) * direction;
}

// Neuestes Set einer Karte (Set-Code = zeitliche Reihenfolge). Gezählt werden nur Drucke aus
// Boostern und Starterdecks; sonst stünde jede Karte mit Promo-Version (Set "Promo" hat den
// höchsten Code) vorne. Gibt es keinen solchen Druck (z. B. nur Box Topper und Promo),
// zählt das älteste Set der Karte.
const SET_PRODUCTS = ['Booster', 'PreconstructedDeck'];
function newestSetCode(printings) {
  const codesOf = (list) => list.map((p) => p.set_code).filter(Boolean);
  const regular = codesOf(printings.filter((p) => SET_PRODUCTS.includes(p.product)));
  if (regular.length > 0) return regular.reduce((a, b) => (compareText(a, b) >= 0 ? a : b));
  const all = codesOf(printings);
  return all.length > 0 ? all.reduce((a, b) => (compareText(a, b) <= 0 ? a : b)) : null;
}

// Der "Wert", nach dem eine Sortierart vergleicht, für einen Eintrag (aus buildSearchEntries).
// priceOf(entry) → Preis der Karte oder null; ownedOf(entry) → Anzahl im Besitz
function sortValue(key, entry, priceOf, ownedOf) {
  const { card } = entry;
  switch (key) {
    case 'price-desc':
    case 'price-asc': return priceOf(entry);
    case 'cost': return card.cost ?? null;   // Sites und Avatare haben keine Kosten → ans Ende
    case 'rarity': return card.rarity ? rarityRank(card.rarity) : null;
    case 'element': return card.elements ?? [];
    case 'set': return newestSetCode(entry.printings);
    case 'owned': return ownedOf(entry);
    default: return null;
  }
}

function compareValues(key, a, b) {
  switch (key) {
    case 'price-desc': return compareNullable(a, b, -1);
    case 'price-asc': return compareNullable(a, b, 1);
    case 'cost': return compareNullable(a, b, 1);
    case 'rarity': return compareNullable(a, b, -1);   // höherer Rang = seltener → zuerst
    case 'element': return compareElements(a, b);
    case 'set': return a === b ? 0 : a === null ? 1 : b === null ? -1 : compareText(b, a);
    case 'owned': return compareNullable(a, b, -1);
    default: return 0;
  }
}

// Sortiert Einträge nach einer Sortierart; bei gleichem Wert nach Name. Liefert eine neue Liste.
//   key     = einer aus SORT_KEYS ('name' oder Unbekanntes: Liste bleibt, wie sie ist)
//   priceOf = (entry) → Preis der Karte oder null
//   ownedOf = (entry) → Anzahl im Besitz
export function sortEntries(entries, key, { priceOf = () => null, ownedOf = () => 0 } = {}) {
  if (!SORT_KEYS.includes(key) || key === 'name') return entries;
  // Werte einmal vorab berechnen statt bei jedem Vergleich (der Preis braucht alle Drucke)
  return entries
    .map((entry) => ({ entry, value: sortValue(key, entry, priceOf, ownedOf) }))
    .sort((a, b) => compareValues(key, a.value, b.value) || compareText(a.entry.card.name, b.entry.card.name))
    .map(({ entry }) => entry);
}
