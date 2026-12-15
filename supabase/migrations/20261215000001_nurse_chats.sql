-- Talk to Nurse Live Chat (Patient <-> ALO Nurse, separate from clinical cases)

create sequence if not exists nurse_chat_number_seq start 1;
create or replace function next_nurse_chat_number() returns text language sql as $$
  select 'CHAT-' || to_char(now(),'YYYY') || '-' || lpad(nextval('nurse_chat_number_seq')::text, 5, '0');
$$;

create table if not exists nurse_chats (
  id uuid primary key default gen_random_uuid(),
  chat_number text unique not null default next_nurse_chat_number(),
  patient_id uuid references patients(id) on delete set null,
  patient_name text not null,
  patient_phone text not null,
  chat_token_hash text unique not null,
  assigned_nurse_id uuid references staff_users(id) on delete set null,
  assigned_nurse_name text,
  status text not null default 'open' check (status in ('open', 'active', 'closed')),
  call_status text not null default 'none' check (call_status in ('none', 'calling', 'called', 'unreachable')),
  resolution_note text,
  unread_for_nurse int not null default 0,
  last_message_preview text,
  last_message_at timestamptz not null default now(),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists nurse_chats_status_idx on nurse_chats(status, last_message_at desc);
create index if not exists nurse_chats_phone_idx on nurse_chats(patient_phone);

create table if not exists nurse_chat_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references nurse_chats(id) on delete cascade,
  sender_type text not null check (sender_type in ('patient', 'nurse', 'system')),
  sender_id uuid,
  sender_name text,
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists nurse_chat_messages_chat_idx on nurse_chat_messages(chat_id, created_at asc);

drop trigger if exists nurse_chats_updated on nurse_chats;
create trigger nurse_chats_updated before update on nurse_chats for each row execute function set_updated_at();

alter table nurse_chats enable row level security;
alter table nurse_chat_messages enable row level security;

grant all on table nurse_chats to service_role;
grant all on table nurse_chat_messages to service_role;
grant usage, select on sequence nurse_chat_number_seq to service_role;
grant execute on function next_nurse_chat_number() to service_role;
