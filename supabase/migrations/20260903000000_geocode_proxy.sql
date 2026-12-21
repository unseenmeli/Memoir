-- Central geocoder. Only the trusted edge function can call these RPCs.
create schema if not exists extensions;
create extension if not exists http with schema extensions;
create schema if not exists geocode_private;
revoke all on schema geocode_private from public, anon, authenticated;
create table geocode_private.control (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default true,
  base_url text not null default 'https://nominatim.openstreetmap.org',
  next_allowed timestamptz not null default '-infinity',
  token uuid,
  valid_until timestamptz
);
insert into geocode_private.control (singleton) values (true);
create table geocode_private.cache (
  key text primary key,
  value jsonb not null,
  expires_at timestamptz not null
);
revoke all on all tables in schema geocode_private from public, anon, authenticated;
-- Cache keys contain only a hash; reverse responses retain only a country code.
create function public.geocode_cached(p_kind text, p_query text, p_lat double precision, p_lon double precision)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare k text; v jsonb; on_off boolean;
begin
  select enabled into on_off from geocode_private.control where singleton;
  if not on_off then return jsonb_build_object('status', 'disabled'); end if;
  k := md5(coalesce(p_kind,'') || ':' || coalesce(p_query,'') || ':' || coalesce(p_lat::text,'') || ':' || coalesce(p_lon::text,''));
  select value into v from geocode_private.cache where key = k and expires_at > clock_timestamp();
  if v is null then return jsonb_build_object('status', 'miss'); end if;
  return jsonb_build_object('status', 'hit', 'data', v);
end $$;
-- A claim commits before the network call. Its window plus a conservative gap
-- remains effective even if the later request is cancelled or rolls back.
create function public.geocode_claim() returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare c geocode_private.control%rowtype; t uuid; n timestamptz;
begin
  select * into c from geocode_private.control where singleton for update;
  n := clock_timestamp();
  if not c.enabled or n < c.next_allowed then return null; end if;
  t := gen_random_uuid();
  update geocode_private.control set token = t, valid_until = n + interval '2 seconds', next_allowed = n + interval '4 seconds' where singleton;
  return t;
end $$;
create function public.geocode_run(p_token uuid, p_kind text, p_query text, p_lat double precision, p_lon double precision)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare c geocode_private.control%rowtype; k text; u text; r extensions.http_response; d jsonb;
begin
  if ((p_kind = 'search' and length(trim(p_query)) between 2 and 200 and p_lat is null and p_lon is null)
     or (p_kind = 'reverse' and p_query is null and p_lat between -90 and 90 and p_lon between -180 and 180)) is not true then
    return jsonb_build_object('status', 'invalid');
  end if;
  if not pg_try_advisory_xact_lock(1495, 1901) then return jsonb_build_object('status', 'busy'); end if;
  select * into c from geocode_private.control where singleton for update;
  if not c.enabled then return jsonb_build_object('status', 'disabled'); end if;
  if p_token is null or c.token is distinct from p_token or c.valid_until <= clock_timestamp() then
    return jsonb_build_object('status', 'expired');
  end if;
  update geocode_private.control set token = null where singleton;
  if not (c.base_url like 'https://%') then return jsonb_build_object('status', 'unavailable'); end if;
  k := md5(coalesce(p_kind,'') || ':' || coalesce(p_query,'') || ':' || coalesce(p_lat::text,'') || ':' || coalesce(p_lon::text,''));
  select value into d from geocode_private.cache where key = k and expires_at > clock_timestamp();
  if d is not null then return jsonb_build_object('status', 'hit', 'data', d); end if;
  if p_kind = 'search' then
    u := rtrim(c.base_url, '/') || '/search?format=jsonv2&addressdetails=1&limit=8&q=' || extensions.urlencode(p_query);
  else
    u := rtrim(c.base_url, '/') || '/reverse?format=jsonv2&addressdetails=1&zoom=3&lat=' || p_lat::text || '&lon=' || p_lon::text;
  end if;
  begin
    select * into r from extensions.http(('GET', u, array[extensions.http_header('User-Agent', 'Memoire/1.0 (com.jsventures.memoireapp; bnachkebia27@gmail.com)')], null, null)::extensions.http_request);
    if r.status <> 200 then return jsonb_build_object('status', 'unavailable'); end if;
    d := r.content::jsonb;
    if p_kind = 'search' and jsonb_typeof(d) <> 'array' then return jsonb_build_object('status', 'unavailable'); end if;
    if p_kind = 'reverse' then
      if jsonb_typeof(d) <> 'object' then return jsonb_build_object('status', 'unavailable'); end if;
      d := jsonb_build_object('address', jsonb_build_object('country_code', d #>> '{address,country_code}'));
    end if;
  exception when others then
    return jsonb_build_object('status', 'unavailable');
  end;
  delete from geocode_private.cache where expires_at <= clock_timestamp();
  insert into geocode_private.cache (key, value, expires_at) values (k, d, clock_timestamp() + interval '7 days')
    on conflict (key) do update set value = excluded.value, expires_at = excluded.expires_at;
  delete from geocode_private.cache where key in (select key from geocode_private.cache order by expires_at desc offset 5000);
  return jsonb_build_object('status', 'hit', 'data', d);
end $$;
revoke all on function public.geocode_cached(text, text, double precision, double precision) from public, anon, authenticated;
revoke all on function public.geocode_claim() from public, anon, authenticated;
revoke all on function public.geocode_run(uuid, text, text, double precision, double precision) from public, anon, authenticated;
grant execute on function public.geocode_cached(text, text, double precision, double precision) to service_role;
grant execute on function public.geocode_claim() to service_role;
grant execute on function public.geocode_run(uuid, text, text, double precision, double precision) to service_role;
