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
export const COLLECTION_TABLE = {
  fields: ['id', 'user_id', 'printing_id', 'quantity', 'condition', 'note', 'created_at', 'updated_at'],
  normalize(row) {
    return {
      id: row.id,
      user_id: row.user_id,
      printing_id: row.printing_id,
      quantity: row.quantity,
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

// Sonderfall: Derselbe Druck wurde offline auf zwei Geräten neu angelegt. Dann gibt es
// zwei Einträge mit verschiedenen IDs für denselben Druck. Wir behalten den ältesten,
// geben ihm die höhere Anzahl und markieren die anderen als gelöscht.
//   entries = alle lokalen Einträge EINES Nutzers
// Liefert die Einträge, die geändert gespeichert werden müssen.
export function planDuplicateMerge(entries, now) {
  const byPrinting = new Map();
  for (const entry of entries) {
    if (entry.deleted) continue;
    const group = byPrinting.get(entry.printing_id) ?? [];
    group.push(entry);
    byPrinting.set(entry.printing_id, group);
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
// Pro Druck gewinnt die höhere Anzahl, so geht keine Karte verloren.
// Neue Einträge bekommen eine neue ID: Eine ID aus einem fremden Backup könnte sonst
// schon einem anderen Nutzer gehören, und der Server würde das Hochladen ablehnen.
// Liefert { put: [Einträge des Nutzers], removeIds: [IDs der lokalen Einträge] }.
export function planLocalUpload(localEntries, userEntries, userId, now, newId) {
  const existing = new Map();
  for (const entry of userEntries) {
    if (!entry.deleted && !existing.has(entry.printing_id)) existing.set(entry.printing_id, entry);
  }

  // Lokale Einträge pro Druck zusammenfassen (sollte es nur einmal geben, aber sicher ist sicher)
  const localQuantities = new Map();
  for (const entry of localEntries) {
    localQuantities.set(entry.printing_id, (localQuantities.get(entry.printing_id) ?? 0) + entry.quantity);
  }

  const put = [];
  for (const [printingId, quantity] of localQuantities) {
    const capped = Math.min(quantity, MAX_QUANTITY);
    const current = existing.get(printingId);
    if (current) {
      if (capped > current.quantity) {
        put.push(markChanged({ ...current, quantity: capped }, now));
      }
    } else {
      const source = localEntries.find((e) => e.printing_id === printingId);
      put.push(markChanged({
        id: newId(),
        user_id: userId,
        printing_id: printingId,
        quantity: capped,
        condition: source.condition ?? null,
        note: source.note ?? '',
        created_at: source.created_at ?? now,
        updated_at: now,
        deleted: false,
        local_rev: 0,
      }, now));
    }
  }
  return { put, removeIds: localEntries.map((e) => e.id) };
}

// Plan für "Lokale Decks hochladen": Decks ohne Konto bekommen den Nutzer und neue IDs.
// Decks werden nicht zusammengeführt (zwei Decks mit gleichem Namen sind erlaubt).
// Liefert { put: [Decks des Nutzers], removeIds: [IDs der lokalen Decks] }.
export function planLocalDeckUpload(localDecks, userId, now, newId) {
  return {
    put: localDecks
      .filter((deck) => !deck.deleted)
      .map((deck) => markChanged({ ...deck, id: newId(), user_id: userId, deleted: false, local_rev: 0 }, now)),
    removeIds: localDecks.map((deck) => deck.id),
  };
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
