-- 008_deck_tables.sql – Tische: Arbeitsflächen für den Deckbau.
-- Wird EINMAL im Supabase-Dashboard unter "SQL Editor" ausgeführt, NACH 007_diary_price.sql.
-- Wie die anderen SQL-Dateien gehört diese Datei nicht zur App selbst (steht nicht in sw.js).
--
--   deck_id  mit welchem Deck der Tisch begonnen wurde (null = leer begonnen). Bewusst OHNE
--            Verweis-Regel: Das Deck darf gelöscht werden, der Tisch bleibt.
--   cards    was wo liegt (JSON): [{ "card_id", "section", "quantity", "x", "y" }]
--   labels   Beschriftungen der automatischen Sortierung (JSON), siehe js/logic/table.js
--
-- Zugriffsregeln: Anders als Decks sind Tische privat. Jeder sieht und ändert nur seine eigenen.
-- Die Grenzen stehen auch in der App (js/logic/table.js). Wer sie ändert, ändert beide Stellen.

create table public.deck_tables (
  id          uuid primary key,
  user_id     uuid not null default auth.uid()
              references auth.users (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 60),
  deck_id     uuid,
  cards       jsonb not null default '[]'::jsonb
              check (jsonb_typeof(cards) = 'array'
                     and jsonb_array_length(cards) <= 300
                     and pg_column_size(cards) <= 65536),
  labels      jsonb not null default '[]'::jsonb
              check (jsonb_typeof(labels) = 'array'
                     and jsonb_array_length(labels) <= 40
                     and pg_column_size(labels) <= 16384),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index deck_tables_user_id_idx on public.deck_tables (user_id);

-- ===== Zugriffsrechte (Erklärung siehe schema.sql) =====

revoke all on public.deck_tables from anon, authenticated;
grant select, insert, update, delete on public.deck_tables to authenticated;

alter table public.deck_tables enable row level security;

create policy "Eigene Tische lesen"
  on public.deck_tables for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Eigene Tische anlegen"
  on public.deck_tables for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Eigene Tische ändern"
  on public.deck_tables for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Eigene Tische löschen"
  on public.deck_tables for delete to authenticated
  using ((select auth.uid()) = user_id);
