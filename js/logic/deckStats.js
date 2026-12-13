// deckStats.js – reine Funktionen für die Deck-Statistik: Kostenkurve, Schwellen pro Element,
// Verteilung der Kartentypen. Kein Zugriff auf Anzeige oder Speicher.
//
// Gezählt werden nur Spellbook und Atlas. Avatar und Collection (Sideboard) zählen nicht mit,
// weil sie nicht gezogen werden.

// Die vier Elemente, wie sie in card.thresholds stehen (siehe cardImport.js).
// Schwelle (Threshold) = so viele Symbole dieses Elements braucht man, um eine Karte auszuspielen.
// Bei Sites ist es umgekehrt: Dort steht, wie viele Symbole die Site liefert.
export const THRESHOLD_ELEMENTS = ['air', 'earth', 'fire', 'water'];

export const THRESHOLD_LABELS = { air: 'Air', earth: 'Earth', fire: 'Fire', water: 'Water' };

// Höchste Kosten mit eigenem Balken; alles darüber landet im Balken "7+"
export const COST_CURVE_MAX = 7;

// Karten eines Abschnitts mit ihren Kartendaten: [{ card, quantity }].
// Unbekannte Karten (fehlen in den Kartendaten) werden mitgezählt in unknown.
function rowsOf(cards, cardsById, section) {
  const rows = [];
  let unknown = 0;
  for (const c of cards) {
    if (c.section !== section) continue;
    const card = cardsById.get(c.card_id);
    if (card) rows.push({ card, quantity: c.quantity });
    else unknown += c.quantity;
  }
  return { rows, unknown };
}

// Kostenkurve des Spellbooks.
// Liefert {
//   buckets:  [{ label, cost, count }]  ein Eintrag pro Balken: 0, 1, … 6, "7+"
//   average:  Durchschnittskosten (null, wenn keine Karte Kosten hat)
//   total:    Karten mit Kosten
//   noCost:   Karten ohne Kostenangabe
//   unknown:  Karten, die in den Kartendaten fehlen
// }
export function costCurve(cards, cardsById, max = COST_CURVE_MAX) {
  const { rows, unknown } = rowsOf(cards, cardsById, 'spellbook');
  const counts = new Array(max + 1).fill(0);
  let total = 0;
  let sum = 0;
  let noCost = 0;
  for (const { card, quantity } of rows) {
    if (!Number.isFinite(card.cost)) {
      noCost += quantity;
      continue;
    }
    counts[Math.min(max, Math.max(0, card.cost))] += quantity;
    total += quantity;
    sum += card.cost * quantity;
  }
  const buckets = counts.map((count, cost) => ({
    cost,
    label: cost === max ? `${max}+` : String(cost),
    count,
  }));
  return { buckets, average: total > 0 ? sum / total : null, total, noCost, unknown };
}

// Schwellen pro Element: Was brauchen die Spells, was liefern die Sites?
// Liefert [{ element, spells, maxNeed, sites, symbols, missing }] in der Reihenfolge von THRESHOLD_ELEMENTS:
//   spells  = Spellbook-Karten, die dieses Element brauchen
//   maxNeed = höchste Schwelle einer dieser Karten (0 = braucht keine)
//   sites   = Atlas-Karten, die dieses Element liefern
//   symbols = Summe der gelieferten Symbole aller Sites
//   missing = true, wenn Spells das Element brauchen, aber keine Site es liefert
// Elemente, die weder gebraucht noch geliefert werden, fehlen in der Liste.
export function thresholdStats(cards, cardsById) {
  const spellbook = rowsOf(cards, cardsById, 'spellbook').rows;
  const atlas = rowsOf(cards, cardsById, 'atlas').rows;

  return THRESHOLD_ELEMENTS.map((element) => {
    let spells = 0;
    let maxNeed = 0;
    for (const { card, quantity } of spellbook) {
      const need = card.thresholds?.[element] ?? 0;
      if (need > 0) {
        spells += quantity;
        maxNeed = Math.max(maxNeed, need);
      }
    }
    let sites = 0;
    let symbols = 0;
    for (const { card, quantity } of atlas) {
      const give = card.thresholds?.[element] ?? 0;
      if (give > 0) {
        sites += quantity;
        symbols += give * quantity;
      }
    }
    return { element, spells, maxNeed, sites, symbols, missing: spells > 0 && sites === 0 };
  }).filter((s) => s.spells > 0 || s.sites > 0);
}

// Verteilung der Kartentypen im Spellbook (Minion, Magic, Aura, Artifact …, kommt aus den Daten).
// Liefert { types: [{ type, count, share }], total } – nach Anzahl absteigend, share von 0 bis 1.
export function typeStats(cards, cardsById) {
  const { rows } = rowsOf(cards, cardsById, 'spellbook');
  const counts = new Map();
  let total = 0;
  for (const { card, quantity } of rows) {
    const type = card.type ?? 'Ohne Typ';
    counts.set(type, (counts.get(type) ?? 0) + quantity);
    total += quantity;
  }
  const types = [...counts]
    .map(([type, count]) => ({ type, count, share: total > 0 ? count / total : 0 }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type, 'de'));
  return { types, total };
}
