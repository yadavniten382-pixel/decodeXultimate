alter table public.payments
  drop constraint payments_transaction_owner_fk;

alter table public.payments
  add constraint payments_transaction_owner_fk
  foreign key (transaction_id, user_id)
  references public.transactions (id, user_id)
  on delete no action;

create function public.enforce_payment_balance()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  transaction_amount numeric;
  transaction_date date;
  existing_payments numeric;
begin
  if tg_op = 'UPDATE' and (
    new.transaction_id is distinct from old.transaction_id
    or new.user_id is distinct from old.user_id
  ) then
    raise exception 'A payment cannot be moved to another transaction.';
  end if;

  select t.amount, t.transaction_date
  into transaction_amount, transaction_date
  from public.transactions t
  where t.id = new.transaction_id
    and t.user_id = new.user_id
  for update;

  if not found then
    raise exception 'The transaction for this payment could not be found.';
  end if;

  if new.payment_date < transaction_date then
    raise exception 'A payment date cannot be before the transaction date.';
  end if;

  select coalesce(pg_catalog.sum(p.payment_amount), 0::numeric)
  into existing_payments
  from public.payments p
  where p.transaction_id = new.transaction_id
    and p.user_id = new.user_id
    and (tg_op <> 'UPDATE' or p.id <> new.id);

  if existing_payments + new.payment_amount > transaction_amount then
    raise exception 'This payment is greater than the remaining balance.';
  end if;

  return new;
end;
$$;

create trigger payments_enforce_balance
  before insert or update on public.payments
  for each row execute function public.enforce_payment_balance();

create function public.enforce_transaction_amount()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  existing_payments numeric;
begin
  if new.amount < old.amount then
    select coalesce(pg_catalog.sum(p.payment_amount), 0::numeric)
    into existing_payments
    from public.payments p
    where p.transaction_id = old.id
      and p.user_id = old.user_id;

    if new.amount < existing_payments then
      raise exception 'The amount cannot be less than payments already recorded.';
    end if;
  end if;

  return new;
end;
$$;

create trigger transactions_enforce_amount
  before update of amount on public.transactions
  for each row execute function public.enforce_transaction_amount();

create function public.enforce_transaction_history()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.transaction_type is distinct from old.transaction_type
    and exists (
      select 1
      from public.payments p
      where p.transaction_id = old.id
        and p.user_id = old.user_id
    )
  then
    raise exception 'A transaction with payment history cannot change its direction.';
  end if;

  if new.transaction_date > old.transaction_date
    and exists (
      select 1
      from public.payments p
      where p.transaction_id = old.id
        and p.user_id = old.user_id
        and p.payment_date < new.transaction_date
    )
  then
    raise exception 'The transaction date cannot be after a payment already recorded.';
  end if;

  return new;
end;
$$;

create trigger transactions_enforce_history
  before update of transaction_type, transaction_date on public.transactions
  for each row execute function public.enforce_transaction_history();

create function public.create_payment(
  p_transaction_id uuid,
  p_payment_amount numeric,
  p_payment_date date,
  p_payment_method text,
  p_notes text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  transaction_amount numeric;
  transaction_date date;
  existing_payments numeric;
  created_payment_id uuid;
  current_user_id uuid;
begin
  current_user_id := (select auth.uid());

  select t.amount, t.transaction_date
  into transaction_amount, transaction_date
  from public.transactions t
  where t.id = p_transaction_id
    and t.user_id = current_user_id
  for update;

  if not found then
    raise exception 'This transaction could not be found in your account.';
  end if;

  if p_payment_date is not null and p_payment_date < transaction_date then
    raise exception 'A payment date cannot be before the transaction date.';
  end if;

  select coalesce(pg_catalog.sum(p.payment_amount), 0::numeric)
  into existing_payments
  from public.payments p
  where p.transaction_id = p_transaction_id
    and p.user_id = current_user_id;

  if p_payment_amount <= 0 or existing_payments + p_payment_amount > transaction_amount then
    raise exception 'This payment is greater than the remaining balance.';
  end if;

  insert into public.payments (
    user_id,
    transaction_id,
    payment_amount,
    payment_date,
    payment_method,
    notes
  )
  values (
    current_user_id,
    p_transaction_id,
    p_payment_amount,
    coalesce(p_payment_date, current_date),
    nullif(pg_catalog.btrim(p_payment_method), ''),
    nullif(pg_catalog.btrim(p_notes), '')
  )
  returning id into created_payment_id;

  return created_payment_id;
end;
$$;

create function public.get_managed_transactions(
  p_type public.transaction_type default null,
  p_status text default 'all',
  p_search text default '',
  p_date_from date default null,
  p_date_to date default null,
  p_person_id uuid default null,
  p_amount_min numeric default null,
  p_amount_max numeric default null,
  p_sort text default 'date_desc',
  p_page integer default 1,
  p_page_size integer default 25
)
returns table (
  id uuid,
  user_id uuid,
  person_id uuid,
  transaction_type public.transaction_type,
  amount numeric,
  description text,
  transaction_date date,
  due_date date,
  notes text,
  created_at timestamptz,
  person_name text,
  phone text,
  amount_repaid numeric,
  remaining_balance numeric,
  status text,
  total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with scoped as (
    select
      t.id,
      t.user_id,
      t.person_id,
      t.transaction_type,
      t.amount,
      t.description,
      t.transaction_date,
      t.due_date,
      t.notes,
      t.created_at,
      p.full_name as person_name,
      p.phone,
      coalesce(pay.total_paid, 0::numeric) as amount_repaid,
      greatest(0::numeric, t.amount - coalesce(pay.total_paid, 0::numeric)) as remaining_balance,
      case
        when coalesce(pay.total_paid, 0::numeric) >= t.amount then 'completed'
        when t.due_date < current_date then 'overdue'
        when coalesce(pay.total_paid, 0::numeric) > 0 then 'partially_paid'
        else 'pending'
      end as status
    from public.transactions t
    join public.people p
      on p.id = t.person_id
      and p.user_id = t.user_id
    left join lateral (
      select pg_catalog.sum(pay.payment_amount) as total_paid
      from public.payments pay
      where pay.transaction_id = t.id
        and pay.user_id = t.user_id
    ) pay on true
    where t.user_id = (select auth.uid())
      and (p_type is null or t.transaction_type = p_type)
      and (p_person_id is null or t.person_id = p_person_id)
      and (p_date_from is null or t.transaction_date >= p_date_from)
      and (p_date_to is null or t.transaction_date <= p_date_to)
      and (p_amount_min is null or t.amount >= p_amount_min)
      and (p_amount_max is null or t.amount <= p_amount_max)
      and (
        nullif(pg_catalog.btrim(p_search), '') is null
        or pg_catalog.strpos(pg_catalog.lower(p.full_name), pg_catalog.lower(pg_catalog.btrim(p_search))) > 0
        or pg_catalog.strpos(pg_catalog.lower(coalesce(p.phone, '')), pg_catalog.lower(pg_catalog.btrim(p_search))) > 0
        or pg_catalog.strpos(pg_catalog.lower(t.description), pg_catalog.lower(pg_catalog.btrim(p_search))) > 0
        or pg_catalog.strpos(pg_catalog.lower(t.id::text), pg_catalog.lower(pg_catalog.btrim(p_search))) > 0
        or (
          pg_catalog.btrim(p_search) ~ '^[+0-9(). -]+$'
          and nullif(pg_catalog.regexp_replace(pg_catalog.btrim(p_search), '[^0-9]', '', 'g'), '') is not null
          and pg_catalog.strpos(
            pg_catalog.regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g'),
            pg_catalog.regexp_replace(pg_catalog.btrim(p_search), '[^0-9]', '', 'g')
          ) > 0
        )
      )
  ),
  filtered as (
    select s.*
    from scoped s
    where p_status = 'all'
      or s.status = p_status
  )
  select
    f.id,
    f.user_id,
    f.person_id,
    f.transaction_type,
    f.amount,
    f.description,
    f.transaction_date,
    f.due_date,
    f.notes,
    f.created_at,
    f.person_name,
    f.phone,
    f.amount_repaid,
    f.remaining_balance,
    f.status,
    pg_catalog.count(*) over () as total_count
  from filtered f
  order by
    case when p_sort = 'date_asc' then f.transaction_date end asc nulls last,
    case when p_sort = 'amount_desc' then f.amount end desc nulls last,
    case when p_sort = 'amount_asc' then f.amount end asc nulls last,
    case when p_sort = 'due_asc' then f.due_date end asc nulls last,
    case when p_sort = 'name_asc' then pg_catalog.lower(f.person_name) end asc nulls last,
    case when p_sort not in ('date_asc', 'amount_desc', 'amount_asc', 'due_asc', 'name_asc') then f.transaction_date end desc nulls last,
    f.created_at desc,
    f.id
  limit least(greatest(coalesce(p_page_size, 25), 1), 100)
  offset (
    (greatest(coalesce(p_page, 1), 1)::bigint - 1)
    * least(greatest(coalesce(p_page_size, 25), 1), 100)::bigint
  );
$$;

create function public.get_transaction_management_summary(
  p_type public.transaction_type
)
returns table (
  total_amount numeric,
  total_repaid numeric,
  total_outstanding numeric,
  transaction_count bigint,
  overdue_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    coalesce(pg_catalog.sum(t.amount), 0::numeric),
    coalesce(pg_catalog.sum(coalesce(pay.total_paid, 0::numeric)), 0::numeric),
    coalesce(pg_catalog.sum(greatest(0::numeric, t.amount - coalesce(pay.total_paid, 0::numeric))), 0::numeric),
    pg_catalog.count(*)::bigint,
    pg_catalog.count(*) filter (
      where t.due_date < current_date
        and coalesce(pay.total_paid, 0::numeric) < t.amount
    )::bigint
  from public.transactions t
  left join lateral (
    select pg_catalog.sum(p.payment_amount) as total_paid
    from public.payments p
    where p.transaction_id = t.id
      and p.user_id = t.user_id
  ) pay on true
  where t.user_id = (select auth.uid())
    and t.transaction_type = p_type;
$$;

revoke all on function public.enforce_payment_balance() from public, anon, authenticated;
revoke all on function public.enforce_transaction_amount() from public, anon, authenticated;
revoke all on function public.enforce_transaction_history() from public, anon, authenticated;
revoke all on function public.create_payment(uuid, numeric, date, text, text) from public, anon;
revoke all on function public.get_managed_transactions(
  public.transaction_type, text, text, date, date, uuid, numeric, numeric, text, integer, integer
) from public, anon;
revoke all on function public.get_transaction_management_summary(public.transaction_type) from public, anon;
grant execute on function public.create_payment(uuid, numeric, date, text, text) to authenticated;
grant execute on function public.get_managed_transactions(
  public.transaction_type, text, text, date, date, uuid, numeric, numeric, text, integer, integer
) to authenticated;
grant execute on function public.get_transaction_management_summary(public.transaction_type) to authenticated;

drop policy payments_delete_own on public.payments;
revoke delete on public.payments from authenticated;
