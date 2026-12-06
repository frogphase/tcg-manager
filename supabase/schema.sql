-- schema.sql – Aufbau der Online-Datenbank bei Supabase (Phase 2).
-- Wird EINMAL im Supabase-Dashboard unter "SQL Editor" ausgeführt.
-- Diese Datei gehört nicht zur App selbst (steht deshalb nicht in sw.js),
-- sie dokumentiert nur, wie die Datenbank aufgebaut ist.
--
-- Online gespeichert wird nur, was jemand BESITZT. Die Kartendaten (cards, printings)
-- holt sich jedes Gerät weiterhin selbst von der Sorcery-API.
--
-- Zugriffsregeln (Row Level Security, "RLS"):
--   - Nur angemeldete Nutzer sehen überhaupt etwas.
--   - Jeder Angemeldete darf alle Profile und Sammlungen LESEN (Freunde vergleichen).
--   - ÄNDERN darf jeder nur sein eigenes Profil und seine eigenen Sammlungseinträge.
-- auth.uid() ist die ID des Nutzers, der gerade angemeldet ist. Supabase entnimmt sie
-- dem Login-Token, die App kann sie nicht fälschen.


-- ===== Profile =====
-- Ein Profil pro Nutzer, damit Freunde einen Namen statt einer E-Mail-Adresse sehen.
-- Die Nutzer selbst (E-Mail, Passwort) verwaltet Supabase in der Tabelle auth.users.

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'Neuer Spieler'
               check (char_length(display_name) between 1 and 40),
  created_at   timestamptz not null default now()
);

-- Legt automatisch ein Profil an, sobald ein neuer Nutzer entsteht (z. B. durch eine Einladung).
-- "security definer": Die Funktion läuft mit den Rechten ihres Erstellers, weil der neue
-- Nutzer selbst keine Profile anlegen darf (siehe Regeln unten).
-- "search_path = ''": Schutz davor, dass ein gleichnamiges fremdes Objekt untergeschoben wird.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();


-- ===== Sammlung =====
-- Entspricht dem Store "collection" in IndexedDB. Die id vergibt die App (UUID),
-- damit lokale Einträge beim Hochladen ihre ID behalten.

create table public.collection (
  id          uuid primary key,
  user_id     uuid not null default auth.uid()
              references auth.users (id) on delete cascade,
  printing_id text not null check (char_length(printing_id) between 1 and 100),
  quantity    integer not null check (quantity between 1 and 9999),
  condition   text check (char_length(condition) <= 50),
  note        text not null default '' check (char_length(note) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Schnelles Nachschlagen "alle Einträge von Nutzer X"
create index collection_user_id_idx on public.collection (user_id);


-- ===== Zugriffsrechte =====
-- Zwei Ebenen:
-- 1. GRANT: Was darf eine Rolle grundsätzlich mit der Tabelle tun?
--    "anon" = nicht angemeldet, "authenticated" = angemeldet.
-- 2. POLICY (RLS): Welche ZEILEN darf sie dabei sehen oder ändern?

-- Erst alles wegnehmen, dann gezielt erlauben. Nicht angemeldete Besucher bekommen nichts.
revoke all on public.profiles   from anon, authenticated;
revoke all on public.collection from anon, authenticated;

-- Beim Profil darf nur der Anzeigename geändert werden, nicht die ID.
grant select, update (display_name) on public.profiles to authenticated;
grant select, insert, update, delete on public.collection to authenticated;

-- Die Trigger-Funktion soll niemand direkt aufrufen können.
revoke execute on function public.handle_new_user() from public, anon, authenticated;

alter table public.profiles   enable row level security;
alter table public.collection enable row level security;

-- "(select auth.uid())" statt "auth.uid()": wird so nur einmal pro Abfrage berechnet (schneller).

create policy "Angemeldete lesen alle Profile"
  on public.profiles for select to authenticated
  using (true);

create policy "Eigenes Profil ändern"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy "Angemeldete lesen alle Sammlungen"
  on public.collection for select to authenticated
  using (true);

create policy "Eigene Einträge anlegen"
  on public.collection for insert to authenticated
  with check ((select auth.uid()) = user_id);

-- using = welche Zeilen darf ich anfassen; with check = wie darf die Zeile danach aussehen.
-- Beides zusammen verhindert, dass jemand einen Eintrag einem anderen Nutzer "unterschiebt".
create policy "Eigene Einträge ändern"
  on public.collection for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Eigene Einträge löschen"
  on public.collection for delete to authenticated
  using ((select auth.uid()) = user_id);
