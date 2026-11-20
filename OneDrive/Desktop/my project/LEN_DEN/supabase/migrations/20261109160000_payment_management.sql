create sequence public.payment_receipt_number_seq;

alter table public.payments
  add column if not exists reference_number text,
  add column receipt_number text,
  add column idempotency_key uuid not null default gen_random_uuid();

with numbered_payments as (
  select
    p.id,
    'LD-' || pg_catalog.to_char(p.created_at at time zone 'UTC', 'YYYYMMDD')
      || '-' || pg_catalog.nextval('public.payment_receipt_number_seq')::text as receipt_number
  from public.payments p
  order by p.created_at, p.id
)
update public.payments p
set receipt_number = numbered_payments.receipt_number
from numbered_payments
where numbered_payments.id = p.id;

alter table public.payments
  drop constraint if exists payments_reference_number_length_check,
  alter column receipt_number set default (
    'LD-' || pg_catalog.to_char(current_date, 'YYYYMMDD')
    || '-' || pg_catalog.nextval('public.payment_receipt_number_seq')::text
  ),
  alter column receipt_number set not null,
  add constraint payments_reference_number_length_check
    check (reference_number is null or char_length(reference_number) <= 120);

create unique index payments_receipt_number_idx on public.payments (receipt_number);
create unique index payments_user_idempotency_idx on public.payments (user_id, idempotency_key);

create table public.payment_audit (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  action text not null check (action in ('insert', 'update', 'delete')),
  old_record jsonb,
  new_record jsonb,
  created_at timestamptz not null default now()
);

create index payment_audit_user_created_idx on public.payment_audit (user_id, created_at desc);
alter table public.payment_audit enable row level security;

create policy payment_audit_select_own
  on public.payment_audit for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.payment_audit from anon, authenticated;
grant select on public.payment_audit to authenticated;

create function public.audit_payment_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.payment_audit (payment_id, user_id, actor_user_id, action, new_record)
    values (new.id, new.user_id, coalesce((select auth.uid()), new.user_id), 'insert', pg_catalog.to_jsonb(new));
    return new;
  elsif tg_op = 'UPDATE' then
    insert into public.payment_audit (payment_id, user_id, actor_user_id, action, old_record, new_record)
    values (new.id, new.user_id, coalesce((select auth.uid()), new.user_id), 'update', pg_catalog.to_jsonb(old), pg_catalog.to_jsonb(new));
    return new;
  end if;

  insert into public.payment_audit (payment_id, user_id, actor_user_id, action, old_record)
  values (old.id, old.user_id, coalesce((select auth.uid()), old.user_id), 'delete', pg_catalog.to_jsonb(old));
  return old;
end;
$$;

revoke all on function public.audit_payment_changes() from public, anon, authenticated;

create trigger payments_audit_changes
  after insert or update or delete on public.payments
  for each row execute function public.audit_payment_changes();

drop function public.create_payment(uuid, numeric, date, text, text);

create function public.create_payment(
  p_transaction_id uuid,
  p_payment_amount numeric,
  p_payment_date date,
  p_payment_method text,
  p_reference_number text default null,
  p_notes text default null,
  p_idempotency_key uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  transaction_amount numeric;
  transaction_date date;
  existing_payments numeric;
  created_payment_id uuid;
  current_user_id uuid;
  normalized_method text;
  normalized_reference text;
  normalized_notes text;
  existing_payment public.payments%rowtype;
begin
  current_user_id := (select auth.uid());
  normalized_method := nullif(pg_catalog.btrim(p_payment_method), '');
  normalized_reference := nullif(pg_catalog.btrim(p_reference_number), '');
  normalized_notes := nullif(pg_catalog.btrim(p_notes), '');

  if current_user_id is null then
    raise exception 'Sign in to record a payment.';
  end if;
  if p_payment_amount is null or p_payment_amount <= 0 then
    raise exception 'Payment amount must be greater than zero.';
  end if;
  if p_payment_amount > 9999999999.99 or p_payment_amount <> pg_catalog.round(p_payment_amount, 2) then
    raise exception 'Payment amount must be 9,999,999,999.99 or less with no more than two decimal places.';
  end if;
  if normalized_method not in ('Cash', 'Bank Transfer', 'eSewa', 'Khalti', 'Other') then
    raise exception 'Choose a supported payment method.';
  end if;
  if normalized_reference is not null and char_length(normalized_reference) > 120 then
    raise exception 'Reference number must be 120 characters or fewer.';
  end if;
  if p_idempotency_key is null then
    raise exception 'A payment request identifier is required.';
  end if;

  select p.*
  into existing_payment
  from public.payments p
  where p.user_id = current_user_id
    and p.idempotency_key = p_idempotency_key;

  if found then
    if existing_payment.transaction_id is distinct from p_transaction_id
      or existing_payment.payment_amount is distinct from p_payment_amount
      or existing_payment.payment_date is distinct from p_payment_date
      or existing_payment.payment_method is distinct from normalized_method
      or existing_payment.reference_number is distinct from normalized_reference
      or existing_payment.notes is distinct from normalized_notes then
      raise exception 'This payment request identifier was already used with different payment details.';
    end if;
    return existing_payment.id;
  end if;

  select t.amount, t.transaction_date
  into transaction_amount, transaction_date
  from public.transactions t
  where t.id = p_transaction_id
    and t.user_id = current_user_id
  for update;

  if not found then
    raise exception 'This transaction could not be found in your account.';
  end if;

  select p.*
  into existing_payment
  from public.payments p
  where p.user_id = current_user_id
    and p.idempotency_key = p_idempotency_key;

  if found then
    if existing_payment.transaction_id is distinct from p_transaction_id
      or existing_payment.payment_amount is distinct from p_payment_amount
      or existing_payment.payment_date is distinct from p_payment_date
      or existing_payment.payment_method is distinct from normalized_method
      or existing_payment.reference_number is distinct from normalized_reference
      or existing_payment.notes is distinct from normalized_notes then
      raise exception 'This payment request identifier was already used with different payment details.';
    end if;
    return existing_payment.id;
  end if;
  if p_payment_date is null or p_payment_date < transaction_date then
    raise exception 'Choose a payment date on or after the transaction date.';
  end if;

  select coalesce(pg_catalog.sum(p.payment_amount), 0::numeric)
  into existing_payments
  from public.payments p
  where p.transaction_id = p_transaction_id
    and p.user_id = current_user_id;

  if existing_payments + p_payment_amount > transaction_amount then
    raise exception 'Payment amount exceeds the remaining balance.';
  end if;

  insert into public.payments (
    user_id,
    transaction_id,
    payment_amount,
    payment_date,
    payment_method,
    reference_number,
    notes,
    idempotency_key
  )
  values (
    current_user_id,
    p_transaction_id,
    p_payment_amount,
    p_payment_date,
    normalized_method,
    normalized_reference,
    normalized_notes,
    p_idempotency_key
  )
  on conflict (user_id, idempotency_key) do nothing
  returning id into created_payment_id;

  if created_payment_id is null then
    select p.*
    into existing_payment
    from public.payments p
    where p.user_id = current_user_id
      and p.idempotency_key = p_idempotency_key;
    if not found
      or existing_payment.transaction_id is distinct from p_transaction_id
      or existing_payment.payment_amount is distinct from p_payment_amount
      or existing_payment.payment_date is distinct from p_payment_date
      or existing_payment.payment_method is distinct from normalized_method
      or existing_payment.reference_number is distinct from normalized_reference
      or existing_payment.notes is distinct from normalized_notes then
      raise exception 'This payment request identifier was already used with different payment details.';
    end if;
    created_payment_id := existing_payment.id;
  end if;

  return created_payment_id;
end;
$$;

create function public.update_payment(
  p_payment_id uuid,
  p_payment_amount numeric,
  p_payment_date date,
  p_payment_method text,
  p_reference_number text default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid;
  payment_transaction_id uuid;
  transaction_amount numeric;
  transaction_date date;
  existing_payments numeric;
  normalized_method text;
  normalized_reference text;
begin
  current_user_id := (select auth.uid());
  normalized_method := nullif(pg_catalog.btrim(p_payment_method), '');
  normalized_reference := nullif(pg_catalog.btrim(p_reference_number), '');

  if current_user_id is null then
    raise exception 'Sign in to edit a payment.';
  end if;
  if p_payment_amount is null or p_payment_amount <= 0 then
    raise exception 'Payment amount must be greater than zero.';
  end if;
  if p_payment_amount > 9999999999.99 or p_payment_amount <> pg_catalog.round(p_payment_amount, 2) then
    raise exception 'Payment amount must be 9,999,999,999.99 or less with no more than two decimal places.';
  end if;
  if normalized_method not in ('Cash', 'Bank Transfer', 'eSewa', 'Khalti', 'Other') then
    raise exception 'Choose a supported payment method.';
  end if;
  if normalized_reference is not null and char_length(normalized_reference) > 120 then
    raise exception 'Reference number must be 120 characters or fewer.';
  end if;

  select p.transaction_id
  into payment_transaction_id
  from public.payments p
  where p.id = p_payment_id
    and p.user_id = current_user_id;

  if not found then
    raise exception 'This payment could not be found in your account.';
  end if;

  select t.amount, t.transaction_date
  into transaction_amount, transaction_date
  from public.transactions t
  where t.id = payment_transaction_id
    and t.user_id = current_user_id
  for update;

  if not found then
    raise exception 'The transaction for this payment could not be found.';
  end if;

  perform 1
  from public.payments p
  where p.id = p_payment_id
    and p.user_id = current_user_id
  for update;
  if not found then
    raise exception 'This payment could not be found in your account.';
  end if;

  if p_payment_date is null or p_payment_date < transaction_date then
    raise exception 'Choose a payment date on or after the transaction date.';
  end if;

  select coalesce(pg_catalog.sum(p.payment_amount), 0::numeric)
  into existing_payments
  from public.payments p
  where p.transaction_id = payment_transaction_id
    and p.user_id = current_user_id
    and p.id <> p_payment_id;

  if existing_payments + p_payment_amount > transaction_amount then
    raise exception 'Payment amount exceeds the remaining balance.';
  end if;

  update public.payments
  set payment_amount = p_payment_amount,
      payment_date = p_payment_date,
      payment_method = normalized_method,
      reference_number = normalized_reference,
      notes = nullif(pg_catalog.btrim(p_notes), '')
  where id = p_payment_id
    and user_id = current_user_id;
  if not found then
    raise exception 'This payment could not be found in your account.';
  end if;

  return p_payment_id;
end;
$$;

create function public.delete_payment(p_payment_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid;
  payment_transaction_id uuid;
begin
  current_user_id := (select auth.uid());
  if current_user_id is null then
    raise exception 'Sign in to delete a payment.';
  end if;

  select p.transaction_id
  into payment_transaction_id
  from public.payments p
  where p.id = p_payment_id
    and p.user_id = current_user_id;

  if not found then
    raise exception 'This payment could not be found in your account.';
  end if;

  perform 1
  from public.transactions t
  where t.id = payment_transaction_id
    and t.user_id = current_user_id
  for update;

  if not found then
    raise exception 'The transaction for this payment could not be found.';
  end if;

  delete from public.payments
  where id = p_payment_id
    and user_id = current_user_id;
  if not found then
    raise exception 'This payment could not be found in your account.';
  end if;

  return p_payment_id;
end;
$$;

create function public.get_payment_history(
  p_person_id uuid default null,
  p_transaction_id uuid default null,
  p_search text default '',
  p_date_from date default null,
  p_date_to date default null,
  p_payment_method text default null,
  p_sort text default 'date_desc',
  p_page integer default 1,
  p_page_size integer default 50,
  p_payment_id uuid default null
)
returns table (
  id uuid,
  transaction_id uuid,
  person_id uuid,
  transaction_type public.transaction_type,
  description text,
  person_name text,
  phone text,
  original_amount numeric,
  payment_amount numeric,
  payment_date date,
  transaction_date date,
  payment_method text,
  reference_number text,
  receipt_number text,
  notes text,
  previous_paid numeric,
  total_paid_after numeric,
  remaining_balance numeric,
  created_at timestamptz,
  total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with ordered_payments as (
    select
      pay.id,
      pay.transaction_id,
      t.person_id,
      t.transaction_type,
      t.description,
      person.full_name as person_name,
      person.phone,
      t.amount as original_amount,
      pay.payment_amount,
      pay.payment_date,
      t.transaction_date,
      pay.payment_method,
      pay.reference_number,
      pay.receipt_number,
      pay.notes,
      coalesce(
        pg_catalog.sum(pay.payment_amount) over (
          partition by pay.transaction_id
          order by pay.payment_date, pay.created_at, pay.id
          rows between unbounded preceding and 1 preceding
        ),
        0::numeric
      ) as previous_paid,
      pay.created_at,
      t.user_id
    from public.payments pay
    join public.transactions t
      on t.id = pay.transaction_id
      and t.user_id = pay.user_id
    join public.people person
      on person.id = t.person_id
      and person.user_id = t.user_id
    where pay.user_id = (select auth.uid())
  ),
  summarized as (
    select
      ordered_payments.*,
      previous_paid + payment_amount as total_paid_after,
      greatest(0::numeric, original_amount - previous_paid - payment_amount) as remaining_balance
    from ordered_payments
  ),
  filtered as (
    select s.*
    from summarized s
    where (p_person_id is null or s.person_id = p_person_id)
      and (p_transaction_id is null or s.transaction_id = p_transaction_id)
      and (p_payment_id is null or s.id = p_payment_id)
      and (p_date_from is null or s.payment_date >= p_date_from)
      and (p_date_to is null or s.payment_date <= p_date_to)
      and (p_payment_method is null or s.payment_method = p_payment_method)
      and (
        nullif(pg_catalog.btrim(p_search), '') is null
        or pg_catalog.strpos(pg_catalog.lower(s.person_name), pg_catalog.lower(pg_catalog.btrim(p_search))) > 0
        or pg_catalog.strpos(pg_catalog.lower(coalesce(s.phone, '')), pg_catalog.lower(pg_catalog.btrim(p_search))) > 0
        or pg_catalog.strpos(pg_catalog.lower(s.description), pg_catalog.lower(pg_catalog.btrim(p_search))) > 0
        or pg_catalog.strpos(pg_catalog.lower(coalesce(s.reference_number, '')), pg_catalog.lower(pg_catalog.btrim(p_search))) > 0
        or pg_catalog.strpos(pg_catalog.lower(s.receipt_number), pg_catalog.lower(pg_catalog.btrim(p_search))) > 0
      )
  )
  select
    s.id,
    s.transaction_id,
    s.person_id,
    s.transaction_type,
    s.description,
    s.person_name,
    s.phone,
    s.original_amount,
    s.payment_amount,
    s.payment_date,
    s.transaction_date,
    s.payment_method,
    s.reference_number,
    s.receipt_number,
    s.notes,
    s.previous_paid,
    s.total_paid_after,
    s.remaining_balance,
    s.created_at,
    pg_catalog.count(*) over () as total_count
  from filtered s
  order by
    case when p_sort = 'date_asc' then s.payment_date end asc nulls last,
    case when p_sort = 'amount_desc' then s.payment_amount end desc nulls last,
    case when p_sort = 'amount_asc' then s.payment_amount end asc nulls last,
    case when p_sort not in ('date_asc', 'amount_desc', 'amount_asc') then s.payment_date end desc nulls last,
    s.created_at desc,
    s.id
  limit least(greatest(coalesce(p_page_size, 50), 1), 100)
  offset (
    (greatest(coalesce(p_page, 1), 1)::bigint - 1)
    * least(greatest(coalesce(p_page_size, 50), 1), 100)::bigint
  );
$$;

create function public.get_payment_receipt(p_payment_id uuid)
returns table (
  id uuid,
  transaction_id uuid,
  person_id uuid,
  transaction_type public.transaction_type,
  description text,
  person_name text,
  phone text,
  original_amount numeric,
  payment_amount numeric,
  payment_date date,
  transaction_date date,
  payment_method text,
  reference_number text,
  receipt_number text,
  notes text,
  previous_paid numeric,
  total_paid_after numeric,
  remaining_balance numeric,
  created_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    h.id,
    h.transaction_id,
    h.person_id,
    h.transaction_type,
    h.description,
    h.person_name,
    h.phone,
    h.original_amount,
    h.payment_amount,
    h.payment_date,
    h.transaction_date,
    h.payment_method,
    h.reference_number,
    h.receipt_number,
    h.notes,
    h.previous_paid,
    h.total_paid_after,
    h.remaining_balance,
    h.created_at
  from public.get_payment_history(
    p_person_id => null,
    p_transaction_id => null,
    p_search => '',
    p_date_from => null,
    p_date_to => null,
    p_payment_method => null,
    p_sort => 'date_desc',
    p_page => 1,
    p_page_size => 100,
    p_payment_id => p_payment_id
  ) h
  where h.id = p_payment_id;
$$;

revoke all on sequence public.payment_receipt_number_seq from public, anon, authenticated;
revoke all on function public.create_payment(uuid, numeric, date, text, text, text, uuid) from public, anon;
revoke all on function public.update_payment(uuid, numeric, date, text, text, text) from public, anon;
revoke all on function public.delete_payment(uuid) from public, anon;
revoke all on function public.get_payment_history(uuid, uuid, text, date, date, text, text, integer, integer, uuid) from public, anon;
revoke all on function public.get_payment_receipt(uuid) from public, anon;
grant execute on function public.create_payment(uuid, numeric, date, text, text, text, uuid) to authenticated;
grant execute on function public.update_payment(uuid, numeric, date, text, text, text) to authenticated;
grant execute on function public.delete_payment(uuid) to authenticated;
grant execute on function public.get_payment_history(uuid, uuid, text, date, date, text, text, integer, integer, uuid) to authenticated;
grant execute on function public.get_payment_receipt(uuid) to authenticated;

drop policy payments_insert_own on public.payments;
drop policy payments_update_own on public.payments;
revoke insert, update, delete on public.payments from authenticated;
grant select on public.payments to authenticated;
