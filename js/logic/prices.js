// prices.js – reine Funktionen für Kartenpreise: Cardmarket-Daten unseren Drucken zuordnen.
// Kein Zugriff auf Anzeige oder Speicher: Daten rein, Ergebnis raus.
//
// Die Daten kommen von unserer Edge Function (supabase/functions/cardmarket-prices) und sehen so aus:
//   { createdAt, products: [{ idProduct, name, idExpansion }],
//     prices: [{ idProduct, trend, low, avg30, trendFoil, lowFoil, avg30Foil }] }
// Alle Preise sind in Euro. "trend" ist Cardmarkets geglätteter Verkaufspreis.
//
// Cardmarket kennt weder unsere IDs noch Kartennummern. Zugeordnet wird deshalb über
// Set + Kartenname. Ein Cardmarket-Produkt gilt für Standard und Foil zugleich (eigene Foil-Preise).

import { normalizeCardName } from './deckImport.js';

// Diese Finishes führt Cardmarket als Preis. "Rainbow" gibt es dort nicht extra:
// Rainbow-Drucke bekommen lieber keinen Preis als einen falschen.
const PRICED_FINISHES = ['Standard', 'Foil'];

// Gibt es zu einem Namen im selben Set mehrere Cardmarket-Produkte, ist das erste (älteste)
// fast immer die normale Booster-Version; später angelegte sind Sonderversionen.
// Darum nehmen wir das älteste nur für Drucke aus diesen "normalen" Produkten.
const REGULAR_PRODUCTS = ['Booster', 'PreconstructedDeck'];

// Cardmarket hängt bei Spielmarken " Token" an ("Frog Token"), die Sorcery-API nicht.
const cmName = (name) => normalizeCardName(name).replace(/ token$/, '');

// Preis bereinigen: positive Zahl mit 2 Nachkommastellen, sonst null.
// Cardmarket schreibt 0, wenn es keinen Preis gibt.
function cleanPrice(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value * 100) / 100
    : null;
}

// Prüft grob das Format der Daten von der Edge Function; wirft sonst einen verständlichen Fehler.
export function checkPriceData(data) {
  if (!Array.isArray(data?.products) || !Array.isArray(data?.prices)) {
    throw new Error('Die Preisdaten haben ein unerwartetes Format.');
  }
}

// Welches Cardmarket-Set (idExpansion) gehört zu welchem unserer Sets (set_code)?
// Statt einer festen Tabelle wird das aus den Kartennamen ermittelt, damit neue Sets
// ohne Code-Änderung funktionieren: Pro Cardmarket-Set gewinnt unser Set mit der größten
// Ähnlichkeit (gemeinsame Namen geteilt durch alle Namen beider Sets). So passt ein kleines
// Promo-Set nicht fälschlich zum großen Alpha-Set, nur weil dort viele Namen auch vorkommen.
//   namesBySet = Map set_code → Set der normalisierten Namen
// Liefert Map idExpansion → set_code.
export function detectSetMapping(products, namesBySet) {
  const productNames = new Map();
  for (const product of products) {
    if (!productNames.has(product.idExpansion)) productNames.set(product.idExpansion, new Set());
    productNames.get(product.idExpansion).add(cmName(product.name));
  }

  const mapping = new Map();
  for (const [expansion, names] of productNames) {
    let best = null;
    let bestScore = 0;
    for (const [setCode, setNames] of namesBySet) {
      let common = 0;
      for (const name of names) if (setNames.has(name)) common++;
      const score = common / (names.size + setNames.size - common);
      if (score > bestScore) {
        best = setCode;
        bestScore = score;
      }
    }
    // Mindestens ein Viertel Übereinstimmung, sonst lieber keine Zuordnung
    if (best !== null && bestScore >= 0.25) mapping.set(expansion, best);
  }
  return mapping;
}

// Ordnet die Cardmarket-Preise unseren Drucken zu.
//   data      = Antwort der Edge Function (siehe oben)
//   cards     = alle Karten (für die Namen)
//   printings = alle Drucke
// Liefert { prices: Map printing_id → { trend, low, avg30 }, matched, total }
//   matched = Drucke mit Preis, total = Drucke, für die Cardmarket überhaupt Preise führen könnte
export function matchPrices(data, cards, printings) {
  checkPriceData(data);

  const nameByCard = new Map(cards.map((card) => [card.id, normalizeCardName(card.name)]));

  // Namen pro Set (für die Set-Zuordnung)
  const namesBySet = new Map();
  for (const printing of printings) {
    const name = nameByCard.get(printing.card_id);
    if (!name || !printing.set_code) continue;
    if (!namesBySet.has(printing.set_code)) namesBySet.set(printing.set_code, new Set());
    namesBySet.get(printing.set_code).add(name);
  }
  const setMapping = detectSetMapping(data.products, namesBySet);

  // Cardmarket-Produkte nach "set_code|Name", jeweils nach Alter sortiert (kleinste ID zuerst)
  const productsByKey = new Map();
  for (const product of data.products) {
    const setCode = setMapping.get(product.idExpansion);
    if (!setCode || typeof product.name !== 'string') continue;
    const key = `${setCode}|${cmName(product.name)}`;
    if (!productsByKey.has(key)) productsByKey.set(key, []);
    productsByKey.get(key).push(product);
  }
  for (const list of productsByKey.values()) list.sort((a, b) => a.idProduct - b.idProduct);

  const priceByProduct = new Map(data.prices.map((entry) => [entry.idProduct, entry]));

  const prices = new Map();
  let total = 0;
  for (const printing of printings) {
    if (!PRICED_FINISHES.includes(printing.finish)) continue;
    total++;

    const candidates = productsByKey.get(`${printing.set_code}|${nameByCard.get(printing.card_id)}`) ?? [];
    let product = null;
    if (candidates.length === 1) product = candidates[0];
    else if (candidates.length > 1 && REGULAR_PRODUCTS.includes(printing.product)) product = candidates[0];
    if (!product) continue;

    const entry = priceByProduct.get(product.idProduct);
    if (!entry) continue;
    const foil = printing.finish === 'Foil';
    const price = {
      trend: cleanPrice(foil ? entry.trendFoil : entry.trend),
      low: cleanPrice(foil ? entry.lowFoil : entry.low),
      avg30: cleanPrice(foil ? entry.avg30Foil : entry.avg30),
    };
    if (price.trend === null && price.low === null && price.avg30 === null) continue;
    prices.set(printing.id, price);
  }

  return { prices, matched: prices.size, total };
}

// Der Preis, den die App anzeigt und zusammenrechnet: Trend, ersatzweise 30-Tage-Schnitt,
// ersatzweise Tiefstpreis. null, wenn es keinen gibt.
export function displayPrice(price) {
  return price?.trend ?? price?.avg30 ?? price?.low ?? null;
}

// 6 → "6,00 €"
export function formatEuro(value) {
  return value.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
}

// ===== Summen =====
// priceOf = (printing_id) → Preis in Euro oder null (in der App: getPriceOf aus views/cardPrices.js)

const round2 = (value) => Math.round(value * 100) / 100;

// Wert einer Sammlung (oder eines Ausschnitts davon).
//   entries    = Einträge mit { printings } (z. B. aus buildSearchEntries)
//   quantities = Map printing_id → Anzahl
// Liefert { total, priced, unpriced }: Summe in Euro und wie viele Exemplare (k)einen Preis haben.
export function collectionValue(entries, quantities, priceOf) {
  let total = 0;
  let priced = 0;
  let unpriced = 0;
  for (const entry of entries) {
    for (const printing of entry.printings) {
      const quantity = quantities.get(printing.id) ?? 0;
      if (quantity === 0) continue;
      const price = priceOf(printing.id);
      if (price === null) {
        unpriced += quantity;
      } else {
        total += price * quantity;
        priced += quantity;
      }
    }
  }
  return { total: round2(total), priced, unpriced };
}

// Decks verweisen auf Karten, nicht auf Drucke. Als Preis einer Karte gilt deshalb ihr
// günstigster Standard-Druck; hat kein Standard-Druck einen Preis, der günstigste überhaupt.
// Liefert Map card_id → Preis (nur Karten mit Preis).
export function cheapestCardPrices(printings, priceOf) {
  const standard = new Map();
  const any = new Map();
  for (const printing of printings) {
    const price = priceOf(printing.id);
    if (price === null) continue;
    const keep = (map) => {
      if (!map.has(printing.card_id) || price < map.get(printing.card_id)) map.set(printing.card_id, price);
    };
    keep(any);
    if (printing.finish === 'Standard') keep(standard);
  }
  for (const [cardId, price] of any) if (!standard.has(cardId)) standard.set(cardId, price);
  return standard;
}

// Wert einer Kartenliste [{ card_id, quantity }] (z. B. Deck oder "Fehlt mir").
//   cardPrices = Ergebnis von cheapestCardPrices()
// Liefert { total, unpriced }: Summe in Euro und wie viele Exemplare keinen Preis haben.
export function cardListValue(cards, cardPrices) {
  let total = 0;
  let unpriced = 0;
  for (const { card_id: cardId, quantity } of cards) {
    const price = cardPrices.get(cardId);
    if (price === undefined) unpriced += quantity;
    else total += price * quantity;
  }
  return { total: round2(total), unpriced };
}

// Text für eine Summe, z. B. "ca. 34,50 €" oder "ca. 34,50 € (3 Karten ohne Preis)".
// null, wenn gar nichts einen Preis hat (dann zeigt die App lieber nichts an).
export function valueText(total, unpriced, hasAnyPrice = total > 0) {
  if (!hasAnyPrice) return null;
  const missing = unpriced > 0 ? ` (${unpriced} ${unpriced === 1 ? 'Karte' : 'Karten'} ohne Preis)` : '';
  return `ca. ${formatEuro(total)}${missing}`;
}
