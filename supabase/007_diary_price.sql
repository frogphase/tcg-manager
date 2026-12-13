-- 007_diary_price.sql – Preis eines Tagebuch-Eintrags (nur beim Typ "Kauf" benutzt).
-- Wird EINMAL im Supabase-Dashboard unter "SQL Editor" ausgeführt, NACH 006_diary_kind.sql.
-- Wie die anderen SQL-Dateien gehört diese Datei nicht zur App selbst (steht nicht in sw.js).
--
-- numeric(10, 2) = Zahl mit höchstens 10 Stellen, davon 2 nach dem Komma (z. B. 119.90).
-- Betrag in Euro; null = kein Preis. Die Grenze steht auch in der App (MAX_PRICE in js/logic/diary.js).

alter table public.diary_entries
  add column price numeric(10, 2) check (price >= 0);
