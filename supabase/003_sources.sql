-- 003_sources.sql – Herkunft der Karten: Tabelle "sources" und Spalte collection.source_id.
-- Wird EINMAL im Supabase-Dashboard unter "SQL Editor" ausgeführt, NACH 002_decks.sql.
-- Wie die anderen SQL-Dateien gehört diese Datei nicht zur App selbst (steht nicht in sw.js).
--
-- Eine Quelle ist ein konkretes Ereignis, bei dem Karten zu jemandem kamen, z. B.
-- "Booster-Display, Set Arthurian Legends, 'Display vom 2.12.'" oder "Tausch mit Max".
-- Ein Sammlungseintrag verweist über source_id auf seine Quelle; null = Herkunft unbekannt.
-- Dieselbe Karte aus zwei Quellen = zwei Sammlungseinträge.
--
-- Zugriffsregeln wie bei Sammlung und Decks: Angemeldete lesen alle Quellen (Freunde),
-- ändern nur ihre eigenen.
-- Die Grenzen stehen auch in der App (js/logic/sources.js). Wer sie ändert, ändert beide Stellen.

create table public.sources (
  id          uuid primary key,
  user_id     uuid not null default auth.uid()
              references auth.users (id) on delete cascade,
  kind        text not null check (char_length(kind) between 1 and 40),          -- Art, z. B. "Booster-Display"
  set_code    text check (char_length(set_code) between 1 and 100),             -- optional
  name        text not null check (char_length(name) between 1 and 60),
  acquired_on date,                                                              -- optional, Kauf-/Tauschdatum
  note        text not null default '' check (char_length(note) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- Wird für den Verweis aus collection gebraucht (siehe unten)
  unique (id, user_id)
);

create index sources_user_id_idx on public.sources (user_id);


-- ===== Verweis aus der Sammlung =====
-- Der Verweis prüft id UND user_id: So kann niemand seine Karten der Quelle
-- eines anderen Nutzers zuordnen.
-- "on delete set null (source_id)": Wird eine Quelle gelöscht, bleiben ihre Karten
-- in der Sammlung und bekommen "Herkunft unbekannt". Nur source_id wird geleert,
-- user_id bleibt natürlich stehen.
-- Bestehende Einträge bekommen source_id = null (Herkunft unbekannt).

alter table public.collection
  add column source_id uuid;

alter table public.collection
  add constraint collection_source_fk
  foreign key (source_id, user_id) references public.sources (id, user_id)
  on delete set null (source_id);

create index collection_source_id_idx on public.collection (source_id);


-- ===== Zugriffsrechte (Erklärung siehe schema.sql) =====

revoke all on public.sources from anon, authenticated;
grant select, insert, update, delete on public.sources to authenticated;

alter table public.sources enable row level security;

create policy "Angemeldete lesen alle Quellen"
  on public.sources for select to authenticated
  using (true);

create policy "Eigene Quellen anlegen"
  on public.sources for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Eigene Quellen ändern"
  on public.sources for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Eigene Quellen löschen"
  on public.sources for delete to authenticated
  using ((select auth.uid()) = user_id);
