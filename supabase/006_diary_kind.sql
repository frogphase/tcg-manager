-- 006_diary_kind.sql – Typ eines Tagebuch-Eintrags (Spielen, Event, Kauf, Tausch, Sonstiges).
-- Wird EINMAL im Supabase-Dashboard unter "SQL Editor" ausgeführt, NACH 005_diary.sql.
-- Wie die anderen SQL-Dateien gehört diese Datei nicht zur App selbst (steht nicht in sw.js).
--
-- Die App speichert einen kurzen Code: play, event, purchase, trade oder other; null = kein Typ.
-- Die Datenbank prüft bewusst nur die Länge, nicht die erlaubten Werte: So braucht ein neuer
-- Typ später nur eine Änderung in der App (js/logic/diary.js), kein neues SQL.
-- Die Zugriffsregeln (RLS) der Tabelle gelten automatisch auch für die neue Spalte.

alter table public.diary_entries
  add column kind text check (char_length(kind) between 1 and 20);
