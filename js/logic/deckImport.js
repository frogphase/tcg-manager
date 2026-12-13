// deckImport.js – reine Funktionen: eine Deckliste als Text lesen und den Karten zuordnen.
// Kein Zugriff auf Anzeige oder Speicher.
//
// Verstanden werden u. a.:
// - unser eigener Export für Sorcery Online (Überschriften Avatar, Spellbook, Atlas, Sideboard)
// - die Liste von Curiosa (Überschriften nach Kartenart: "Avatar (1)", "Minion (31)", "Site (30)" …,
//   manchmal ohne Leerzeichen nach der Zahl: "1Druid")
// - Zeilen wie "2 Name", "2x Name", "Name x2" oder nur "Name" (= 1 Exemplar)
// - ein Set in Klammern am Ende wird ignoriert: "1 Rift Valley (BETA)"

import { defaultSection, fitsSection, isDeckable, normalizeDeckCards, MAX_CARD_QUANTITY_IN_DECK } from './decks.js';

// Überschrift → Bereich im Deck. 'skip' = diese Karten gehören nicht zum Deck (Maybeboard).
// Einzahl reicht: ein "s" am Ende wird vorher entfernt ("Minions" → "minion").
const HEADER_SECTIONS = {
  avatar: 'avatar',
  spellbook: 'spellbook',
  spell: 'spellbook',
  aura: 'spellbook',
  artifact: 'spellbook',
  minion: 'spellbook',
  magic: 'spellbook',
  atla: 'atlas',          // "atlas" ohne End-s
  site: 'atlas',
  sideboard: 'collection',
  collection: 'collection',
  sammlung: 'collection',
  maybeboard: 'skip',
  maybe: 'skip',
};

// Name vergleichbar machen: Akzente weg (é → e), klein, Apostrophe weg,
// andere Satzzeichen werden zu Leerzeichen, mehrere Leerzeichen zu einem.
export function normalizeCardName(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’‘`´]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// Ist die Zeile eine Überschrift? Liefert den Bereich, 'skip' oder null.
function headerSection(line) {
  if (/^\d/.test(line)) return null;   // beginnt mit einer Zahl → Kartenzeile
  let word = line
    .replace(/\(\s*\d+\s*\)\s*$/, '')    // "Spellbook (60)" → "Spellbook"
    .replace(/[:\s]+$/, '')              // "Atlas:" → "Atlas"
    .trim()
    .toLowerCase();
  if (word.endsWith('s')) word = word.slice(0, -1);
  return HEADER_SECTIONS[word] ?? null;
}

// Liest Anzahl und Namen aus einer Kartenzeile. Liefert { quantity, name } oder null.
function parseCardLine(line) {
  let quantity = 1;
  let name = line;
  let match;
  if ((match = line.match(/^(\d+)\s*[x×]?\s+(.+)$/i))) {
    // "2 Name", "2x Name", "2 x Name" (auch "1 13 Treasures of Britain")
    [, quantity, name] = match;
  } else if ((match = line.match(/^(\d+)(\D.*)$/))) {
    // "1Druid" (Curiosa, ohne Leerzeichen)
    [, quantity, name] = match;
  } else if ((match = line.match(/^(.+?)\s+[x×]\s*(\d+)$/i))) {
    // "Name x2"
    [, name, quantity] = match;
  }
  quantity = Number(quantity);
  // Set in Klammern am Ende weglassen: "Rift Valley (BETA)"
  name = name.replace(/\s*\([^()]*\)\s*$/, '').trim();
  if (!name || !Number.isInteger(quantity) || quantity < 1) return null;
  return { quantity, name };
}

// Zerlegt den Text in Zeilen mit Bereich (aus der letzten Überschrift, sonst null).
// Liefert { lines: [{ section, quantity, name }], ignored: [Zeilentext] }.
export function parseDeckText(text) {
  const lines = [];
  const ignored = [];
  let section = null;

  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw
      .replace(/ |\t/g, ' ')
      .replace(/^\s*[-•*·]\s+/, '')   // Aufzählungszeichen vorne
      .trim();
    if (!line) continue;
    if (/^deck history$/i.test(line)) break;   // Ende der Liste bei Curiosa
    if (/^\d+$/.test(line)) continue;          // nur eine Zahl (z. B. Kosten-Symbol beim Kopieren)

    const header = headerSection(line);
    if (header) {
      section = header;
      continue;
    }

    const card = parseCardLine(line);
    if (card) lines.push({ section, ...card });
    else ignored.push(line);
  }
  return { lines, ignored };
}

// Baut ein Nachschlage-Verzeichnis: vergleichbarer Name → Karte.
export function buildNameIndex(cards) {
  const index = new Map();
  for (const card of cards) {
    const key = normalizeCardName(card.name);
    if (key && !index.has(key)) index.set(key, card);
  }
  return index;
}

// Ordnet die gelesenen Zeilen den Karten zu.
// Liefert {
//   cards:    Kartenliste fürs Deck [{ card_id, section, quantity }]
//   counts:   Anzahl Karten pro Bereich { avatar, spellbook, atlas, collection }
//   unknown:  [{ name, quantity }]   Name nicht gefunden
//   skipped:  [{ name, quantity, reason }]   erkannt, aber nicht übernommen (Maybeboard, Spielmarke)
// }
export function resolveDeckLines(lines, nameIndex) {
  const deckCards = [];
  const unknown = [];
  const skipped = [];

  for (const line of lines) {
    const card = nameIndex.get(normalizeCardName(line.name));
    if (!card) {
      unknown.push({ name: line.name, quantity: line.quantity });
      continue;
    }
    if (line.section === 'skip') {
      skipped.push({ name: card.name, quantity: line.quantity, reason: 'Maybeboard' });
      continue;
    }
    if (!isDeckable(card)) {
      skipped.push({ name: card.name, quantity: line.quantity, reason: 'Spielmarke' });
      continue;
    }
    // Ohne passende Überschrift: Bereich nach Kartenart (Avatar, Site → Atlas, sonst Spellbook)
    const section = line.section && fitsSection(card, line.section) ? line.section : defaultSection(card);
    deckCards.push({
      card_id: card.id,
      section,
      quantity: Math.min(line.quantity, MAX_CARD_QUANTITY_IN_DECK),
    });
  }

  // Gleiche Karte im gleichen Bereich zusammenfassen
  const cards = normalizeDeckCards(deckCards);
  const counts = { avatar: 0, spellbook: 0, atlas: 0, collection: 0 };
  for (const c of cards) counts[c.section] += c.quantity;
  return { cards, counts, unknown, skipped };
}
