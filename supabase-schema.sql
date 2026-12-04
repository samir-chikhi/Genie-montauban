-- supabase-schema.sql — Espace membres du Génie
-- À exécuter une seule fois dans Supabase → SQL Editor → New query → Run.
-- Sans risque de le relancer plus tard : les tables ne sont (re)créées que si elles n'existent pas déjà.

-- 1. Profils (prénom/pseudo affiché aux autres membres)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  created_at timestamptz not null default now()
);

-- 2. Articles / contributions des membres
create table if not exists public.articles (
  id bigint generated always as identity primary key,
  author_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null,
  category text not null check (category in ('service','utile','divertissement','conseils','contacts-pro','fournisseurs')),
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);

-- 3. Calendrier des repas ("qui mange au Génie ?")
create table if not exists public.meals (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  user_name text not null,
  meal_date date not null,
  comment text,
  created_at timestamptz not null default now(),
  unique (user_id, meal_date)
);

-- 4. Messagerie instantanée (canaux fixes : general / covoiturage / bons-plans / annonces-pro)
create table if not exists public.chat_messages (
  id bigint generated always as identity primary key,
  channel text not null check (channel in ('general','covoiturage','bons-plans','annonces-pro')),
  user_id uuid not null references auth.users(id) on delete cascade,
  user_name text not null,
  body text not null,
  created_at timestamptz not null default now()
);

-- ── Sécurité (Row Level Security) ──
-- Seuls les membres connectés (invités par un admin) peuvent lire/écrire.
-- Personne ne peut modifier ou effacer les messages/articles d'un·e autre membre.

alter table public.profiles enable row level security;
alter table public.articles enable row level security;
alter table public.meals enable row level security;
alter table public.chat_messages enable row level security;

drop policy if exists "profiles: lecture par tous les membres" on public.profiles;
create policy "profiles: lecture par tous les membres" on public.profiles for select to authenticated using (true);
drop policy if exists "profiles: écriture de son propre profil" on public.profiles;
create policy "profiles: écriture de son propre profil" on public.profiles for insert to authenticated with check (auth.uid() = id);
drop policy if exists "profiles: mise à jour de son propre profil" on public.profiles;
create policy "profiles: mise à jour de son propre profil" on public.profiles for update to authenticated using (auth.uid() = id);

drop policy if exists "articles: lecture par tous les membres" on public.articles;
create policy "articles: lecture par tous les membres" on public.articles for select to authenticated using (true);
drop policy if exists "articles: publication par un membre connecté" on public.articles;
create policy "articles: publication par un membre connecté" on public.articles for insert to authenticated with check (auth.uid() = author_id);
drop policy if exists "articles: suppression de son propre article" on public.articles;
create policy "articles: suppression de son propre article" on public.articles for delete to authenticated using (auth.uid() = author_id);

drop policy if exists "meals: lecture par tous les membres" on public.meals;
create policy "meals: lecture par tous les membres" on public.meals for select to authenticated using (true);
drop policy if exists "meals: inscription par un membre connecté" on public.meals;
create policy "meals: inscription par un membre connecté" on public.meals for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "meals: suppression de sa propre inscription" on public.meals;
create policy "meals: suppression de sa propre inscription" on public.meals for delete to authenticated using (auth.uid() = user_id);

drop policy if exists "chat: lecture par tous les membres" on public.chat_messages;
create policy "chat: lecture par tous les membres" on public.chat_messages for select to authenticated using (true);
drop policy if exists "chat: envoi par un membre connecté" on public.chat_messages;
create policy "chat: envoi par un membre connecté" on public.chat_messages for insert to authenticated with check (auth.uid() = user_id);

-- ── Temps réel pour le chat (affichage instantané des nouveaux messages) ──
do $$
begin
  if not exists (
    select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'chat_messages'
  ) then
    alter publication supabase_realtime add table public.chat_messages;
  end if;
end $$;

-- 5. Recommandations "à voir, à faire" (activités et sorties hors du Génie)
create table if not exists public.activities (
  id bigint generated always as identity primary key,
  author_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null,
  title text not null,
  description text not null,
  link text,
  event_date date,
  created_at timestamptz not null default now()
);

alter table public.activities enable row level security;

drop policy if exists "activities: lecture par tous les membres" on public.activities;
create policy "activities: lecture par tous les membres" on public.activities for select to authenticated using (true);
drop policy if exists "activities: proposition par un membre connecté" on public.activities;
create policy "activities: proposition par un membre connecté" on public.activities for insert to authenticated with check (auth.uid() = author_id);
drop policy if exists "activities: suppression de sa propre proposition" on public.activities;
create policy "activities: suppression de sa propre proposition" on public.activities for delete to authenticated using (auth.uid() = author_id);

-- 6. Canaux de discussion (extensible : les membres peuvent créer les leurs)
create table if not exists public.channels (
  id text primary key,
  label text not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.channels enable row level security;

drop policy if exists "channels: lecture par tous les membres" on public.channels;
create policy "channels: lecture par tous les membres" on public.channels for select to authenticated using (true);
drop policy if exists "channels: création par un membre connecté" on public.channels;
create policy "channels: création par un membre connecté" on public.channels for insert to authenticated with check (auth.uid() = created_by);

insert into public.channels (id, label, created_by) values
  ('general', 'Général', null),
  ('covoiturage', 'Covoiturage', null),
  ('bons-plans', 'Bons plans', null),
  ('annonces-pro', 'Annonces pro', null)
on conflict (id) do nothing;

-- retire la limite fixe de canaux : les membres peuvent désormais en créer de nouveaux
alter table public.chat_messages drop constraint if exists chat_messages_channel_check;

-- 7. Archipel : la carte « Mon île » de chaque membre / association
--    (ce que nous faisons, ce que nous pouvons offrir, ce que nous cherchons).
--    Aucune limite : chaque membre peut créer autant d'îles qu'il veut et les modifier.
create table if not exists public.archipel (
  id bigint generated always as identity primary key,
  author_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null,
  nom text not null,
  fait text not null,
  offre text,
  cherche text,
  contact_nom text,
  contact_tel text,
  contact_email text,
  site text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Admins de l'Archipel : pour en ajouter un, Table Editor → archipel_admins → Insert row → son e-mail.
create table if not exists public.archipel_admins (
  email text primary key
);
alter table public.archipel_admins enable row level security;
drop policy if exists "archipel_admins: lecture par les membres" on public.archipel_admins;
create policy "archipel_admins: lecture par les membres" on public.archipel_admins for select to authenticated using (true);
insert into public.archipel_admins (email) values ('genie.montauban@gmail.com') on conflict do nothing;

create or replace function public.archipel_est_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.archipel_admins where lower(email) = lower(auth.jwt() ->> 'email'));
$$;

alter table public.archipel enable row level security;

drop policy if exists "archipel: lecture par tous les membres" on public.archipel;
create policy "archipel: lecture par tous les membres" on public.archipel for select to authenticated using (true);
drop policy if exists "archipel: création par un membre connecté" on public.archipel;
create policy "archipel: création par un membre connecté" on public.archipel for insert to authenticated with check (auth.uid() = author_id);
drop policy if exists "archipel: modification par l'auteur ou un admin" on public.archipel;
create policy "archipel: modification par l'auteur ou un admin" on public.archipel for update to authenticated
  using (auth.uid() = author_id or public.archipel_est_admin());
drop policy if exists "archipel: suppression par l'auteur ou un admin" on public.archipel;
create policy "archipel: suppression par l'auteur ou un admin" on public.archipel for delete to authenticated
  using (auth.uid() = author_id or public.archipel_est_admin());
