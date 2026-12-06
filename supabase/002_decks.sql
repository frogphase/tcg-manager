-- 002_decks.sql – Tabelle für Decks (Schritt D1).
-- Wird EINMAL im Supabase-Dashboard unter "SQL Editor" ausgeführt, NACH schema.sql.
-- Wie schema.sql gehört diese Datei nicht zur App selbst (steht nicht in sw.js).
--
-- Ein Deck verweist auf KARTEN (card_id aus der Sorcery-API), nicht auf Drucke.
-- Die Karten eines Decks stehen als Liste direkt im Deck (Spalte "cards", Format JSON):
--   [{ "card_id": "…", "section": "spellbook", "quantity": 4 }, …]
-- section ist einer von: avatar, spellbook, atlas, collection.
-- So wird ein Deck immer als Ganzes gespeichert und abgeglichen.
--
-- Zugriffsregeln wie bei der Sammlung: Angemeldete lesen alle Decks (Freunde),
-- ändern nur ihre eigenen.

create table public.decks (
  id          uuid primary key,
  user_id     uuid not null default auth.uid()
              references auth.users (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 60),
  -- jsonb = JSON-Daten, die die Datenbank versteht und prüfen kann.
  -- Muss eine Liste sein, höchstens 300 Einträge und höchstens 64 KB groß.
  cards       jsonb not null default '[]'::jsonb
              check (jsonb_typeof(cards) = 'array'
                     and jsonb_array_length(cards) <= 300
                     and pg_column_size(cards) <= 65536),
  note        text not null default '' check (char_length(note) <= 2000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index decks_user_id_idx on public.decks (user_id);

-- ===== Zugriffsrechte (Erklärung siehe schema.sql) =====

revoke all on public.decks from anon, authenticated;
grant select, insert, update, delete on public.decks to authenticated;

alter table public.decks enable row level security;

create policy "Angemeldete lesen alle Decks"
  on public.decks for select to authenticated
  using (true);

create policy "Eigene Decks anlegen"
  on public.decks for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Eigene Decks ändern"
  on public.decks for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Eigene Decks löschen"
  on public.decks for delete to authenticated
  using ((select auth.uid()) = user_id);
