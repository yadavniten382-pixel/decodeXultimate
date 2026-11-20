alter table public.transactions
  drop constraint transactions_person_owner_fk;

alter table public.transactions
  add constraint transactions_person_owner_fk
  foreign key (person_id, user_id)
  references public.people (id, user_id)
  on delete no action
  deferrable initially deferred;

create or replace function public.get_people_summaries(
  p_search text default '',
  p_activity text default 'all',
  p_sort text default 'alphabetical',
  p_page integer default 1,
  p_page_size integer default 25,
  p_person_id uuid default null
)
returns table (
  id uuid,
  user_id uuid,
  full_name text,
  phone text,
  address text,
  notes text,
  created_at timestamptz,
  updated_at timestamptz,
  total_lent numeric,
  total_borrowed numeric,
  total_received numeric,
  total_paid numeric,
  remaining_receivable numeric,
  remaining_payable numeric,
  last_transaction_date date,
  total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with target_people as (
    select p.id, p.user_id, p.full_name, p.phone, p.address, p.notes, p.created_at, p.updated_at
    from public.people p
    where p.user_id = (select auth.uid())
      and (p_person_id is null or p.id = p_person_id)
      and (
        nullif(pg_catalog.btrim(p_search), '') is null
        or pg_catalog.strpos(pg_catalog.lower(p.full_name), pg_catalog.lower(pg_catalog.btrim(p_search))) > 0
        or pg_catalog.strpos(pg_catalog.lower(coalesce(p.phone, '')), pg_catalog.lower(pg_catalog.btrim(p_search))) > 0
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
  transaction_totals as (
    select
      t.person_id,
      coalesce(pg_catalog.sum(t.amount) filter (where t.transaction_type = 'lent'), 0::numeric) as total_lent,
      coalesce(pg_catalog.sum(t.amount) filter (where t.transaction_type = 'borrowed'), 0::numeric) as total_borrowed,
      pg_catalog.max(t.transaction_date) as last_transaction_date
    from public.transactions t
    join target_people p on p.id = t.person_id
    where t.user_id = (select auth.uid())
    group by t.person_id
  ),
  payment_totals as (
    select
      t.person_id,
      coalesce(pg_catalog.sum(pay.payment_amount) filter (where t.transaction_type = 'lent'), 0::numeric) as total_received,
      coalesce(pg_catalog.sum(pay.payment_amount) filter (where t.transaction_type = 'borrowed'), 0::numeric) as total_paid
    from public.payments pay
    join public.transactions t
      on t.id = pay.transaction_id
      and t.user_id = pay.user_id
    join target_people p on p.id = t.person_id
    where pay.user_id = (select auth.uid())
    group by t.person_id
  ),
  summarized as (
    select
      p.*,
      coalesce(tt.total_lent, 0::numeric) as total_lent,
      coalesce(tt.total_borrowed, 0::numeric) as total_borrowed,
      coalesce(pt.total_received, 0::numeric) as total_received,
      coalesce(pt.total_paid, 0::numeric) as total_paid,
      greatest(0::numeric, coalesce(tt.total_lent, 0::numeric) - coalesce(pt.total_received, 0::numeric)) as remaining_receivable,
      greatest(0::numeric, coalesce(tt.total_borrowed, 0::numeric) - coalesce(pt.total_paid, 0::numeric)) as remaining_payable,
      tt.last_transaction_date
    from target_people p
    left join transaction_totals tt on tt.person_id = p.id
    left join payment_totals pt on pt.person_id = p.id
  ),
  filtered as (
    select s.*
    from summarized s
    where p_activity not in ('lent', 'borrowed')
      or (p_activity = 'lent' and s.total_lent > 0)
      or (p_activity = 'borrowed' and s.total_borrowed > 0)
  )
  select
    f.id,
    f.user_id,
    f.full_name,
    f.phone,
    f.address,
    f.notes,
    f.created_at,
    f.updated_at,
    f.total_lent,
    f.total_borrowed,
    f.total_received,
    f.total_paid,
    f.remaining_receivable,
    f.remaining_payable,
    f.last_transaction_date,
    pg_catalog.count(*) over () as total_count
  from filtered f
  order by
    case when p_sort = 'outstanding' then greatest(f.remaining_receivable, f.remaining_payable) end desc nulls last,
    case when p_sort <> 'outstanding' then pg_catalog.lower(f.full_name) end asc,
    f.id asc
  limit least(greatest(coalesce(p_page_size, 25), 1), 100)
  offset (
    (greatest(coalesce(p_page, 1), 1)::bigint - 1)
    * least(greatest(coalesce(p_page_size, 25), 1), 100)::bigint
  );
$$;

create or replace function public.get_people_dashboard_summary()
returns table (
  total_people bigint,
  people_with_receivable bigint,
  people_with_payable bigint,
  recent_person_id uuid,
  recent_person_full_name text,
  recent_person_phone text,
  recent_person_created_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  with transaction_totals as (
    select
      t.person_id,
      coalesce(pg_catalog.sum(t.amount) filter (where t.transaction_type = 'lent'), 0::numeric) as total_lent,
      coalesce(pg_catalog.sum(t.amount) filter (where t.transaction_type = 'borrowed'), 0::numeric) as total_borrowed
    from public.transactions t
    where t.user_id = (select auth.uid())
    group by t.person_id
  ),
  payment_totals as (
    select
      t.person_id,
      coalesce(pg_catalog.sum(pay.payment_amount) filter (where t.transaction_type = 'lent'), 0::numeric) as total_received,
      coalesce(pg_catalog.sum(pay.payment_amount) filter (where t.transaction_type = 'borrowed'), 0::numeric) as total_paid
    from public.payments pay
    join public.transactions t
      on t.id = pay.transaction_id
      and t.user_id = pay.user_id
    where pay.user_id = (select auth.uid())
    group by t.person_id
  ),
  summarized as (
    select
      p.id,
      p.full_name,
      p.phone,
      p.created_at,
      greatest(0::numeric, coalesce(tt.total_lent, 0::numeric) - coalesce(pt.total_received, 0::numeric)) as remaining_receivable,
      greatest(0::numeric, coalesce(tt.total_borrowed, 0::numeric) - coalesce(pt.total_paid, 0::numeric)) as remaining_payable
    from public.people p
    left join transaction_totals tt on tt.person_id = p.id
    left join payment_totals pt on pt.person_id = p.id
    where p.user_id = (select auth.uid())
  ),
  counts as (
    select
      pg_catalog.count(*) as total_people,
      pg_catalog.count(*) filter (where s.remaining_receivable > 0) as people_with_receivable,
      pg_catalog.count(*) filter (where s.remaining_payable > 0) as people_with_payable
    from summarized s
  )
  select
    c.total_people,
    c.people_with_receivable,
    c.people_with_payable,
    recent.id,
    recent.full_name,
    recent.phone,
    recent.created_at
  from counts c
  left join lateral (
    select s.id, s.full_name, s.phone, s.created_at
    from summarized s
    order by s.created_at desc, s.id
    limit 5
  ) recent on true;
$$;

create or replace function public.get_person_payments(
  p_person_id uuid,
  p_page integer default 1,
  p_page_size integer default 25
)
returns table (
  id uuid,
  transaction_id uuid,
  transaction_type public.transaction_type,
  description text,
  payment_amount numeric,
  payment_date date,
  payment_method text,
  notes text,
  created_at timestamptz,
  total_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    pay.id,
    t.id,
    t.transaction_type,
    t.description,
    pay.payment_amount,
    pay.payment_date,
    pay.payment_method,
    pay.notes,
    pay.created_at,
    pg_catalog.count(*) over () as total_count
  from public.payments pay
  join public.transactions t
    on t.id = pay.transaction_id
    and t.user_id = pay.user_id
  join public.people p
    on p.id = t.person_id
    and p.user_id = t.user_id
  where pay.user_id = (select auth.uid())
    and p.id = p_person_id
  order by pay.payment_date desc, pay.created_at desc, pay.id
  limit least(greatest(coalesce(p_page_size, 25), 1), 100)
  offset (
    (greatest(coalesce(p_page, 1), 1)::bigint - 1)
    * least(greatest(coalesce(p_page_size, 25), 1), 100)::bigint
  );
$$;

revoke all on function public.get_people_summaries(text, text, text, integer, integer, uuid) from public, anon;
revoke all on function public.get_people_dashboard_summary() from public, anon;
revoke all on function public.get_person_payments(uuid, integer, integer) from public, anon;
grant execute on function public.get_people_summaries(text, text, text, integer, integer, uuid) to authenticated;
grant execute on function public.get_people_dashboard_summary() to authenticated;
grant execute on function public.get_person_payments(uuid, integer, integer) to authenticated;
