-- Máximo 20 aperturas de sellado por usuario cada 10 minutos
create table app.usage(uid uuid not null, at timestamptz not null default now());
create index on app.usage(uid, at);
alter table app.usage enable row level security;

create or replace function public.sealed(p_set text, p_packs int) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.me();
begin
  if p_packs not between 1 and 6 or not exists(select 1 from app.sets where code = p_set) then raise exception 'Datos no validos'; end if;
  perform pg_advisory_xact_lock(hashtext(u::text));  -- evita saltarse el límite con peticiones a la vez
  delete from app.usage where at < now() - interval '10 minutes';
  if (select count(*) from app.usage where uid = u) >= 20 then raise exception 'Demasiados sobres seguidos. Espera unos minutos.'; end if;
  insert into app.usage(uid) values (u);
  return jsonb_build_object('packs', (select jsonb_agg(app.pack(p_set)) from generate_series(1, p_packs)));
end $$;
