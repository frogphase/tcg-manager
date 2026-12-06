// storage.js – der EINZIGE Ort, der weiß, wo und wie Daten gespeichert werden.
// Der Rest der App ruft nur die exportierten Funktionen auf.
// In Phase 2 wird diese Datei auf Supabase umgestellt, der Rest bleibt gleich.
//
// Speicherort in Phase 1: IndexedDB (Datenbank im Browser), über die Hilfsbibliothek idb.
// Phase 2: zusätzlich Supabase (Online-Datenbank), über supabaseClient.js.

import { openDB } from './vendor/idb.js';
import { getSupabase } from './supabaseClient.js';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { getCurrentUser } from './auth.js';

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
  await Promise.all([...operations, tx.done]);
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

// Vorerst gibt es nur einen lokalen Nutzer.
// In Phase 2 wird daraus die echte Nutzer-ID nach dem Login.
export const LOCAL_USER_ID = 'local';

// Alle Sammlungseinträge des Nutzers.
export async function getCollection() {
  const db = await getDB();
  return db.getAllFromIndex('collection', 'user_id', LOCAL_USER_ID);
}

// Ändert die Anzahl eines Drucks in der Sammlung um delta (z. B. +1 oder -1).
// - Gibt es noch keinen Eintrag und delta > 0: neuer Eintrag mit eigener UUID.
// - Fällt die Anzahl auf 0: Eintrag wird gelöscht.
// Liefert die neue Anzahl.
//
// Nachsehen und Ändern laufen in EINER Transaktion. IndexedDB arbeitet solche
// Transaktionen nacheinander ab. So entstehen bei schnellem Doppeltipp auf "+"
// keine zwei Einträge (Race Condition).
//
// Vorerst gibt es einen Eintrag pro Druck. Wenn später Zustand/Notiz bearbeitbar
// werden, kann es mehrere Einträge pro Druck geben – dann muss das hier angepasst werden.
export async function changeQuantity(printingId, delta) {
  const db = await getDB();
  const tx = db.transaction('collection', 'readwrite');
  const store = tx.store;

  try {
    const entries = await store.index('printing_id').getAll(printingId);
    const entry = entries.find((e) => e.user_id === LOCAL_USER_ID);
    const now = new Date().toISOString();
    let newQuantity = 0;

    if (entry) {
      newQuantity = Math.max(0, entry.quantity + delta);
      if (newQuantity === 0) {
        await store.delete(entry.id);
      } else {
        await store.put({ ...entry, quantity: newQuantity, updated_at: now });
      }
    } else if (delta > 0) {
      newQuantity = delta;
      await store.add({
        id: crypto.randomUUID(),
        user_id: LOCAL_USER_ID,
        printing_id: printingId,
        quantity: newQuantity,
        condition: null,
        note: '',
        created_at: now,
        updated_at: now,
      });
    }

    await tx.done;
    return newQuantity;
  } catch (error) {
    // Die Transaktion bricht bei einem Fehler von selbst ab.
    // tx.done "abholen", damit kein unbehandelter Fehler in der Konsole landet.
    tx.done.catch(() => {});
    throw error;
  }
}

// Ersetzt die komplette Sammlung des Nutzers durch die übergebenen Einträge (z. B. beim Backup-Import).
// Die Einträge müssen fertig sein (id, printing_id, quantity usw.); user_id wird hier gesetzt.
// Läuft in einer Transaktion: Entweder klappt alles, oder die alte Sammlung bleibt erhalten.
export async function replaceCollection(entries) {
  const db = await getDB();
  const tx = db.transaction('collection', 'readwrite');
  const store = tx.store;

  const operations = [];
  try {
    // Nur die Einträge dieses Nutzers löschen (in Phase 2 kann es mehrere geben)
    const oldKeys = await store.index('user_id').getAllKeys(LOCAL_USER_ID);
    oldKeys.forEach((key) => operations.push(store.delete(key)));
    // add() statt put(): Eine doppelte ID wäre ein Fehler und bricht alles ab
    entries.forEach((entry) => operations.push(store.add({ ...entry, user_id: LOCAL_USER_ID })));
  } catch (error) {
    // Sofort geworfene Fehler brechen die Transaktion nicht von selbst ab (siehe saveCardData)
    try { tx.abort(); } catch { /* war schon beendet */ }
    Promise.allSettled([...operations, tx.done]);
    throw error;
  }

  await Promise.all([...operations, tx.done]);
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

// ===== Online-Server (Supabase) =====

// So lange warten wir höchstens auf eine Antwort des Servers.
const SERVER_TIMEOUT_MS = 8000;

// Prüft, ob die Supabase-Bibliothek geladen ist und der Server antwortet.
// Klappt alles, kehrt die Funktion einfach zurück. Sonst wirft sie einen Fehler
// mit verständlicher deutscher Meldung.
export async function checkServerConnection() {
  // Verbindung anlegen: wirft einen Fehler, falls die Bibliothek fehlt
  getSupabase();

  // "health" ist eine Adresse, über die Supabase nur meldet: "Ich laufe."
  // Sie verrät nichts über Nutzer oder Daten.
  let response;
  try {
    response = await fetch(`${SUPABASE_URL}/auth/v1/health`, {
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
      // Nach SERVER_TIMEOUT_MS abbrechen, statt ewig zu warten
      signal: AbortSignal.timeout(SERVER_TIMEOUT_MS),
    });
  } catch (error) {
    // fetch wirft nur, wenn gar keine Antwort kam (offline, Zeitüberschreitung, Server weg)
    if (error.name === 'TimeoutError') {
      throw new Error('Der Server antwortet nicht (Zeitüberschreitung).');
    }
    throw new Error('Keine Verbindung zum Server. Bist du offline?');
  }

  if (!response.ok) {
    throw new Error(`Der Server meldet einen Fehler (${response.status}).`);
  }
}

// Übersetzt Fehler der Online-Datenbank in verständliches Deutsch.
// Die Codes stammen von Postgres bzw. PostgREST (der Schnittstelle vor der Datenbank).
function toServerError(error) {
  if (!navigator.onLine || /Failed to fetch|NetworkError/i.test(error?.message ?? '')) {
    return new Error('Keine Verbindung zum Server. Dafür brauchst du Internet.');
  }
  const messages = {
    PGRST116: 'Der Eintrag wurde nicht gefunden.',          // 0 Zeilen statt genau 1
    PGRST301: 'Deine Anmeldung ist abgelaufen. Bitte melde dich neu an.',
    42501: 'Dafür fehlt dir die Berechtigung.',              // von GRANT/RLS abgelehnt
    23514: 'Der Wert ist ungültig (zu lang oder leer).',     // CHECK-Regel der Tabelle verletzt
  };
  return new Error(messages[error?.code] ?? `Fehler vom Server: ${error?.message ?? 'unbekannt'}`);
}

// Liefert den angemeldeten Nutzer oder wirft einen Fehler, wenn niemand angemeldet ist.
async function requireUser() {
  const user = await getCurrentUser();
  if (!user) {
    throw new Error('Du bist nicht angemeldet.');
  }
  return user;
}

// ===== Profil =====

export const MAX_DISPLAY_NAME_LENGTH = 40;

// Liefert das eigene Profil: { displayName }.
export async function getMyProfile() {
  const user = await requireUser();
  const { data, error } = await getSupabase()
    .from('profiles')
    .select('display_name')
    .eq('id', user.id)
    .single();   // genau eine Zeile erwartet
  if (error) throw toServerError(error);
  return { displayName: data.display_name };
}

// Ändert den eigenen Anzeigenamen. Liefert den gespeicherten Namen.
export async function updateDisplayName(name) {
  const trimmed = name.trim();
  // [...text].length zählt Zeichen wie die Datenbank (ein Emoji = 1 Zeichen)
  const length = [...trimmed].length;
  if (length < 1 || length > MAX_DISPLAY_NAME_LENGTH) {
    throw new Error(`Der Name muss 1 bis ${MAX_DISPLAY_NAME_LENGTH} Zeichen lang sein.`);
  }

  const user = await requireUser();
  const { data, error } = await getSupabase()
    .from('profiles')
    .update({ display_name: trimmed })
    .eq('id', user.id)
    .select('display_name')   // geänderte Zeile zurückgeben lassen = Bestätigung
    .single();
  if (error) throw toServerError(error);
  return data.display_name;
}
