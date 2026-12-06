// config.js – Verbindungsdaten zum Supabase-Projekt.
//
// Beide Werte sind ÖFFENTLICH und dürfen hier stehen: Der Publishable key erlaubt nur,
// was die Zugriffsregeln (Row Level Security) in der Datenbank zulassen.
// Siehe supabase/schema.sql.
//
// NIEMALS hier eintragen: den Secret key (bzw. "service_role") oder das Datenbank-Passwort.
// Damit könnte jeder die Zugriffsregeln umgehen, und das Repository ist öffentlich.

export const SUPABASE_URL = 'https://vjbkopeprieuivlikuaw.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_jIo7eas9MiXLFKfE0Ne7Ug_p1cy71V4';
