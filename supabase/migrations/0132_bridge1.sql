-- BRIDGE-1: the GKB Bridge, a small Windows program on the Taft laptop, prints receipts on the LAN printer, kicks the
-- cash drawer and pulls fingerprint scans from the ZKTeco time clock. It signs in as a shared device of kind 'bridge'.
-- Rules (Kyla, Dec 5–6): the drawer opens for cash payments only; "Open drawer" needs a manager PIN and a reason and is
-- logged; reprints never open the drawer; receipt has no logo and keeps the "Order Summary — NOT AN OFFICIAL RECEIPT" format.

-- ───────── Bridge device ─────────
alter table devices drop constraint devices_kind_check;
alter table devices add constraint devices_kind_check check (kind in ('cashier','server','kitchen','dispatch','owner','bridge'));
alter table devices add column bridge_info jsonb;
select app.patch_fn('public.prepare_device(uuid,text,text)',
  $old$if p_kind not in ('cashier','server','kitchen','dispatch','owner') then$old$,
  $new$if p_kind not in ('cashier','server','kitchen','dispatch','owner','bridge') then$new$);

-- the Bridge calling: its device row (signed in with the device account), or an error
create or replace function app.bridge_device() returns devices
language plpgsql stable security definer set search_path = public, app as $$
declare d devices;
begin
  select * into d from devices where auth_user_id = auth.uid() and revoked_at is null and kind = 'bridge';
  if not found then raise exception 'FORBIDDEN: Only the GKB Bridge can do this.'; end if;
  return d;
end $$;

-- ───────── Print queue ─────────
create table print_jobs (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references branches,
  kind text not null check (kind in ('receipt','shift_report','endorsement','drawer','test')),
  ref_id uuid,                              -- invoice id (receipt) or shift id (reports)
  shift_id uuid references cash_shifts,     -- the cash shift it happened in (drawer log)
  payload jsonb not null default '{}',      -- {width, lines:[{t, a, b, h}]} rendered as ESC/POS by the Bridge
  open_drawer boolean not null default false,
  is_reprint boolean not null default false,
  reason text,                              -- Open drawer: why
  approved_by uuid references profiles,     -- Open drawer: the manager
  requested_by uuid references profiles,
  status text not null default 'queued' check (status in ('queued','printing','printed','failed')),
  attempts int not null default 0,
  error text,
  drawer_opened boolean,                    -- what the Bridge actually did
  created_at timestamptz not null default app.now(),
  claimed_at timestamptz,
  printed_at timestamptz
);
create index on print_jobs(branch_id, status, created_at);
create index on print_jobs(ref_id);
alter table print_jobs enable row level security;

-- A drawer kick that waited too long (Bridge or printer was off) is dropped: a drawer popping open minutes after the
-- sale would surprise the cashier. The receipt still prints.
create or replace function app.drawer_kick_window() returns interval language sql immutable as $$ select interval '2 minutes' $$;

-- Queue a printout from the app. Receipts open the drawer only the first time and only when the bill had cash.
create or replace function public.enqueue_print(p_token uuid, p_branch uuid, p_kind text, p_ref_id uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare v_actor uuid; v_reprint boolean := false; v_drawer boolean := false; v_shift uuid; v_id uuid;
begin
  v_actor := app.require_role(p_token, p_branch, array['cashier','manager']);
  if p_kind not in ('receipt','shift_report','endorsement','test') then raise exception 'BAD_INPUT: Unknown printout.'; end if;
  if jsonb_typeof(p_payload->'lines') <> 'array' then raise exception 'BAD_INPUT: Nothing to print.'; end if;
  if p_kind = 'receipt' then
    if not exists (select 1 from invoices where id = p_ref_id and branch_id = p_branch) then raise exception 'NOT_FOUND: Receipt not found.'; end if;
    v_reprint := exists (select 1 from print_jobs where kind = 'receipt' and ref_id = p_ref_id);
    v_drawer := not v_reprint and exists (select 1 from invoices i join payments p on p.bill_id = i.bill_id
                                           where i.id = p_ref_id and p.method = 'cash' and p.amount > 0);
    select p.shift_id into v_shift from invoices i join payments p on p.bill_id = i.bill_id where i.id = p_ref_id and p.shift_id is not null limit 1;
  elsif p_kind in ('shift_report','endorsement') then
    v_shift := p_ref_id;
    v_reprint := exists (select 1 from print_jobs where kind = p_kind and ref_id = p_ref_id);
  end if;
  insert into print_jobs(branch_id, kind, ref_id, shift_id, payload, open_drawer, is_reprint, requested_by)
  values (p_branch, p_kind, p_ref_id, v_shift, p_payload, v_drawer, v_reprint, v_actor) returning id into v_id;
  return jsonb_build_object('id', v_id, 'open_drawer', v_drawer, 'reprint', v_reprint);
end $$;

-- Open the drawer without a sale (change, float): manager PIN + reason, logged on the shift.
create or replace function public.open_drawer(p_token uuid, p_branch uuid, p_reason text, p_override uuid default null)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare v_actor uuid; v_mgr uuid; v_shift uuid; v_id uuid;
begin
  v_actor := app.require_role(p_token, p_branch, array['cashier','manager']);
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED: Write why the drawer is opened.'; end if;
  v_mgr := app.require_override(p_override, p_branch);
  if v_mgr is null then
    if app.role_of(v_actor, p_branch) in ('manager','owner','admin') then v_mgr := v_actor;
    else raise exception 'NEEDS_MANAGER: Opening the drawer needs a manager PIN.'; end if;
  end if;
  select cs.id into v_shift from cash_shifts cs join pos_terminals t on t.id = cs.terminal_id
   where cs.branch_id = p_branch and cs.closed_at is null
     and (t.device_id = (select id from devices where auth_user_id = auth.uid()) or not exists (select 1 from devices where auth_user_id = auth.uid()))
   order by cs.opened_at desc limit 1;
  insert into print_jobs(branch_id, kind, shift_id, payload, open_drawer, reason, approved_by, requested_by)
  values (p_branch, 'drawer', v_shift, '{"lines": []}', true, trim(p_reason), v_mgr, v_actor) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

-- What happened to a printout (invoice page: Printed / Not printed / waiting)
create or replace function public.get_print_status(p_ref_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare v_branch uuid;
begin
  select branch_id into v_branch from print_jobs where ref_id = p_ref_id limit 1;
  if v_branch is null then return '[]'; end if;
  perform app.assert_branch(v_branch);
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'status', status, 'error', error, 'is_reprint', is_reprint,
            'open_drawer', open_drawer, 'drawer_opened', drawer_opened, 'created_at', created_at, 'printed_at', printed_at) order by created_at desc)
          from print_jobs where ref_id = p_ref_id), '[]');
end $$;

-- ───────── Bridge side ─────────
-- Take the next printouts. Jobs stuck in "printing" for 2 minutes are handed out again (the Bridge may have restarted).
create or replace function public.bridge_next_jobs(p_limit int default 5) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare d devices := app.bridge_device(); v jsonb;
begin
  update devices set last_seen_at = app.now() where id = d.id;
  with picked as (
    select id from print_jobs
     where branch_id = d.branch_id and (status = 'queued' or (status = 'printing' and claimed_at < app.now() - interval '2 minutes'))
       and attempts < 5
     order by created_at limit greatest(1, least(coalesce(p_limit, 5), 20)) for update skip locked)
  update print_jobs j set status = 'printing', claimed_at = app.now(), attempts = attempts + 1
    from picked where j.id = picked.id;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'payload', payload, 'is_reprint', is_reprint,
           -- the drawer only opens if the job is fresh (see drawer_kick_window)
           'open_drawer', open_drawer and created_at > app.now() - app.drawer_kick_window()) order by created_at), '[]')
    into v from print_jobs where branch_id = d.branch_id and status = 'printing' and claimed_at = app.now();
  return v;
end $$;

create or replace function public.bridge_job_done(p_job_id uuid, p_ok boolean, p_error text default null, p_drawer_opened boolean default null)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare d devices := app.bridge_device(); j print_jobs;
begin
  select * into j from print_jobs where id = p_job_id and branch_id = d.branch_id for update;
  if not found then raise exception 'NOT_FOUND: Unknown print job.'; end if;
  if p_ok then
    update print_jobs set status = 'printed', printed_at = app.now(), error = null, drawer_opened = coalesce(p_drawer_opened, false) where id = j.id;
  else
    update print_jobs set status = case when attempts >= 5 then 'failed' else 'queued' end, error = left(coalesce(p_error, 'Print failed'), 300) where id = j.id;
    if j.attempts >= 5 then
      perform app.notify(d.branch_id, array['cashier','manager'], 'print_failed', 'Receipt printer: not printed',
        coalesce(p_error, 'The printer did not respond.') || ' Use Reprint, or write the booklet receipt.', 'print_jobs', j.id, 'high');
    end if;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Every 30 s: the Bridge says it's alive and how the printer and time clock are doing.
create or replace function public.bridge_heartbeat(p_info jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare d devices := app.bridge_device();
begin
  update devices set last_seen_at = app.now(), bridge_info = coalesce(p_info, '{}') || jsonb_build_object('at', app.now()) where id = d.id;
  return jsonb_build_object('ok', true, 'branch_id', d.branch_id, 'server_time', app.now(),
    'zk_ignore', coalesce(app.setting(d.branch_id, 'zk_ignore_numbers'), '[]'));
end $$;

-- For the app: is the Bridge online, and how are the printer and the time clock?
create or replace function public.get_bridge_status(p_branch uuid) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
declare d devices;
begin
  perform app.assert_branch(p_branch);
  select * into d from devices where branch_id = p_branch and kind = 'bridge' and revoked_at is null order by last_seen_at desc nulls last limit 1;
  if not found then return jsonb_build_object('installed', false); end if;
  return jsonb_build_object('installed', true, 'label', d.label, 'last_seen_at', d.last_seen_at,
    'online', d.last_seen_at > app.now() - interval '90 seconds', 'info', d.bridge_info,
    'queued', (select count(*) from print_jobs where branch_id = p_branch and status in ('queued','printing')),
    'failed_today', (select count(*) from print_jobs where branch_id = p_branch and status = 'failed' and created_at > app.now() - interval '1 day'),
    'last_scan_at', (select max(scanned_at) from zk_scans where branch_id = p_branch));
end $$;

-- ───────── ZKTeco time clock ─────────
-- Each person's user number on the ZKTeco (Taft: 4 Jessie, 5 Annalyn, 7 Robin, 8 Mary Rose, 9 Jenny, 10 Norjay, 16 Elbe)
create table zk_users (
  branch_id uuid not null references branches,
  zk_number int not null check (zk_number > 0),
  user_id uuid not null references profiles,
  primary key (branch_id, zk_number),
  unique (branch_id, user_id)
);
alter table zk_users enable row level security;

-- Every scan the Bridge (or a USB file) brings in, with what the system did with it. Same scan twice = ignored.
create table zk_scans (
  id bigint generated always as identity primary key,
  branch_id uuid not null references branches,
  zk_number int not null,
  scanned_at timestamptz not null,
  punch int,                    -- ZKTeco state: 0 check-in, 1 check-out, 2 break-out, 3 break-in, 4 OT-in, 5 OT-out
  source text not null check (source in ('bridge','usb')),
  user_id uuid references profiles,
  result text not null check (result in ('recorded','duplicate','unknown','not_timed','ignored','flagged')),
  note text,
  time_entry_id uuid references time_entries,
  created_at timestamptz not null default app.now(),
  unique (branch_id, zk_number, scanned_at)
);
alter table zk_scans enable row level security;

create or replace function public.set_zk_number(p_branch uuid, p_user_id uuid, p_number int) returns jsonb
language plpgsql security definer set search_path = public, app as $$
begin
  perform app.require_role(null, p_branch, array['manager']);
  delete from zk_users where branch_id = p_branch and user_id = p_user_id;
  if p_number is not null then
    if exists (select 1 from zk_users where branch_id = p_branch and zk_number = p_number) then
      raise exception 'TAKEN: ZKTeco number % is already used by %.', p_number,
        (select full_name from profiles p join zk_users z on z.user_id = p.id where z.branch_id = p_branch and z.zk_number = p_number);
    end if;
    insert into zk_users(branch_id, zk_number, user_id) values (p_branch, p_number, p_user_id);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Who is clocked by the time clock: staff whose main role is a working role (owner and admins aren't timed)
create or replace function app.is_timed(p_user uuid, p_branch uuid) returns boolean language sql stable as $$
  select exists (select 1 from app.primary_roles r where r.user_id = p_user and r.branch_id = p_branch
                  and r.role in ('manager','cashier','server','kitchen','dispatch'))
$$;

-- Bring in scans: [{zk_number, scanned_at, punch}]. Called by the Bridge (its branch) or by a manager (USB file).
-- Rules: same scan again → ignored; same person within 2 min of their last recorded scan → duplicate; unknown number →
-- listed for the manager; owner/admins and numbers on the ignore list → not timed; a scan that doesn't fit the person's
-- state (e.g. "break-in" without a break) is flagged for the manager — nothing is guessed.
create or replace function public.import_scans(p_scans jsonb, p_source text default 'bridge', p_branch uuid default null)
returns jsonb language plpgsql security definer set search_path = public, app as $$
declare v_branch uuid; v_dev uuid; x jsonb; v_no int; v_at timestamptz; v_punch int; v_user uuid; v_kind text; v_status text;
  v_last timestamptz; v_result text; v_note text; v_entry uuid; v_id bigint; sh shift_schedules; v_late int;
  v_grace int := (app.attendance_defaults()->>'late_grace_minutes')::int; v_ignore jsonb;
  n_new int := 0; n_rec int := 0; n_flag int := 0; n_unknown int := 0; v_flags text[] := '{}';
begin
  if p_source = 'bridge' then
    select branch_id, id into v_branch, v_dev from app.bridge_device();
  elsif p_source = 'usb' then
    perform app.require_role(null, p_branch, array['manager']); v_branch := p_branch;
  else raise exception 'BAD_INPUT: Unknown source.'; end if;
  v_ignore := coalesce(app.setting(v_branch, 'zk_ignore_numbers'), '[]');
  for x in select value from jsonb_array_elements(coalesce(p_scans, '[]')) order by (value->>'scanned_at')::timestamptz loop
    v_no := (x->>'zk_number')::int; v_at := (x->>'scanned_at')::timestamptz; v_punch := nullif(x->>'punch', '')::int;
    if v_no is null or v_at is null then continue; end if;
    insert into zk_scans(branch_id, zk_number, scanned_at, punch, source, result)
    values (v_branch, v_no, v_at, v_punch, p_source, 'flagged')
    on conflict (branch_id, zk_number, scanned_at) do nothing returning id into v_id;
    if v_id is null then continue; end if;   -- already brought in
    n_new := n_new + 1; v_user := null; v_entry := null; v_note := null;
    select user_id into v_user from zk_users where branch_id = v_branch and zk_number = v_no;
    v_kind := case v_punch when 0 then 'in' when 1 then 'out' when 2 then 'break_start' when 3 then 'break_end' end;
    if v_ignore @> to_jsonb(v_no) then v_result := 'ignored'; v_note := 'Number on the ignore list (device admin).';
    elsif v_user is null then v_result := 'unknown'; v_note := 'No one has ZKTeco number ' || v_no || ' in Setup → People.'; n_unknown := n_unknown + 1;
    elsif not app.is_timed(v_user, v_branch) then v_result := 'not_timed'; v_note := 'Owner/admin: not timed.';
    else
      select max(z.scanned_at) into v_last from zk_scans z
       where z.branch_id = v_branch and z.user_id = v_user and z.result = 'recorded' and z.id <> v_id;
      v_status := app.clock_status_at(v_user, v_branch, v_at);
      if v_last is not null and v_at >= v_last and v_at < v_last + interval '2 minutes' then
        v_result := 'duplicate'; v_note := 'Scanned again within 2 minutes.';
      elsif v_kind is null then
        v_result := 'flagged'; v_note := 'Unknown key on the time clock (state ' || coalesce(v_punch::text, '—') || ').';
      elsif v_kind = 'in' and v_status <> 'off' then
        v_result := 'flagged'; v_note := 'Check-in, but already timed in.';
      elsif v_kind = 'break_start' and v_status <> 'working' then
        v_result := 'flagged'; v_note := 'Break-out, but not timed in.';
      elsif v_kind = 'break_end' and v_status <> 'on_break' then
        v_result := 'flagged'; v_note := 'Break-in (end break), but no break was started.';
      elsif v_kind = 'out' and v_status = 'off' then
        v_result := 'flagged'; v_note := 'Check-out, but not timed in.';
      elsif exists (select 1 from time_entries where user_id = v_user and branch_id = v_branch and occurred_at > v_at) then
        v_result := 'flagged'; v_note := 'Older than entries already on record; check it in Time clock.';
      else
        v_result := 'recorded'; v_late := null; sh := null;
        if v_kind = 'out' and v_status = 'on_break' then
          insert into time_entries(branch_id, user_id, kind, occurred_at, device_id, note)
          values (v_branch, v_user, 'break_end', v_at, v_dev, 'ZKTeco: check-out during a break ends the break');
        end if;
        if v_kind = 'in' then
          select * into sh from shift_schedules where user_id = v_user and branch_id = v_branch
             and v_at between starts_at - interval '3 hours' and ends_at order by abs(extract(epoch from starts_at - v_at)) limit 1;
          if sh.id is not null then
            v_late := greatest(0, floor(extract(epoch from v_at - sh.starts_at) / 60))::int;
            if v_late <= v_grace then v_late := 0; end if;
          end if;
        end if;
        insert into time_entries(branch_id, user_id, kind, occurred_at, device_id, schedule_id, late_minutes, note)
        values (v_branch, v_user, v_kind, v_at, v_dev, sh.id, v_late, 'ZKTeco ' || p_source) returning id into v_entry;
        n_rec := n_rec + 1;
        if coalesce(v_late, 0) > 0 then
          perform app.notify(v_branch, array['manager'], 'staff_late', (select full_name from profiles where id = v_user) || ' timed in ' || v_late || ' min late',
            'Shift started ' || to_char(sh.starts_at at time zone 'Asia/Manila', 'FMHH12:MI AM') || '.', 'profiles', v_user);
        end if;
      end if;
    end if;
    if v_result = 'flagged' then
      n_flag := n_flag + 1;
      v_flags := v_flags || ((select full_name from profiles where id = v_user) || ' ' || to_char(v_at at time zone 'Asia/Manila', 'FMHH12:MI AM') || ': ' || v_note);
    end if;
    update zk_scans set user_id = v_user, result = v_result, note = v_note, time_entry_id = v_entry where id = v_id;
  end loop;
  if n_flag > 0 then
    perform app.notify(v_branch, array['manager'], 'scan_flagged', n_flag || ' time-clock scan(s) need checking',
      array_to_string(v_flags[1:5], E'\n') || ' — fix them in Time clock → Team.', 'zk_scans', null, 'high');
  end if;
  if n_unknown > 0 then
    perform app.notify(v_branch, array['manager'], 'scan_unknown', n_unknown || ' scan(s) from an unknown ZKTeco number',
      'Add the person''s ZKTeco number in Setup → People.', 'zk_scans', null);
  end if;
  return jsonb_build_object('new', n_new, 'recorded', n_rec, 'flagged', n_flag, 'unknown', n_unknown);
end $$;

-- Recent scans and what happened to them (Setup → People → Time clock)
create or replace function public.get_zk_scans(p_branch uuid, p_days int default 3) returns jsonb
language plpgsql stable security definer set search_path = public, app as $$
begin
  perform app.require_role(null, p_branch, array['manager']);
  return jsonb_build_object(
    'numbers', coalesce((select jsonb_agg(jsonb_build_object('zk_number', z.zk_number, 'user_id', z.user_id, 'name', p.full_name) order by z.zk_number)
                         from zk_users z join profiles p on p.id = z.user_id where z.branch_id = p_branch), '[]'),
    'ignore', coalesce(app.setting(p_branch, 'zk_ignore_numbers'), '[]'),
    'scans', coalesce((select jsonb_agg(jsonb_build_object('zk_number', s.zk_number, 'name', p.full_name, 'scanned_at', s.scanned_at, 'punch', s.punch,
                         'result', s.result, 'note', s.note, 'source', s.source) order by s.scanned_at desc)
                       from (select * from zk_scans where branch_id = p_branch and scanned_at > app.now() - make_interval(days => greatest(1, least(p_days, 31)))
                              order by scanned_at desc limit 300) s left join profiles p on p.id = s.user_id), '[]'));
end $$;

-- Open drawer and printouts show on the shift report and the endorsement form
create or replace function app.drawer_log(p_shift uuid) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', j.created_at, 'reason', j.reason,
           'approved_by', (select full_name from profiles where id = j.approved_by), 'status', j.status) order by j.created_at), '[]')
    from print_jobs j where j.shift_id = p_shift and j.kind = 'drawer'
$$;
select app.patch_fn('public.get_shift_report(uuid)',
  $old$'printed_at', app.now());$old$,
  $new$'printed_at', app.now(), 'drawer_opens', app.drawer_log(cs.id),
    'reprints', (select count(*) from print_jobs j where j.shift_id = cs.id and j.kind = 'receipt' and j.is_reprint));$new$);

-- Numbers on the time clock that aren't staff (device admins such as Paulo and Love): their scans are ignored
create or replace function public.set_zk_ignore(p_branch uuid, p_numbers int[]) returns jsonb
language plpgsql security definer set search_path = public, app as $$
begin
  perform app.require_role(null, p_branch, array['manager']);
  update branches set settings = settings || jsonb_build_object('zk_ignore_numbers',
    coalesce((select jsonb_agg(distinct n order by n) from unnest(p_numbers) n where n > 0), '[]')) where id = p_branch;
  return coalesce(app.setting(p_branch, 'zk_ignore_numbers'), '[]');
end $$;
