begin;

create table public.sync_tombstones (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  table_name text not null check (table_name in (
    'people', 'transactions', 'payments', 'reminders', 'reminder_rules',
    'person_reminder_preferences', 'transaction_reminder_preferences', 'message_history'
  )),
  record_id uuid not null,
  deleted_at timestamptz not null default now(),
  unique (user_id, table_name, record_id)
);

create index sync_tombstones_user_deleted_idx
  on public.sync_tombstones (user_id, deleted_at);

alter table public.sync_tombstones enable row level security;
create policy sync_tombstones_select_own
  on public.sync_tombstones for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.sync_tombstones from anon, authenticated;
grant select on public.sync_tombstones to authenticated;

create function public.delete_sync_record(p_table_name text, p_record_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  deleted_count integer;
begin
  if current_user_id is null then
    raise exception 'Sign in before synchronizing deletions.';
  end if;

  if p_table_name not in (
    'people', 'transactions', 'payments', 'reminders', 'reminder_rules',
    'person_reminder_preferences', 'transaction_reminder_preferences', 'message_history'
  ) then
    raise exception 'This record type cannot be deleted through synchronization.';
  end if;

  if exists (
    select 1 from public.sync_tombstones t
    where t.user_id = current_user_id
      and t.table_name = p_table_name
      and t.record_id = p_record_id
  ) then
    return true;
  end if;

  if p_table_name = 'payments' then
    perform public.delete_payment(p_record_id);
  elsif p_table_name = 'people' then
    if exists (
      select 1 from public.transactions t
      where t.person_id = p_record_id and t.user_id = current_user_id
    ) then
      raise exception 'A person with financial history cannot be deleted.';
    end if;
    insert into public.sync_tombstones (user_id, table_name, record_id)
    select current_user_id, 'reminders', r.id
    from public.reminders r
    where r.person_id = p_record_id and r.user_id = current_user_id
    on conflict (user_id, table_name, record_id) do nothing;
    insert into public.sync_tombstones (user_id, table_name, record_id)
    select current_user_id, 'person_reminder_preferences', p.person_id
    from public.person_reminder_preferences p
    where p.person_id = p_record_id and p.user_id = current_user_id
    on conflict (user_id, table_name, record_id) do nothing;
    insert into public.sync_tombstones (user_id, table_name, record_id)
    select current_user_id, 'message_history', m.id
    from public.message_history m
    where m.person_id = p_record_id and m.user_id = current_user_id
    on conflict (user_id, table_name, record_id) do nothing;
    delete from public.people
    where id = p_record_id and user_id = current_user_id;
    get diagnostics deleted_count = row_count;
  elsif p_table_name = 'transactions' then
    if exists (
      select 1 from public.payments p
      where p.transaction_id = p_record_id and p.user_id = current_user_id
    ) then
      raise exception 'A transaction with payment history cannot be deleted.';
    end if;
    insert into public.sync_tombstones (user_id, table_name, record_id)
    select current_user_id, 'reminders', r.id
    from public.reminders r
    where r.transaction_id = p_record_id and r.user_id = current_user_id
    on conflict (user_id, table_name, record_id) do nothing;
    insert into public.sync_tombstones (user_id, table_name, record_id)
    select current_user_id, 'transaction_reminder_preferences', p.transaction_id
    from public.transaction_reminder_preferences p
    where p.transaction_id = p_record_id and p.user_id = current_user_id
    on conflict (user_id, table_name, record_id) do nothing;
    insert into public.sync_tombstones (user_id, table_name, record_id)
    select current_user_id, 'message_history', m.id
    from public.message_history m
    where m.transaction_id = p_record_id and m.user_id = current_user_id
    on conflict (user_id, table_name, record_id) do nothing;
    delete from public.transactions
    where id = p_record_id and user_id = current_user_id;
    get diagnostics deleted_count = row_count;
  elsif p_table_name = 'reminders' then
    delete from public.reminders
    where id = p_record_id and user_id = current_user_id and status = 'pending';
    get diagnostics deleted_count = row_count;
  elsif p_table_name = 'reminder_rules' then
    delete from public.reminder_rules
    where id = p_record_id and user_id = current_user_id;
    get diagnostics deleted_count = row_count;
  elsif p_table_name = 'person_reminder_preferences' then
    delete from public.person_reminder_preferences
    where person_id = p_record_id and user_id = current_user_id;
    get diagnostics deleted_count = row_count;
  elsif p_table_name = 'transaction_reminder_preferences' then
    delete from public.transaction_reminder_preferences
    where transaction_id = p_record_id and user_id = current_user_id;
    get diagnostics deleted_count = row_count;
  elsif p_table_name = 'message_history' then
    delete from public.message_history
    where id = p_record_id and user_id = current_user_id;
    get diagnostics deleted_count = row_count;
  end if;

  if p_table_name <> 'payments' and coalesce(deleted_count, 0) = 0 then
    raise exception 'This record could not be found in your account.';
  end if;

  insert into public.sync_tombstones (user_id, table_name, record_id)
  values (current_user_id, p_table_name, p_record_id)
  on conflict (user_id, table_name, record_id) do nothing;
  return true;
end;
$$;

revoke all on function public.delete_sync_record(text, uuid) from public, anon;
grant execute on function public.delete_sync_record(text, uuid) to authenticated;

create function public.sync_update_payment(
  p_payment_id uuid,
  p_expected jsonb,
  p_payment_amount numeric,
  p_payment_date date,
  p_payment_method text,
  p_reference_number text,
  p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  payment_transaction_id uuid;
  existing_payment jsonb;
begin
  if current_user_id is null then
    raise exception 'Sign in before synchronizing payments.';
  end if;

  select p.transaction_id
  into payment_transaction_id
  from public.payments p
  where p.id = p_payment_id and p.user_id = current_user_id;
  if not found then
    raise exception 'This payment could not be found in your account.';
  end if;

  perform 1
  from public.transactions t
  where t.id = payment_transaction_id and t.user_id = current_user_id
  for update;
  if not found then
    raise exception 'The transaction for this payment could not be found.';
  end if;

  select pg_catalog.to_jsonb(p)
  into existing_payment
  from public.payments p
  where p.id = p_payment_id and p.user_id = current_user_id
  for update;
  if not found then
    raise exception 'This payment could not be found in your account.';
  end if;
  if existing_payment is distinct from p_expected then
    raise exception 'SYNC_CONFLICT: This payment changed on another device.';
  end if;

  update public.payments
  set payment_amount = p_payment_amount,
      payment_date = p_payment_date,
      payment_method = p_payment_method,
      reference_number = p_reference_number,
      notes = p_notes
  where id = p_payment_id and user_id = current_user_id;

  return p_payment_id;
end;
$$;

revoke all on function public.sync_update_payment(uuid, jsonb, numeric, date, text, text, text) from public, anon;
grant execute on function public.sync_update_payment(uuid, jsonb, numeric, date, text, text, text) to authenticated;

create function public.create_payment_with_id(
  p_payment_id uuid,
  p_transaction_id uuid,
  p_payment_amount numeric,
  p_payment_date date,
  p_payment_method text,
  p_reference_number text,
  p_notes text,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  transaction_amount numeric;
  transaction_date date;
  existing_payments numeric;
  existing_payment public.payments%rowtype;
  normalized_method text := nullif(pg_catalog.btrim(p_payment_method), '');
  normalized_reference text := nullif(pg_catalog.btrim(p_reference_number), '');
  normalized_notes text := nullif(pg_catalog.btrim(p_notes), '');
begin
  if current_user_id is null then
    raise exception 'Sign in before recording a payment.';
  end if;
  if p_payment_id is null or p_idempotency_key is null then
    raise exception 'A stable payment identifier is required.';
  end if;
  if p_payment_amount is null or p_payment_amount <= 0
    or p_payment_amount > 9999999999.99
    or p_payment_amount <> pg_catalog.round(p_payment_amount, 2)
  then
    raise exception 'Payment amount must be greater than zero and at most 9,999,999,999.99 with two decimal places.';
  end if;
  if normalized_method is null or normalized_method not in ('Cash', 'Bank Transfer', 'eSewa', 'Khalti', 'Other') then
    raise exception 'Choose a supported payment method.';
  end if;
  if normalized_reference is not null and char_length(normalized_reference) > 120 then
    raise exception 'Reference number must be 120 characters or fewer.';
  end if;

  select p.*
  into existing_payment
  from public.payments p
  where p.user_id = current_user_id
    and p.idempotency_key = p_idempotency_key;
  if found then
    if existing_payment.id <> p_payment_id
      or existing_payment.transaction_id is distinct from p_transaction_id
      or existing_payment.payment_amount is distinct from p_payment_amount
      or existing_payment.payment_date is distinct from p_payment_date
      or existing_payment.payment_method is distinct from normalized_method
      or existing_payment.reference_number is distinct from normalized_reference
      or existing_payment.notes is distinct from normalized_notes
    then
      raise exception 'SYNC_CONFLICT: This payment request identifier already has different data.';
    end if;
    return existing_payment.id;
  end if;

  select t.amount, t.transaction_date
  into transaction_amount, transaction_date
  from public.transactions t
  where t.id = p_transaction_id and t.user_id = current_user_id
  for update;
  if not found then
    raise exception 'This transaction could not be found in your account.';
  end if;
  if p_payment_date is null or p_payment_date < transaction_date then
    raise exception 'Choose a payment date on or after the transaction date.';
  end if;

  select coalesce(pg_catalog.sum(p.payment_amount), 0::numeric)
  into existing_payments
  from public.payments p
  where p.transaction_id = p_transaction_id and p.user_id = current_user_id;
  if existing_payments + p_payment_amount > transaction_amount then
    raise exception 'Payment amount exceeds the remaining balance.';
  end if;

  insert into public.payments (
    id, user_id, transaction_id, payment_amount, payment_date,
    payment_method, reference_number, notes, idempotency_key
  )
  values (
    p_payment_id, current_user_id, p_transaction_id, p_payment_amount, p_payment_date,
    normalized_method, normalized_reference, normalized_notes, p_idempotency_key
  )
  on conflict do nothing;

  select p.*
  into existing_payment
  from public.payments p
  where p.user_id = current_user_id and p.idempotency_key = p_idempotency_key;
  if not found
    or existing_payment.id <> p_payment_id
    or existing_payment.transaction_id is distinct from p_transaction_id
    or existing_payment.payment_amount is distinct from p_payment_amount
    or existing_payment.payment_date is distinct from p_payment_date
    or existing_payment.payment_method is distinct from normalized_method
    or existing_payment.reference_number is distinct from normalized_reference
    or existing_payment.notes is distinct from normalized_notes
  then
    raise exception 'SYNC_CONFLICT: This payment identifier already has different data.';
  end if;
  return existing_payment.id;
end;
$$;

revoke all on function public.create_payment_with_id(uuid, uuid, numeric, date, text, text, text, uuid) from public, anon;
grant execute on function public.create_payment_with_id(uuid, uuid, numeric, date, text, text, text, uuid) to authenticated;

create function public.sync_message_history(
  p_id uuid,
  p_person_id uuid,
  p_transaction_id uuid,
  p_payment_id uuid,
  p_reminder_id uuid,
  p_message_type text,
  p_message_content text,
  p_recipient_phone text,
  p_delivery_status text,
  p_api_message_id text,
  p_failure_reason text,
  p_attempt_count integer,
  p_idempotency_key uuid,
  p_sent_at timestamptz,
  p_delivered_at timestamptz,
  p_read_at timestamptz,
  p_created_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  existing public.message_history%rowtype;
begin
  if current_user_id is null then
    raise exception 'Sign in before synchronizing message history.';
  end if;
  if p_idempotency_key is null or p_message_content is null
    or pg_catalog.right(p_message_content, pg_catalog.char_length('By LEN_DEN Money Manager')) <> 'By LEN_DEN Money Manager'
  then
    raise exception 'The LEN_DEN message footer and a stable message identifier are required.';
  end if;

  insert into public.message_history (
    id, user_id, person_id, transaction_id, payment_id, reminder_id,
    message_type, message_content, recipient_phone, delivery_status,
    api_message_id, failure_reason, attempt_count, idempotency_key,
    sent_at, delivered_at, read_at, created_at
  )
  values (
    p_id, current_user_id, p_person_id, p_transaction_id, p_payment_id, p_reminder_id,
    p_message_type, p_message_content, p_recipient_phone, p_delivery_status,
    p_api_message_id, p_failure_reason, p_attempt_count, p_idempotency_key,
    p_sent_at, p_delivered_at, p_read_at, p_created_at
  )
  on conflict (user_id, idempotency_key) do nothing;

  select m.*
  into existing
  from public.message_history m
  where m.user_id = current_user_id
    and m.idempotency_key = p_idempotency_key;

  if not found or existing.id <> p_id
    or existing.person_id <> p_person_id
    or existing.transaction_id is distinct from p_transaction_id
    or existing.payment_id is distinct from p_payment_id
    or existing.reminder_id is distinct from p_reminder_id
    or existing.message_type <> p_message_type
    or existing.message_content <> p_message_content
    or existing.recipient_phone <> p_recipient_phone
  then
    raise exception 'SYNC_CONFLICT: This message identifier already has different data.';
  end if;
  return existing.id;
end;
$$;

revoke all on function public.sync_message_history(uuid, uuid, uuid, uuid, uuid, text, text, text, text, text, text, integer, uuid, timestamptz, timestamptz, timestamptz, timestamptz) from public, anon;
grant execute on function public.sync_message_history(uuid, uuid, uuid, uuid, uuid, text, text, text, text, text, text, integer, uuid, timestamptz, timestamptz, timestamptz, timestamptz) to authenticated;

create table public.sync_conflict_resolutions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  table_name text not null,
  record_id text not null,
  resolution text not null check (resolution in ('local', 'server')),
  local_snapshot jsonb not null,
  server_snapshot jsonb not null,
  resolved_at timestamptz not null default now(),
  constraint sync_conflict_resolutions_table_check check (
    table_name in (
      'profiles', 'user_settings', 'people', 'transactions', 'payments',
      'reminders', 'reminder_rules', 'person_reminder_preferences',
      'transaction_reminder_preferences', 'message_history'
    )
  )
);

alter table public.sync_conflict_resolutions enable row level security;
create policy "Users can read their own sync conflict audit"
  on public.sync_conflict_resolutions for select to authenticated
  using ((select auth.uid()) = user_id);
revoke all on table public.sync_conflict_resolutions from public, anon, authenticated;
grant select on table public.sync_conflict_resolutions to authenticated;

create function public.record_sync_conflict_resolution(
  p_table_name text,
  p_record_id text,
  p_resolution text,
  p_local_snapshot jsonb,
  p_server_snapshot jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  audit_id uuid;
begin
  if current_user_id is null then
    raise exception 'Sign in before recording a conflict resolution.';
  end if;
  if p_table_name not in (
    'profiles', 'user_settings', 'people', 'transactions', 'payments',
    'reminders', 'reminder_rules', 'person_reminder_preferences',
    'transaction_reminder_preferences', 'message_history'
  ) or p_record_id is null or char_length(p_record_id) > 200
    or p_resolution not in ('local', 'server')
    or pg_catalog.jsonb_typeof(p_local_snapshot) <> 'object'
    or pg_catalog.jsonb_typeof(p_server_snapshot) <> 'object'
    or pg_catalog.octet_length(p_local_snapshot::text) > 100000
    or pg_catalog.octet_length(p_server_snapshot::text) > 100000
  then
    raise exception 'Invalid synchronization conflict-resolution details.';
  end if;
  if p_local_snapshot ->> 'user_id' is distinct from current_user_id::text then
    raise exception 'The local conflict record does not belong to this account.';
  end if;
  if p_server_snapshot ? 'user_id'
    and p_server_snapshot ->> 'user_id' is distinct from current_user_id::text
  then
    raise exception 'The server conflict record does not belong to this account.';
  end if;
  if p_table_name = 'profiles'
    and (p_local_snapshot ->> 'id' is distinct from current_user_id::text
      or (p_server_snapshot ? 'id' and p_server_snapshot ->> 'id' is distinct from current_user_id::text))
  then
    raise exception 'The profile conflict record does not belong to this account.';
  end if;

  insert into public.sync_conflict_resolutions (
    user_id, table_name, record_id, resolution, local_snapshot, server_snapshot
  )
  values (
    current_user_id, p_table_name, p_record_id, p_resolution, p_local_snapshot, p_server_snapshot
  )
  returning id into audit_id;
  return audit_id;
end;
$$;

revoke all on function public.record_sync_conflict_resolution(text, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.record_sync_conflict_resolution(text, text, text, jsonb, jsonb) to authenticated;

commit;
