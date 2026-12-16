-- Production QR Check-In Persistence (Persistent QR Codes, Atomic QR Check-In Submission & Queue Check-In)
-- Follows existing AloDoc security model: deny-all RLS on tables, Express service_role gate only (DEC-046/DEC-054).

-- 1. Persistent Hospital QR Codes table (preserves rotation history for 410 QR_TOKEN_REGENERATED responses)
create table if not exists hospital_qr_codes (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references hospitals(id) on delete cascade,
  token_hash text not null unique,
  token_ciphertext text not null,
  is_active boolean not null default true,
  revoked_at timestamptz,
  created_by uuid references staff_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists hospital_qr_codes_one_current_idx
  on hospital_qr_codes(hospital_id)
  where revoked_at is null;

create index if not exists hospital_qr_codes_hosp_idx
  on hospital_qr_codes(hospital_id, created_at desc);

drop trigger if exists hospital_qr_codes_updated on hospital_qr_codes;
create trigger hospital_qr_codes_updated
  before update on hospital_qr_codes
  for each row execute function set_updated_at();

alter table hospital_qr_codes enable row level security;

grant all on table hospital_qr_codes to service_role;
grant select on table hospital_qr_codes to anon, authenticated;

-- 2. Extend hospital_cases.source CHECK constraint to allow 'qr' alongside 'hospital' and 'alo_doctor'
alter table hospital_cases drop constraint if exists hospital_cases_source_check;
alter table hospital_cases add constraint hospital_cases_source_check
  check (source in ('hospital', 'alo_doctor', 'qr'));

-- 3. Supporting indexes for Reception queue & duplicate QR submission checks
create index if not exists hospital_cases_hosp_arrived_queue_idx
  on hospital_cases(hospital_id, arrived_at)
  where queue_number is not null;

create index if not exists hospital_cases_patient_arrival_idx
  on hospital_cases(hospital_id, hospital_patient_id, arrival_status, created_at desc);

-- 4. Atomic QR Token Rotation RPC (revokes previous current token and inserts new token cleanly)
create or replace function rotate_hospital_qr_code(
  p_hospital_id uuid,
  p_token_hash text,
  p_token_ciphertext text,
  p_staff_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_revoked_count int := 0;
  v_row hospital_qr_codes%rowtype;
begin
  perform pg_advisory_xact_lock(hashtext(p_hospital_id::text || '::qr_rotate'));

  update hospital_qr_codes
     set is_active = false,
         revoked_at = now()
   where hospital_id = p_hospital_id
     and revoked_at is null;
  get diagnostics v_revoked_count = row_count;

  insert into hospital_qr_codes (
    hospital_id, token_hash, token_ciphertext, is_active, created_by
  ) values (
    p_hospital_id, p_token_hash, p_token_ciphertext, true, p_staff_id
  )
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'hospital_id', v_row.hospital_id,
    'is_active', v_row.is_active,
    'token_ciphertext', v_row.token_ciphertext,
    'created_at', v_row.created_at,
    'updated_at', v_row.updated_at,
    'previous_revoked', (v_revoked_count > 0)
  );
end;
$$;

grant execute on function rotate_hospital_qr_code(uuid, text, text, uuid) to service_role;

-- 5. Transactional QR Check-In Submission RPC
-- Validates doctor tenancy, prevents duplicate active requests per (hospital, phone),
-- matches/creates hospital_patients record, and creates a scheduled hospital_cases row with queue_number = NULL.
create or replace function submit_qr_checkin_case(
  p_hospital_id uuid,
  p_phone text,
  p_full_name text,
  p_dob date,
  p_gender text,
  p_specialty text,
  p_doctor_id uuid,
  p_reason text,
  p_checkin_code text,
  p_appt_date date,
  p_appt_time text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hosp_active boolean;
  v_doc_valid uuid := null;
  v_patient_id uuid;
  v_mrn text;
  v_dup record;
  v_last_num int;
  v_case_number text;
  v_code text;
  v_case hospital_cases%rowtype;
  v_chars constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  v_attempt int := 0;
begin
  select is_active into v_hosp_active
    from hospitals
   where id = p_hospital_id;

  if v_hosp_active is null or v_hosp_active = false then
    raise exception 'HOSPITAL_INACTIVE';
  end if;

  if p_doctor_id is not null then
    select id into v_doc_valid
      from staff_users
     where id = p_doctor_id
       and hospital_id = p_hospital_id
       and role = 'doctor'
       and is_active = true;
    if v_doc_valid is null then
      raise exception 'INVALID_PREFERRED_DOCTOR';
    end if;
  end if;

  -- Serialize concurrent requests for the same (hospital, normalized phone)
  perform pg_advisory_xact_lock(hashtext(p_hospital_id::text || '::qr_phone::' || p_phone));

  select hc.id, hc.case_number, hc.checkin_code, hc.arrival_status
    into v_dup
    from hospital_cases hc
    join hospital_patients hp
      on hp.id = hc.hospital_patient_id
     and hp.hospital_id = hc.hospital_id
   where hc.hospital_id = p_hospital_id
     and hp.phone = p_phone
     and hc.arrival_status in ('scheduled', 'arrived', 'in_clinic')
     and (hc.appointment_date = p_appt_date or hc.created_at > now() - interval '2 hours')
   limit 1;

  if found then
    return jsonb_build_object(
      'conflict', true,
      'existing_case_number', v_dup.case_number,
      'existing_checkin_code', v_dup.checkin_code
    );
  end if;

  -- Match existing hospital patient by (hospital_id, phone) or create new MRN record
  select id, mrn into v_patient_id, v_mrn
    from hospital_patients
   where hospital_id = p_hospital_id
     and phone = p_phone
   order by created_at desc
   limit 1;

  if v_patient_id is null then
    v_mrn := 'MRN-' || right(coalesce(nullif(regexp_replace(p_phone, '\D', '', 'g'), ''), '000000'), 6)
             || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 4));
    insert into hospital_patients (hospital_id, mrn, full_name, phone, dob, gender)
    values (p_hospital_id, v_mrn, p_full_name, p_phone, p_dob, p_gender)
    returning id into v_patient_id;
  else
    -- Preserve existing patient name/clinical history; only backfill missing optional demographics
    update hospital_patients
       set dob = coalesce(dob, p_dob),
           gender = coalesce(gender, p_gender)
     where id = v_patient_id
       and ((dob is null and p_dob is not null) or (gender is null and p_gender is not null));
  end if;

  -- Serialize per-hospital C-#### case_number sequence
  perform pg_advisory_xact_lock(hashtext(p_hospital_id::text || '::case_number'));

  select coalesce(max(nullif(regexp_replace(case_number, '\D', '', 'g'), '')::int), 0)
    into v_last_num
    from hospital_cases
   where hospital_id = p_hospital_id;

  v_case_number := 'C-' || lpad((v_last_num + 1)::text, 4, '0');
  v_code := upper(trim(coalesce(p_checkin_code, '')));

  -- Collision-safe checkin_code insertion
  loop
    v_attempt := v_attempt + 1;
    if v_code = '' or exists (select 1 from hospital_cases where checkin_code = v_code) then
      v_code := '';
      for i in 1..6 loop
        v_code := v_code || substr(v_chars, 1 + floor(random() * length(v_chars))::int, 1);
      end loop;
    end if;

    begin
      insert into hospital_cases (
        hospital_id, hospital_patient_id, case_number, checkin_code,
        source, service_type, requested_specialty, assigned_doctor_id,
        status, arrival_status, appointment_date, appointment_time,
        case_summary, general_consent
      ) values (
        p_hospital_id, v_patient_id, v_case_number, v_code,
        'qr', 'in_person', p_specialty, v_doc_valid,
        'new', 'scheduled', p_appt_date, p_appt_time,
        p_reason, true
      )
      returning * into v_case;
      exit;
    exception when unique_violation then
      if v_attempt >= 8 then
        raise;
      end if;
      v_code := '';
    end;
  end loop;

  insert into hospital_case_timeline (
    hospital_id, hospital_case_id, from_status, to_status, arrival_status, actor_role, note
  ) values (
    p_hospital_id, v_case.id, null, 'new', 'scheduled', 'patient',
    'Self-submitted via hospital QR check-in form. Code: ' || v_case.checkin_code
  );

  return jsonb_build_object(
    'conflict', false,
    'case_id', v_case.id,
    'hospital_patient_id', v_patient_id,
    'mrn', v_mrn,
    'case_number', v_case.case_number,
    'checkin_code', v_case.checkin_code,
    'arrival_status', v_case.arrival_status,
    'appointment_date', v_case.appointment_date,
    'appointment_time', v_case.appointment_time,
    'created_at', v_case.created_at
  );
end;
$$;

grant execute on function submit_qr_checkin_case(uuid, text, text, date, text, text, uuid, text, text, date, text) to service_role;

-- 6. Concurrency-Safe Reception Check-In RPC (preserves exact A-### sequence and idempotency)
create or replace function checkin_hospital_case(
  p_hospital_id uuid,
  p_checkin_code text default null,
  p_case_id uuid default null,
  p_today_start timestamptz default date_trunc('day', now() at time zone 'UTC'),
  p_actor_id uuid default null,
  p_actor_role text default 'reception'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_case hospital_cases%rowtype;
  v_max_q int := 0;
  v_queue_number text;
  v_now timestamptz := now();
begin
  perform pg_advisory_xact_lock(hashtext(p_hospital_id::text || '::queue_seq'));

  if p_checkin_code is not null and trim(p_checkin_code) <> '' then
    select * into v_case
      from hospital_cases
     where hospital_id = p_hospital_id
       and checkin_code = upper(trim(p_checkin_code))
     for update;
  elsif p_case_id is not null then
    select * into v_case
      from hospital_cases
     where hospital_id = p_hospital_id
       and id = p_case_id
     for update;
  end if;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  if v_case.queue_number is not null and v_case.arrival_status in ('arrived', 'in_clinic') then
    return jsonb_build_object(
      'found', true,
      'already_checked_in', true,
      'queue_number', v_case.queue_number,
      'case_id', v_case.id,
      'case_number', v_case.case_number,
      'checkin_code', v_case.checkin_code,
      'arrival_status', v_case.arrival_status,
      'arrived_at', v_case.arrived_at
    );
  end if;

  select coalesce(max(nullif(regexp_replace(queue_number, '\D', '', 'g'), '')::int), 0)
    into v_max_q
    from hospital_cases
   where hospital_id = p_hospital_id
     and queue_number is not null
     and arrived_at >= p_today_start;

  v_queue_number := 'A-' || lpad((v_max_q + 1)::text, 3, '0');

  update hospital_cases
     set queue_number = v_queue_number,
         arrival_status = 'arrived',
         arrived_at = v_now
   where id = v_case.id;

  insert into hospital_case_timeline (
    hospital_id, hospital_case_id, from_status, to_status, arrival_status, actor_id, actor_role, note
  ) values (
    p_hospital_id, v_case.id, v_case.status, v_case.status, 'arrived',
    p_actor_id, coalesce(p_actor_role, 'reception'),
    'Checked in at reception. Assigned queue #' || v_queue_number
  );

  return jsonb_build_object(
    'found', true,
    'already_checked_in', false,
    'queue_number', v_queue_number,
    'case_id', v_case.id,
    'case_number', v_case.case_number,
    'checkin_code', v_case.checkin_code,
    'arrival_status', 'arrived',
    'arrived_at', v_now
  );
end;
$$;

grant execute on function checkin_hospital_case(uuid, text, uuid, timestamptz, uuid, text) to service_role;
