// auth.js – Anmelden, Abmelden, Passwort ändern.
//
// Der Rest der App bekommt von hier nur ein kleines Nutzer-Objekt { id, email } oder null
// und weiß nicht, dass dahinter Supabase steckt.
//
// Konten legt der Admin im Supabase-Dashboard an. Es gibt keine Registrierung in der App
// und keine Mails (siehe supabaseClient.js).

import { getSupabase } from './supabaseClient.js';

export const MIN_PASSWORD_LENGTH = 8;

// Wer auf diesem Gerät angemeldet ist, merken wir uns zusätzlich selbst im Browser-Speicher.
// Grund: Das Login-Token läuft nach einer Stunde ab. Offline kann die Bibliothek es nicht
// erneuern und meldet dann "keine Sitzung", obwohl niemand abgemeldet wurde. Die App soll
// in dem Fall trotzdem die eigene Sammlung zeigen und Änderungen für später vormerken.
// Vergessen wird der Nutzer nur, wenn die Bibliothek ausdrücklich "SIGNED_OUT" meldet.
// Das tut sie immer, wenn sie eine Anmeldung wirklich löscht.
const ACTIVE_USER_KEY = 'sorcery-active-user';

const listeners = new Set();
let subscribed = false;    // bei der Bibliothek schon angemeldet?
let initialized = false;   // erste Meldung der Bibliothek schon verarbeitet?

// Übersetzt Fehler von Supabase (englisch, mit technischen Codes) in verständliches Deutsch.
function toGermanError(error) {
  // Kein Internet oder Server nicht erreichbar
  if (!navigator.onLine || error?.name === 'AuthRetryableFetchError') {
    return new Error('Keine Verbindung zum Server. Dafür brauchst du Internet.');
  }
  const messages = {
    invalid_credentials: 'E-Mail oder Passwort ist falsch.',
    same_password: 'Das neue Passwort ist dasselbe wie das alte.',
    weak_password: 'Das neue Passwort ist zu schwach.',
    over_request_rate_limit: 'Zu viele Versuche. Warte ein paar Minuten.',
    user_banned: 'Dieses Konto ist gesperrt.',
    session_not_found: 'Deine Anmeldung ist abgelaufen. Bitte melde dich neu an.',
  };
  return new Error(messages[error?.code] ?? `Fehler vom Server: ${error?.message ?? 'unbekannt'}`);
}

// Wandelt die Sitzung von Supabase in unser eigenes, kleines Format um.
// Sitzung (englisch "session") = die gespeicherte Anmeldung mit ihren Tokens.
function toUser(session) {
  return session ? { id: session.user.id, email: session.user.email } : null;
}

// ===== Gemerkter Nutzer =====

function readActiveUser() {
  try {
    const user = JSON.parse(localStorage.getItem(ACTIVE_USER_KEY));
    // Nur ein vollständiges Objekt gilt; alles andere wie "nicht angemeldet" behandeln
    return typeof user?.id === 'string' && typeof user?.email === 'string'
      ? { id: user.id, email: user.email }
      : null;
  } catch {
    return null;
  }
}

function writeActiveUser(user) {
  if (user) {
    localStorage.setItem(ACTIVE_USER_KEY, JSON.stringify(user));
  } else {
    localStorage.removeItem(ACTIVE_USER_KEY);
  }
}

// Liefert den Nutzer, der auf diesem Gerät angemeldet ist, oder null.
// Braucht kein Internet und wartet auf nichts.
export function getActiveUser() {
  return readActiveUser();
}

// Verarbeitet eine Meldung der Bibliothek und benachrichtigt alle Zuhörer.
function handleAuthEvent(event, session) {
  const before = readActiveUser();
  let after;
  if (session) {
    after = toUser(session);
  } else if (event === 'SIGNED_OUT') {
    after = null;
  } else {
    // Keine Sitzung, aber auch keine Abmeldung: Token abgelaufen und offline nicht erneuerbar.
    after = before;
  }
  writeActiveUser(after);
  initialized = true;

  const changed = before?.id !== after?.id;
  listeners.forEach((listener) => listener(after, { changed }));
}

// Ruft callback(nutzer oder null, { changed }) auf: einmal mit dem aktuellen Stand und
// danach bei jeder Meldung der Bibliothek (Anmelden, Abmelden, Token erneuert …).
// changed = true, wenn ein anderer Nutzer als vorher angemeldet ist (oder keiner mehr).
// Liefert eine Funktion zum Abbestellen.
export function onAuthChange(callback) {
  if (!subscribed) {
    getSupabase().auth.onAuthStateChange((event, session) => {
      // setTimeout: Laut Supabase-Doku darf man innerhalb dieses Callbacks keine weiteren
      // Supabase-Funktionen aufrufen, sonst kann alles hängen bleiben. Deshalb erst danach.
      setTimeout(() => handleAuthEvent(event, session), 0);
    });
    subscribed = true;
  } else if (initialized) {
    // Die erste Meldung ist schon durch: dem neuen Zuhörer den aktuellen Stand nachreichen
    setTimeout(() => callback(readActiveUser(), { changed: false }), 0);
  }
  listeners.add(callback);
  return () => listeners.delete(callback);
}

// Gibt es eine gültige Anmeldung für Anfragen an den Server? Erneuert das Token bei Bedarf.
// Wirft einen verständlichen Fehler, wenn nicht.
export async function ensureSession() {
  const { data, error } = await getSupabase().auth.getSession();
  if (error) throw toGermanError(error);
  if (!data.session) {
    throw new Error('Deine Anmeldung ist abgelaufen. Bitte melde dich ab und neu an.');
  }
}

// ===== Aktionen =====

// Meldet mit E-Mail und Passwort an. Liefert den Nutzer.
export async function signIn(email, password) {
  const { data, error } = await getSupabase().auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw toGermanError(error);
  return toUser(data.session);
}

// Meldet ab. scope 'local' = nur auf diesem Gerät; andere Geräte bleiben angemeldet.
// Die Bibliothek löscht die Anmeldung ZUERST im Browser und sagt danach dem Server Bescheid.
// Offline klappt das Abmelden also trotzdem; nur der Server erfährt nichts davon.
// Deshalb ist ein Verbindungsfehler hier kein Fehler.
export async function signOut() {
  const { error } = await getSupabase().auth.signOut({ scope: 'local' });
  if (error && error.name !== 'AuthRetryableFetchError') throw toGermanError(error);
  // Falls die Bibliothek gar keine Sitzung mehr hatte, meldet sie kein "SIGNED_OUT".
  // Dann den gemerkten Nutzer selbst vergessen.
  if (readActiveUser()) {
    handleAuthEvent('SIGNED_OUT', null);
  }
}

// Ändert das Passwort. Fragt zur Sicherheit das aktuelle Passwort ab: So kann niemand,
// der kurz an dein entsperrtes Handy kommt, dein Passwort ändern.
export async function changePassword(currentPassword, newPassword) {
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Das neue Passwort braucht mindestens ${MIN_PASSWORD_LENGTH} Zeichen.`);
  }
  const user = readActiveUser();
  if (!user) {
    throw new Error('Du bist nicht angemeldet.');
  }

  // Aktuelles Passwort prüfen, indem wir uns damit neu anmelden
  const check = await getSupabase().auth.signInWithPassword({
    email: user.email,
    password: currentPassword,
  });
  if (check.error) {
    if (check.error.code === 'invalid_credentials') {
      throw new Error('Das aktuelle Passwort ist falsch.');
    }
    throw toGermanError(check.error);
  }

  const { error } = await getSupabase().auth.updateUser({ password: newPassword });
  if (error) throw toGermanError(error);
}
