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
  planPull, planDuplicateMerge, planLocalUpload, markChanged, toServerRow, fromServerRow, MAX_QUANTITY,
} from './logic/sync.js';

const DB_NAME = 'sorcery-manager';
// Bei jeder Änderung am Aufbau der Datenbank (neuer Store, neuer Index) wird die Version erhöht
// und unten in upgrade() ein neuer Block "if (oldVersion < X)" ergänzt.
const DB_VERSION = 1;

// Die geöffnete Datenbank merken, damit sie nur einmal geöffnet wird.
let dbPromise = null;

function getDB() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      // upgrade() läuft nur, wenn die Datenbank neu angelegt wird oder DB_VERSION gestiegen ist.
      upgrade(db, oldVersion) {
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
// - Gibt es noch keinen Eintrag und delta > 0: neuer Eintrag mit eigener UUID.
// - Fällt die Anzahl auf 0: Eintrag wird gelöscht. Angemeldet wird er nur als gelöscht
//   markiert, bis das Löschen beim Server angekommen ist.
// Liefert die neue Anzahl.
//
// Nachsehen und Ändern laufen in EINER Transaktion. IndexedDB arbeitet solche
// Transaktionen nacheinander ab. So entstehen bei schnellem Doppeltipp auf "+"
// keine zwei Einträge (Race Condition).
export async function changeQuantity(printingId, delta) {
  const userId = currentUserId();
  const synced = isSynced(userId);
  const db = await getDB();
  const tx = db.transaction('collection', 'readwrite');
  const store = tx.store;

  try {
    const entries = (await store.index('printing_id').getAll(printingId))
      .filter((e) => e.user_id === userId);
    // Vorhandenen Eintrag nehmen; ein gelöschter (noch nicht hochgeladener) wird wiederbelebt
    const entry = entries.find((e) => !e.deleted) ?? entries.find((e) => e.deleted);
    const now = new Date().toISOString();
    const oldQuantity = entry && !entry.deleted ? entry.quantity : 0;
    const newQuantity = Math.min(MAX_QUANTITY, Math.max(0, oldQuantity + delta));

    if (newQuantity === oldQuantity) {
      // nichts zu tun (z. B. "−" bei 0 oder "+" bei der Höchstzahl)
    } else if (entry && newQuantity === 0) {
      if (synced) {
        await store.put(markChanged({ ...entry, deleted: true }, now));
      } else {
        await store.delete(entry.id);
      }
    } else if (entry) {
      const changed = { ...entry, quantity: newQuantity, deleted: false, updated_at: now };
      await store.put(synced ? markChanged(changed, now) : changed);
    } else {
      const created = {
        id: crypto.randomUUID(),
        user_id: userId,
        printing_id: printingId,
        quantity: newQuantity,
        condition: null,
        note: '',
        created_at: now,
        updated_at: now,
      };
      await store.add(synced ? markChanged(created, now) : created);
    }

    await tx.done;
    if (synced && newQuantity !== oldQuantity) requestSync();
    return newQuantity;
  } catch (error) {
    // Die Transaktion bricht bei einem Fehler von selbst ab.
    // tx.done "abholen", damit kein unbehandelter Fehler in der Konsole landet.
    tx.done.catch(() => {});
    throw error;
  }
}

// Ersetzt die komplette Sammlung des aktuellen Nutzers (z. B. beim Backup-Import).
// Die Einträge müssen fertig sein (printing_id, quantity usw.); user_id wird hier gesetzt.
// Angemeldet: Alte Einträge werden als gelöscht markiert, neue bekommen neue IDs
// (eine ID aus einem fremden Backup könnte schon einem anderen Nutzer gehören),
// und alles wird beim nächsten Abgleich hochgeladen.
// Läuft in einer Transaktion: Entweder klappt alles, oder die alte Sammlung bleibt erhalten.
export async function replaceCollection(entries) {
  const userId = currentUserId();
  const synced = isSynced(userId);
  const now = new Date().toISOString();
  const db = await getDB();
  const tx = db.transaction('collection', 'readwrite');
  const store = tx.store;

  const operations = [];
  try {
    const old = await store.index('user_id').getAll(userId);
    for (const entry of old) {
      if (!synced) {
        operations.push(store.delete(entry.id));
      } else if (!entry.deleted) {
        operations.push(store.put(markChanged({ ...entry, deleted: true }, now)));
      }
    }
    for (const entry of entries) {
      const prepared = { ...entry, user_id: userId };
      // add() statt put(): Eine doppelte ID wäre ein Fehler und bricht alles ab
      operations.push(store.add(synced
        ? markChanged({ ...prepared, id: crypto.randomUUID(), deleted: false }, entry.updated_at ?? now)
        : prepared));
    }
  } catch (error) {
    // Sofort geworfene Fehler brechen die Transaktion nicht von selbst ab (siehe saveCardData)
    try { tx.abort(); } catch { /* war schon beendet */ }
    Promise.allSettled([...operations, tx.done]);
    throw error;
  }

  await finish(tx, operations);
  if (synced) requestSync();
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

// Anzahl der Änderungen, die noch nicht beim Server sind (für den angemeldeten Nutzer).
export async function countPendingChanges() {
  const user = getActiveUser();
  if (!user) return 0;
  const db = await getDB();
  const entries = await db.getAllFromIndex('collection', 'user_id', user.id);
  return entries.filter((e) => e.sync_pending).length;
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
    await pushChanges(user.id);
    const changed = await pullChanges(user.id);
    // Beim Zusammenführen von Duplikaten können neue offene Änderungen entstehen
    if (await countPendingChanges() > 0) await pushChanges(user.id);

    const now = new Date().toISOString();
    await setMeta(`lastSyncAt:${user.id}`, now);
    setSyncStatus({ state: 'ok', pending: await countPendingChanges(), lastSyncAt: now, message: '' });
    if (changed) {
      window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source: 'sync' } }));
    }
  } catch (error) {
    console.error('Abgleich fehlgeschlagen:', error);
    setSyncStatus({ state: 'error', pending: await countPendingChanges(), lastSyncAt, message: error.message });
    throw error;
  }
}

// Schritt 1: offene Änderungen hochladen.
async function pushChanges(userId) {
  const db = await getDB();
  const pending = (await db.getAllFromIndex('collection', 'user_id', userId))
    .filter((entry) => entry.sync_pending);
  if (pending.length === 0) return;

  await remote.upsertCollectionRows(pending.filter((e) => !e.deleted).map(toServerRow));
  await remote.deleteCollectionRows(pending.filter((e) => e.deleted).map((e) => e.id));

  // Markierungen entfernen. Aber nur bei Einträgen, die sich während des Hochladens
  // nicht noch einmal geändert haben (erkennbar an local_rev). Die anderen kommen beim
  // nächsten Abgleich dran.
  const tx = db.transaction('collection', 'readwrite');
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

// Schritt 2: Stand vom Server holen und lokal übernehmen. Liefert true, wenn sich etwas geändert hat.
async function pullChanges(userId) {
  const rows = await remote.fetchCollection(userId);

  // Erst NACH dem Laden die Transaktion öffnen: Eine IndexedDB-Transaktion schließt sich,
  // sobald man auf etwas anderes als IndexedDB wartet (z. B. das Netzwerk).
  const db = await getDB();
  const tx = db.transaction('collection', 'readwrite');
  const store = tx.store;
  const local = await store.index('user_id').getAll(userId);

  const { put, remove } = planPull(local, rows);
  const operations = [
    ...put.map((entry) => store.put(entry)),
    ...remove.map((id) => store.delete(id)),
  ];
  await Promise.all(operations);

  // Doppelte Einträge für denselben Druck zusammenführen (siehe logic/sync.js)
  const afterPull = await store.index('user_id').getAll(userId);
  const merged = planDuplicateMerge(afterPull, new Date().toISOString());
  await finish(tx, merged.map((entry) => store.put(entry)));

  return put.length + remove.length + merged.length > 0;
}

// ===== Lokale Sammlung (ohne Konto) hochladen =====

// Kopien in der lokalen Sammlung ohne Konto. { entries, copies }
export async function getLocalOnlySummary() {
  const db = await getDB();
  const entries = await db.getAllFromIndex('collection', 'user_id', LOCAL_USER_ID);
  return { entries: entries.length, copies: entries.reduce((sum, e) => sum + e.quantity, 0) };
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
// (pro Druck gewinnt die höhere Anzahl) und lädt sie hoch.
// Liefert { uploaded: true } oder { uploaded: false, message }. Auch wenn das Hochladen
// scheitert (z. B. offline), ist die Übernahme auf dem Gerät erledigt und vorgemerkt.
export async function uploadLocalCollection() {
  const user = requireUser();
  const db = await getDB();
  const tx = db.transaction('collection', 'readwrite');
  const store = tx.store;

  const [localEntries, userEntries] = await Promise.all([
    store.index('user_id').getAll(LOCAL_USER_ID),
    store.index('user_id').getAll(user.id),
  ]);
  const plan = planLocalUpload(localEntries, userEntries, user.id,
    new Date().toISOString(), () => crypto.randomUUID());

  await finish(tx, [
    ...plan.put.map((entry) => store.put(entry)),
    ...plan.removeIds.map((id) => store.delete(id)),
  ]);

  window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source: 'upload' } }));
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
  return { displayName: profile.display_name, entries: rows.map(fromServerRow) };
}
