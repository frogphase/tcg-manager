// sync.js – reine Hilfsfunktionen für den Abgleich der Sammlung mit dem Server.
// Kein Zugriff auf Anzeige, IndexedDB oder Netzwerk: Die Funktionen bekommen Listen
// und liefern einen "Plan", was zu ändern ist. storage.js führt den Plan dann aus.
//
// Lokale Zusatzfelder eines Sammlungseintrags (nicht auf dem Server):
//   sync_pending  true = Änderung muss noch hochgeladen werden
//   deleted       true = gelöscht, das Löschen muss aber noch zum Server
//   local_rev     Zähler, der bei jeder lokalen Änderung steigt. Daran erkennt der Abgleich,
//                 ob ein Eintrag während des Hochladens noch einmal geändert wurde.

import { normalizeDeckCards } from './decks.js';
import { normalizeMatches, normalizeSnapshot, normalizeKind, normalizePrice } from './diary.js';
import { normalizeTableCards, normalizeTableLabels } from './table.js';
import { compareText } from './sort.js';

// Höchste erlaubte Anzahl pro Sammlungseintrag (wie in der Datenbank)
export const MAX_QUANTITY = 9999;

// Zeitangaben vereinheitlichen: Der Server liefert "2026-12-06T21:32:00.123+00:00",
// wir speichern "2026-12-06T21:32:00.123Z". Gemeint ist derselbe Zeitpunkt.
function normalizeTime(value) {
  const time = Date.parse(value);
  return Number.isNaN(time) ? value : new Date(time).toISOString();
}

// ===== Tabellen-Beschreibungen =====
// Für jede abgeglichene Tabelle: welche Felder auch auf dem Server liegen und wie man
// eine Zeile in eine einheitliche Form bringt (damit gleiche Inhalte als gleich erkannt werden).

// Sammlung (supabase/schema.sql)
// source_id (Herkunft, supabase/003_sources.sql): null = Herkunft unbekannt
export const COLLECTION_TABLE = {
  fields: ['id', 'user_id', 'printing_id', 'quantity', 'source_id', 'condition', 'note', 'created_at', 'updated_at'],
  normalize(row) {
    return {
      id: row.id,
      user_id: row.user_id,
      printing_id: row.printing_id,
      quantity: row.quantity,
      source_id: row.source_id ?? null,
      condition: row.condition ?? null,
      note: row.note ?? '',
      created_at: normalizeTime(row.created_at),
      updated_at: normalizeTime(row.updated_at),
    };
  },
};

// Decks (supabase/002_decks.sql). Die Kartenliste wird bereinigt: Die Datenbank speichert
// sie als JSON und würde z. B. die Reihenfolge der Felder ändern.
export const DECKS_TABLE = {
  fields: ['id', 'user_id', 'name', 'cards', 'note', 'created_at', 'updated_at'],
  normalize(row) {
    return {
      id: row.id,
      user_id: row.user_id,
      name: row.name ?? '',
      cards: normalizeDeckCards(row.cards),
      note: row.note ?? '',
      created_at: normalizeTime(row.created_at),
      updated_at: normalizeTime(row.updated_at),
    };
  },
};

// Quellen, also woher Karten stammen (supabase/003_sources.sql)
export const SOURCES_TABLE = {
  fields: ['id', 'user_id', 'kind', 'set_code', 'name', 'acquired_on', 'note', 'created_at', 'updated_at'],
  normalize(row) {
    return {
      id: row.id,
      user_id: row.user_id,
      kind: row.kind ?? '',
      set_code: row.set_code ?? null,
      name: row.name ?? '',
      acquired_on: row.acquired_on ?? null,   // Text "JJJJ-MM-TT" oder null
      note: row.note ?? '',
      created_at: normalizeTime(row.created_at),
      updated_at: normalizeTime(row.updated_at),
    };
  },
};

// Eigene Schlagworte pro Karte (supabase/004_card_tags.sql). Die Liste wird sortiert,
// damit gleiche Schlagworte in anderer Reihenfolge als gleich gelten.
export const CARD_TAGS_TABLE = {
  fields: ['id', 'user_id', 'card_id', 'tags', 'created_at', 'updated_at'],
  normalize(row) {
    return {
      id: row.id,
      user_id: row.user_id,
      card_id: row.card_id,
      tags: [...(Array.isArray(row.tags) ? row.tags : [])].sort(compareText),
      created_at: normalizeTime(row.created_at),
      updated_at: normalizeTime(row.updated_at),
    };
  },
};

// Tagebuch (supabase/005_diary.sql). Matches und Deck-Stand werden bereinigt wie die
// Kartenliste eines Decks (JSON vom Server, evtl. in anderer Reihenfolge der Felder).
// deck_id darf auf ein gelöschtes Deck zeigen: Der Stand im Eintrag bleibt trotzdem erhalten.
export const DIARY_TABLE = {
  fields: ['id', 'user_id', 'entry_date', 'title', 'kind', 'price', 'place', 'deck_id', 'deck_snapshot', 'matches',
    'source_id', 'placement', 'note', 'created_at', 'updated_at'],
  normalize(row) {
    return {
      id: row.id,
      user_id: row.user_id,
      entry_date: row.entry_date,             // Text "JJJJ-MM-TT"
      title: row.title ?? '',
      kind: normalizeKind(row.kind),          // Typ (Kauf, Event …), null = keiner
      price: normalizePrice(row.price),       // Preis in Euro oder null (Server liefert evtl. Text)
      place: row.place ?? '',
      deck_id: row.deck_id ?? null,
      deck_snapshot: normalizeSnapshot(row.deck_snapshot),
      matches: normalizeMatches(row.matches),
      source_id: row.source_id ?? null,      // Kauf / Herkunft (Quelle), null = keine
      placement: row.placement ?? '',
      note: row.note ?? '',
      created_at: normalizeTime(row.created_at),
      updated_at: normalizeTime(row.updated_at),
    };
  },
};

// Tische für den Deckbau (supabase/008_deck_tables.sql). deck_id darf auf ein gelöschtes Deck zeigen.
export const TABLES_TABLE = {
  fields: ['id', 'user_id', 'name', 'deck_id', 'cards', 'labels', 'created_at', 'updated_at'],
  normalize(row) {
    return {
      id: row.id,
      user_id: row.user_id,
      name: row.name ?? '',
      deck_id: row.deck_id ?? null,
      cards: normalizeTableCards(row.cards),
      labels: normalizeTableLabels(row.labels),
      created_at: normalizeTime(row.created_at),
      updated_at: normalizeTime(row.updated_at),
    };
  },
};

// Macht aus einem lokalen Eintrag eine Zeile für den Server (ohne lokale Zusatzfelder).
export function toServerRow(entry, table = COLLECTION_TABLE) {
  return table.normalize(entry);
}

// Macht aus einer Server-Zeile einen lokalen Eintrag (abgeglichen, nichts offen).
export function fromServerRow(row, table = COLLECTION_TABLE) {
  return { ...table.normalize(row), sync_pending: false, deleted: false, local_rev: 0 };
}

// Haben zwei Einträge dieselben Server-Felder?
function sameServerFields(a, b, table) {
  return JSON.stringify(table.normalize(a)) === JSON.stringify(table.normalize(b));
}

// Plan für das Herunterladen.
//   localEntries = alle lokalen Einträge des Nutzers (auch gelöschte, noch nicht hochgeladene)
//   serverRows   = alle Zeilen des Nutzers auf dem Server
//   table        = Tabellen-Beschreibung (siehe oben)
// Regeln:
//   - Lokal geänderte Einträge (sync_pending) bleiben, wie sie sind. Sie werden noch hochgeladen.
//   - Sonst gilt der Server: neue/geänderte Zeilen übernehmen, auf dem Server fehlende löschen.
// Liefert { put: [Einträge zum Speichern], remove: [IDs zum Löschen] }.
export function planPull(localEntries, serverRows, table = COLLECTION_TABLE) {
  const serverById = new Map(serverRows.map((row) => [row.id, row]));
  const localById = new Map(localEntries.map((entry) => [entry.id, entry]));
  const put = [];
  const remove = [];

  for (const local of localEntries) {
    if (local.sync_pending) continue;
    const server = serverById.get(local.id);
    if (!server) {
      remove.push(local.id);                     // auf einem anderen Gerät gelöscht
    } else if (!sameServerFields(local, server, table)) {
      put.push(fromServerRow(server, table));    // auf einem anderen Gerät geändert
    }
  }
  for (const server of serverRows) {
    if (!localById.has(server.id)) {
      put.push(fromServerRow(server, table));    // auf einem anderen Gerät neu angelegt
    }
  }
  return { put, remove };
}

// Schlüssel "Druck + Quelle": Pro Druck darf es einen Eintrag je Quelle geben
// (z. B. 2× aus dem Display, 1× aus einem Tausch). Kein source_id = Herkunft unbekannt.
const printingSourceKey = (printingId, sourceId) => `${printingId}|${sourceId ?? ''}`;

// Sonderfall: Derselbe Druck aus derselben Quelle wurde offline auf zwei Geräten neu
// angelegt. Dann gibt es zwei Einträge mit verschiedenen IDs dafür. Wir behalten den ältesten,
// geben ihm die höhere Anzahl und markieren die anderen als gelöscht.
// Einträge aus verschiedenen Quellen sind KEINE Duplikate und bleiben getrennt.
//   entries = alle lokalen Einträge EINES Nutzers
// Liefert die Einträge, die geändert gespeichert werden müssen.
export function planDuplicateMerge(entries, now) {
  const byPrinting = new Map();
  for (const entry of entries) {
    if (entry.deleted) continue;
    const key = printingSourceKey(entry.printing_id, entry.source_id);
    const group = byPrinting.get(key) ?? [];
    group.push(entry);
    byPrinting.set(key, group);
  }

  const put = [];
  for (const group of byPrinting.values()) {
    if (group.length < 2) continue;
    // Ältester zuerst; bei gleicher Zeit entscheidet die ID, damit alle Geräte gleich wählen
    group.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    const [keeper, ...extras] = group;
    const maxQuantity = Math.max(...group.map((e) => e.quantity));
    if (keeper.quantity !== maxQuantity) {
      put.push(markChanged({ ...keeper, quantity: maxQuantity }, now));
    }
    for (const extra of extras) {
      put.push(markChanged({ ...extra, deleted: true }, now));
    }
  }
  return put;
}

// Plan für "Lokale Sammlung hochladen": Einträge ohne Konto (user_id 'local')
// in die Sammlung des angemeldeten Nutzers übernehmen.
//   localEntries = Einträge mit user_id 'local'
//   userEntries  = Einträge des Nutzers (aktueller Stand vom Server plus offene Änderungen)
//   newId        = Funktion, die eine neue UUID liefert
//   sourceIdMap  = Map alte Quellen-ID → neue Quellen-ID (siehe planLocalSourceUpload)
// Pro Druck und Quelle gewinnt die höhere Anzahl, so geht keine Karte verloren.
// Verweist ein Eintrag auf eine unbekannte Quelle, gilt er als "Herkunft unbekannt".
// Neue Einträge bekommen eine neue ID: Eine ID aus einem fremden Backup könnte sonst
// schon einem anderen Nutzer gehören, und der Server würde das Hochladen ablehnen.
// Liefert { put: [Einträge des Nutzers], removeIds: [IDs der lokalen Einträge] }.
export function planLocalUpload(localEntries, userEntries, userId, now, newId, sourceIdMap = new Map()) {
  const existing = new Map();
  for (const entry of userEntries) {
    const key = printingSourceKey(entry.printing_id, entry.source_id);
    if (!entry.deleted && !existing.has(key)) existing.set(key, entry);
  }

  // Lokale Einträge pro Druck und Quelle zusammenfassen
  // (sollte es nur einmal geben, aber sicher ist sicher)
  const localGroups = new Map();   // Schlüssel → { first, sourceId, quantity }
  for (const entry of localEntries) {
    const sourceId = sourceIdMap.get(entry.source_id) ?? null;
    const key = printingSourceKey(entry.printing_id, sourceId);
    const group = localGroups.get(key) ?? { first: entry, sourceId, quantity: 0 };
    group.quantity += entry.quantity;
    localGroups.set(key, group);
  }

  const put = [];
  for (const [key, { first, sourceId, quantity }] of localGroups) {
    const capped = Math.min(quantity, MAX_QUANTITY);
    const current = existing.get(key);
    if (current) {
      if (capped > current.quantity) {
        put.push(markChanged({ ...current, quantity: capped }, now));
      }
    } else {
      put.push(markChanged({
        id: newId(),
        user_id: userId,
        printing_id: first.printing_id,
        quantity: capped,
        source_id: sourceId,
        condition: first.condition ?? null,
        note: first.note ?? '',
        created_at: first.created_at ?? now,
        updated_at: now,
        deleted: false,
        local_rev: 0,
      }, now));
    }
  }
  return { put, removeIds: localEntries.map((e) => e.id) };
}

// Plan für "Lokale Quellen hochladen": Quellen ohne Konto bekommen den Nutzer und neue IDs
// (wie Decks). Liefert { put, removeIds, idMap } – idMap (alte ID → neue ID) braucht
// planLocalUpload, damit die Karten weiter auf ihre Quelle zeigen.
export function planLocalSourceUpload(localSources, userId, now, newId) {
  const idMap = new Map();
  const put = [];
  for (const source of localSources) {
    if (source.deleted) continue;
    const id = newId();
    idMap.set(source.id, id);
    put.push(markChanged({ ...source, id, user_id: userId, deleted: false, local_rev: 0 }, now));
  }
  return { put, removeIds: localSources.map((source) => source.id), idMap };
}

// Sonderfall wie bei planDuplicateMerge: Dieselbe Karte bekam offline auf zwei Geräten
// Schlagworte. Dann gibt es zwei Datensätze für die Karte. Wir behalten den ältesten,
// geben ihm alle Schlagworte beider Datensätze und markieren die anderen als gelöscht.
//   rows = alle lokalen Schlagwort-Datensätze EINES Nutzers
// Liefert die Datensätze, die geändert gespeichert werden müssen.
export function planTagMerge(rows, now) {
  const byCard = new Map();
  for (const row of rows) {
    if (row.deleted) continue;
    byCard.set(row.card_id, [...(byCard.get(row.card_id) ?? []), row]);
  }
  const put = [];
  for (const group of byCard.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    const [keeper, ...extras] = group;
    const tags = [...new Set(group.flatMap((row) => row.tags))].sort(compareText);
    put.push(markChanged({ ...keeper, tags }, now));
    for (const extra of extras) put.push(markChanged({ ...extra, deleted: true }, now));
  }
  return put;
}

// Plan für "Lokale Schlagworte hochladen": Datensätze ohne Konto werden dem Nutzer zugeordnet.
// Hat der Nutzer für eine Karte schon Schlagworte, werden beide Listen vereinigt.
// Liefert { put, removeIds } wie planLocalDeckUpload.
export function planLocalTagUpload(localRows, userRows, userId, now, newId) {
  const userByCard = new Map(userRows.filter((r) => !r.deleted).map((r) => [r.card_id, r]));
  const put = [];
  for (const row of localRows) {
    if (row.deleted) continue;
    const existing = userByCard.get(row.card_id);
    const merged = existing
      ? { ...existing, tags: [...new Set([...existing.tags, ...row.tags])].sort(compareText) }
      : { ...row, id: newId(), user_id: userId, deleted: false, local_rev: 0 };
    userByCard.set(row.card_id, merged);
    put.push(markChanged(merged, now));
  }
  return { put, removeIds: localRows.map((row) => row.id) };
}

// Plan für "Lokale Decks hochladen": Decks ohne Konto bekommen den Nutzer und neue IDs.
// Decks werden nicht zusammengeführt (zwei Decks mit gleichem Namen sind erlaubt).
// Liefert { put: [Decks des Nutzers], removeIds: [IDs der lokalen Decks], idMap }.
// idMap (alte ID → neue ID) braucht planLocalDiaryUpload, damit Tagebuch-Einträge
// weiter auf ihr Deck zeigen.
export function planLocalDeckUpload(localDecks, userId, now, newId) {
  const idMap = new Map();
  const put = [];
  for (const deck of localDecks) {
    if (deck.deleted) continue;
    const id = newId();
    idMap.set(deck.id, id);
    put.push(markChanged({ ...deck, id, user_id: userId, deleted: false, local_rev: 0 }, now));
  }
  return { put, removeIds: localDecks.map((deck) => deck.id), idMap };
}

// Plan für "Lokale Tische hochladen": wie Decks, der Deck-Verweis bekommt die neue Deck-ID.
// Liefert { put, removeIds }.
export function planLocalTableUpload(localTables, userId, now, newId, deckIdMap = new Map()) {
  const { put, removeIds } = planLocalDeckUpload(localTables, userId, now, newId);
  return {
    put: put.map((table) => ({ ...table, deck_id: deckIdMap.get(table.deck_id) ?? table.deck_id })),
    removeIds,
  };
}

// Plan für "Lokales Tagebuch hochladen": Einträge ohne Konto bekommen den Nutzer und neue IDs,
// ihr Deck-Verweis die neue Deck-ID (deckIdMap aus planLocalDeckUpload) und ihre Quelle die
// neue Quellen-ID (sourceIdMap aus planLocalSourceUpload).
// Ein Verweis auf ein nicht mehr vorhandenes Deck bleibt stehen; der Deck-Stand im Eintrag
// ist ohnehin eine eigene Kopie. Eine unbekannte Quelle fällt weg (sonst lehnt der Server ab).
// Liefert { put, removeIds }.
export function planLocalDiaryUpload(localEntries, userId, now, newId, deckIdMap = new Map(), sourceIdMap = new Map()) {
  return {
    put: localEntries
      .filter((entry) => !entry.deleted)
      .map((entry) => markChanged({
        ...entry,
        id: newId(),
        user_id: userId,
        deck_id: entry.deck_id ? (deckIdMap.get(entry.deck_id) ?? entry.deck_id) : null,
        source_id: sourceIdMap.get(entry.source_id) ?? null,
        deleted: false,
        local_rev: 0,
      }, now)),
    removeIds: localEntries.map((entry) => entry.id),
  };
}

// Sammlungseinträge, die auf eine Quelle verweisen, die es nicht (mehr) gibt, z. B. weil
// sie auf einem anderen Gerät gelöscht wurde, während hier offline Karten dazukamen.
// Diese Einträge bekommen "Herkunft unbekannt". Sonst würde der Server sie ablehnen.
//   entries   = alle lokalen Einträge EINES Nutzers
//   sourceIds = Set der IDs aller vorhandenen Quellen dieses Nutzers
// Liefert die Einträge, die geändert gespeichert werden müssen.
export function planOrphanSourceFix(entries, sourceIds, now) {
  return entries
    .filter((entry) => !entry.deleted && entry.source_id && !sourceIds.has(entry.source_id))
    .map((entry) => markChanged({ ...entry, source_id: null }, now));
}

// Markiert einen Eintrag als lokal geändert (muss hochgeladen werden).
export function markChanged(entry, now) {
  return {
    ...entry,
    updated_at: now,
    sync_pending: true,
    deleted: entry.deleted ?? false,
    local_rev: (entry.local_rev ?? 0) + 1,
  };
}
