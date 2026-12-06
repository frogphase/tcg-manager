// auth.js – Anmelden, Abmelden, Passwort ändern.
//
// Der Rest der App bekommt von hier nur ein kleines Nutzer-Objekt { id, email } oder null
// und weiß nicht, dass dahinter Supabase steckt.
//
// Konten legt der Admin im Supabase-Dashboard an. Es gibt keine Registrierung in der App
// und keine Mails (siehe supabaseClient.js).

import { getSupabase } from './supabaseClient.js';

export const MIN_PASSWORD_LENGTH = 8;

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
}

// Liefert den angemeldeten Nutzer oder null. Liest nur den Browser-Speicher, klappt also auch offline.
export async function getCurrentUser() {
  const { data, error } = await getSupabase().auth.getSession();
  if (error) throw toGermanError(error);
  return toUser(data.session);
}

// Ruft callback(nutzer oder null) auf: einmal sofort mit dem aktuellen Stand,
// danach bei jeder An- oder Abmeldung. Liefert eine Funktion zum Abbestellen.
export function onAuthChange(callback) {
  const { data } = getSupabase().auth.onAuthStateChange((event, session) => {
    // setTimeout: Laut Supabase-Doku darf man innerhalb dieses Callbacks keine weiteren
    // Supabase-Funktionen aufrufen, sonst kann alles hängen bleiben. Deshalb erst danach.
    setTimeout(() => callback(toUser(session)), 0);
  });
  return () => data.subscription.unsubscribe();
}

// Ändert das Passwort. Fragt zur Sicherheit das aktuelle Passwort ab: So kann niemand,
// der kurz an dein entsperrtes Handy kommt, dein Passwort ändern.
export async function changePassword(currentPassword, newPassword) {
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Das neue Passwort braucht mindestens ${MIN_PASSWORD_LENGTH} Zeichen.`);
  }
  const user = await getCurrentUser();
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
