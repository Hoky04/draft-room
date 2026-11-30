-- Draft Room : tables et fonctions pour le mode en ligne.
-- À exécuter une fois dans Supabase : SQL Editor > New query > coller > Run.

create table if not exists public.dr_series (
  id text primary key,
  state jsonb not null,
  rev integer not null default 0,
  updated_at timestamptz not null default now()
);

-- Les jetons des deux équipes sont rangés à part, sans aucun accès public.
create table if not exists public.dr_series_keys (
  id text primary key references public.dr_series(id) on delete cascade,
  tok_a text not null,
  tok_b text not null
);

alter table public.dr_series enable row level security;
alter table public.dr_series_keys enable row level security;

drop policy if exists "lecture publique des dr_series" on public.dr_series;
create policy "lecture publique des dr_series" on public.dr_series for select using (true);

revoke all on public.dr_series from anon, authenticated;
revoke all on public.dr_series_keys from anon, authenticated;
grant select on public.dr_series to anon, authenticated;

-- Création d'une série (le navigateur ne peut rien écrire autrement que par ces fonctions).
create or replace function public.dr_create_series(p_id text, p_state jsonb, p_ta text, p_tb text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if length(p_id) <> 10 or length(p_ta) < 20 or length(p_tb) < 20 then
    raise exception 'parametres invalides';
  end if;
  if octet_length(p_state::text) > 60000 then
    raise exception 'etat trop gros';
  end if;
  insert into dr_series(id, state, rev) values (p_id, p_state, 0);
  insert into dr_series_keys(id, tok_a, tok_b) values (p_id, p_ta, p_tb);
  return jsonb_build_object('ok', true, 'rev', 0);
end $$;

-- Écriture d'un nouvel état : jeton valide d'une des deux équipes et bonne révision.
create or replace function public.dr_act(p_id text, p_token text, p_rev integer, p_state jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k dr_series_keys; s dr_series;
begin
  select * into k from dr_series_keys where id = p_id;
  if not found or (p_token <> k.tok_a and p_token <> k.tok_b) then
    return jsonb_build_object('ok', false, 'denied', true);
  end if;
  select * into s from dr_series where id = p_id for update;
  if s.rev <> p_rev then
    return jsonb_build_object('ok', false, 'conflict', true, 'rev', s.rev, 'state', s.state);
  end if;
  if octet_length(p_state::text) > 60000 then
    return jsonb_build_object('ok', false, 'denied', true);
  end if;
  update dr_series set state = p_state, rev = s.rev + 1, updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'rev', s.rev + 1);
end $$;

-- Heure du serveur, pour que les deux chronos soient synchronisés.
create or replace function public.dr_server_now()
returns bigint language sql stable as $$
  select (extract(epoch from clock_timestamp()) * 1000)::bigint
$$;

grant execute on function public.dr_create_series(text, jsonb, text, text) to anon, authenticated;
grant execute on function public.dr_act(text, text, integer, jsonb) to anon, authenticated;
grant execute on function public.dr_server_now() to anon, authenticated;

-- Mise à jour en direct des deux écrans.
alter publication supabase_realtime add table public.dr_series;
