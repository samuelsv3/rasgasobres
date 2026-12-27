-- Migración inicial. La integración de GitHub la aplica sola; no la edites después de aplicada.
create schema app;  -- no expuesto por la API: solo se entra por las funciones de abajo
create table app.profiles(uid uuid primary key references auth.users on delete cascade, admin boolean not null default false);
create table app.invites(code text primary key, expires timestamptz not null default now() + interval '7 days');
create table app.sets(code text primary key, name text not null);
create table app.cards(set_code text references app.sets on delete cascade, name text, img text, rarity text);
create index on app.cards(set_code, rarity);
create table app.rooms(code text primary key, host uuid not null, set_code text not null references app.sets on delete cascade,
  picks int not null check (picks in (1,2)), status text not null default 'waiting', round int not null default 0,
  created timestamptz not null default now());
create table app.seats(code text references app.rooms on delete cascade, uid uuid, seat int,
  pack jsonb not null default '[]', pool jsonb not null default '[]', done boolean not null default false,
  primary key(code, uid), unique(code, seat));
alter table app.profiles enable row level security;
alter table app.invites enable row level security;
alter table app.sets enable row level security;
alter table app.cards enable row level security;
alter table app.rooms enable row level security;
alter table app.seats enable row level security;

-- Sin invitación válida no se crea ninguna cuenta
create function app.on_signup() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from app.invites where code = new.raw_user_meta_data->>'invite' and expires > now();
  if not found then raise exception 'Invitacion no valida'; end if;
  return new;
end $$;
create function app.after_signup() returns trigger language plpgsql security definer set search_path = '' as $$
begin insert into app.profiles(uid) values (new.id); return new; end $$;
create trigger rs_invite before insert on auth.users for each row execute function app.on_signup();
create trigger rs_profile after insert on auth.users for each row execute function app.after_signup();

create function app.me() returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from app.profiles where uid = auth.uid()) then raise exception 'Inicia sesion'; end if;
  return auth.uid();
end $$;
create function app.need_admin() returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from app.profiles where uid = auth.uid() and admin) then raise exception 'Solo para el administrador'; end if;
end $$;

-- 10 comunes, 3 infrecuentes y 1 rara o mítica (al final)
create function app.pack(s text) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare rare text := 'rare'; out jsonb := '[]'; r record; part jsonb;
begin
  if random() < 1.0/7 and exists(select 1 from app.cards where set_code = s and rarity = 'mythic') then rare := 'mythic'; end if;
  for r in select * from (values ('common',10), ('uncommon',3), (rare,1)) v(rarity, n) loop
    select coalesce(jsonb_agg(jsonb_build_object('name',name,'img',img,'rarity',rarity)), '[]') into part
    from (select * from app.cards where set_code = s and rarity = r.rarity order by random() limit r.n) t;
    out := out || part;
  end loop;
  return out;
end $$;

create function public.whoami() returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object('id', app.me(), 'admin', (select admin from app.profiles where uid = auth.uid())) $$;

create function public.create_invite() returns jsonb language plpgsql security definer set search_path = '' as $$
declare c text := replace(gen_random_uuid()::text, '-', '');
begin perform app.need_admin(); insert into app.invites(code) values (c); return jsonb_build_object('code', c); end $$;

create function public.list_sets() returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform app.me();
  return (select coalesce(jsonb_agg(jsonb_build_object('code',code,'name',name) order by name), '[]') from app.sets);
end $$;

create function public.import_set(p_code text, p_name text, p_cards jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app.need_admin();
  if jsonb_array_length(p_cards) < 30 then raise exception 'Faltan cartas'; end if;
  insert into app.sets values (p_code, p_name) on conflict (code) do update set name = excluded.name;
  delete from app.cards where set_code = p_code;
  insert into app.cards select p_code, c->>'name', c->>'img', c->>'rarity' from jsonb_array_elements(p_cards) c
    where c->>'img' like 'https://cards.scryfall.io/%';
end $$;

create function public.sealed(p_set text, p_packs int) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform app.me();
  if p_packs not between 1 and 6 or not exists(select 1 from app.sets where code = p_set) then raise exception 'Datos no validos'; end if;
  return jsonb_build_object('packs', (select jsonb_agg(app.pack(p_set)) from generate_series(1, p_packs)));
end $$;

create function public.create_room(p_set text, p_picks int) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); c text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
begin
  delete from app.rooms where created < now() - interval '3 days';
  if (select count(*) from app.rooms where host = u) >= 20 then raise exception 'Demasiadas salas'; end if;
  insert into app.rooms(code, host, set_code, picks) values (c, u, p_set, p_picks);
  insert into app.seats(code, uid, seat) values (c, u, 0);
  return jsonb_build_object('code', c);
end $$;

create function public.join_room(p_code text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); r app.rooms; n int;
begin
  select * into r from app.rooms where code = p_code for update;
  if not found then raise exception 'Esa sala no existe'; end if;
  if exists(select 1 from app.seats where code = p_code and uid = u) then return; end if;
  select count(*) into n from app.seats where code = p_code;
  if r.status <> 'waiting' or n >= 8 then raise exception 'La sala ya ha empezado o esta llena'; end if;
  insert into app.seats(code, uid, seat) values (p_code, u, n);
end $$;

create function public.start_room(p_code text) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); r app.rooms;
begin
  select * into r from app.rooms where code = p_code for update;
  if not found or r.host <> u or r.status <> 'waiting' or (select count(*) from app.seats where code = p_code) < 2 then
    raise exception 'Solo el anfitrion puede empezar, con 2 jugadores o mas'; end if;
  update app.seats set pack = app.pack(r.set_code) where code = p_code;
  update app.rooms set status = 'drafting', round = 1 where code = p_code;
end $$;

-- Cada jugador recibe solo su sobre y sus cartas
create function public.room_state(p_code text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); r app.rooms; s app.seats;
begin
  select * into r from app.rooms where code = p_code;
  select * into s from app.seats where code = p_code and uid = u;
  if not found then raise exception 'No estas en esta sala'; end if;
  return jsonb_build_object('code', r.code, 'status', r.status, 'host', r.host = u, 'round', r.round, 'picks', r.picks,
    'players', (select count(*) from app.seats where code = p_code),
    'pack', case when r.status = 'drafting' and not s.done then s.pack else '[]'::jsonb end, 'pool', s.pool,
    'waiting', case when r.status = 'drafting' then (select count(*) from app.seats where code = p_code and not done) else 0 end);
end $$;

create function public.pick(p_code text, p_cards int[], p_round int, p_size int) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me(); r app.rooms; s app.seats; size int; n int; step int;
begin
  select * into r from app.rooms where code = p_code for update;  -- evita dos picks a la vez
  select * into s from app.seats where code = p_code and uid = u;
  if not found or r.status <> 'drafting' or s.done then raise exception 'Ahora no te toca elegir'; end if;
  size := jsonb_array_length(s.pack);
  if p_round is distinct from r.round or p_size is distinct from size
     or cardinality(p_cards) is distinct from least(r.picks, size)
     or (select count(distinct x) from unnest(p_cards) x where x >= 0 and x < size) <> cardinality(p_cards) then
    raise exception 'Eleccion no valida'; end if;
  update app.seats set done = true,
    pool = pool || (select jsonb_agg(s.pack -> x) from unnest(p_cards) x),
    pack = (select coalesce(jsonb_agg(e order by i), '[]') from jsonb_array_elements(s.pack) with ordinality t(e, i)
            where not ((i - 1)::int = any(p_cards)))
  where code = p_code and uid = u;
  if exists(select 1 from app.seats where code = p_code and not done) then return; end if;
  select count(*) into n from app.seats where code = p_code;
  update app.seats set done = false where code = p_code;
  if exists(select 1 from app.seats where code = p_code and jsonb_array_length(pack) > 0) then
    step := case when r.round % 2 = 1 then 1 else -1 end;
    with old as (select seat, pack from app.seats where code = p_code)
    update app.seats t set pack = old.pack from old where t.code = p_code and old.seat = (t.seat - step + n) % n;
  elsif r.round < 3 then
    update app.seats set pack = app.pack(r.set_code) where code = p_code;
    update app.rooms set round = round + 1 where code = p_code;
  else
    update app.rooms set status = 'finished' where code = p_code;
  end if;
end $$;

-- Solo usuarios con sesión pueden llamar a las funciones
revoke execute on all functions in schema public from public, anon;
revoke execute on all functions in schema app from public;
grant execute on function public.whoami(), public.create_invite(), public.list_sets(), public.import_set(text,text,jsonb),
  public.sealed(text,int), public.create_room(text,int), public.join_room(text), public.start_room(text),
  public.room_state(text), public.pick(text,int[],int,int) to authenticated;
