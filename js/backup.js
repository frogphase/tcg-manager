// backup.js – Export und Import von Sammlung und Decks als JSON-Datei.
// Die Datei ist Backup und Umzugsweg zugleich.
//
// Ablauf Import: Datei lesen → parseBackup() prüft alles und liefert eine Vorschau →
// die Ansicht fragt nach → applyImport() ersetzt Sammlung und Decks.
//
// Format-Versionen:
//   1 = nur Sammlung
//   2 = Sammlung und Decks (seit den Decks). Version-1-Dateien lassen sich weiter laden,
//       sie ändern dann nur die Sammlung.
//   3 = zusätzlich Quellen (Herkunft der Karten); Sammlungseinträge haben source_id.
//       Version-2-Dateien ändern die Quellen nicht, ihre Karten haben "Herkunft unbekannt".
//   4 = zusätzlich eigene Schlagworte pro Karte (card_tags). Ältere Dateien ändern die
//       Schlagworte nicht.
//   5 = zusätzlich das Tagebuch (diary). Ältere Dateien ändern das Tagebuch nicht.
//   6 = zusätzlich die Tische für den Deckbau (tables). Ältere Dateien ändern die Tische nicht.

import {
  getAllCards, getAllPrintings, getCollection, getDecks, getSources, getCardTags, getDiaryEntries, getTables,
  replaceCollection, setMeta,
} from './storage.js';
import { cleanSourceFields } from './logic/sources.js';
import { cleanTags } from './logic/tags.js';
import { cleanDiaryFields, normalizeSnapshot } from './logic/diary.js';
import { cleanTableName, normalizeTableCards, normalizeTableLabels } from './logic/table.js';
import { MAX_QUANTITY } from './logic/sync.js';
import { normalizeDeckCards, MAX_DECK_NAME_LENGTH, MAX_DECK_NOTE_LENGTH } from './logic/decks.js';

const APP_ID = 'sorcery-collection-manager';
const FORMAT_VERSION = 6;

// Dieselben Grenzen wie in der Online-Datenbank (supabase/schema.sql). Ein Eintrag darüber
// würde beim Hochladen abgelehnt und den Abgleich blockieren.
const MAX_NOTE_LENGTH = 1000;
const MAX_CONDITION_LENGTH = 50;
const MAX_PRINTING_ID_LENGTH = 100;

// ===== Export =====

// Baut das Backup-Objekt (reine Funktion).
// printing_slug und card_name sind Zusatzinfos: lesbar für Menschen und Reserveschlüssel,
// falls die API einmal neue IDs vergibt.
export function buildBackup({ collection, decks, sources = [], cardTags = [], diary = [], tables = [], printings, cards },
  now = new Date()) {
  const printingById = new Map(printings.map((p) => [p.id, p]));
  const cardById = new Map(cards.map((c) => [c.id, c]));
  const sourceById = new Map(sources.map((s) => [s.id, s]));

  return {
    app: APP_ID,
    format_version: FORMAT_VERSION,
    exported_at: now.toISOString(),
    collection: collection.map((entry) => {
      const printing = printingById.get(entry.printing_id);
      const card = printing ? cardById.get(printing.card_id) : undefined;
      // Interne Felder für den Abgleich gehören nicht ins Backup
      const { sync_pending, deleted, local_rev, ...data } = entry;
      return {
        ...data,
        source_id: data.source_id ?? null,
        source_name: sourceById.get(data.source_id)?.name ?? null,   // nur zum Lesen
        printing_slug: printing?.slug ?? null,
        card_name: card?.name ?? null,
      };
    }),
    // Quellen: nur die eigenen Felder, ohne user_id und Abgleich-Felder
    sources: sources.map((source) => ({
      id: source.id,
      kind: source.kind,
      set_code: source.set_code,
      name: source.name,
      acquired_on: source.acquired_on,
      note: source.note,
      created_at: source.created_at,
      updated_at: source.updated_at,
    })),
    // Eigene Schlagworte pro Karte; card_name nur zum Lesen und als Reserveschlüssel
    card_tags: cardTags.map((row) => ({
      card_id: row.card_id,
      card_name: cardById.get(row.card_id)?.name ?? null,
      tags: row.tags,
    })),
    // Tagebuch: nur die eigenen Felder, ohne user_id und Abgleich-Felder
    diary: diary.map((entry) => ({
      id: entry.id,
      entry_date: entry.entry_date,
      title: entry.title,
      kind: entry.kind ?? null,
      price: entry.price ?? null,
      place: entry.place,
      deck_id: entry.deck_id,
      deck_snapshot: entry.deck_snapshot,
      matches: entry.matches,
      source_id: entry.source_id ?? null,
      placement: entry.placement,
      note: entry.note,
      created_at: entry.created_at,
      updated_at: entry.updated_at,
    })),
    // Tische: Karten mit Position; card_name nur zum Lesen und als Reserveschlüssel
    tables: tables.map((table) => ({
      id: table.id,
      name: table.name,
      deck_id: table.deck_id,
      cards: table.cards.map((c) => ({ ...c, card_name: cardById.get(c.card_id)?.name ?? null })),
      labels: table.labels,
      created_at: table.created_at,
      updated_at: table.updated_at,
    })),
    // Nur die eigenen Felder, ohne user_id und Abgleich-Felder
    decks: decks.map((deck) => ({
      id: deck.id,
      name: deck.name,
      note: deck.note,
      created_at: deck.created_at,
      updated_at: deck.updated_at,
      cards: deck.cards.map((c) => ({
        card_id: c.card_id,
        card_name: cardById.get(c.card_id)?.name ?? null,
        section: c.section,
        quantity: c.quantity,
      })),
    })),
  };
}

// Erzeugt den Inhalt der Backup-Datei. Liefert { text, filename, copies, deckCount }.
export async function exportBackup() {
  const [collection, decks, sources, cardTags, diary, tables, printings, cards] = await Promise.all(
    [getCollection(), getDecks(), getSources(), getCardTags(), getDiaryEntries(), getTables(),
      getAllPrintings(), getAllCards()]);

  const now = new Date();
  const backup = buildBackup({ collection, decks, sources, cardTags, diary, tables, printings, cards }, now);
  const date = now.toISOString().slice(0, 10); // "2026-12-05"

  await setMeta('lastExportAt', now.toISOString());

  return {
    // Eingerückt (2 Leerzeichen), damit die Datei auch für Menschen lesbar ist
    text: JSON.stringify(backup, null, 2),
    filename: `sorcery-backup-${date}.json`,
    copies: collection.reduce((sum, e) => sum + e.quantity, 0),
    deckCount: decks.length,
    sourceCount: sources.length,
    diaryCount: diary.length,
  };
}

// ===== Import: prüfen (reine Funktion) =====

const isNonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

// Prüft den Text einer Backup-Datei.
//   text       = Dateiinhalt
//   printings  = bekannte Drucke aus den Kartendaten (für die Zuordnung)
//   cards      = bekannte Karten (für die Zuordnung der Deck-Karten)
// Wirft einen Fehler, wenn die Datei als Ganzes unbrauchbar ist.
// Sonst: { entries, invalidCount, unknownCount, remappedCount, copies, exportedAt,
//          decks (null bei Version 1 = Decks nicht ändern), invalidDeckCount,
//          sources (null bis Version 2 = Quellen nicht ändern), invalidSourceCount,
//          cardTags (null bis Version 3 = Schlagworte nicht ändern), invalidTagCount,
//          diary (null bis Version 4 = Tagebuch nicht ändern), invalidDiaryCount,
//          tables (null bis Version 5 = Tische nicht ändern), invalidTableCount }
export function parseBackup(text, printings, cards = []) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Die Datei ist kein gültiges JSON.');
  }

  if (data?.app !== APP_ID) {
    throw new Error('Das ist keine Backup-Datei dieser App.');
  }
  if (!Number.isInteger(data.format_version) || data.format_version < 1) {
    throw new Error('Die Backup-Datei hat keine gültige Format-Version.');
  }
  if (data.format_version > FORMAT_VERSION) {
    throw new Error('Die Backup-Datei stammt von einer neueren Version der App und kann hier nicht gelesen werden.');
  }
  if (!Array.isArray(data.collection)) {
    throw new Error('Die Backup-Datei enthält keine Sammlung.');
  }
  // Ab Version 2 gehören die Decks dazu
  if (data.format_version >= 2 && !Array.isArray(data.decks)) {
    throw new Error('Die Backup-Datei enthält keine Decks.');
  }
  // Ab Version 3 gehören die Quellen dazu
  if (data.format_version >= 3 && !Array.isArray(data.sources)) {
    throw new Error('Die Backup-Datei enthält keine Quellen.');
  }
  // Ab Version 4 gehören die Schlagworte dazu
  if (data.format_version >= 4 && !Array.isArray(data.card_tags)) {
    throw new Error('Die Backup-Datei enthält keine Schlagworte.');
  }
  // Ab Version 5 gehört das Tagebuch dazu
  if (data.format_version >= 5 && !Array.isArray(data.diary)) {
    throw new Error('Die Backup-Datei enthält kein Tagebuch.');
  }
  // Ab Version 6 gehören die Tische dazu
  if (data.format_version >= 6 && !Array.isArray(data.tables)) {
    throw new Error('Die Backup-Datei enthält keine Tische.');
  }
  const tagResult = data.format_version >= 4
    ? parseCardTags(data.card_tags, cards)
    : { cardTags: null, invalidTagCount: 0 };
  const sourceResult = data.format_version >= 3
    ? parseSources(data.sources)
    : { sources: null, invalidSourceCount: 0 };
  const validSourceIds = new Set((sourceResult.sources ?? []).map((s) => s.id));

  const printingIds = new Set(printings.map((p) => p.id));
  const printingIdBySlug = new Map(printings.filter((p) => p.slug).map((p) => [p.slug, p.id]));
  const seenIds = new Set();
  const now = new Date().toISOString();

  const entries = [];
  let invalidCount = 0;
  let unknownCount = 0;
  let remappedCount = 0;

  for (const raw of data.collection) {
    // Pflichtfelder prüfen
    const validQuantity = Number.isInteger(raw?.quantity) && raw.quantity >= 1 && raw.quantity <= MAX_QUANTITY;
    const hasPrinting = isNonEmptyString(raw?.printing_id) || isNonEmptyString(raw?.printing_slug);
    const tooLong = (typeof raw?.note === 'string' && [...raw.note].length > MAX_NOTE_LENGTH) ||
      (typeof raw?.condition === 'string' && [...raw.condition].length > MAX_CONDITION_LENGTH);
    if (!validQuantity || !hasPrinting || tooLong) {
      invalidCount++;
      continue;
    }

    // Druck zuordnen: erst über die ID, sonst über den Slug (Reserveschlüssel)
    let printingId = raw.printing_id;
    let isUnknown = false;
    if (!printingIds.has(printingId)) {
      const bySlug = printingIdBySlug.get(raw.printing_slug);
      if (bySlug) {
        printingId = bySlug;
      } else if (isNonEmptyString(printingId) && printingId.length <= MAX_PRINTING_ID_LENGTH) {
        // Unbekannter Druck: trotzdem übernehmen, damit nichts verloren geht.
        // "Meine Sammlung" zeigt dafür eine Warnung.
        isUnknown = true;
      } else {
        // Nur ein Slug, der zu keinem Druck passt: nicht zuzuordnen
        invalidCount++;
        continue;
      }
    }

    // ID übernehmen (wichtig für Phase 2). Fehlt sie, bekommt der Eintrag eine neue.
    // Doppelte IDs wären ein Widerspruch in der Datei → zweiten Eintrag überspringen.
    const id = isNonEmptyString(raw.id) ? raw.id : crypto.randomUUID();
    if (seenIds.has(id)) {
      invalidCount++;
      continue;
    }
    seenIds.add(id);

    if (isUnknown) unknownCount++;
    if (printingId !== raw.printing_id) remappedCount++;

    entries.push({
      id,
      printing_id: printingId,
      quantity: raw.quantity,
      // Verweis nur auf Quellen aus derselben Datei; sonst "Herkunft unbekannt"
      source_id: validSourceIds.has(raw.source_id) ? raw.source_id : null,
      condition: isNonEmptyString(raw.condition) ? raw.condition : null,
      note: typeof raw.note === 'string' ? raw.note : '',
      created_at: isNonEmptyString(raw.created_at) ? raw.created_at : now,
      updated_at: isNonEmptyString(raw.updated_at) ? raw.updated_at : now,
    });
  }

  const deckResult = data.format_version >= 2
    ? parseDecks(data.decks, cards)
    : { decks: null, invalidDeckCount: 0 };
  const diaryResult = data.format_version >= 5
    ? parseDiary(data.diary, new Set(deckResult.decks.map((d) => d.id)), validSourceIds)
    : { diary: null, invalidDiaryCount: 0 };
  const tableResult = data.format_version >= 6
    ? parseTables(data.tables, new Set(deckResult.decks.map((d) => d.id)), cards)
    : { tables: null, invalidTableCount: 0 };

  return {
    entries,
    invalidCount,
    unknownCount,
    remappedCount,
    copies: entries.reduce((sum, e) => sum + e.quantity, 0),
    exportedAt: isNonEmptyString(data.exported_at) ? data.exported_at : null,
    ...deckResult,
    ...sourceResult,
    ...tagResult,
    ...diaryResult,
    ...tableResult,
  };
}

// Prüft das Tagebuch einer Backup-Datei (reine Funktion), mit denselben Regeln wie in der App
// (logic/diary.js). Verweise auf Decks und Quellen gelten nur, wenn es sie in derselben Datei
// gibt; der Deck-Stand im Eintrag bleibt in jedem Fall erhalten.
// Liefert { diary, invalidDiaryCount }.
export function parseDiary(rawEntries, deckIds, sourceIds) {
  const now = new Date().toISOString();
  const seenIds = new Set();
  const diary = [];
  let invalidDiaryCount = 0;

  for (const raw of rawEntries) {
    let fields;
    try {
      fields = cleanDiaryFields(raw ?? {});
    } catch {
      invalidDiaryCount++;
      continue;
    }
    const id = isNonEmptyString(raw.id) && !seenIds.has(raw.id) ? raw.id : crypto.randomUUID();
    seenIds.add(id);
    diary.push({
      id,
      ...fields,
      deck_id: deckIds.has(raw.deck_id) ? raw.deck_id : null,
      deck_snapshot: normalizeSnapshot(raw.deck_snapshot),
      source_id: sourceIds.has(raw.source_id) ? raw.source_id : null,
      created_at: isNonEmptyString(raw.created_at) ? raw.created_at : now,
      updated_at: isNonEmptyString(raw.updated_at) ? raw.updated_at : now,
    });
  }
  return { diary, invalidDiaryCount };
}

// Prüft die Tische einer Backup-Datei (reine Funktion), mit denselben Regeln wie in der App
// (logic/table.js). Liefert { tables, invalidTableCount }.
export function parseTables(rawTables, deckIds, cards) {
  const cardIds = new Set(cards.map((c) => c.id));
  const idsByName = new Map();
  for (const card of cards) idsByName.set(card.name, idsByName.has(card.name) ? null : card.id);

  const now = new Date().toISOString();
  const seenIds = new Set();
  const tables = [];
  let invalidTableCount = 0;

  for (const raw of rawTables) {
    let name;
    try {
      name = cleanTableName(raw?.name);
    } catch {
      invalidTableCount++;
      continue;
    }
    const id = isNonEmptyString(raw.id) && !seenIds.has(raw.id) ? raw.id : crypto.randomUUID();
    seenIds.add(id);
    // Unbekannte Karten-ID, aber eindeutiger bekannter Name → neue ID (wie bei Decks)
    const tableCards = (Array.isArray(raw.cards) ? raw.cards : []).map((c) =>
      (cardIds.has(c?.card_id) ? c : { ...c, card_id: idsByName.get(c?.card_name) ?? c?.card_id }));
    tables.push({
      id,
      name,
      deck_id: deckIds.has(raw.deck_id) ? raw.deck_id : null,
      cards: normalizeTableCards(tableCards),
      labels: normalizeTableLabels(raw.labels),
      created_at: isNonEmptyString(raw.created_at) ? raw.created_at : now,
      updated_at: isNonEmptyString(raw.updated_at) ? raw.updated_at : now,
    });
  }
  return { tables, invalidTableCount };
}

// Prüft die Schlagworte einer Backup-Datei (reine Funktion), mit denselben Regeln wie in
// der App (logic/tags.js). Unbekannte Karten-ID, aber eindeutiger bekannter Name → neue ID.
// Mehrere Einträge für dieselbe Karte werden vereinigt.
// Liefert { cardTags: [{ id, card_id, tags, created_at, updated_at }], invalidTagCount }.
export function parseCardTags(rawRows, cards) {
  const cardIds = new Set(cards.map((c) => c.id));
  const idsByName = new Map();
  for (const card of cards) idsByName.set(card.name, idsByName.has(card.name) ? null : card.id);

  const now = new Date().toISOString();
  const byCard = new Map();
  let invalidTagCount = 0;

  for (const raw of rawRows) {
    let cardId = raw?.card_id;
    if (!cardIds.has(cardId)) cardId = idsByName.get(raw?.card_name) ?? cardId;
    let tags;
    try {
      tags = cleanTags([...(byCard.get(cardId)?.tags ?? []), ...(Array.isArray(raw?.tags) ? raw.tags : [])]);
    } catch {
      invalidTagCount++;
      continue;
    }
    if (!isNonEmptyString(cardId) || cardId.length > 100 || tags.length === 0) {
      invalidTagCount++;
      continue;
    }
    byCard.set(cardId, { id: crypto.randomUUID(), card_id: cardId, tags, created_at: now, updated_at: now });
  }
  return { cardTags: [...byCard.values()], invalidTagCount };
}

// Prüft die Quellen einer Backup-Datei (reine Funktion), mit denselben Regeln wie beim
// Anlegen in der App (logic/sources.js). Liefert { sources, invalidSourceCount }.
export function parseSources(rawSources) {
  const now = new Date().toISOString();
  const seenIds = new Set();
  const sources = [];
  let invalidSourceCount = 0;

  for (const raw of rawSources) {
    let fields;
    try {
      fields = cleanSourceFields(raw ?? {});
    } catch {
      invalidSourceCount++;
      continue;
    }
    // Ohne gültige, eindeutige ID könnten die Karten nicht auf die Quelle zeigen
    if (!isNonEmptyString(raw.id) || seenIds.has(raw.id)) {
      invalidSourceCount++;
      continue;
    }
    seenIds.add(raw.id);
    sources.push({
      id: raw.id,
      ...fields,
      created_at: isNonEmptyString(raw.created_at) ? raw.created_at : now,
      updated_at: isNonEmptyString(raw.updated_at) ? raw.updated_at : now,
    });
  }
  return { sources, invalidSourceCount };
}

// Prüft die Decks einer Backup-Datei (reine Funktion).
// Liefert { decks, invalidDeckCount }. Kaputte Decks werden übersprungen und gezählt,
// kaputte Karteneinträge in einem Deck einfach weggelassen.
export function parseDecks(rawDecks, cards) {
  const cardIds = new Set(cards.map((c) => c.id));
  // Kartenname → ID, nur wenn der Name eindeutig ist (Reserveschlüssel)
  const idsByName = new Map();
  for (const card of cards) {
    idsByName.set(card.name, idsByName.has(card.name) ? null : card.id);
  }

  const now = new Date().toISOString();
  const seenIds = new Set();
  const decks = [];
  let invalidDeckCount = 0;

  for (const raw of rawDecks) {
    const name = typeof raw?.name === 'string' ? raw.name.trim() : '';
    const nameLength = [...name].length;
    const note = typeof raw?.note === 'string' ? raw.note : '';
    if (nameLength < 1 || nameLength > MAX_DECK_NAME_LENGTH ||
        [...note].length > MAX_DECK_NOTE_LENGTH || !Array.isArray(raw.cards)) {
      invalidDeckCount++;
      continue;
    }

    const id = isNonEmptyString(raw.id) && !seenIds.has(raw.id) ? raw.id : crypto.randomUUID();
    seenIds.add(id);

    // Unbekannte Karten-ID, aber bekannter Name → auf die neue ID umstellen.
    // Sonst bleibt die Karte, wie sie ist (die Deckseite zeigt sie als unbekannt).
    const deckCards = raw.cards.map((c) => {
      if (cardIds.has(c?.card_id)) return c;
      const byName = idsByName.get(c?.card_name);
      return byName ? { ...c, card_id: byName } : c;
    });

    decks.push({
      id,
      name,
      note,
      cards: normalizeDeckCards(deckCards),   // nur gültige Einträge, nur bekannte Felder
      created_at: isNonEmptyString(raw.created_at) ? raw.created_at : now,
      updated_at: isNonEmptyString(raw.updated_at) ? raw.updated_at : now,
    });
  }

  return { decks, invalidDeckCount };
}

// ===== Import: vorbereiten und anwenden =====

// Liest und prüft eine Datei. Ändert noch nichts.
// Liefert die Vorschau aus parseBackup() plus den aktuellen Stand für die Rückfrage
// (currentCopies, currentDeckCount).
export async function prepareImport(file) {
  const text = await file.text();
  const [printings, cards, collection, decks, sources, cardTags, diary, tables] = await Promise.all(
    [getAllPrintings(), getAllCards(), getCollection(), getDecks(), getSources(), getCardTags(),
      getDiaryEntries(), getTables()]);
  const preview = parseBackup(text, printings, cards);
  return {
    ...preview,
    currentCopies: collection.reduce((sum, e) => sum + e.quantity, 0),
    currentDeckCount: decks.length,
    currentSourceCount: sources.length,
    currentTagCardCount: cardTags.length,
    currentDiaryCount: diary.length,
    currentTableCount: tables.length,
  };
}

// Ersetzt die Sammlung, (ab Version 2) die Decks, (ab Version 3) die Quellen und
// (ab Version 4) die Schlagworte und (ab Version 5) das Tagebuch und (ab Version 6) die Tische durch die geprüften Daten.
export async function applyImport(preview) {
  await replaceCollection(preview.entries, preview.decks, preview.sources, preview.cardTags, preview.diary, preview.tables);
}
