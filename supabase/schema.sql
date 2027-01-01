-- Dartblick: Online-Spiele und Bestenliste.
-- Einmal komplett im SQL Editor von Supabase ausführen. Erneutes Ausführen ist unschädlich.
-- Die Tabellen sind von außen gesperrt; die App nutzt ausschließlich die Funktionen unten.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 24)
);
alter table public.profiles
  add column if not exists avatar text check (avatar is null or (char_length(avatar) <= 16000 and avatar ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$')),
  add column if not exists motto text not null default '' check (char_length(motto) <= 60),
  add column if not exists darts text not null default '' check (char_length(darts) <= 40),
  add column if not exists double text not null default '' check (char_length(double) <= 4);
-- Alle beendeten Spiele eines Kontos, auch die an einer Scheibe. Gelöschte bleiben als Merker ohne Inhalt.
create table if not exists public.games (
  owner uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  data jsonb,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (owner, id)
);
create index if not exists games_changes on public.games (owner, updated_at, id);
create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  host uuid not null references public.profiles(id) on delete cascade,
  start_score int not null check (start_score in (301, 501)),
  double_out boolean not null,
  legs int not null check (legs between 1 and 11),
  status text not null default 'waiting' check (status in ('waiting','playing','finished','aborted')),
  winner uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.match_players (
  match_id uuid not null references public.matches(id) on delete cascade,
  player uuid not null references public.profiles(id) on delete cascade,
  position int not null,
  primary key (match_id, player),
  unique (match_id, position)
);
create table if not exists public.visits (
  match_id uuid not null references public.matches(id) on delete cascade,
  seq int not null check (seq >= 0),
  player uuid not null references public.profiles(id) on delete cascade,
  darts jsonb not null,
  scored int not null check (scored between 0 and 180),
  thrown int not null check (thrown between 1 and 3),
  result text not null check (result in ('complete','bust','checkout')),
  primary key (match_id, seq)
);

-- Bereit-Meldung vor dem ersten Wurf, Revanche als eigenes Spiel
alter table public.match_players
  add column if not exists ready boolean not null default false,
  add column if not exists gone boolean not null default false;
alter table public.matches add column if not exists next uuid references public.matches(id) on delete set null;

-- Zum Mitsehen: laufende Aufnahme, Wunsch nach Kamerabildern und die Freigabe der eigenen Kamera
alter table public.match_players
  add column if not exists live jsonb,
  add column if not exists wants boolean not null default false,
  add column if not exists cam text check (cam is null or cam in ('nein', 'keine') or cam ~ '^[0-9a-f]{32}$');

alter table public.profiles enable row level security;
alter table public.games enable row level security;
alter table public.matches enable row level security;
alter table public.match_players enable row level security;
alter table public.visits enable row level security;
revoke all on public.profiles, public.games, public.matches, public.match_players, public.visits from anon, authenticated;

-- Intern: Spielstand als JSON, so wie ihn die App erwartet.
create or replace function public.match_json(p_match uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', m.id, 'code', m.code, 'hostID', m.host, 'status', m.status,
    'startScore', m.start_score, 'doubleOut', m.double_out, 'legsToWin', m.legs,
    'players', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'ready', mp.ready, 'live', mp.live, 'wants', mp.wants, 'cam', mp.cam) order by mp.position)
       from public.match_players mp join public.profiles p on p.id = mp.player where mp.match_id = m.id), '[]'),
    'next', m.next,
    'nextReady', coalesce((select jsonb_agg(p.name order by mp.position)
       from public.match_players mp join public.profiles p on p.id = mp.player where mp.match_id = m.next and mp.ready), '[]'),
    'visits', coalesce((select jsonb_agg(v.darts order by v.seq) from public.visits v where v.match_id = m.id), '[]'))
  from public.matches m where m.id = p_match
$$;

create or replace function public.require_member(p_match uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.match_players where match_id = p_match and player = auth.uid()) then
    raise exception 'Du bist nicht Teil dieses Spiels.';
  end if;
end $$;

drop function if exists public.set_profile(text);
create or replace function public.set_profile(p_name text, p_avatar text, p_motto text, p_darts text, p_double text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet.'; end if;
  insert into public.profiles (id, name, avatar, motto, darts, double)
  values (auth.uid(), left(trim(p_name), 24), p_avatar, left(coalesce(p_motto, ''), 60), left(coalesce(p_darts, ''), 40), left(coalesce(p_double, ''), 4))
  on conflict (id) do update set name = excluded.name, avatar = excluded.avatar, motto = excluded.motto, darts = excluded.darts, double = excluded.double;
end $$;

create or replace function public.get_profiles(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'avatar', avatar, 'motto', motto, 'darts', darts, 'double', double)), '[]')
  from public.profiles where id = any(p_ids[1:100])
$$;

-- p_games: [{id, data}], data = null löscht das Spiel.
create or replace function public.save_games(p_games jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet.'; end if;
  if jsonb_typeof(p_games) <> 'array' or jsonb_array_length(p_games) > 100 then raise exception 'Ungültige Spiele.'; end if;
  if exists (select 1 from jsonb_array_elements(p_games) g where pg_column_size(g) > 200000) then raise exception 'Das Spiel ist zu groß.'; end if;
  insert into public.games (owner, id, data, updated_at)
    select distinct on (g->>'id') auth.uid(), (g->>'id')::uuid, nullif(g->'data', 'null'::jsonb), clock_timestamp() from jsonb_array_elements(p_games) g
  on conflict (owner, id) do update set data = excluded.data, updated_at = excluded.updated_at;
  if (select count(*) from public.games where owner = auth.uid()) > 10000 then raise exception 'Es sind zu viele Spiele gespeichert.'; end if;
end $$;

create or replace function public.list_games(p_since timestamptz) returns jsonb
language sql stable security definer set search_path = '' as $$
  with x as (select * from public.games where owner = auth.uid() and (p_since is null or updated_at > p_since) order by updated_at, id limit 300)
  select jsonb_build_object('games', coalesce(jsonb_agg(jsonb_build_object('id', id, 'data', data, 'deleted', data is null) order by updated_at), '[]'),
    'at', max(updated_at), 'more', count(*) = 300) from x
$$;

create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet.'; end if;
  delete from auth.users where id = auth.uid();
end $$;

create or replace function public.create_match(p_start int, p_double_out boolean, p_legs int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_code text;
begin
  if not exists (select 1 from public.profiles where id = auth.uid()) then raise exception 'Bitte zuerst das Profil speichern.'; end if;
  loop
    -- Ohne leicht verwechselbare Zeichen (0/O, 1/I).
    select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '')
      into v_code from generate_series(1, 5);
    begin
      insert into public.matches (code, host, start_score, double_out, legs)
      values (v_code, auth.uid(), p_start, p_double_out, p_legs) returning id into v_id;
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  insert into public.match_players values (v_id, auth.uid(), 0);
  return public.match_json(v_id);
end $$;

create or replace function public.join_match(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.matches; n int;
begin
  if not exists (select 1 from public.profiles where id = auth.uid()) then raise exception 'Bitte zuerst das Profil speichern.'; end if;
  select * into m from public.matches where code = upper(trim(p_code)) for update;
  if not found then raise exception 'Kein Spiel mit diesem Code gefunden.'; end if;
  if exists (select 1 from public.match_players where match_id = m.id and player = auth.uid()) then
    return public.match_json(m.id);  -- Wiedereinstieg
  end if;
  if m.status <> 'waiting' then raise exception 'Das Spiel läuft schon oder ist beendet.'; end if;
  select count(*) into n from public.match_players where match_id = m.id;
  if n >= 4 then raise exception 'Das Spiel ist voll.'; end if;
  insert into public.match_players
    select m.id, auth.uid(), max(position) + 1 from public.match_players where match_id = m.id;
  return public.match_json(m.id);
end $$;

create or replace function public.start_match(p_match uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.match_players where match_id = p_match) < 2 then raise exception 'Es fehlt noch ein Mitspieler.'; end if;
  update public.matches set status = 'playing' where id = p_match and host = auth.uid() and status = 'waiting';
  if not found then raise exception 'Nur wer das Spiel erstellt hat, kann es starten.'; end if;
  return public.match_json(p_match);
end $$;

create or replace function public.ready_match(p_match uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_member(p_match);
  update public.match_players set ready = true where match_id = p_match and player = auth.uid();
  return public.match_json(p_match);
end $$;

-- Revanche: dieselben Spieler und Regeln, der Nächste beginnt. Wer sie anstößt oder annimmt, ist damit bereit.
create or replace function public.rematch(p_match uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.matches; v_next uuid; n int;
begin
  perform public.require_member(p_match);
  select * into m from public.matches where id = p_match for update;
  if m.status <> 'finished' then raise exception 'Das Spiel ist noch nicht beendet.'; end if;
  v_next := m.next;
  if v_next is null then
    if exists (select 1 from public.match_players where match_id = p_match and gone) then raise exception 'Ein Mitspieler hat das Spiel schon verlassen.'; end if;
    v_next := (public.create_match(m.start_score, m.double_out, m.legs)->>'id')::uuid;
    delete from public.match_players where match_id = v_next;
    select count(*) into n from public.match_players where match_id = p_match;
    insert into public.match_players (match_id, player, position)
      select v_next, player, (row_number() over (order by position) + n - 2) % n from public.match_players where match_id = p_match;
    update public.matches set status = 'playing' where id = v_next;
    update public.matches set next = v_next where id = p_match;
  end if;
  return public.ready_match(v_next);
end $$;

create or replace function public.get_match(p_match uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_member(p_match);
  return public.match_json(p_match);
end $$;

-- p_darts: bis zu drei {n, m, x, y}; n und m sind leer, solange das Feld unklar ist.
create or replace function public.set_live(p_match uuid, p_seq int, p_darts jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_member(p_match);
  if jsonb_typeof(p_darts) <> 'array' or jsonb_array_length(p_darts) > 3 then raise exception 'Ungültige Aufnahme.'; end if;
  update public.match_players set live = jsonb_build_object('seq', p_seq, 'darts', (
      select coalesce(jsonb_agg(jsonb_build_object('n', (d->>'n')::smallint, 'm', (d->>'m')::smallint, 'x', (d->>'x')::real, 'y', (d->>'y')::real) order by i), '[]')
      from jsonb_array_elements(p_darts) with ordinality t(d, i)))
    where match_id = p_match and player = auth.uid();
end $$;

create or replace function public.set_cam(p_match uuid, p_wants boolean, p_cam text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_member(p_match);
  update public.match_players set wants = p_wants, cam = p_cam where match_id = p_match and player = auth.uid();
end $$;

create or replace function public.submit_visit(p_match uuid, p_seq int, p_darts jsonb, p_result text, p_finishes boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.matches; n int; total int; cnt int; bad int;
begin
  perform public.require_member(p_match);
  select * into m from public.matches where id = p_match for update;
  -- Dieselbe Aufnahme kam nach einem Verbindungsabbruch noch einmal an.
  if exists (select 1 from public.visits where match_id = p_match and seq = p_seq and player = auth.uid() and darts = p_darts) then
    return public.match_json(p_match);
  end if;
  if m.status <> 'playing' then raise exception 'Das Spiel läuft nicht.'; end if;
  if p_seq = 0 and exists (select 1 from public.match_players where match_id = p_match and not ready) then raise exception 'Es sind noch nicht alle bereit.'; end if;
  select count(*) into n from public.visits where match_id = p_match;
  if n <> p_seq then raise exception 'Der Spielstand hat sich inzwischen geändert.'; end if;
  if jsonb_typeof(p_darts) <> 'array' then raise exception 'Ungültige Aufnahme.'; end if;
  select count(*), coalesce(sum(num * mul), 0),
         count(*) filter (where not coalesce((num between 1 and 20 and mul between 1 and 3)
                                 or (num = 25 and mul between 1 and 2) or (num = 0 and mul = 1), false))
    into cnt, total, bad
    from (select (d->>'number')::int as num, (d->>'multiplier')::int as mul from jsonb_array_elements(p_darts) d) x;
  if cnt not between 1 and 3 or bad > 0 then raise exception 'Ungültige Aufnahme.'; end if;
  insert into public.visits values (p_match, p_seq, auth.uid(), p_darts,
    case when p_result = 'bust' then 0 else total end, case when p_result = 'bust' then 3 else cnt end, p_result);
  if p_finishes and p_result = 'checkout' then
    update public.matches set status = 'finished', winner = auth.uid() where id = p_match;
  end if;
  return public.match_json(p_match);
end $$;

create or replace function public.undo_visit(p_match uuid, p_seq int) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.matches where id = p_match for update;
  if exists (select 1 from public.matches where id = p_match and next is not null) then raise exception 'Das nächste Spiel ist schon angelegt.'; end if;
  delete from public.visits v where v.match_id = p_match and v.seq = p_seq and v.player = auth.uid()
    and not exists (select 1 from public.visits w where w.match_id = p_match and w.seq > p_seq);
  if not found then raise exception 'Rückgängig geht nur, bis der Nächste geworfen hat.'; end if;
  update public.matches set status = 'playing', winner = null where id = p_match and status = 'finished';
  return public.match_json(p_match);
end $$;

create or replace function public.leave_match(p_match uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.matches;
begin
  perform public.require_member(p_match);
  select * into m from public.matches where id = p_match for update;
  update public.match_players set live = null, wants = false, cam = null where match_id = p_match and player = auth.uid();
  if m.status = 'waiting' and m.host <> auth.uid() then
    delete from public.match_players where match_id = p_match and player = auth.uid();
  elsif m.status in ('waiting', 'playing') then
    update public.matches set status = 'aborted' where id = p_match;
  elsif m.status = 'finished' then
    update public.match_players set gone = true where match_id = p_match and player = auth.uid();
    update public.matches set status = 'aborted' where id = m.next and status = 'playing'
      and not exists (select 1 from public.match_players where match_id = m.next and player = auth.uid() and ready);
  end if;
end $$;

-- Nur beendete Spiele zählen.
create or replace function public.leaderboard() returns jsonb
language sql stable security definer set search_path = '' as $$
  with done as (select id, winner from public.matches where status = 'finished'),
  g as (select mp.player, count(*) as matches, count(*) filter (where d.winner = mp.player) as wins
        from public.match_players mp join done d on d.id = mp.match_id group by mp.player),
  s as (select v.player, sum(v.scored) as pts, sum(v.thrown) as thrown,
               count(*) filter (where v.scored = 180) as s180,
               coalesce(max(v.scored) filter (where v.result = 'checkout'), 0) as hc
        from public.visits v join done d on d.id = v.match_id group by v.player)
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'matches', g.matches, 'wins', g.wins,
      'average', coalesce(round(s.pts::numeric / nullif(s.thrown, 0) * 3, 1), 0), 's180', coalesce(s.s180, 0), 'highestCheckout', coalesce(s.hc, 0))
      order by g.wins desc, s.pts::numeric / nullif(s.thrown, 0) desc nulls last), '[]')
  from g join public.profiles p on p.id = g.player left join s on s.player = g.player
$$;

revoke execute on function public.match_json(uuid), public.require_member(uuid) from public, anon, authenticated;
revoke execute on function public.set_profile(text, text, text, text, text), public.get_profiles(uuid[]), public.save_games(jsonb),
  public.list_games(timestamptz), public.delete_account(), public.create_match(int, boolean, int), public.join_match(text),
  public.start_match(uuid), public.ready_match(uuid), public.rematch(uuid), public.get_match(uuid), public.submit_visit(uuid, int, jsonb, text, boolean),
  public.undo_visit(uuid, int), public.set_live(uuid, int, jsonb), public.set_cam(uuid, boolean, text), public.leave_match(uuid), public.leaderboard() from public, anon;
grant execute on function public.set_profile(text, text, text, text, text), public.get_profiles(uuid[]), public.save_games(jsonb),
  public.list_games(timestamptz), public.delete_account(), public.create_match(int, boolean, int), public.join_match(text),
  public.start_match(uuid), public.ready_match(uuid), public.rematch(uuid), public.get_match(uuid), public.submit_visit(uuid, int, jsonb, text, boolean),
  public.undo_visit(uuid, int), public.set_live(uuid, int, jsonb), public.set_cam(uuid, boolean, text), public.leave_match(uuid), public.leaderboard() to authenticated;
