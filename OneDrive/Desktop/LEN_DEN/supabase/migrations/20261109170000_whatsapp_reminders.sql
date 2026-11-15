begin;

create table if not exists public.user_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  currency text not null default 'NPR'
    check (currency ~ '^[A-Z]{3}$'),
  language text not null default 'en'
    check (language ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.user_settings (user_id)
select id from auth.users
on conflict (user_id) do nothing;

alter table public.user_settings enable row level security;
drop policy if exists user_settings_select_own on public.user_settings;
drop policy if exists user_settings_insert_own on public.user_settings;
drop policy if exists user_settings_update_own on public.user_settings;
drop policy if exists user_settings_delete_own on public.user_settings;
create policy user_settings_select_own on public.user_settings
  for select to authenticated using (user_id = (select auth.uid()));
create policy user_settings_insert_own on public.user_settings
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy user_settings_update_own on public.user_settings
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy user_settings_delete_own on public.user_settings
  for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.user_settings from anon;
grant select, insert, update, delete on public.user_settings to authenticated;

alter table public.user_settings
  add column if not exists timezone text not null default 'Asia/Kathmandu'
    check (char_length(timezone) between 1 and 80);

alter table public.reminders
  alter column status drop default;

alter table public.reminders
  alter column status type text using (
    case status::text
      when 'dismissed' then 'cancelled'
      else status::text
    end
  );

alter table public.reminders
  alter column status set default 'pending',
  add column if not exists reminder_time time not null default '09:00',
  add column if not exists timezone text not null default 'Asia/Kathmandu',
  add column if not exists scheduled_at timestamptz not null default (now() + interval '1 day'),
  add column if not exists channel text not null default 'manual_whatsapp',
  add column if not exists language text not null default 'en',
  add column if not exists delivery_status text not null default 'scheduled',
  add column if not exists attempt_count integer not null default 0,
  add column if not exists last_attempt_at timestamptz,
  add column if not exists last_error text,
  add column if not exists sent_at timestamptz,
  add column if not exists rule_id uuid,
  add column if not exists idempotency_key uuid not null default gen_random_uuid(),
  add column if not exists notes text;

update public.reminders
set scheduled_at = (reminder_date + reminder_time) at time zone timezone,
    message = coalesce(nullif(btrim(message), ''), 'Payment reminder');

alter table public.reminders
  alter column scheduled_at drop default,
  add constraint reminders_status_check
    check (status in ('pending', 'processing', 'sent', 'completed', 'failed', 'cancelled')),
  add constraint reminders_channel_check
    check (channel in ('whatsapp', 'manual_whatsapp')),
  add constraint reminders_language_check
    check (language in ('en', 'ne')),
  add constraint reminders_delivery_status_check
    check (delivery_status in ('scheduled', 'queued', 'sent', 'delivered', 'read', 'failed', 'manual_initiated', 'cancelled')),
  add constraint reminders_attempt_count_check
    check (attempt_count between 0 and 5),
  add constraint reminders_timezone_length_check
    check (char_length(timezone) between 1 and 80),
  add constraint reminders_message_length_check
    check (char_length(btrim(coalesce(message, ''))) between 1 and 4000);

create table public.reminder_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  days_from_due integer not null check (days_from_due between -30 and 90),
  reminder_time time not null default '09:00',
  timezone text not null default 'Asia/Kathmandu',
  language text not null default 'en' check (language in ('en', 'ne')),
  channel text not null default 'manual_whatsapp' check (channel in ('whatsapp', 'manual_whatsapp')),
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint reminder_rules_user_timing_unique unique (user_id, days_from_due),
  constraint reminder_rules_id_user_unique unique (id, user_id)
);

alter table public.reminders
  add constraint reminders_id_user_unique unique (id, user_id),
  add constraint reminders_rule_owner_fk
  foreign key (rule_id, user_id) references public.reminder_rules (id, user_id) on delete set null (rule_id);

create table public.person_reminder_preferences (
  user_id uuid not null references auth.users (id) on delete cascade,
  person_id uuid not null,
  whatsapp_opted_out boolean not null default false,
  automatic_reminders_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, person_id),
  constraint person_reminder_preferences_person_owner_fk
    foreign key (person_id, user_id)
    references public.people (id, user_id) on delete cascade
);

create table public.transaction_reminder_preferences (
  user_id uuid not null references auth.users (id) on delete cascade,
  transaction_id uuid not null,
  automatic_reminders_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, transaction_id),
  constraint transaction_reminder_preferences_transaction_owner_fk
    foreign key (transaction_id, user_id)
    references public.transactions (id, user_id) on delete cascade
);

alter table public.payments
  add constraint payments_id_user_unique unique (id, user_id);

create table public.message_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  person_id uuid not null,
  transaction_id uuid,
  payment_id uuid,
  reminder_id uuid references public.reminders (id) on delete set null,
  message_type text not null check (message_type in (
    'money_lent', 'money_borrowed', 'payment_received', 'payment_paid',
    'upcoming_reminder', 'overdue_reminder'
  )),
  message_content text not null check (char_length(message_content) between 1 and 4000),
  recipient_phone text not null,
  delivery_status text not null default 'queued' check (delivery_status in (
    'draft', 'scheduled', 'queued', 'sent', 'delivered', 'read', 'failed',
    'cancelled', 'manual_initiated'
  )),
  api_message_id text,
  failure_reason text,
  attempt_count integer not null default 0 check (attempt_count between 0 and 5),
  idempotency_key uuid not null,
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint message_history_person_owner_fk
    foreign key (person_id, user_id) references public.people (id, user_id) on delete cascade,
  constraint message_history_transaction_owner_fk
    foreign key (transaction_id, user_id, person_id)
    references public.transactions (id, user_id, person_id) on delete cascade,
  constraint message_history_reminder_owner_fk
    foreign key (reminder_id, user_id)
    references public.reminders (id, user_id) on delete set null (reminder_id),
  constraint message_history_payment_owner_fk
    foreign key (payment_id, user_id)
    references public.payments (id, user_id) on delete set null (payment_id),
  constraint message_history_user_idempotency_unique unique (user_id, idempotency_key)
);
alter table public.message_history
  add constraint message_history_brand_footer_check
  check (right(message_content, char_length('By LEN_DEN Money Manager')) = 'By LEN_DEN Money Manager');

create unique index message_history_api_message_id_unique
  on public.message_history (api_message_id) where api_message_id is not null;
create index message_history_user_created_idx
  on public.message_history (user_id, created_at desc);
create index reminders_due_processing_idx
  on public.reminders (scheduled_at, user_id) where status = 'pending';
create unique index reminders_user_idempotency_unique
  on public.reminders (user_id, idempotency_key);
create unique index reminders_active_schedule_unique
  on public.reminders (user_id, transaction_id, scheduled_at)
  where transaction_id is not null and status in ('pending', 'processing');
create unique index reminders_rule_transaction_date_unique
  on public.reminders (user_id, transaction_id, reminder_date, rule_id)
  where rule_id is not null;

create table public.whatsapp_webhook_events (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  api_message_id text not null,
  delivery_status text not null check (delivery_status in ('sent', 'delivered', 'read', 'failed')),
  event_payload jsonb not null,
  processed boolean not null default false,
  received_at timestamptz not null default now()
);

alter table public.reminders enable row level security;
alter table public.reminder_rules enable row level security;
alter table public.person_reminder_preferences enable row level security;
alter table public.transaction_reminder_preferences enable row level security;
alter table public.message_history enable row level security;
alter table public.whatsapp_webhook_events enable row level security;

drop policy if exists reminders_select_own on public.reminders;
drop policy if exists reminders_insert_own on public.reminders;
drop policy if exists reminders_update_own on public.reminders;
drop policy if exists reminders_delete_own on public.reminders;
create policy reminders_select_own on public.reminders
  for select to authenticated using (user_id = (select auth.uid()));
create policy reminders_insert_own on public.reminders
  for insert to authenticated
  with check (user_id = (select auth.uid()) and status = 'pending' and delivery_status = 'scheduled');
create policy reminders_update_own on public.reminders
  for update to authenticated
  using (user_id = (select auth.uid()) and status = 'pending')
  with check (
    user_id = (select auth.uid())
    and (
      (status = 'pending' and delivery_status = 'scheduled')
      or (status = 'cancelled' and delivery_status = 'cancelled')
    )
  );
create policy reminders_delete_own on public.reminders
  for delete to authenticated using (user_id = (select auth.uid()) and status = 'pending');

create policy reminder_rules_select_own on public.reminder_rules
  for select to authenticated using (user_id = (select auth.uid()));
create policy reminder_rules_insert_own on public.reminder_rules
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy reminder_rules_update_own on public.reminder_rules
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy reminder_rules_delete_own on public.reminder_rules
  for delete to authenticated using (user_id = (select auth.uid()));

create policy person_reminder_preferences_select_own on public.person_reminder_preferences
  for select to authenticated using (user_id = (select auth.uid()));
create policy person_reminder_preferences_insert_own on public.person_reminder_preferences
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy person_reminder_preferences_update_own on public.person_reminder_preferences
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy transaction_reminder_preferences_select_own on public.transaction_reminder_preferences
  for select to authenticated using (user_id = (select auth.uid()));
create policy transaction_reminder_preferences_insert_own on public.transaction_reminder_preferences
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy transaction_reminder_preferences_update_own on public.transaction_reminder_preferences
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy message_history_select_own on public.message_history
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.whatsapp_webhook_events from anon, authenticated;
revoke insert, update, delete on public.message_history from anon, authenticated;
grant select on public.message_history to authenticated;
grant select, insert, update, delete on public.reminder_rules to authenticated;
grant select, insert, update, delete on public.person_reminder_preferences to authenticated;
grant select, insert, update, delete on public.transaction_reminder_preferences to authenticated;
revoke insert, update on public.reminders from anon, authenticated;
grant select, delete on public.reminders to authenticated;
grant insert (
  user_id, person_id, transaction_id, reminder_date, reminder_time, timezone,
  scheduled_at, channel, language, message, notes, status
) on public.reminders to authenticated;
grant update (
  person_id, transaction_id, reminder_date, reminder_time, timezone,
  scheduled_at, channel, language, message, notes, status, delivery_status
) on public.reminders to authenticated;

create function public.log_manual_whatsapp_message(
  p_person_id uuid,
  p_transaction_id uuid,
  p_payment_id uuid,
  p_reminder_id uuid,
  p_message_type text,
  p_message_content text,
  p_recipient_phone text,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  created_message_id uuid;
begin
  if current_user_id is null then
    raise exception 'Sign in before recording a WhatsApp message.';
  end if;
  if p_message_content is null
    or pg_catalog.right(p_message_content, pg_catalog.char_length('By LEN_DEN Money Manager')) <> 'By LEN_DEN Money Manager'
  then
    raise exception 'The LEN_DEN message footer is required.';
  end if;
  if not exists (
    select 1 from public.people p
    where p.id = p_person_id and p.user_id = current_user_id
  ) then
    raise exception 'This person could not be found in your account.';
  end if;
  if p_transaction_id is not null and not exists (
    select 1 from public.transactions t
    where t.id = p_transaction_id
      and t.person_id = p_person_id
      and t.user_id = current_user_id
  ) then
    raise exception 'This transaction could not be found for the selected person.';
  end if;
  if p_payment_id is not null and not exists (
    select 1 from public.payments pay
    join public.transactions t on t.id = pay.transaction_id and t.user_id = pay.user_id
    where pay.id = p_payment_id
      and pay.user_id = current_user_id
      and pay.transaction_id = p_transaction_id
      and t.person_id = p_person_id
  ) then
    raise exception 'This payment could not be found for the selected transaction.';
  end if;
  if p_reminder_id is not null and not exists (
    select 1 from public.reminders r
    where r.id = p_reminder_id
      and r.user_id = current_user_id
      and r.person_id = p_person_id
      and r.transaction_id = p_transaction_id
      and r.status = 'pending'
  ) then
    raise exception 'This reminder is no longer available for manual sending.';
  end if;

  insert into public.message_history (
    user_id, person_id, transaction_id, payment_id, reminder_id,
    message_type, message_content, recipient_phone, delivery_status, idempotency_key
  )
  values (
    current_user_id, p_person_id, p_transaction_id, p_payment_id, p_reminder_id,
    p_message_type, p_message_content, p_recipient_phone, 'manual_initiated', p_idempotency_key
  )
  returning id into created_message_id;

  if p_reminder_id is not null then
    update public.reminders
    set status = 'sent',
        delivery_status = 'manual_initiated',
        sent_at = pg_catalog.now()
    where id = p_reminder_id
      and user_id = current_user_id
      and status = 'pending';
    if not found then
      raise exception 'This reminder is no longer available for manual sending.';
    end if;
  end if;
  return created_message_id;
end;
$$;

revoke all on function public.log_manual_whatsapp_message(uuid, uuid, uuid, uuid, text, text, text, uuid) from public, anon;
grant execute on function public.log_manual_whatsapp_message(uuid, uuid, uuid, uuid, text, text, text, uuid) to authenticated;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

create trigger reminder_rules_set_updated_at
  before update on public.reminder_rules
  for each row execute function public.set_updated_at();
create trigger person_reminder_preferences_set_updated_at
  before update on public.person_reminder_preferences
  for each row execute function public.set_updated_at();
create trigger transaction_reminder_preferences_set_updated_at
  before update on public.transaction_reminder_preferences
  for each row execute function public.set_updated_at();
drop trigger if exists user_settings_set_updated_at on public.user_settings;
create trigger user_settings_set_updated_at
  before update on public.user_settings
  for each row execute function public.set_updated_at();

revoke all on function public.set_updated_at() from public, anon, authenticated;

commit;
