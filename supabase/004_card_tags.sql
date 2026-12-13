-- 004_card_tags.sql – eigene Schlagworte (Tags) pro Karte, z. B. "removal".
-- Wird EINMAL im Supabase-Dashboard unter "SQL Editor" ausgeführt, NACH 003_sources.sql.
-- Wie die anderen SQL-Dateien gehört diese Datei nicht zur App selbst (steht nicht in sw.js).
--
-- Ein Datensatz pro Nutzer und Karte (card_id aus der Sorcery-API, also KEIN Druck).
-- Die Schlagworte stehen als Liste direkt im Datensatz (Spalte "tags", Format JSON):
--   ["early", "removal"]
-- Die App speichert sie in Kleinbuchstaben, ohne Kommas und ohne Doppelte.
-- Doppelte Datensätze für dieselbe Karte (offline auf zwei Geräten angelegt) führt die App
-- beim Abgleich zusammen, wie bei der Sammlung.
--
-- Zugriffsregeln wie bei Decks und Quellen: Angemeldete lesen alle Schlagworte (Freunde),
-- ändern nur ihre eigenen.
-- Die Grenzen stehen auch in der App (js/logic/tags.js). Wer sie ändert, ändert beide Stellen:
-- höchstens 20 Schlagworte pro Karte, jedes 1 bis 30 Zeichen.

create table public.card_tags (
  id          uuid primary key,
  user_id     uuid not null default auth.uid()
              references auth.users (id) on delete cascade,
  card_id     text not null check (char_length(card_id) between 1 and 100),
  -- Liste von 1 bis 20 Texten, jeder 1 bis 30 Zeichen lang und ohne Komma.
  -- jsonb_path_exists sucht in der Liste nach einem Eintrag, der die Regel verletzt.
  tags        jsonb not null
              check (jsonb_typeof(tags) = 'array'
                     and jsonb_array_length(tags) between 1 and 20
                     and not jsonb_path_exists(tags, '$[*] ? (@.type() != "string")')
                     and not jsonb_path_exists(tags, '$[*] ? (!(@ like_regex "^[^,]{1,30}$"))')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index card_tags_user_id_idx on public.card_tags (user_id);

-- ===== Zugriffsrechte (Erklärung siehe schema.sql) =====

revoke all on public.card_tags from anon, authenticated;
grant select, insert, update, delete on public.card_tags to authenticated;

alter table public.card_tags enable row level security;

create policy "Angemeldete lesen alle Schlagworte"
  on public.card_tags for select to authenticated
  using (true);

create policy "Eigene Schlagworte anlegen"
  on public.card_tags for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Eigene Schlagworte ändern"
  on public.card_tags for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Eigene Schlagworte löschen"
  on public.card_tags for delete to authenticated
  using ((select auth.uid()) = user_id);
