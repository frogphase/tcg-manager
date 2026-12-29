// storage.js – der EINZIGE Ort, der weiß, wo und wie Daten gespeichert werden.
// Der Rest der App ruft nur die exportierten Funktionen auf.
//
// Speicherorte:
// - IndexedDB (Datenbank im Browser), über die Hilfsbibliothek idb. Hier arbeitet die App immer,
//   auch online: Das ist schnell und klappt offline.
// - Supabase (Online-Datenbank), über remoteStore.js. Bekommt eine Kopie der Sammlung,
//   sobald jemand angemeldet ist ("Abgleich", siehe unten).
//
// Wer nicht angemeldet ist, hat eine rein lokale Sammlung mit user_id 'local' (wie in Phase 1).

import { openDB } from './vendor/idb.js';
import { getActiveUser } from './auth.js';
import * as remote from './remoteStore.js';
import {
  planPull, planDuplicateMerge, planLocalUpload, planLocalDeckUpload, planLocalSourceUpload,
  planOrphanSourceFix, planTagMerge, planLocalTagUpload, planLocalDiaryUpload, markChanged, toServerRow,
  fromServerRow, MAX_QUANTITY, COLLECTION_TABLE, DECKS_TABLE, SOURCES_TABLE, CARD_TAGS_TABLE, DIARY_TABLE, TABLES_TABLE,
  planLocalTableUpload,
} from './logic/sync.js';
import { normalizeDeckCards, MAX_DECK_NAME_LENGTH, MAX_DECK_NOTE_LENGTH } from './logic/decks.js';
import { cleanSourceFields, planQuantityChange, planAssignUnknown, planMoveToUnknown } from './logic/sources.js';
import { cleanTags } from './logic/tags.js';
import { cleanDiaryFields, makeDeckSnapshot, planSourceEntries, sourceMirror } from './logic/diary.js';
import { cleanTableName, normalizeTableCards, normalizeTableLabels } from './logic/table.js';
import { matchPrices } from './logic/prices.js';

const DB_NAME = 'sorcery-manager';
// Bei jeder Änderung am Aufbau der Datenbank (neuer Store, neuer Index) wird die Version erhöht
// und unten in upgrade() ein neuer Block "if (oldVersion < X)" ergänzt.
// Version 2: Store "decks"
// Version 3: Store "sources" (Herkunft der Karten), Index source_id in "collection"
// Version 4: Store "card_tags" (eigene Schlagworte pro Karte)
// Version 5: Store "diary" (Tagebuch)
// Version 6: Store "tables" (Tische für den Deckbau)
const DB_VERSION = 6;

// Die geöffnete Datenbank merken, damit sie nur einmal geöffnet wird.
let dbPromise = null;

function getDB() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      // upgrade() läuft nur, wenn die Datenbank neu angelegt wird oder DB_VERSION gestiegen ist.
      upgrade(db, oldVersion, newVersion, transaction) {
        if (oldVersion < 1) {
          // Alle Karten mit ihren Spielwerten. Schlüssel = ID aus der API.
          db.createObjectStore('cards', { keyPath: 'id' });

          // Jeder einzelne Druck einer Karte. Index card_id = "alle Drucke von Karte X".
          const printings = db.createObjectStore('printings', { keyPath: 'id' });
          printings.createIndex('card_id', 'card_id');

          // Was ich besitze. Schlüssel = eigene UUID.
          const collection = db.createObjectStore('collection', { keyPath: 'id' });
          collection.createIndex('printing_id', 'printing_id');
          collection.createIndex('user_id', 'user_id');

          // Verwaltungsinfos als Schlüssel-Wert-Paare, z. B. "cardsImportedAt" → Datum.
          // Ohne keyPath: Der Schlüssel wird beim Speichern separat angegeben.
          db.createObjectStore('meta');
        }
        if (oldVersion < 2) {
          // Decks. Schlüssel = eigene UUID. Index user_id wie bei der Sammlung.
          const decks = db.createObjectStore('decks', { keyPath: 'id' });
          decks.createIndex('user_id', 'user_id');
        }
        if (oldVersion < 3) {
          // Quellen (woher Karten stammen). Schlüssel = eigene UUID.
          const sources = db.createObjectStore('sources', { keyPath: 'id' });
          sources.createIndex('user_id', 'user_id');
          // "Alle Sammlungseinträge aus Quelle X". Einträge ohne source_id (Herkunft
          // unbekannt) tauchen in diesem Index einfach nicht auf. Bestehende Einträge
          // bleiben unverändert und gelten damit als "Herkunft unbekannt".
          transaction.objectStore('collection').createIndex('source_id', 'source_id');
        }
        if (oldVersion < 4) {
          // Eigene Schlagworte: ein Datensatz pro Nutzer und Karte. Schlüssel = eigene UUID.
          const cardTags = db.createObjectStore('card_tags', { keyPath: 'id' });
          cardTags.createIndex('user_id', 'user_id');
          cardTags.createIndex('card_id', 'card_id');
        }
        if (oldVersion < 5) {
          // Tagebuch: ein Datensatz pro Eintrag. Schlüssel = eigene UUID.
          const diary = db.createObjectStore('diary', { keyPath: 'id' });
          diary.createIndex('user_id', 'user_id');
        }
        if (oldVersion < 6) {
          // Tische für den Deckbau. Schlüssel = eigene UUID.
          const tables = db.createObjectStore('tables', { keyPath: 'id' });
          tables.createIndex('user_id', 'user_id');
        }
      },
      // Eine andere geöffnete Seite der App hat noch die alte Version offen und blockiert
      // das Upgrade. Dann einen verständlichen Hinweis geben statt still zu hängen.
      blocked() {
        console.warn('Datenbank-Upgrade wartet: Die App ist noch in einem anderen Tab geöffnet.');
        window.alert('Die App wurde aktualisiert. Bitte schließe sie in allen anderen Tabs oder Fenstern, ' +
          'damit die neue Version ihre Daten einrichten kann.');
      },
      // Diese Seite blockiert ein Upgrade aus einem anderen Tab: Verbindung schließen
      // und neu laden, damit die neue Version übernehmen kann.
      blocking() {
        dbPromise?.then((db) => db.close());
        dbPromise = null;
        window.location.reload();
      },
    }).catch((error) => {
      // Beim nächsten Aufruf neu versuchen, statt den Fehler für immer zu merken.
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

// Führt alle Schreibvorgänge eines Plans in einer Transaktion aus und wartet auf das Ende.
// operations = bereits gestartete Vorgänge (Promises) derselben Transaktion.
async function finish(tx, operations) {
  await Promise.all([...operations, tx.done]);
}

// ===== Kartendaten =====

// Ersetzt ALLE Karten und Drucke durch die übergebenen Listen.
// Die Sammlung wird dabei nicht angefasst.
// Läuft in einer Transaktion: Entweder klappt alles, oder es bleiben die alten Daten.
export async function saveCardData(cards, printings) {
  const db = await getDB();
  const tx = db.transaction(['cards', 'printings', 'meta'], 'readwrite');
  const cardStore = tx.objectStore('cards');
  const printingStore = tx.objectStore('printings');

  // Alle Schreibvorgänge starten, ohne jeden einzeln abzuwarten (das wäre langsam).
  // Promise.all wartet am Ende auf alle zusammen und auf tx.done (= Transaktion abgeschlossen).
  const operations = [];
  try {
    operations.push(cardStore.clear(), printingStore.clear());
    cards.forEach((card) => operations.push(cardStore.put(card)));
    printings.forEach((printing) => operations.push(printingStore.put(printing)));
    operations.push(tx.objectStore('meta').put(new Date().toISOString(), 'cardsImportedAt'));
  } catch (error) {
    // Manche Fehler (z. B. Datensatz ohne id) wirft put() sofort beim Aufruf.
    // Dann bricht die Transaktion NICHT von selbst ab – die bereits gestarteten
    // clear()-Aufrufe würden sonst gespeichert. Deshalb hier selbst abbrechen.
    tx.abort();
    // Die abgebrochenen Vorgänge "abholen", damit keine unbehandelten Fehler in der Konsole landen.
    Promise.allSettled([...operations, tx.done]);
    throw error;
  }

  // Scheitert ein Vorgang später (asynchron), bricht die Transaktion von selbst ab.
  await finish(tx, operations);
}

export async function getAllCards() {
  const db = await getDB();
  return db.getAll('cards');
}

export async function getAllPrintings() {
  const db = await getDB();
  return db.getAll('printings');
}

// Anzahl gespeicherter Karten und Drucke, z. B. für die Anzeige in den Einstellungen.
export async function countCardData() {
  const db = await getDB();
  const [cards, printings] = await Promise.all([db.count('cards'), db.count('printings')]);
  return { cards, printings };
}

// ===== Sammlung =====

// Sammlung ohne Konto (nicht angemeldet). Angemeldet gilt die echte Nutzer-ID.
export const LOCAL_USER_ID = 'local';

// Wessen Sammlung gerade gilt: die des angemeldeten Nutzers oder die lokale.
function currentUserId() {
  return getActiveUser()?.id ?? LOCAL_USER_ID;
}

// Wird die Sammlung dieses Nutzers mit dem Server abgeglichen?
const isSynced = (userId) => userId !== LOCAL_USER_ID;

// Alle Sammlungseinträge des aktuellen Nutzers (ohne gelöschte, die noch hochgeladen werden).
export async function getCollection() {
  const db = await getDB();
  const entries = await db.getAllFromIndex('collection', 'user_id', currentUserId());
  return entries.filter((entry) => !entry.deleted);
}

// Ändert die Anzahl eines Drucks in der Sammlung um delta (z. B. +1 oder -1).
//   options.sourceId = undefined: automatisch. Plus geht an "Herkunft unbekannt",
//                      Minus nimmt zuerst Exemplare ohne Herkunft, dann das zuletzt hinzugefügte
//                      (siehe planQuantityChange in logic/sources.js).
//                      null oder Quellen-ID: genau diese Herkunft ändern.
// Pro Druck gibt es einen Eintrag je Herkunft.
// - Gibt es noch keinen passenden Eintrag: neuer Eintrag mit eigener UUID.
// - Fällt die Anzahl auf 0: Eintrag wird gelöscht. Angemeldet wird er nur als gelöscht
//   markiert, bis das Löschen beim Server angekommen ist.
// Liefert die neue GESAMT-Anzahl des Drucks (über alle Herkünfte).
//
// Nachsehen und Ändern laufen in EINER Transaktion. IndexedDB arbeitet solche
// Transaktionen nacheinander ab. So entstehen bei schnellem Doppeltipp auf "+"
// keine zwei Einträge (Race Condition).
export async function changeQuantity(printingId, delta, options = {}) {
  return (await changeQuantityWithUndo(printingId, delta, options)).total;
}

// Wie changeQuantity, liefert aber zusätzlich, wie man die Änderung genau rückgängig macht:
// { total, undo: [{ source_id, delta }] }. So kommt z. B. ein per Minus entferntes Exemplar
// beim „Rückgängig“ wieder in die Herkunft, aus der es genommen wurde.
export async function changeQuantityWithUndo(printingId, delta, options = {}) {
  const db = await getDB();
  const tx = db.transaction(['collection', 'sources'], 'readwrite');
  try {
    const result = await applyQuantityChanges(tx, printingId,
      (entries) => planQuantityChange(entries, delta, options.sourceId));
    await tx.done;
    if (result.changed && isSynced(currentUserId())) requestSync();
    return { total: result.total, undo: result.deltas.map((d) => ({ ...d, delta: -d.delta })) };
  } catch (error) {
    // Die Transaktion bricht bei einem Fehler von selbst ab.
    // tx.done "abholen", damit kein unbehandelter Fehler in der Konsole landet.
    tx.done.catch(() => {});
    throw error;
  }
}

// Macht eine Änderung rückgängig: undo = Liste aus changeQuantityWithUndo.
// Alles in EINER Transaktion. Liefert die neue Gesamt-Anzahl des Drucks.
export async function undoQuantityChange(printingId, undo) {
  const db = await getDB();
  const tx = db.transaction(['collection', 'sources'], 'readwrite');
  try {
    const result = await applyQuantityChanges(tx, printingId, (entries) => undo.map(({ source_id: sourceId, delta }) => {
      const current = entries.find((e) => (e.source_id ?? null) === sourceId)?.quantity ?? 0;
      return { source_id: sourceId, quantity: Math.min(MAX_QUANTITY, Math.max(0, current + delta)) };
    }));
    await tx.done;
    if (result.changed && isSynced(currentUserId())) requestSync();
    return result.total;
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// Verschiebt ALLE Exemplare eines Drucks von einer Herkunft zu einer anderen
// (null = Herkunft unbekannt). Liefert die neue Gesamt-Anzahl (bleibt gleich).
export async function moveCopies(printingId, fromSourceId, toSourceId) {
  const db = await getDB();
  const tx = db.transaction(['collection', 'sources'], 'readwrite');
  try {
    const result = await applyQuantityChanges(tx, printingId, (entries) => {
      const quantityOf = (id) => entries.find((e) => (e.source_id ?? null) === id)?.quantity ?? 0;
      const moving = quantityOf(fromSourceId);
      if (moving === 0 || fromSourceId === toSourceId) return [];
      return [
        { source_id: fromSourceId, quantity: 0 },
        { source_id: toSourceId, quantity: Math.min(MAX_QUANTITY, quantityOf(toSourceId) + moving) },
      ];
    });
    await tx.done;
    if (result.changed && isSynced(currentUserId())) requestSync();
    return result.total;
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// Gemeinsamer Teil von changeQuantity und moveCopies (innerhalb einer laufenden Transaktion).
//   plan(entries) liefert [{ source_id, quantity }] (siehe planQuantityChange)
// Liefert { changed, total, deltas: [{ source_id, delta }] } (deltas = was sich pro Herkunft geändert hat).
async function applyQuantityChanges(tx, printingId, plan) {
  const userId = currentUserId();
  const synced = isSynced(userId);
  const store = tx.objectStore('collection');
  const now = new Date().toISOString();

  const all = (await store.index('printing_id').getAll(printingId)).filter((e) => e.user_id === userId);
  const changes = plan(all.filter((e) => !e.deleted));
  const quantityBefore = (sourceId) => all
    .filter((e) => !e.deleted && (e.source_id ?? null) === sourceId)
    .reduce((sum, e) => sum + e.quantity, 0);
  const deltas = changes
    .map(({ source_id: sourceId, quantity }) => ({ source_id: sourceId, delta: quantity - quantityBefore(sourceId) }))
    .filter((d) => d.delta !== 0);

  // Nur auf eigene, vorhandene Quellen verweisen (sonst lehnt der Server den Eintrag ab)
  for (const { source_id: sourceId } of changes) {
    if (sourceId === null) continue;
    const source = await tx.objectStore('sources').get(sourceId);
    if (!source || source.deleted || source.user_id !== userId) {
      throw new Error('Die Quelle wurde nicht gefunden.');
    }
  }

  for (const { source_id: sourceId, quantity } of changes) {
    const sameSource = all.filter((e) => (e.source_id ?? null) === sourceId);
    // Vorhandenen Eintrag nehmen; ein gelöschter (noch nicht hochgeladener) wird wiederbelebt
    const entry = sameSource.find((e) => !e.deleted) ?? sameSource.find((e) => e.deleted);
    if (entry && quantity === 0) {
      if (entry.deleted) continue;
      if (synced) {
        await store.put(markChanged({ ...entry, deleted: true }, now));
      } else {
        await store.delete(entry.id);
      }
    } else if (entry) {
      const changed = { ...entry, quantity, deleted: false, updated_at: now };
      // Wiederbelebt = "neu hinzugefügt" (wichtig für die Minus-Regel)
      if (entry.deleted) changed.created_at = now;
      await store.put(synced ? markChanged(changed, now) : changed);
    } else if (quantity > 0) {
      const created = {
        id: crypto.randomUUID(),
        user_id: userId,
        printing_id: printingId,
        quantity,
        source_id: sourceId,
        condition: null,
        note: '',
        created_at: now,
        updated_at: now,
      };
      await store.add(synced ? markChanged(created, now) : created);
    }
  }

  const after = (await store.index('printing_id').getAll(printingId))
    .filter((e) => e.user_id === userId && !e.deleted);
  return { changed: changes.length > 0, total: after.reduce((sum, e) => sum + e.quantity, 0), deltas };
}

// Ersetzt die komplette Sammlung des aktuellen Nutzers (beim Backup-Import),
// wenn decks nicht null ist, auch alle seine Decks, und wenn sources nicht null ist,
// auch alle seine Quellen (Herkunft der Karten), und wenn cardTags nicht null ist,
// auch alle seine Schlagworte. Ebenso diary (Tagebuch) und tables (Tische).
// Die Einträge, Decks und Quellen müssen fertig geprüft sein; user_id wird hier gesetzt.
// Angemeldet: Alte Einträge/Decks/Quellen werden als gelöscht markiert, neue bekommen neue IDs
// (eine ID aus einem fremden Backup könnte schon einem anderen Nutzer gehören),
// und alles wird beim nächsten Abgleich hochgeladen. Die Karten zeigen danach auf die
// neuen IDs ihrer Quellen. Ein Verweis auf eine Quelle, die nicht dabei ist, wird zu
// "Herkunft unbekannt".
// Läuft in EINER Transaktion: Entweder klappt alles, oder alles bleibt, wie es war.
export async function replaceCollection(entries, decks = null, sources = null, cardTags = null, diary = null, tables = null) {
  const userId = currentUserId();
  const synced = isSynced(userId);
  const now = new Date().toISOString();
  const db = await getDB();
  // "sources" immer: Auch ohne neue Quellen müssen die Verweise geprüft werden
  const storeNames = ['collection', 'sources'];
  if (decks !== null) storeNames.push('decks');
  if (cardTags !== null) storeNames.push('card_tags');
  if (diary !== null) storeNames.push('diary');
  if (tables !== null) storeNames.push('tables');
  const tx = db.transaction(storeNames, 'readwrite');

  const operations = [];
  // Alles von userId in store ersetzen durch items. Liefert Map alte ID → neue ID.
  const replaceIn = async (store, items) => {
    const idMap = new Map();
    const old = await store.index('user_id').getAll(userId);
    for (const item of old) {
      if (!synced) {
        operations.push(store.delete(item.id));
      } else if (!item.deleted) {
        operations.push(store.put(markChanged({ ...item, deleted: true }, now)));
      }
    }
    for (const item of items) {
      const prepared = { ...item, user_id: userId };
      if (synced) prepared.id = crypto.randomUUID();
      idMap.set(item.id, prepared.id);
      // add() statt put(): Eine doppelte ID wäre ein Fehler und bricht alles ab
      operations.push(store.add(synced
        ? markChanged({ ...prepared, deleted: false }, item.updated_at ?? now)
        : prepared));
    }
    return idMap;
  };

  try {
    // Quellen zuerst, damit die Karten auf die (neuen) Quellen-IDs zeigen können.
    // Ohne Quellen im Backup (alte Version): vorhandene Quellen bleiben, wie sie sind.
    let sourceIds;
    if (sources !== null) {
      sourceIds = await replaceIn(tx.objectStore('sources'), sources);
    } else {
      const existing = await tx.objectStore('sources').index('user_id').getAll(userId);
      sourceIds = new Map(existing.filter((s) => !s.deleted).map((s) => [s.id, s.id]));
    }
    const withSources = entries.map((entry) => ({
      ...entry,
      source_id: sourceIds.get(entry.source_id) ?? null,
    }));
    await replaceIn(tx.objectStore('collection'), withSources);
    const deckIds = decks !== null ? await replaceIn(tx.objectStore('decks'), decks) : new Map();
    if (cardTags !== null) await replaceIn(tx.objectStore('card_tags'), cardTags);
    // Tagebuch nach den Decks: Die Einträge zeigen auf die (evtl. neuen) Deck-IDs.
    // Ein Deck, das es im Backup nicht gibt, bleibt nur als Deck-Stand im Eintrag.
    if (diary !== null) {
      await replaceIn(tx.objectStore('diary'), diary.map((entry) => ({
        ...entry,
        deck_id: deckIds.get(entry.deck_id) ?? null,
        source_id: sourceIds.get(entry.source_id) ?? null,
      })));
    }
    if (tables !== null) {
      await replaceIn(tx.objectStore('tables'), tables.map((table) => ({
        ...table,
        deck_id: deckIds.get(table.deck_id) ?? null,
      })));
    }
  } catch (error) {
    // Sofort geworfene Fehler brechen die Transaktion nicht von selbst ab (siehe saveCardData)
    try { tx.abort(); } catch { /* war schon beendet */ }
    Promise.allSettled([...operations, tx.done]);
    throw error;
  }

  await finish(tx, operations);
  if (synced) {
    requestSync();
  } else {
    await ensureSourceEntries(userId);   // Quellen aus alten Backups ins Tagebuch übernehmen
  }
}

// ===== Decks =====
// Ein Deck: { id, user_id, name, cards: [{ card_id, section, quantity }], note, created_at, updated_at }
// Angemeldet werden Decks wie die Sammlung mit dem Server abgeglichen.

// Prüft und bereinigt einen Decknamen. Wirft einen Fehler, wenn er ungültig ist.
function cleanDeckName(name) {
  const trimmed = String(name ?? '').trim();
  const length = [...trimmed].length;
  if (length < 1 || length > MAX_DECK_NAME_LENGTH) {
    throw new Error(`Der Deckname muss 1 bis ${MAX_DECK_NAME_LENGTH} Zeichen lang sein.`);
  }
  return trimmed;
}

// Alle Decks des aktuellen Nutzers (ohne gelöschte, die noch hochgeladen werden).
export async function getDecks() {
  const db = await getDB();
  const decks = await db.getAllFromIndex('decks', 'user_id', currentUserId());
  return decks.filter((deck) => !deck.deleted);
}

// Ein Deck des aktuellen Nutzers oder null.
export async function getDeck(deckId) {
  const db = await getDB();
  const deck = await db.get('decks', deckId);
  return deck && !deck.deleted && deck.user_id === currentUserId() ? deck : null;
}

// Legt ein Deck an (leer oder mit einer Kartenliste, z. B. aus einem Text-Import) und liefert es.
export async function createDeck(name, cards = []) {
  const userId = currentUserId();
  const now = new Date().toISOString();
  const deck = {
    id: crypto.randomUUID(),
    user_id: userId,
    name: cleanDeckName(name),
    cards: normalizeDeckCards(cards),
    note: '',
    created_at: now,
    updated_at: now,
  };
  const db = await getDB();
  const saved = isSynced(userId) ? markChanged(deck, now) : deck;
  await db.add('decks', saved);
  if (isSynced(userId)) requestSync();
  return saved;
}

// Ändert ein Deck. changes darf name, cards und note enthalten. Liefert das gespeicherte Deck.
// Lesen und Schreiben in einer Transaktion, damit schnelle Änderungen sich nicht überschreiben.
export async function updateDeck(deckId, changes) {
  const userId = currentUserId();
  const now = new Date().toISOString();
  const db = await getDB();
  const tx = db.transaction('decks', 'readwrite');

  try {
    const deck = await tx.store.get(deckId);
    if (!deck || deck.deleted || deck.user_id !== userId) {
      throw new Error('Das Deck wurde nicht gefunden.');
    }
    const updated = { ...deck, updated_at: now };
    if ('name' in changes) updated.name = cleanDeckName(changes.name);
    if ('cards' in changes) updated.cards = normalizeDeckCards(changes.cards);
    if ('note' in changes) updated.note = String(changes.note ?? '').slice(0, MAX_DECK_NOTE_LENGTH);

    const saved = isSynced(userId) ? markChanged(updated, now) : updated;
    await tx.store.put(saved);
    await tx.done;
    if (isSynced(userId)) requestSync();
    return saved;
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// Löscht ein Deck. Angemeldet wird es erst als gelöscht markiert, bis der Server Bescheid weiß.
export async function deleteDeck(deckId) {
  const userId = currentUserId();
  const db = await getDB();
  const tx = db.transaction('decks', 'readwrite');
  try {
    const deck = await tx.store.get(deckId);
    if (deck && deck.user_id === userId && !deck.deleted) {
      if (isSynced(userId)) {
        await tx.store.put(markChanged({ ...deck, deleted: true }, new Date().toISOString()));
      } else {
        await tx.store.delete(deckId);
      }
    }
    await tx.done;
    if (isSynced(userId)) requestSync();
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// ===== Quellen (Herkunft der Karten) =====
// Eine Quelle: { id, user_id, kind, set_code, name, acquired_on, note, created_at, updated_at }
// Sammlungseinträge verweisen über source_id darauf (null = Herkunft unbekannt).
// Angemeldet werden Quellen wie Decks mit dem Server abgeglichen.

// Alle Quellen des aktuellen Nutzers (ohne gelöschte, die noch hochgeladen werden).
export async function getSources() {
  const db = await getDB();
  const sources = await db.getAllFromIndex('sources', 'user_id', currentUserId());
  return sources.filter((source) => !source.deleted);
}

// Legt eine Quelle an und liefert sie. Dazu entsteht ein schlichter Tagebuch-Eintrag
// (Titel = Name, Datum, Typ aus der Art geraten), denn jede Quelle gehört zu einem Eintrag
// (siehe "Tagebuch und Herkunft" in logic/diary.js). Beides in EINER Transaktion.
// fields = { kind, set_code, name, acquired_on, note } (wird in logic/sources.js geprüft)
export async function createSource(fields) {
  const userId = currentUserId();
  const synced = isSynced(userId);
  const now = new Date().toISOString();
  const source = {
    id: crypto.randomUUID(),
    user_id: userId,
    ...cleanSourceFields(fields),
    created_at: now,
    updated_at: now,
  };
  // Ohne Datum gilt heute (das Tagebuch braucht ein Datum)
  if (!source.acquired_on) source.acquired_on = now.slice(0, 10);
  const [entry] = planSourceEntries([source], [], now);
  const db = await getDB();
  const tx = db.transaction(['sources', 'diary'], 'readwrite');
  try {
    const saved = synced ? markChanged(source, now) : source;
    const diaryEntry = { ...entry, user_id: userId };
    await tx.objectStore('sources').add(saved);
    await tx.objectStore('diary').add(synced ? markChanged(diaryEntry, now) : diaryEntry);
    await tx.done;
    if (synced) requestSync();
    window.dispatchEvent(new CustomEvent('diary-changed', { detail: { source: 'sources' } }));
    return saved;
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// Macht einen vorhandenen Tagebuch-Eintrag zur Herkunft von Karten ("Karten aus diesem Eintrag"):
// legt die Quelle an (Name, Datum und Notiz aus dem Eintrag) und verknüpft sie.
// fields = { kind, set_code } (Art und Set der Quelle). Liefert den gespeicherten Eintrag.
export async function createSourceForEntry(entryId, fields) {
  const userId = currentUserId();
  const synced = isSynced(userId);
  const now = new Date().toISOString();
  const db = await getDB();
  const tx = db.transaction(['sources', 'diary'], 'readwrite');
  try {
    const diary = tx.objectStore('diary');
    const entry = await diary.get(entryId);
    if (!entry || entry.deleted || entry.user_id !== userId) {
      throw new Error('Der Eintrag wurde nicht gefunden.');
    }
    if (entry.source_id) throw new Error('Dieser Eintrag ist schon eine Herkunft.');
    const source = {
      id: crypto.randomUUID(),
      user_id: userId,
      ...cleanSourceFields({ ...sourceMirror(entry), kind: fields.kind, set_code: fields.set_code }),
      created_at: now,
      updated_at: now,
    };
    await tx.objectStore('sources').add(synced ? markChanged(source, now) : source);
    const updated = { ...entry, source_id: source.id, updated_at: now };
    const saved = synced ? markChanged(updated, now) : updated;
    await diary.put(saved);
    await tx.done;
    if (synced) requestSync();
    window.dispatchEvent(new CustomEvent('sources-changed', { detail: { source: 'diary' } }));
    return saved;
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// Einmalige Übernahme (läuft bei jedem Abgleich bzw. Start, tut aber nur etwas, wenn nötig):
// Quellen ohne Tagebuch-Eintrag bekommen einen. Liefert die Zahl der neuen Einträge.
async function ensureSourceEntries(userId) {
  const synced = isSynced(userId);
  const now = new Date().toISOString();
  const db = await getDB();
  const tx = db.transaction(['sources', 'diary'], 'readwrite');
  const diary = tx.objectStore('diary');
  const [sources, entries] = await Promise.all([
    tx.objectStore('sources').index('user_id').getAll(userId),
    diary.index('user_id').getAll(userId),
  ]);
  const created = planSourceEntries(sources, entries, now).map((entry) => {
    const withUser = { ...entry, user_id: userId };
    return synced ? markChanged(withUser, now) : withUser;
  });
  await finish(tx, created.map((entry) => diary.put(entry)));
  if (created.length > 0) {
    window.dispatchEvent(new CustomEvent('diary-changed', { detail: { source: 'sync' } }));
  }
  return created.length;
}

// Ändert eine Quelle. fields wie bei createSource (alle Felder). Liefert die gespeicherte Quelle.
export async function updateSource(sourceId, fields) {
  const userId = currentUserId();
  const now = new Date().toISOString();
  const cleaned = cleanSourceFields(fields);   // vor der Transaktion prüfen
  const db = await getDB();
  const tx = db.transaction('sources', 'readwrite');

  try {
    const source = await tx.store.get(sourceId);
    if (!source || source.deleted || source.user_id !== userId) {
      throw new Error('Die Quelle wurde nicht gefunden.');
    }
    const updated = { ...source, ...cleaned, updated_at: now };
    const saved = isSynced(userId) ? markChanged(updated, now) : updated;
    await tx.store.put(saved);
    await tx.done;
    if (isSynced(userId)) requestSync();
    return saved;
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// Löscht eine Quelle. Die Karten daraus bleiben in der Sammlung und bekommen
// "Herkunft unbekannt" (source_id = null). Beides in EINER Transaktion.
// Angemeldet wird die Quelle erst als gelöscht markiert, bis der Server Bescheid weiß.
export async function deleteSource(sourceId) {
  const userId = currentUserId();
  const synced = isSynced(userId);
  const now = new Date().toISOString();
  const db = await getDB();
  const tx = db.transaction(['sources', 'collection', 'diary'], 'readwrite');
  const sources = tx.objectStore('sources');
  const collection = tx.objectStore('collection');
  const diary = tx.objectStore('diary');

  try {
    const source = await sources.get(sourceId);
    if (source && source.user_id === userId && !source.deleted) {
      // Karten dieser Quelle → "Herkunft unbekannt", mit vorhandenen Einträgen "unbekannt"
      // zusammengelegt (sonst entstehen Doppelte, siehe planMoveToUnknown)
      const all = await collection.index('user_id').getAll(userId);
      const plan = planMoveToUnknown(all.filter((e) => !e.deleted), (id) => id === sourceId);
      await putCollectionPlan(collection, plan, synced, now);
      // Gelöschte, noch nicht hochgeladene Einträge bleiben gelöscht, verlieren nur den Verweis
      for (const entry of all.filter((e) => e.deleted && e.source_id === sourceId)) {
        await collection.put({ ...entry, source_id: null, updated_at: now });
      }
      // Tagebuch-Einträge zu dieser Quelle bleiben, nur die Verknüpfung fällt weg
      const linked = (await diary.index('user_id').getAll(userId)).filter((e) => e.source_id === sourceId);
      for (const entry of linked) {
        const changed = { ...entry, source_id: null, updated_at: now };
        await diary.put(synced && !entry.deleted ? markChanged(changed, now) : changed);
      }
      if (synced) {
        await sources.put(markChanged({ ...source, deleted: true }, now));
      } else {
        await sources.delete(sourceId);
      }
    }
    await tx.done;
    if (synced) requestSync();
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// Speichert einen Plan { put, remove } für die Sammlung (innerhalb einer laufenden Transaktion).
// Angemeldet werden wegfallende Einträge nur als gelöscht markiert, bis der Server Bescheid weiß.
async function putCollectionPlan(store, plan, synced, now) {
  for (const entry of plan.put) {
    const changed = { ...entry, updated_at: now };
    await store.put(synced ? markChanged(changed, now) : changed);
  }
  for (const entry of plan.remove) {
    if (synced) {
      await store.put(markChanged({ ...entry, deleted: true }, now));
    } else {
      await store.delete(entry.id);
    }
  }
}

// Sammelzuordnung: Alle Karten ohne Herkunft, deren Druck in printingIds liegt
// (z. B. alle Drucke eines Sets), bekommen die Quelle sourceId. In EINER Transaktion.
// Liefert die Zahl der zugeordneten Exemplare.
export async function assignUnknownToSource(sourceId, printingIds) {
  const userId = currentUserId();
  const synced = isSynced(userId);
  const now = new Date().toISOString();
  const db = await getDB();
  const tx = db.transaction(['sources', 'collection'], 'readwrite');
  const store = tx.objectStore('collection');

  try {
    const source = await tx.objectStore('sources').get(sourceId);
    if (!source || source.deleted || source.user_id !== userId) {
      throw new Error('Die Quelle wurde nicht gefunden.');
    }
    const entries = (await store.index('user_id').getAll(userId)).filter((e) => !e.deleted);
    const plan = planAssignUnknown(entries, new Set(printingIds), sourceId);

    await putCollectionPlan(store, plan, synced, now);
    await tx.done;
    if (synced && plan.copies > 0) requestSync();
    return plan.copies;
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// ===== Schlagworte (eigene Tags pro Karte) =====
// Ein Datensatz: { id, user_id, card_id, tags: ["removal", …], created_at, updated_at }
// Pro Nutzer und Karte höchstens einer (Duplikate nach Offline-Phasen führt der Abgleich zusammen).
// Angemeldet werden Schlagworte wie Decks mit dem Server abgeglichen.

// Alle Schlagwort-Datensätze des aktuellen Nutzers (ohne gelöschte).
export async function getCardTags() {
  const db = await getDB();
  const rows = await db.getAllFromIndex('card_tags', 'user_id', currentUserId());
  return rows.filter((row) => !row.deleted);
}

// Setzt die Schlagworte einer Karte (ersetzt die bisherige Liste). Leere Liste = alle entfernen.
// Liefert die gespeicherte, bereinigte Liste. Lesen und Schreiben in EINER Transaktion.
export async function setCardTags(cardId, tags) {
  const userId = currentUserId();
  const synced = isSynced(userId);
  const cleaned = cleanTags(tags);   // vor der Transaktion prüfen (wirft bei Fehlern)
  const now = new Date().toISOString();
  const db = await getDB();
  const tx = db.transaction('card_tags', 'readwrite');

  try {
    const rows = (await tx.store.index('card_id').getAll(cardId))
      .filter((row) => row.user_id === userId && !row.deleted);
    const [row, ...extras] = rows;   // Duplikate (selten) gleich mit aufräumen
    const remove = cleaned.length === 0 ? rows : extras;
    for (const old of remove) {
      if (synced) await tx.store.put(markChanged({ ...old, deleted: true }, now));
      else await tx.store.delete(old.id);
    }
    if (cleaned.length > 0) {
      const updated = row
        ? { ...row, tags: cleaned, updated_at: now }
        : { id: crypto.randomUUID(), user_id: userId, card_id: cardId, tags: cleaned, created_at: now, updated_at: now };
      await tx.store.put(synced ? markChanged(updated, now) : updated);
    }
    await tx.done;
    if (synced) requestSync();
    return cleaned;
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// ===== Tagebuch =====
// Ein Eintrag: siehe logic/diary.js. Angemeldet wird das Tagebuch wie Decks abgeglichen.

// Alle Tagebuch-Einträge des aktuellen Nutzers (ohne gelöschte, die noch hochgeladen werden).
export async function getDiaryEntries() {
  const db = await getDB();
  const entries = await db.getAllFromIndex('diary', 'user_id', currentUserId());
  return entries.filter((entry) => !entry.deleted);
}

// Ein Eintrag des aktuellen Nutzers oder null.
export async function getDiaryEntry(entryId) {
  const db = await getDB();
  const entry = await db.get('diary', entryId);
  return entry && !entry.deleted && entry.user_id === currentUserId() ? entry : null;
}

// Deck-Verweis und eingefrorenen Stand setzen. Liest das Deck in derselben Transaktion.
// deckId = null: kein Deck. Liefert { deck_id, deck_snapshot }.
async function deckFieldsFor(tx, deckId, userId, now) {
  if (!deckId) return { deck_id: null, deck_snapshot: null };
  const deck = await tx.objectStore('decks').get(deckId);
  if (!deck || deck.deleted || deck.user_id !== userId) {
    throw new Error('Das Deck wurde nicht gefunden.');
  }
  return { deck_id: deck.id, deck_snapshot: makeDeckSnapshot(deck, now) };
}

// Prüft, ob die Quelle (Kauf / Herkunft) existiert und dem Nutzer gehört. Liefert die ID oder null.
async function checkSourceId(tx, sourceId, userId) {
  if (!sourceId) return null;
  const source = await tx.objectStore('sources').get(sourceId);
  if (!source || source.deleted || source.user_id !== userId) {
    throw new Error('Die Quelle wurde nicht gefunden.');
  }
  return source.id;
}

// Legt einen Eintrag an. fields: entry_date und title (Pflicht), optional place, placement,
// note, matches, source_id (Kauf / Herkunft) und deck_id (dann wird der aktuelle Stand
// des Decks eingefroren).
export async function createDiaryEntry(fields) {
  const userId = currentUserId();
  const now = new Date().toISOString();
  const cleaned = cleanDiaryFields(fields);
  const db = await getDB();
  const tx = db.transaction(['diary', 'decks', 'sources'], 'readwrite');
  try {
    const entry = {
      id: crypto.randomUUID(),
      user_id: userId,
      ...cleaned,
      ...(await deckFieldsFor(tx, fields.deck_id ?? null, userId, now)),
      source_id: await checkSourceId(tx, fields.source_id ?? null, userId),
      created_at: now,
      updated_at: now,
    };
    const saved = isSynced(userId) ? markChanged(entry, now) : entry;
    await tx.objectStore('diary').add(saved);
    await tx.done;
    if (isSynced(userId)) requestSync();
    return saved;
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// Ändert einen Eintrag. fields wie bei createDiaryEntry (alle Felder, wie im Formular),
// dazu optional source_kind und source_set_code für die verknüpfte Quelle.
// Die Verknüpfung selbst (source_id) ändert sich hier nicht, siehe createSourceForEntry.
// Der Deck-Stand wird nur neu eingefroren, wenn sich das Deck ändert oder
// options.refreshDeck gesetzt ist ("Mit aktuellem Deck-Stand ersetzen").
// Sonst bleibt der Stand von damals – auch wenn das Deck inzwischen gelöscht ist.
export async function updateDiaryEntry(entryId, fields, options = {}) {
  const userId = currentUserId();
  const now = new Date().toISOString();
  const cleaned = cleanDiaryFields(fields);
  const db = await getDB();
  const tx = db.transaction(['diary', 'decks', 'sources'], 'readwrite');
  try {
    const store = tx.objectStore('diary');
    const entry = await store.get(entryId);
    if (!entry || entry.deleted || entry.user_id !== userId) {
      throw new Error('Der Eintrag wurde nicht gefunden.');
    }
    const deckId = fields.deck_id ?? null;
    const deckFields = deckId !== entry.deck_id || options.refreshDeck
      ? await deckFieldsFor(tx, deckId, userId, now)
      : { deck_id: entry.deck_id, deck_snapshot: entry.deck_snapshot };
    const updated = { ...entry, ...cleaned, ...deckFields, updated_at: now };
    const saved = isSynced(userId) ? markChanged(updated, now) : updated;
    await store.put(saved);
    let sourceChanged = false;

    // Herkunft: Die Quelle übernimmt Titel, Datum und Notiz; Art und Set kommen aus
    // fields.source_kind / fields.source_set_code (Baustein "Karten aus diesem Eintrag").
    if (entry.source_id) {
      const sources = tx.objectStore('sources');
      const source = await sources.get(entry.source_id);
      if (source && !source.deleted && source.user_id === userId) {
        const sourceFields = cleanSourceFields({
          ...source,
          ...sourceMirror(saved),
          ...('source_kind' in fields ? { kind: fields.source_kind } : {}),
          ...('source_set_code' in fields ? { set_code: fields.source_set_code } : {}),
        });
        const changedSource = { ...source, ...sourceFields, updated_at: now };
        await sources.put(isSynced(userId) ? markChanged(changedSource, now) : changedSource);
        sourceChanged = true;
      }
    }
    await tx.done;
    if (isSynced(userId)) requestSync();
    if (sourceChanged) window.dispatchEvent(new CustomEvent('sources-changed', { detail: { source: 'diary' } }));
    return saved;
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// Löscht einen Eintrag. Angemeldet wird er erst als gelöscht markiert, bis der Server Bescheid weiß.
// Ist der Eintrag eine Herkunft, wird die Quelle mit gelöscht; ihre Karten bleiben in der
// Sammlung und bekommen "Herkunft unbekannt" (siehe deleteSource).
export async function deleteDiaryEntry(entryId) {
  const userId = currentUserId();
  const existing = await getDiaryEntry(entryId);
  if (existing?.source_id) {
    await deleteSource(existing.source_id);
    window.dispatchEvent(new CustomEvent('sources-changed', { detail: { source: 'diary' } }));
    window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source: 'diary' } }));
  }
  const db = await getDB();
  const tx = db.transaction('diary', 'readwrite');
  try {
    const entry = await tx.store.get(entryId);
    if (entry && entry.user_id === userId && !entry.deleted) {
      if (isSynced(userId)) {
        await tx.store.put(markChanged({ ...entry, deleted: true }, new Date().toISOString()));
      } else {
        await tx.store.delete(entryId);
      }
    }
    await tx.done;
    if (isSynced(userId)) requestSync();
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// ===== Tische (Arbeitsfläche für den Deckbau) =====
// Ein Tisch: { id, user_id, name, deck_id, cards: [{ card_id, section, quantity, x, y }], labels,
// created_at, updated_at }, siehe logic/table.js. Angemeldet werden Tische wie Decks abgeglichen.

// Alle Tische des aktuellen Nutzers (ohne gelöschte, die noch hochgeladen werden).
export async function getTables() {
  const db = await getDB();
  const tables = await db.getAllFromIndex('tables', 'user_id', currentUserId());
  return tables.filter((table) => !table.deleted);
}

// Ein Tisch des aktuellen Nutzers oder null.
export async function getTable(tableId) {
  const db = await getDB();
  const table = await db.get('tables', tableId);
  return table && !table.deleted && table.user_id === currentUserId() ? table : null;
}

// Legt einen Tisch an. fields: name, optional deck_id, cards, labels. Liefert den Tisch.
export async function createTable(fields) {
  const userId = currentUserId();
  const now = new Date().toISOString();
  const table = {
    id: crypto.randomUUID(),
    user_id: userId,
    name: cleanTableName(fields.name),
    deck_id: fields.deck_id ?? null,
    cards: normalizeTableCards(fields.cards ?? []),
    labels: normalizeTableLabels(fields.labels ?? []),
    created_at: now,
    updated_at: now,
  };
  const db = await getDB();
  const saved = isSynced(userId) ? markChanged(table, now) : table;
  await db.add('tables', saved);
  if (isSynced(userId)) requestSync();
  return saved;
}

// Ändert einen Tisch. changes darf name, deck_id, cards und labels enthalten. Liefert den Tisch.
export async function updateTable(tableId, changes) {
  const userId = currentUserId();
  const now = new Date().toISOString();
  const db = await getDB();
  const tx = db.transaction('tables', 'readwrite');
  try {
    const table = await tx.store.get(tableId);
    if (!table || table.deleted || table.user_id !== userId) {
      throw new Error('Der Tisch wurde nicht gefunden.');
    }
    const updated = { ...table, updated_at: now };
    if ('name' in changes) updated.name = cleanTableName(changes.name);
    if ('deck_id' in changes) updated.deck_id = changes.deck_id ?? null;
    if ('cards' in changes) updated.cards = normalizeTableCards(changes.cards);
    if ('labels' in changes) updated.labels = normalizeTableLabels(changes.labels);
    const saved = isSynced(userId) ? markChanged(updated, now) : updated;
    await tx.store.put(saved);
    await tx.done;
    if (isSynced(userId)) requestSync();
    return saved;
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// Löscht einen Tisch. Angemeldet wird er erst als gelöscht markiert, bis der Server Bescheid weiß.
export async function deleteTable(tableId) {
  const userId = currentUserId();
  const db = await getDB();
  const tx = db.transaction('tables', 'readwrite');
  try {
    const table = await tx.store.get(tableId);
    if (table && table.user_id === userId && !table.deleted) {
      if (isSynced(userId)) {
        await tx.store.put(markChanged({ ...table, deleted: true }, new Date().toISOString()));
      } else {
        await tx.store.delete(tableId);
      }
    }
    await tx.done;
    if (isSynced(userId)) requestSync();
  } catch (error) {
    tx.done.catch(() => {});
    throw error;
  }
}

// ===== Kartenpreise =====
// Die Preise liegen als ein einziger Eintrag "prices" im Store "meta" (gut 3000 Drucke, wenige
// hundert KB). So braucht es keinen eigenen Store und kein Datenbank-Upgrade.
// Aufbau: { date: Stand bei Cardmarket (ISO-Text), fetchedAt, byPrinting: { printing_id: { trend, low, avg30 } } }
// Die Preise sind pro Gerät und nicht Teil von Backup oder Abgleich: Man lädt sie einfach neu.

// Lädt die aktuellen Preise von Cardmarket, ordnet sie den Drucken zu und speichert sie.
// Bei einem Fehler bleiben die bisherigen Preise unverändert.
// Liefert { matched, total, date }.
export async function updatePrices() {
  if (navigator.onLine === false) throw new Error('Keine Internetverbindung.');
  const [cards, printings] = await Promise.all([getAllCards(), getAllPrintings()]);
  if (printings.length === 0) throw new Error('Bitte zuerst die Kartendaten laden.');

  const data = await remote.fetchCardmarketPrices();
  const { prices, matched, total } = matchPrices(data, cards, printings);
  if (matched === 0) throw new Error('Keinem Druck konnte ein Preis zugeordnet werden.');

  const date = typeof data.createdAt === 'string' && !Number.isNaN(Date.parse(data.createdAt))
    ? new Date(data.createdAt).toISOString()
    : null;
  await setMeta('prices', { date, fetchedAt: new Date().toISOString(), byPrinting: Object.fromEntries(prices) });
  return { matched, total, date };
}

// Die gespeicherten Preise: { date, fetchedAt, byPrinting: Map printing_id → { trend, low, avg30 } }
// oder null, wenn noch nie Preise geladen wurden.
export async function getPrices() {
  const stored = await getMeta('prices');
  if (!stored?.byPrinting) return null;
  return { date: stored.date ?? null, fetchedAt: stored.fetchedAt ?? null, byPrinting: new Map(Object.entries(stored.byPrinting)) };
}

// ===== Verwaltungsinfos =====

// Liefert undefined, wenn es den Eintrag noch nicht gibt.
export async function getMeta(key) {
  const db = await getDB();
  return db.get('meta', key);
}

export async function setMeta(key, value) {
  const db = await getDB();
  await db.put('meta', value, key);
}

// ===== Dauerhafter Speicher =====

// Bittet den Browser, die Daten nicht bei Speichermangel zu löschen.
// Chrome entscheidet selbst (ohne Nachfrage), bei installierten Apps meist mit "ja".
// Liefert true, wenn der Speicher dauerhaft ist.
export async function requestPersistentStorage() {
  if (!navigator.storage || !navigator.storage.persist) {
    return false; // Browser unterstützt das nicht
  }
  if (await navigator.storage.persisted()) {
    return true; // war schon dauerhaft
  }
  return navigator.storage.persist();
}

// ===== Online-Server =====

// Prüft, ob der Server antwortet. Wirft sonst einen Fehler mit deutscher Meldung.
export async function checkServerConnection() {
  await remote.checkServer();
}

// Liefert den angemeldeten Nutzer oder wirft einen Fehler.
function requireUser() {
  const user = getActiveUser();
  if (!user) {
    throw new Error('Du bist nicht angemeldet.');
  }
  return user;
}

// ===== Profil =====

export const MAX_DISPLAY_NAME_LENGTH = 40;

// Liefert das eigene Profil: { displayName }.
export async function getMyProfile() {
  const profile = await remote.fetchProfile(requireUser().id);
  return { displayName: profile.display_name };
}

// Ändert den eigenen Anzeigenamen. Liefert den gespeicherten Namen.
export async function updateDisplayName(name) {
  const trimmed = name.trim();
  // [...text].length zählt Zeichen wie die Datenbank (ein Emoji = 1 Zeichen)
  const length = [...trimmed].length;
  if (length < 1 || length > MAX_DISPLAY_NAME_LENGTH) {
    throw new Error(`Der Name muss 1 bis ${MAX_DISPLAY_NAME_LENGTH} Zeichen lang sein.`);
  }
  return remote.updateProfileName(requireUser().id, trimmed);
}

// ===== Abgleich mit dem Server =====
//
// Ablauf eines Abgleichs:
// 1. Hochladen: alle lokal geänderten Einträge (sync_pending) zum Server schicken,
//    gelöschte dort löschen. Danach die Markierung entfernen.
// 2. Herunterladen: den Stand vom Server holen und lokal übernehmen. So kommen Änderungen
//    von anderen Geräten an. Lokal noch offene Änderungen werden dabei nicht überschrieben.
// Es läuft immer nur ein Abgleich gleichzeitig.

// Wartezeit nach einer Änderung, damit schnelle Tipps auf "+" gesammelt hochgeladen werden
const SYNC_DELAY_MS = 1500;

// Alle Tabellen, die abgeglichen werden. Pro Tabelle: lokaler Store, Beschreibung der
// Server-Felder (logic/sync.js), Funktionen für den Server, optional ein Plan zum
// Zusammenführen doppelter Einträge (merge) und das Signal an die Ansichten.
// Die Reihenfolge ist wichtig: Quellen zuerst, denn Sammlungseinträge verweisen auf sie.
// Der Server nimmt einen Eintrag nur an, wenn seine Quelle dort schon existiert.
const SYNC_TABLES = [
  {
    store: 'sources',
    table: SOURCES_TABLE,
    fetch: (userId) => remote.fetchSources(userId),
    upsert: (rows) => remote.upsertSourceRows(rows),
    remove: (ids) => remote.deleteSourceRows(ids),
    changedEvent: 'sources-changed',
  },
  {
    store: 'collection',
    table: COLLECTION_TABLE,
    fetch: (userId) => remote.fetchCollection(userId),
    upsert: (rows) => remote.upsertCollectionRows(rows),
    remove: (ids) => remote.deleteCollectionRows(ids),
    merge: planDuplicateMerge,   // gleicher Druck doppelt → zusammenführen
    changedEvent: 'collection-changed',
  },
  {
    store: 'decks',
    table: DECKS_TABLE,
    fetch: (userId) => remote.fetchDecks(userId),
    upsert: (rows) => remote.upsertDeckRows(rows),
    remove: (ids) => remote.deleteDeckRows(ids),
    changedEvent: 'decks-changed',
  },
  {
    store: 'card_tags',
    table: CARD_TAGS_TABLE,
    fetch: (userId) => remote.fetchCardTags(userId),
    upsert: (rows) => remote.upsertCardTagRows(rows),
    remove: (ids) => remote.deleteCardTagRows(ids),
    merge: planTagMerge,     // dieselbe Karte doppelt → Schlagworte zusammenführen
    changedEvent: 'card-tags-changed',
    // Neu mit supabase/004_card_tags.sql. Fehlt die Tabelle auf dem Server noch,
    // bleiben die Schlagworte vorerst nur auf dem Gerät; der Rest gleicht normal ab.
    optional: true,
  },
  {
    store: 'diary',
    table: DIARY_TABLE,
    fetch: (userId) => remote.fetchDiary(userId),
    upsert: (rows) => remote.upsertDiaryRows(rows),
    remove: (ids) => remote.deleteDiaryRows(ids),
    changedEvent: 'diary-changed',
    // Neu mit supabase/005_diary.sql. Fehlt die Tabelle noch, bleibt das Tagebuch vorerst
    // nur auf dem Gerät.
    optional: true,
  },
  {
    store: 'tables',
    table: TABLES_TABLE,
    fetch: (userId) => remote.fetchTables(userId),
    upsert: (rows) => remote.upsertTableRows(rows),
    remove: (ids) => remote.deleteTableRows(ids),
    changedEvent: 'tables-changed',
    // Neu mit supabase/008_deck_tables.sql. Fehlt die Tabelle noch, bleiben die Tische
    // vorerst nur auf dem Gerät.
    optional: true,
  },
];

let syncTimer = null;
let runningSync = null;    // Promise des laufenden Abgleichs
let syncAgain = false;     // während des Abgleichs kam eine neue Anfrage
// state: 'local' (nicht angemeldet) | 'offline' | 'syncing' | 'ok' | 'error'
let syncStatus = { state: 'local', pending: 0, lastSyncAt: null, message: '' };

// Neuen Stand merken und allen Ansichten melden.
function setSyncStatus(changes) {
  syncStatus = { ...syncStatus, ...changes };
  window.dispatchEvent(new CustomEvent('sync-status', { detail: syncStatus }));
}

export function getSyncStatus() {
  return syncStatus;
}

// Anzahl der Änderungen, die noch nicht beim Server sind (für den angemeldeten Nutzer),
// über alle abgeglichenen Tabellen.
export async function countPendingChanges() {
  const user = getActiveUser();
  if (!user) return 0;
  const db = await getDB();
  let count = 0;
  for (const { store } of SYNC_TABLES) {
    const entries = await db.getAllFromIndex(store, 'user_id', user.id);
    count += entries.filter((e) => e.sync_pending).length;
  }
  return count;
}

// Abgleich bald starten (mehrere Aufrufe kurz hintereinander ergeben nur einen Abgleich).
export function requestSync(delayMs = SYNC_DELAY_MS) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    // Fehler zeigt die Statusanzeige; hier nur "abholen", damit nichts unbehandelt bleibt
    syncNow().catch(() => {});
  }, delayMs);
}

// Abgleich jetzt starten. Läuft schon einer, wird danach noch einmal abgeglichen.
// Wirft einen Fehler, wenn der Abgleich scheitert (der Status zeigt ihn dann auch an).
export function syncNow() {
  if (runningSync) {
    syncAgain = true;
    return runningSync;
  }
  runningSync = (async () => {
    try {
      do {
        syncAgain = false;
        await runSync();
      } while (syncAgain);
    } finally {
      runningSync = null;
    }
  })();
  return runningSync;
}

async function runSync() {
  const user = getActiveUser();
  if (!user) {
    await ensureSourceEntries(LOCAL_USER_ID);
    setSyncStatus({ state: 'local', pending: 0, lastSyncAt: null, message: '' });
    return;
  }

  const lastSyncAt = (await getMeta(`lastSyncAt:${user.id}`)) ?? null;
  if (!navigator.onLine) {
    setSyncStatus({ state: 'offline', pending: await countPendingChanges(), lastSyncAt, message: '' });
    return;
  }

  setSyncStatus({ state: 'syncing', pending: await countPendingChanges(), lastSyncAt, message: '' });
  try {
    const changedEvents = [];
    for (const config of SYNC_TABLES) {
      // Vor der Sammlung: Verweise auf nicht mehr vorhandene Quellen lösen (siehe logic/sync.js)
      if (config.store === 'collection' || config.store === 'diary') await fixOrphanSources(user.id, config.store);
      try {
        await pushChanges(user.id, config);
        const changed = await pullChanges(user.id, config);
        // Beim Zusammenführen von Duplikaten können neue offene Änderungen entstehen
        await pushChanges(user.id, config);
        if (changed) changedEvents.push(config.changedEvent);
      } catch (error) {
        if (!(config.optional && remote.isMissingTableError(error))) throw error;
        console.warn(`Tabelle "${config.store}" oder eine Spalte fehlt auf dem Server (SQL-Datei noch nicht ausgeführt). ` +
          'Die Daten bleiben vorerst nur auf diesem Gerät.');
      }
    }

    // Quellen ohne Tagebuch-Eintrag bekommen einen (einmalige Übernahme, siehe logic/diary.js).
    // Erst jetzt, wenn Quellen und Tagebuch vom Server da sind; neue Einträge gleich hochladen.
    if (await ensureSourceEntries(user.id) > 0) {
      const diaryConfig = SYNC_TABLES.find((c) => c.store === 'diary');
      await pushChanges(user.id, diaryConfig).catch((error) => {
        if (!remote.isMissingTableError(error)) throw error;
      });
    }

    const now = new Date().toISOString();
    await setMeta(`lastSyncAt:${user.id}`, now);
    setSyncStatus({ state: 'ok', pending: await countPendingChanges(), lastSyncAt: now, message: '' });
    for (const eventName of changedEvents) {
      window.dispatchEvent(new CustomEvent(eventName, { detail: { source: 'sync' } }));
    }
  } catch (error) {
    console.error('Abgleich fehlgeschlagen:', error);
    setSyncStatus({ state: 'error', pending: await countPendingChanges(), lastSyncAt, message: error.message });
    throw error;
  }
}

// Schritt 1: offene Änderungen einer Tabelle hochladen.
async function pushChanges(userId, config) {
  const db = await getDB();
  const pending = (await db.getAllFromIndex(config.store, 'user_id', userId))
    .filter((entry) => entry.sync_pending);
  if (pending.length === 0) return;

  await config.upsert(pending.filter((e) => !e.deleted).map((e) => toServerRow(e, config.table)));
  await config.remove(pending.filter((e) => e.deleted).map((e) => e.id));

  // Markierungen entfernen. Aber nur bei Einträgen, die sich während des Hochladens
  // nicht noch einmal geändert haben (erkennbar an local_rev). Die anderen kommen beim
  // nächsten Abgleich dran.
  const tx = db.transaction(config.store, 'readwrite');
  const operations = [];
  for (const sent of pending) {
    const current = await tx.store.get(sent.id);
    if (!current || current.local_rev !== sent.local_rev) continue;
    operations.push(current.deleted
      ? tx.store.delete(current.id)
      : tx.store.put({ ...current, sync_pending: false }));
  }
  await finish(tx, operations);
}

// Sammlungseinträge, deren Quelle es nicht mehr gibt, auf "Herkunft unbekannt" setzen.
// Läuft, nachdem die Quellen abgeglichen sind, und bevor die Sammlung hochgeladen wird.
// storeName = 'collection' oder 'diary' (beide verweisen über source_id auf Quellen).
async function fixOrphanSources(userId, storeName) {
  const db = await getDB();
  const tx = db.transaction(['sources', storeName], 'readwrite');
  const sources = await tx.objectStore('sources').index('user_id').getAll(userId);
  const sourceIds = new Set(sources.filter((s) => !s.deleted).map((s) => s.id));
  const store = tx.objectStore(storeName);
  const entries = await store.index('user_id').getAll(userId);
  const now = new Date().toISOString();
  if (storeName === 'collection') {
    // Sammlung: wie beim Löschen einer Quelle mit vorhandenen Einträgen "unbekannt" zusammenlegen
    const plan = planMoveToUnknown(entries.filter((e) => !e.deleted), (id) => !sourceIds.has(id));
    await putCollectionPlan(store, plan, true, now);
    await tx.done;
    return;
  }
  const fixed = planOrphanSourceFix(entries, sourceIds, now);
  await finish(tx, fixed.map((entry) => store.put(entry)));
}

// Schritt 2: Stand einer Tabelle vom Server holen und lokal übernehmen.
// Liefert true, wenn sich lokal etwas geändert hat.
async function pullChanges(userId, config) {
  const rows = await config.fetch(userId);

  // Erst NACH dem Laden die Transaktion öffnen: Eine IndexedDB-Transaktion schließt sich,
  // sobald man auf etwas anderes als IndexedDB wartet (z. B. das Netzwerk).
  const db = await getDB();
  const tx = db.transaction(config.store, 'readwrite');
  const store = tx.store;
  const local = await store.index('user_id').getAll(userId);

  const { put, remove } = planPull(local, rows, config.table);
  const operations = [
    ...put.map((entry) => store.put(entry)),
    ...remove.map((id) => store.delete(id)),
  ];
  await Promise.all(operations);

  // Doppelte Einträge zusammenführen (Sammlung: gleicher Druck, Schlagworte: gleiche Karte;
  // siehe logic/sync.js)
  let merged = [];
  if (config.merge) {
    const afterPull = await store.index('user_id').getAll(userId);
    merged = config.merge(afterPull, new Date().toISOString());
  }
  await finish(tx, merged.map((entry) => store.put(entry)));

  return put.length + remove.length + merged.length > 0;
}

// ===== Lokale Sammlung (ohne Konto) hochladen =====

// Was liegt noch ohne Konto auf dem Gerät? { entries, copies, decks }
export async function getLocalOnlySummary() {
  const db = await getDB();
  const [entries, decks] = await Promise.all([
    db.getAllFromIndex('collection', 'user_id', LOCAL_USER_ID),
    db.getAllFromIndex('decks', 'user_id', LOCAL_USER_ID),
  ]);
  return {
    entries: entries.length,
    copies: entries.reduce((sum, e) => sum + e.quantity, 0),
    decks: decks.length,
  };
}

// Vorbereitung: aktuellen Stand vom Server holen, dann zählen, was schon online ist.
// Liefert { localCopies, onlineCopies } für die Rückfrage.
export async function prepareLocalUpload() {
  requireUser();
  await syncNow();
  const [local, online] = await Promise.all([getLocalOnlySummary(), getCollection()]);
  return {
    localCopies: local.copies,
    onlineCopies: online.reduce((sum, e) => sum + e.quantity, 0),
  };
}

// Übernimmt die lokale Sammlung in die Sammlung des angemeldeten Nutzers
// (pro Druck gewinnt die höhere Anzahl), dazu lokale Decks, und lädt alles hoch.
// Liefert { uploaded: true } oder { uploaded: false, message }. Auch wenn das Hochladen
// scheitert (z. B. offline), ist die Übernahme auf dem Gerät erledigt und vorgemerkt.
export async function uploadLocalCollection() {
  const user = requireUser();
  const db = await getDB();
  const now = new Date().toISOString();
  const newId = () => crypto.randomUUID();
  // Quellen und Sammlung in EINER Transaktion: Die Karten zeigen danach auf die neuen Quellen-IDs
  const tx = db.transaction(['sources', 'collection'], 'readwrite');
  const sourceStore = tx.objectStore('sources');
  const store = tx.objectStore('collection');

  const localSources = await sourceStore.index('user_id').getAll(LOCAL_USER_ID);
  const sourcePlan = planLocalSourceUpload(localSources, user.id, now, newId);

  const [localEntries, userEntries] = await Promise.all([
    store.index('user_id').getAll(LOCAL_USER_ID),
    store.index('user_id').getAll(user.id),
  ]);
  const plan = planLocalUpload(localEntries, userEntries, user.id, now, newId, sourcePlan.idMap);

  await finish(tx, [
    ...sourcePlan.put.map((source) => sourceStore.put(source)),
    ...sourcePlan.removeIds.map((id) => sourceStore.delete(id)),
    ...plan.put.map((entry) => store.put(entry)),
    ...plan.removeIds.map((id) => store.delete(id)),
  ]);

  // Decks ohne Konto dem Nutzer zuordnen (neue IDs, siehe planLocalDeckUpload)
  const deckTx = db.transaction('decks', 'readwrite');
  const localDecks = await deckTx.store.index('user_id').getAll(LOCAL_USER_ID);
  const deckPlan = planLocalDeckUpload(localDecks, user.id, new Date().toISOString(), () => crypto.randomUUID());
  await finish(deckTx, [
    ...deckPlan.put.map((deck) => deckTx.store.put(deck)),
    ...deckPlan.removeIds.map((id) => deckTx.store.delete(id)),
  ]);

  // Tagebuch ohne Konto übernehmen; die Einträge zeigen auf die neuen Deck- und Quellen-IDs
  const diaryTx = db.transaction('diary', 'readwrite');
  const localDiary = await diaryTx.store.index('user_id').getAll(LOCAL_USER_ID);
  const diaryPlan = planLocalDiaryUpload(localDiary, user.id, new Date().toISOString(),
    () => crypto.randomUUID(), deckPlan.idMap, sourcePlan.idMap);
  await finish(diaryTx, [
    ...diaryPlan.put.map((entry) => diaryTx.store.put(entry)),
    ...diaryPlan.removeIds.map((id) => diaryTx.store.delete(id)),
  ]);

  // Tische ohne Konto übernehmen; sie zeigen auf die neuen Deck-IDs
  const tableTx = db.transaction('tables', 'readwrite');
  const localTables = await tableTx.store.index('user_id').getAll(LOCAL_USER_ID);
  const tablePlan = planLocalTableUpload(localTables, user.id, new Date().toISOString(),
    () => crypto.randomUUID(), deckPlan.idMap);
  await finish(tableTx, [
    ...tablePlan.put.map((table) => tableTx.store.put(table)),
    ...tablePlan.removeIds.map((id) => tableTx.store.delete(id)),
  ]);

  // Schlagworte ohne Konto übernehmen (pro Karte mit vorhandenen vereinigt, siehe planLocalTagUpload)
  const tagTx = db.transaction('card_tags', 'readwrite');
  const [localTags, userTags] = await Promise.all([
    tagTx.store.index('user_id').getAll(LOCAL_USER_ID),
    tagTx.store.index('user_id').getAll(user.id),
  ]);
  const tagPlan = planLocalTagUpload(localTags, userTags, user.id, new Date().toISOString(), () => crypto.randomUUID());
  await finish(tagTx, [
    ...tagPlan.removeIds.map((id) => tagTx.store.delete(id)),
    ...tagPlan.put.map((row) => tagTx.store.put(row)),
  ]);

  window.dispatchEvent(new CustomEvent('sources-changed', { detail: { source: 'upload' } }));
  window.dispatchEvent(new CustomEvent('card-tags-changed', { detail: { source: 'upload' } }));
  window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source: 'upload' } }));
  window.dispatchEvent(new CustomEvent('decks-changed', { detail: { source: 'upload' } }));
  window.dispatchEvent(new CustomEvent('diary-changed', { detail: { source: 'upload' } }));
  window.dispatchEvent(new CustomEvent('tables-changed', { detail: { source: 'upload' } }));
  try {
    await syncNow();
    const stillPending = await countPendingChanges();
    return stillPending === 0
      ? { uploaded: true }
      : { uploaded: false, message: 'Kein Internet. Wird hochgeladen, sobald du wieder online bist.' };
  } catch (error) {
    return { uploaded: false, message: error.message };
  }
}

// ===== Freunde =====

// Alle anderen Nutzer mit Größe ihrer Sammlung: [{ id, displayName, entries, copies }]
// Braucht Internet.
export async function getFriendsOverview() {
  const me = requireUser();
  const [profiles, counts] = await Promise.all([remote.fetchProfiles(), remote.fetchCollectionCounts()]);

  const stats = new Map();
  for (const row of counts) {
    const s = stats.get(row.user_id) ?? { entries: 0, copies: 0 };
    s.entries += 1;
    s.copies += row.quantity;
    stats.set(row.user_id, s);
  }

  return profiles
    .filter((profile) => profile.id !== me.id)
    .map((profile) => ({
      id: profile.id,
      displayName: profile.display_name,
      ...(stats.get(profile.id) ?? { entries: 0, copies: 0 }),
    }));
}

// Sammlung und Name eines Freundes: { displayName, entries }. Braucht Internet.
export async function getFriendCollection(friendId) {
  requireUser();
  const [profile, rows] = await Promise.all([
    remote.fetchProfile(friendId),
    remote.fetchCollection(friendId),
  ]);
  // Nicht rows.map(fromServerRow): map übergibt als zweiten Wert die Position (0, 1, …),
  // fromServerRow würde sie als Tabellen-Beschreibung verstehen.
  return { displayName: profile.display_name, entries: rows.map((row) => fromServerRow(row)) };
}

// Decks und Name eines Freundes: { displayName, decks }. Nur lesen, braucht Internet.
// Die Decks werden wie beim Abgleich bereinigt (DECKS_TABLE.normalize): Daten von
// anderen Nutzern prüfen wir, bevor die App sie benutzt.
export async function getFriendDecks(friendId) {
  requireUser();
  const [profile, rows] = await Promise.all([
    remote.fetchProfile(friendId),
    remote.fetchDecks(friendId),
  ]);
  return { displayName: profile.display_name, decks: rows.map((row) => fromServerRow(row, DECKS_TABLE)) };
}

// Tagebuch und Name eines Freundes: { displayName, entries }. Nur lesen, braucht Internet.
// Die Einträge werden bereinigt wie beim Abgleich (DIARY_TABLE.normalize).
// Hat der Server die Tabelle noch nicht (005_diary.sql fehlt), gibt es einfach kein Tagebuch.
export async function getFriendDiary(friendId) {
  requireUser();
  const [profile, rows] = await Promise.all([
    remote.fetchProfile(friendId),
    remote.fetchDiary(friendId).catch((error) => {
      if (remote.isMissingTableError(error)) return [];
      throw error;
    }),
  ]);
  return { displayName: profile.display_name, entries: rows.map((row) => fromServerRow(row, DIARY_TABLE)) };
}
