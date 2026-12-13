-- 005_diary.sql – Tagebuch: Spieleabende, Events, Turniere, Käufe …
-- Wird EINMAL im Supabase-Dashboard unter "SQL Editor" ausgeführt, NACH 004_card_tags.sql.
-- Wie die anderen SQL-Dateien gehört diese Datei nicht zur App selbst (steht nicht in sw.js).
--
-- Ein Eintrag braucht nur Datum und Titel ("Spieleabend, 3 Matches"). Alles andere ist optional:
--   place          Ort / Event ('' = keine Angabe)
--   deck_id        gespieltes Deck. Bewusst OHNE Verweis-Regel: Das Deck darf später gelöscht
--                  werden, der Eintrag behält trotzdem seinen Deck-Stand.
--   deck_snapshot  eingefrorener Stand des Decks (JSON): { "name", "taken_at", "cards": [...] }
--                  cards im selben Format wie bei decks.cards
--   matches        Liste (JSON): [{ "result": "win" | "loss" | "draw", "opponent": "…" }]
--   source_id      Kauf / Herkunft: verknüpfte Quelle (z. B. ein Booster-Display)
--   placement      z. B. "3. von 16" ('' = keine Angabe)
--   note           Notiz
--
-- Zugriffsregeln wie bei Decks und Quellen: Angemeldete lesen alle Tagebücher (Freunde),
-- ändern nur ihr eigenes.
-- Die Grenzen stehen auch in der App (js/logic/diary.js). Wer sie ändert, ändert beide Stellen.

create table public.diary_entries (
  id            uuid primary key,
  user_id       uuid not null default auth.uid()
                references auth.users (id) on delete cascade,
  entry_date    date not null,
  title         text not null check (char_length(title) between 1 and 80),
  place         text not null default '' check (char_length(place) <= 80),
  deck_id       uuid,
  -- null oder ein JSON-Objekt, höchstens 64 KB groß (wie ein Deck)
  deck_snapshot jsonb
                check (deck_snapshot is null
                       or (jsonb_typeof(deck_snapshot) = 'object'
                           and pg_column_size(deck_snapshot) <= 65536)),
  -- Liste mit höchstens 30 Matches
  matches       jsonb not null default '[]'::jsonb
                check (jsonb_typeof(matches) = 'array'
                       and jsonb_array_length(matches) <= 30
                       and pg_column_size(matches) <= 16384),
  source_id     uuid,
  placement     text not null default '' check (char_length(placement) <= 40),
  note          text not null default '' check (char_length(note) <= 4000),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  -- Verweis auf eine Quelle: prüft id UND user_id (wie bei collection, siehe 003_sources.sql).
  -- Wird die Quelle gelöscht, bleibt der Eintrag und verliert nur die Verknüpfung.
  constraint diary_entries_source_fk
    foreign key (source_id, user_id) references public.sources (id, user_id)
    on delete set null (source_id)
);

create index diary_entries_user_id_idx on public.diary_entries (user_id);
create index diary_entries_source_id_idx on public.diary_entries (source_id);

-- ===== Zugriffsrechte (Erklärung siehe schema.sql) =====

revoke all on public.diary_entries from anon, authenticated;
grant select, insert, update, delete on public.diary_entries to authenticated;

alter table public.diary_entries enable row level security;

create policy "Angemeldete lesen alle Tagebücher"
  on public.diary_entries for select to authenticated
  using (true);

create policy "Eigene Tagebuch-Einträge anlegen"
  on public.diary_entries for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Eigene Tagebuch-Einträge ändern"
  on public.diary_entries for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Eigene Tagebuch-Einträge löschen"
  on public.diary_entries for delete to authenticated
  using ((select auth.uid()) = user_id);
