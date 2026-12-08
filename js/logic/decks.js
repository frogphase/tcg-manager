// decks.js – reine Funktionen für Decks: Regeln prüfen, Karten ändern, mit der Sammlung vergleichen.
// Kein Zugriff auf Anzeige oder Speicher.
//
// Ein Deck enthält eine Liste von Karten: [{ card_id, section, quantity }].
// Ein Deck verweist auf KARTEN, nicht auf Drucke: Fürs Spielen ist egal, ob eine Karte Foil ist.

import { compareText } from './sort.js';

// Abschnitte eines Decks, in dieser Reihenfolge angezeigt
export const DECK_SECTIONS = ['avatar', 'spellbook', 'atlas', 'collection'];

export const SECTION_LABELS = {
  avatar: 'Avatar',
  spellbook: 'Spellbook',
  atlas: 'Atlas',
  collection: 'Collection',
};

// Deckbau-Regeln (Constructed), Stand Dezember 2025: https://sorcerytcg.com/constructed
// Sie haben sich schon geändert (Spellbook früher 50) und stehen deshalb gesammelt hier.
// Für die Collection (Sideboard) ist keine Größe bekannt, sie wird nicht begrenzt.
export const DECK_RULES = {
  avatarCount: 1,
  spellbookMin: 60,
  atlasMin: 30,
  // Höchstzahl Exemplare pro Karte je Seltenheit (gezählt über alle Abschnitte)
  copyLimits: { Ordinary: 4, Exceptional: 3, Elite: 2, Unique: 1 },
};

// Grenzen für gespeicherte Daten (wie in der Online-Datenbank, supabase/002_decks.sql)
export const MAX_DECK_NAME_LENGTH = 60;
export const MAX_DECK_NOTE_LENGTH = 2000;
export const MAX_DECK_ENTRIES = 300;
export const MAX_CARD_QUANTITY_IN_DECK = 99;

// In welchen Abschnitt gehört eine Karte normalerweise?
// Avatare → Avatar, Sites → Atlas, alles andere (Spells) → Spellbook.
export function defaultSection(card) {
  if (card.category === 'Avatar') return 'avatar';
  if (card.category === 'Site') return 'atlas';
  return 'spellbook';
}

// Darf die Karte in diesen Abschnitt? Die Collection nimmt alles auf.
export function fitsSection(card, section) {
  return section === 'collection' || defaultSection(card) === section;
}

// Kann die Karte überhaupt in ein Deck? Spielmarken (Tokens) entstehen erst im Spiel.
export const isDeckable = (card) => card.category !== 'Token';

// Bereinigt eine Kartenliste: nur gültige Einträge, nur die bekannten Felder,
// gleiche Karte im gleichen Abschnitt zusammengefasst. Wichtig für Daten von außen
// (Server, Decks von Freunden), die wir nicht selbst geprüft haben.
export function normalizeDeckCards(cards) {
  if (!Array.isArray(cards)) return [];
  const result = [];
  const index = new Map(); // "section|card_id" → Position in result
  for (const c of cards) {
    const valid = typeof c?.card_id === 'string' && c.card_id.length > 0 && c.card_id.length <= 100 &&
      DECK_SECTIONS.includes(c.section) &&
      Number.isInteger(c.quantity) && c.quantity >= 1;
    if (!valid) continue;
    const key = `${c.section}|${c.card_id}`;
    if (index.has(key)) {
      const existing = result[index.get(key)];
      existing.quantity = Math.min(MAX_CARD_QUANTITY_IN_DECK, existing.quantity + c.quantity);
    } else {
      index.set(key, result.length);
      result.push({
        card_id: c.card_id,
        section: c.section,
        quantity: Math.min(MAX_CARD_QUANTITY_IN_DECK, c.quantity),
      });
    }
  }
  return result.slice(0, MAX_DECK_ENTRIES);
}

// Ändert die Anzahl einer Karte in einem Abschnitt um delta. Liefert eine NEUE Liste
// (die alte bleibt unverändert). Bei 0 verschwindet der Eintrag.
export function changeDeckCard(cards, cardId, section, delta) {
  const result = cards.map((c) => ({ ...c }));
  const entry = result.find((c) => c.card_id === cardId && c.section === section);
  if (entry) {
    entry.quantity = Math.min(MAX_CARD_QUANTITY_IN_DECK, Math.max(0, entry.quantity + delta));
    return result.filter((c) => c.quantity > 0);
  }
  if (delta > 0 && result.length < MAX_DECK_ENTRIES) {
    result.push({ card_id: cardId, section, quantity: Math.min(MAX_CARD_QUANTITY_IN_DECK, delta) });
  }
  return result;
}

// Verschiebt ein Exemplar einer Karte von einem Abschnitt in einen anderen
// (z. B. vom Spellbook in die Collection). Liefert eine neue Liste.
export function moveDeckCard(cards, cardId, fromSection, toSection) {
  const has = cards.some((c) => c.card_id === cardId && c.section === fromSection);
  if (!has || fromSection === toSection) return cards;
  return changeDeckCard(changeDeckCard(cards, cardId, fromSection, -1), cardId, toSection, +1);
}

// Anzahl Karten pro Abschnitt: { avatar, spellbook, atlas, collection }
export function countSections(cards) {
  const counts = Object.fromEntries(DECK_SECTIONS.map((s) => [s, 0]));
  for (const c of cards) counts[c.section] += c.quantity;
  return counts;
}

// Prüft ein Deck gegen die Regeln.
//   cards     = Kartenliste des Decks
//   cardsById = Map card_id → Karte aus den Kartendaten
// Liefert { counts, problems, valid }. problems ist eine Liste von Objekten mit "type":
//   'avatar-count'    { have, need }
//   'spellbook-min'   { have, need }
//   'atlas-min'       { have, need }
//   'too-many-copies' { card, have, max }
//   'wrong-section'   { card, section }      z. B. eine Site im Spellbook
//   'not-deckable'    { card }               z. B. eine Spielmarke
//   'unknown-card'    { card_id }            fehlt in den Kartendaten
export function checkDeck(cards, cardsById, rules = DECK_RULES) {
  const counts = countSections(cards);
  const problems = [];

  if (counts.avatar !== rules.avatarCount) {
    problems.push({ type: 'avatar-count', have: counts.avatar, need: rules.avatarCount });
  }
  if (counts.spellbook < rules.spellbookMin) {
    problems.push({ type: 'spellbook-min', have: counts.spellbook, need: rules.spellbookMin });
  }
  if (counts.atlas < rules.atlasMin) {
    problems.push({ type: 'atlas-min', have: counts.atlas, need: rules.atlasMin });
  }

  // Exemplare pro Karte über alle Abschnitte zusammenzählen
  const totals = new Map();
  for (const c of cards) totals.set(c.card_id, (totals.get(c.card_id) ?? 0) + c.quantity);

  for (const [cardId, have] of totals) {
    const card = cardsById.get(cardId);
    if (!card) {
      problems.push({ type: 'unknown-card', card_id: cardId });
      continue;
    }
    const max = rules.copyLimits[card.rarity];
    // Ohne bekannte Seltenheit (z. B. Avatare) gibt es keine Höchstzahl
    if (max !== undefined && have > max) {
      problems.push({ type: 'too-many-copies', card, have, max });
    }
  }

  for (const c of cards) {
    const card = cardsById.get(c.card_id);
    if (!card) continue;
    if (!isDeckable(card)) {
      problems.push({ type: 'not-deckable', card });
    } else if (!fitsSection(card, c.section)) {
      problems.push({ type: 'wrong-section', card, section: c.section });
    }
  }

  return { counts, problems, valid: problems.length === 0 };
}

// Wie viele Exemplare jeder Karte besitze ich (über alle Drucke)?
//   collectionEntries = Sammlungseinträge [{ printing_id, quantity }]
//   printings         = alle Drucke [{ id, card_id }]
// Liefert Map card_id → Anzahl.
export function ownedCardCounts(collectionEntries, printings) {
  const cardByPrinting = new Map(printings.map((p) => [p.id, p.card_id]));
  const owned = new Map();
  for (const entry of collectionEntries) {
    const cardId = cardByPrinting.get(entry.printing_id);
    if (cardId) owned.set(cardId, (owned.get(cardId) ?? 0) + entry.quantity);
  }
  return owned;
}

// Welche Karten des Decks fehlen mir (oder habe ich nicht oft genug)?
// Liefert [{ card_id, needed, owned, missing }], nur Karten mit missing > 0.
export function missingCards(cards, ownedByCard) {
  const needed = new Map();
  for (const c of cards) needed.set(c.card_id, (needed.get(c.card_id) ?? 0) + c.quantity);
  const result = [];
  for (const [cardId, count] of needed) {
    const owned = ownedByCard.get(cardId) ?? 0;
    if (owned < count) result.push({ card_id: cardId, needed: count, owned, missing: count - owned });
  }
  return result;
}

// Decks alphabetisch nach Namen (ohne Rücksicht auf Groß/Klein), bei gleichem Namen das ältere zuerst.
// Liefert eine neue Liste.
export function sortDecks(decks) {
  return [...decks].sort((a, b) =>
    a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }) ||
    String(a.created_at).localeCompare(String(b.created_at)));
}

// Übersetzt ein Problem aus checkDeck in einen deutschen Satz für die Anzeige.
export function problemText(problem) {
  switch (problem.type) {
    case 'avatar-count':
      if (problem.have === 0) return 'Es fehlt ein Avatar.';
      return `${problem.have} Avatare im Deck, erlaubt ist ${problem.need}.`;
    case 'spellbook-min':
      return `Spellbook: ${problem.have} von mindestens ${problem.need} Karten.`;
    case 'atlas-min':
      return `Atlas: ${problem.have} von mindestens ${problem.need} Karten.`;
    case 'too-many-copies':
      return `${problem.card.name}: ${problem.have} Exemplare, erlaubt sind ${problem.max} (${problem.card.rarity}).`;
    case 'wrong-section':
      return `${problem.card.name} gehört nicht in den Bereich ${SECTION_LABELS[problem.section]}.`;
    case 'not-deckable':
      return `${problem.card.name} ist eine Spielmarke und darf nicht ins Deck.`;
    case 'unknown-card':
      return `Unbekannte Karte (${problem.card_id}). Vielleicht helfen aktuelle Kartendaten.`;
    default:
      return 'Unbekanntes Problem.';
  }
}

// "Avatar 1/1 · Spellbook 41/60 · Atlas 30/30" (+ Collection, wenn nicht leer).
// counts = Ergebnis von countSections bzw. checkDeck(...).counts
export function deckCountsText(counts, rules = DECK_RULES) {
  const parts = [
    `${SECTION_LABELS.avatar} ${counts.avatar}/${rules.avatarCount}`,
    `${SECTION_LABELS.spellbook} ${counts.spellbook}/${rules.spellbookMin}`,
    `${SECTION_LABELS.atlas} ${counts.atlas}/${rules.atlasMin}`,
  ];
  if (counts.collection > 0) parts.push(`${SECTION_LABELS.collection} ${counts.collection}`);
  return parts.join(' · ');
}

// "1 Problem" / "3 Probleme"
export const problemCountText = (n) => `${n} ${n === 1 ? 'Problem' : 'Probleme'}`;

// Höchstzahl Exemplare einer Karte im Deck (über alle Abschnitte).
// undefined = keine Grenze bekannt (z. B. Avatare, die keine Seltenheit haben).
export function copyLimit(card, rules = DECK_RULES) {
  return rules.copyLimits[card.rarity];
}

// Wie viele Exemplare einer Karte stecken im Deck (alle Abschnitte zusammen)?
export function copiesInDeck(cards, cardId) {
  return cards.reduce((sum, c) => (c.card_id === cardId ? sum + c.quantity : sum), 0);
}

// Darf noch ein Exemplar dieser Karte ins Deck? Prüft Spielmarke, Höchstzahl je Seltenheit,
// höchste Anzahl pro Eintrag und die Gesamtzahl verschiedener Einträge.
export function canAddCopy(cards, card, section = defaultSection(card), rules = DECK_RULES) {
  if (!isDeckable(card)) return false;
  const max = copyLimit(card, rules);
  if (max !== undefined && copiesInDeck(cards, card.id) >= max) return false;
  const entry = cards.find((c) => c.card_id === card.id && c.section === section);
  if (entry) return entry.quantity < MAX_CARD_QUANTITY_IN_DECK;
  return cards.length < MAX_DECK_ENTRIES;
}

// Wohin verschiebt ⇄ ein Exemplar? Aus dem Deck in die Collection, aus der Collection
// zurück in den passenden Abschnitt. null = unbekannte Karte, kein Ziel.
export function moveTarget(card, section) {
  if (!card) return null;
  return section === 'collection' ? defaultSection(card) : 'collection';
}

// Karten eines Decks nach Abschnitt gruppiert, innerhalb nach Namen sortiert.
// Liefert nur nicht-leere Abschnitte in der Reihenfolge von DECK_SECTIONS:
//   [{ section, count, rows: [{ card_id, section, quantity, card }] }]
// card ist null, wenn die Karte in den Kartendaten fehlt (diese stehen am Ende).
export function groupDeckCards(cards, cardsById) {
  return DECK_SECTIONS.map((section) => {
    const rows = cards
      .filter((c) => c.section === section)
      .map((c) => ({ ...c, card: cardsById.get(c.card_id) ?? null }))
      .sort((a, b) =>
        (a.card ? 0 : 1) - (b.card ? 0 : 1) ||
        compareText(a.card?.name ?? a.card_id, b.card?.name ?? b.card_id));
    return { section, count: rows.reduce((sum, r) => sum + r.quantity, 0), rows };
  }).filter((group) => group.rows.length > 0);
}

// Überschriften der Bereiche in einer kopierten Deckliste (für den Import bei Sorcery Online).
// Unsere "Collection" heißt dort "Sideboard". Steht hier an einer Stelle, falls sich
// herausstellt, dass Sorcery Online andere Überschriften erwartet.
export const EXPORT_SECTION_HEADERS = {
  avatar: 'Avatar',
  spellbook: 'Spellbook',
  atlas: 'Atlas',
  collection: 'Sideboard',
};

// Baut eine Deckliste als Text: pro Bereich eine Überschrift, dann eine Zeile
// "Anzahl Kartenname" pro Karte (nach Namen sortiert), Bereiche durch Leerzeilen getrennt.
// Karten, die in den Kartendaten fehlen, kommen nicht in die Liste (ihr Name ist unbekannt).
// Liefert { text, cardCount, lineCount, unknownCount }.
export function deckListText(cards, cardsById, headers = EXPORT_SECTION_HEADERS) {
  const blocks = [];
  let cardCount = 0;
  let lineCount = 0;
  let unknownCount = 0;

  for (const group of groupDeckCards(cards, cardsById)) {
    const lines = [];
    for (const row of group.rows) {
      if (!row.card) {
        unknownCount++;
        continue;
      }
      lines.push(`${row.quantity} ${row.card.name}`);
      cardCount += row.quantity;
    }
    if (lines.length === 0) continue;
    lineCount += lines.length;
    blocks.push([headers[group.section], ...lines].join('\n'));
  }

  return { text: blocks.join('\n\n'), cardCount, lineCount, unknownCount };
}
