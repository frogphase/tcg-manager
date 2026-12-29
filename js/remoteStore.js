// remoteStore.js – alle Anfragen an die Online-Datenbank (Supabase).
// Nur storage.js darf diese Datei benutzen. Der Rest der App kennt sie nicht.
//
// Jede Funktion wirft bei Problemen einen Fehler mit verständlicher deutscher Meldung.

import { getSupabase } from './supabaseClient.js';
import { ensureSession } from './auth.js';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';

const COLLECTION_COLUMNS = 'id,user_id,printing_id,quantity,source_id,condition,note,created_at,updated_at';

// So viele Zeilen schicken wir höchstens auf einmal (eine Anfrage darf nicht beliebig groß werden)
const UPSERT_CHUNK = 500;
// Beim Löschen stehen die IDs in der Adresse, die darf nicht zu lang werden
const DELETE_CHUNK = 100;
// So lange warten wir höchstens auf den Health-Check
const SERVER_TIMEOUT_MS = 8000;

// Übersetzt Fehler der Online-Datenbank in verständliches Deutsch.
// Die Codes stammen von Postgres bzw. PostgREST (der Schnittstelle vor der Datenbank).
function toServerError(error) {
  if (!navigator.onLine || /Failed to fetch|NetworkError|Load failed/i.test(error?.message ?? '')) {
    return new Error('Keine Verbindung zum Server. Dafür brauchst du Internet.');
  }
  const messages = {
    PGRST116: 'Der Eintrag wurde nicht gefunden.',           // 0 Zeilen statt genau 1
    PGRST301: 'Deine Anmeldung ist abgelaufen. Bitte melde dich ab und neu an.',
    42501: 'Dafür fehlt dir die Berechtigung.',               // von GRANT/RLS abgelehnt
    23514: 'Ein Wert ist ungültig (zu lang, zu groß oder leer).', // CHECK-Regel verletzt
    23503: 'Eine Karte verweist auf eine Quelle, die es nicht gibt.', // Verweis (Fremdschlüssel) verletzt
  };
  const result = new Error(messages[error?.code] ?? `Fehler vom Server: ${error?.message ?? 'unbekannt'}`);
  result.code = error?.code;   // Code mitgeben, damit storage.js bestimmte Fälle erkennen kann
  return result;
}

// Fehlt die Tabelle oder eine Spalte auf dem Server? (z. B. SQL-Datei noch nicht im SQL Editor
// ausgeführt). PGRST205 = PostgREST kennt die Tabelle nicht, 42P01 = Postgres kennt sie nicht,
// PGRST204 = PostgREST kennt eine Spalte nicht, 42703 = Postgres kennt sie nicht.
const MISSING_SCHEMA_CODES = ['PGRST205', '42P01', 'PGRST204', '42703'];
export const isMissingTableError = (error) => MISSING_SCHEMA_CODES.includes(error?.code);

// Teilt eine Liste in Stücke der Größe size: [1,2,3,4,5], 2 → [[1,2],[3,4],[5]]
function chunk(list, size) {
  const chunks = [];
  for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size));
  return chunks;
}

// Holt ALLE Zeilen einer Abfrage, Seite für Seite.
// Der Server liefert pro Anfrage nur eine begrenzte Zahl Zeilen (bei Supabase meist 1000).
// buildQuery(from, to) muss die Abfrage für die Zeilen from bis to bauen.
async function fetchAllPages(buildQuery) {
  const rows = [];
  for (;;) {
    const { data, error } = await buildQuery(rows.length, rows.length + 999);
    if (error) throw toServerError(error);
    if (data.length === 0) return rows;
    rows.push(...data);
  }
}

// ===== Server erreichbar? =====

// Prüft, ob die Supabase-Bibliothek geladen ist und der Server antwortet.
export async function checkServer() {
  // Verbindung anlegen: wirft einen Fehler, falls die Bibliothek fehlt
  getSupabase();

  // "health" ist eine Adresse, über die Supabase nur meldet: "Ich laufe."
  // Sie verrät nichts über Nutzer oder Daten.
  let response;
  try {
    response = await fetch(`${SUPABASE_URL}/auth/v1/health`, {
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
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

// ===== Kartenpreise =====

// Holt die Sorcery-Preise von Cardmarket über unsere Edge Function "cardmarket-prices"
// (supabase/functions/cardmarket-prices). Cardmarket erlaubt Browsern keinen direkten Abruf,
// darum der Umweg über den Supabase-Server. Braucht keine Anmeldung.
// Liefert { createdAt, products, prices } (Format siehe js/logic/prices.js).
// Im Dashboard heißt die Funktion "smooth-worker" (vom Editor vorgeschlagen; die Adresse ändert sich
// beim Umbenennen nicht). Der Code liegt trotzdem in supabase/functions/cardmarket-prices/.
const PRICES_URL = `${SUPABASE_URL}/functions/v1/smooth-worker`;
const PRICES_TIMEOUT_MS = 30000;

export async function fetchCardmarketPrices() {
  let response;
  try {
    response = await fetch(PRICES_URL, { signal: AbortSignal.timeout(PRICES_TIMEOUT_MS) });
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw new Error('Der Preis-Server antwortet nicht (Zeitüberschreitung).', { cause: error });
    }
    throw new Error('Der Preis-Server ist nicht erreichbar. Besteht eine Internetverbindung?', { cause: error });
  }
  if (response.status === 404) {
    // Die Edge Function ist (noch) nicht im Supabase-Dashboard angelegt
    throw new Error('Die Preis-Funktion ist auf dem Server nicht eingerichtet.');
  }
  if (response.status === 401) {
    // "Enforce JWT verification" ist in der Edge Function noch eingeschaltet
    throw new Error('Der Preis-Server verlangt eine Anmeldung. Ist „Verify JWT“ in der Funktion ausgeschaltet?');
  }
  if (!response.ok) {
    throw new Error(`Der Preis-Server meldet einen Fehler (HTTP ${response.status}).`);
  }
  try {
    return await response.json();
  } catch (error) {
    throw new Error('Die Antwort des Preis-Servers ist kein gültiges JSON.', { cause: error });
  }
}

// ===== Profile =====

// Alle Profile: [{ id, display_name }]
export async function fetchProfiles() {
  await ensureSession();
  return fetchAllPages((from, to) => getSupabase()
    .from('profiles').select('id,display_name').order('display_name').range(from, to));
}

// Ein Profil: { id, display_name }
export async function fetchProfile(userId) {
  await ensureSession();
  const { data, error } = await getSupabase()
    .from('profiles').select('id,display_name').eq('id', userId)
    .single();   // genau eine Zeile erwartet
  if (error) throw toServerError(error);
  return data;
}

// Ändert den eigenen Anzeigenamen. Liefert den gespeicherten Namen.
export async function updateProfileName(userId, displayName) {
  await ensureSession();
  const { data, error } = await getSupabase()
    .from('profiles').update({ display_name: displayName }).eq('id', userId)
    .select('display_name')   // geänderte Zeile zurückgeben lassen = Bestätigung
    .single();
  if (error) throw toServerError(error);
  return data.display_name;
}

// ===== Sammlung =====

// Alle Sammlungseinträge eines Nutzers.
export async function fetchCollection(userId) {
  await ensureSession();
  return fetchAllPages((from, to) => getSupabase()
    .from('collection').select(COLLECTION_COLUMNS).eq('user_id', userId)
    .order('id').range(from, to));   // feste Reihenfolge, damit die Seiten lückenlos sind
}

// Nur Nutzer und Anzahl aller Einträge aller Nutzer (für die Übersicht der Freunde).
export async function fetchCollectionCounts() {
  await ensureSession();
  return fetchAllPages((from, to) => getSupabase()
    .from('collection').select('user_id,quantity').order('id').range(from, to));
}

// Speichert Zeilen in einer Tabelle: neue werden angelegt, vorhandene (gleiche id) überschrieben.
// "Upsert" = Kunstwort aus update + insert.
async function upsertRows(table, rows, chunkSize) {
  if (rows.length === 0) return;
  await ensureSession();
  for (const part of chunk(rows, chunkSize)) {
    const { error } = await getSupabase().from(table).upsert(part, { onConflict: 'id' });
    if (error) throw toServerError(error);
  }
}

// Löscht Zeilen einer Tabelle anhand ihrer IDs. Nicht vorhandene IDs sind kein Fehler.
async function deleteRows(table, ids) {
  if (ids.length === 0) return;
  await ensureSession();
  for (const part of chunk(ids, DELETE_CHUNK)) {
    const { error } = await getSupabase().from(table).delete().in('id', part);
    if (error) throw toServerError(error);
  }
}

export const upsertCollectionRows = (rows) => upsertRows('collection', rows, UPSERT_CHUNK);
export const deleteCollectionRows = (ids) => deleteRows('collection', ids);

// ===== Decks =====

const DECK_COLUMNS = 'id,user_id,name,cards,note,created_at,updated_at';
// Ein Deck kann bis zu 64 KB groß sein, deshalb weniger pro Anfrage als bei der Sammlung
const DECK_UPSERT_CHUNK = 20;

// Alle Decks eines Nutzers.
export async function fetchDecks(userId) {
  await ensureSession();
  return fetchAllPages((from, to) => getSupabase()
    .from('decks').select(DECK_COLUMNS).eq('user_id', userId)
    .order('id').range(from, to));
}

export const upsertDeckRows = (rows) => upsertRows('decks', rows, DECK_UPSERT_CHUNK);
export const deleteDeckRows = (ids) => deleteRows('decks', ids);

// ===== Quellen (Herkunft der Karten) =====

const SOURCE_COLUMNS = 'id,user_id,kind,set_code,name,acquired_on,note,created_at,updated_at';

// Alle Quellen eines Nutzers.
export async function fetchSources(userId) {
  await ensureSession();
  return fetchAllPages((from, to) => getSupabase()
    .from('sources').select(SOURCE_COLUMNS).eq('user_id', userId)
    .order('id').range(from, to));
}

export const upsertSourceRows = (rows) => upsertRows('sources', rows, UPSERT_CHUNK);
export const deleteSourceRows = (ids) => deleteRows('sources', ids);

// ===== Schlagworte (eigene Tags pro Karte) =====

const CARD_TAG_COLUMNS = 'id,user_id,card_id,tags,created_at,updated_at';

// Alle Schlagwort-Datensätze eines Nutzers.
export async function fetchCardTags(userId) {
  await ensureSession();
  return fetchAllPages((from, to) => getSupabase()
    .from('card_tags').select(CARD_TAG_COLUMNS).eq('user_id', userId)
    .order('id').range(from, to));
}

export const upsertCardTagRows = (rows) => upsertRows('card_tags', rows, UPSERT_CHUNK);
export const deleteCardTagRows = (ids) => deleteRows('card_tags', ids);

// ===== Tagebuch =====

const DIARY_COLUMNS = 'id,user_id,entry_date,title,kind,price,place,deck_id,deck_snapshot,matches,source_id,placement,note,created_at,updated_at';
// Ein Eintrag kann einen ganzen Deck-Stand enthalten (bis 64 KB), deshalb wenige pro Anfrage
const DIARY_UPSERT_CHUNK = 20;

// Alle Tagebuch-Einträge eines Nutzers.
export async function fetchDiary(userId) {
  await ensureSession();
  return fetchAllPages((from, to) => getSupabase()
    .from('diary_entries').select(DIARY_COLUMNS).eq('user_id', userId)
    .order('id').range(from, to));
}

export const upsertDiaryRows = (rows) => upsertRows('diary_entries', rows, DIARY_UPSERT_CHUNK);
export const deleteDiaryRows = (ids) => deleteRows('diary_entries', ids);

// ===== Tische (Deckbau) =====

const TABLE_COLUMNS = 'id,user_id,name,deck_id,cards,labels,created_at,updated_at';
const TABLE_UPSERT_CHUNK = 20;   // wie Decks: bis zu 64 KB pro Zeile

// Alle Tische eines Nutzers (die Datenbank liefert nur die eigenen).
export async function fetchTables(userId) {
  await ensureSession();
  return fetchAllPages((from, to) => getSupabase()
    .from('deck_tables').select(TABLE_COLUMNS).eq('user_id', userId)
    .order('id').range(from, to));
}

export const upsertTableRows = (rows) => upsertRows('deck_tables', rows, TABLE_UPSERT_CHUNK);
export const deleteTableRows = (ids) => deleteRows('deck_tables', ids);
