-- ─────────────────────────────────────────────────────────────────────
-- Interlude — honest "in a match" and lobby seats
-- Run in the Supabase SQL editor after match_integrity.sql. Safe to re-run.
--
--   • "In a match" now means THIS player's own phone checked in during the
--     last 25 seconds. It used to count the opponent's check-ins too, so a
--     player who had left (or whose opponent was still on the result
--     screen) was refused challenges as "in a match right now".
--   • A guest who leaves a lobby gives the seat back (leave_room), and a
--     seat whose guest has gone quiet for 20 s can be taken by someone else
--     or by a new challenge, so a host is never stuck with a ghost guest.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.is_in_match(p_user uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from rooms r
    where r.status = 'active'
      and (
        (r.host_id = p_user and r.host_seen_at > now() - interval '25 seconds')
        or (r.guest_id = p_user and r.guest_seen_at > now() - interval '25 seconds')
      )
  );
$$;
revoke all on function public.is_in_match(uuid) from public, anon, authenticated;

-- Internal: a waiting room's guest seat is free, or its guest has gone.
create or replace function public.guest_seat_free(r rooms)
returns boolean
language sql stable security definer set search_path = public
as $$
  select r.guest_id is null
      or (r.status = 'waiting'
          and coalesce(r.guest_seen_at, '-infinity'::timestamptz) < now() - interval '20 seconds');
$$;
revoke all on function public.guest_seat_free(rooms) from public, anon, authenticated;

-- A guest leaves a lobby before the match starts.
create or replace function public.leave_room(p_room uuid)
returns void
language sql security definer set search_path = public
as $$
  update rooms set guest_id = null, guest_seen_at = null
  where id = p_room and guest_id = auth.uid() and status = 'waiting';
$$;
revoke all on function public.leave_room(uuid) from public, anon;
grant execute on function public.leave_room(uuid) to authenticated;

-- Same as match_integrity.sql, plus: a gone guest's seat can be taken, and
-- joining counts as the guest's first check-in.
create or replace function public.join_room(p_code text)
returns public.rooms
language plpgsql security definer set search_path = public
as $$
declare
  me uuid := auth.uid();
  r rooms;
begin
  if me is null then
    raise exception 'You must be signed in to join a room';
  end if;
  select * into r from rooms where code = upper(trim(p_code)) for update;
  if not found then
    raise exception 'Room not found';
  end if;
  if r.host_id = me then
    raise exception 'You are the host of this room';
  end if;
  if r.guest_id is distinct from me and not public.guest_seat_free(r) then
    raise exception 'This room is already full';
  end if;
  if r.status = 'completed' and r.guest_id = me then
    raise exception 'This match has already ended';
  end if;
  if r.status <> 'waiting' and r.guest_id is distinct from me then
    raise exception 'This room has already started';
  end if;
  if r.status = 'waiting' and r.created_at < now() - interval '30 minutes' then
    raise exception 'This room has expired. Ask for a new code.';
  end if;
  update rooms set guest_id = me, guest_seen_at = now() where id = r.id returning * into r;
  return r;
end;
$$;
revoke execute on function public.join_room(text) from public, anon;
grant execute on function public.join_room(text) to authenticated;

-- Same as match_integrity.sql, but a seat held by a gone guest is open.
create or replace function public.send_game_invite(p_to uuid, p_room uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  me uuid := auth.uid();
  r rooms;
  new_id uuid;
begin
  if me is null then
    raise exception 'You need to be signed in';
  end if;
  if not exists (
    select 1 from friendships f
    where f.status = 'accepted'
      and ((f.requester_id = me and f.addressee_id = p_to)
        or (f.requester_id = p_to and f.addressee_id = me))
  ) then
    raise exception 'You can only challenge your friends';
  end if;
  select * into r from rooms where id = p_room and host_id = me for update;
  if not found or r.status <> 'waiting' or not public.guest_seat_free(r) then
    raise exception 'That room is no longer open';
  end if;
  if r.created_at < now() - interval '30 minutes' then
    raise exception 'This room has expired. Pick an artist again to make a new one.';
  end if;
  if public.is_in_match(p_to) then
    raise exception 'BUSY: They are in a match right now';
  end if;

  update game_invites set status = 'cancelled', responded_at = now()
  where from_id = me and to_id = p_to and status = 'pending';

  insert into game_invites (from_id, to_id, room_id)
  values (me, p_to, p_room)
  returning id into new_id;
  return new_id;
end;
$$;
revoke all on function public.send_game_invite(uuid, uuid) from public, anon;
grant execute on function public.send_game_invite(uuid, uuid) to authenticated;

-- Same as invites.sql, but a seat held by a gone guest is open.
create or replace function public.respond_game_invite(p_invite uuid, p_accept boolean)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  me uuid := auth.uid();
  inv game_invites%rowtype;
  r rooms;
begin
  if me is null then
    raise exception 'You need to be signed in';
  end if;
  select * into inv from game_invites where id = p_invite and to_id = me for update;
  if not found then
    raise exception 'Invite not found';
  end if;
  if inv.status <> 'pending' then
    raise exception 'This invite is no longer active';
  end if;

  if not p_accept then
    update game_invites set status = 'declined', responded_at = now() where id = inv.id;
    return null;
  end if;

  if inv.expires_at < now() then
    raise exception 'This invite has expired';
  end if;
  select * into r from rooms where id = inv.room_id;
  if not found or r.status <> 'waiting' or not (r.guest_id = me or public.guest_seat_free(r)) then
    raise exception 'That room is no longer open';
  end if;

  update game_invites set status = 'accepted', responded_at = now() where id = inv.id;
  return r.code;
end;
$$;
revoke execute on function public.respond_game_invite(uuid, boolean) from public, anon;
grant execute on function public.respond_game_invite(uuid, boolean) to authenticated;
