// supabaseClient.js – richtet die Verbindung zu Supabase ein.
//
// Die Bibliothek supabase-js ist kein ES-Modul. index.html lädt sie als klassisches Skript,
// und sie legt dabei die globale Variable "supabase" an. Nur diese Datei greift auf die
// globale Variable zu. Der Rest der App holt sich die Verbindung per import über getSupabase().
//
// Benutzen dürfen das nur storage.js (Daten) und auth.js (Anmeldung).

import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';

// Die Verbindung wird erst beim ersten Bedarf angelegt und dann wiederverwendet.
let client = null;

// Liefert die Supabase-Verbindung.
// Wirft einen verständlichen Fehler, falls die Bibliothek nicht geladen werden konnte.
// Bewusst erst hier und nicht schon beim Laden der Datei: So läuft der lokale Teil der App
// (Suche, Sammlung, Backup) auch dann weiter, wenn mit der Bibliothek etwas schiefgeht.
export function getSupabase() {
  if (!client) {
    const library = globalThis.supabase;
    if (!library || typeof library.createClient !== 'function') {
      throw new Error('Die Supabase-Bibliothek konnte nicht geladen werden.');
    }
    client = library.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        // Login im Browser speichern (localStorage), damit man nach dem Neustart angemeldet bleibt
        persistSession: true,
        // Das Login-Token läuft nach einer Stunde ab, die Bibliothek erneuert es selbst
        autoRefreshToken: true,
        // Keine Anmeldung über Links in der Adresse. Wir verschicken keine Mails mit Login-Links
        // (Konten legt der Admin im Supabase-Dashboard an). Abgeschaltet verhindert das auch,
        // dass jemand einen präparierten Link schickt, der einen in SEIN Konto einloggt.
        detectSessionInUrl: false,
      },
    });
  }
  return client;
}
