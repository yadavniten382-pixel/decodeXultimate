begin;

create type public.personal_finance_entry_type as enum ('income', 'expense');
create type public.personal_finance_recurrence_frequency as enum ('weekly', 'monthly', 'yearly');

create table public.personal_finance_recurring_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  entry_type public.personal_finance_entry_type not null,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  source text,
  amount numeric(12, 2) not null check (amount > 0),
  category text not null check (char_length(btrim(category)) between 1 and 100),
  payment_method text not null default 'Other'
    check (char_length(btrim(payment_method)) between 1 and 80),
  description text check (description is null or char_length(description) <= 2000),
  frequency public.personal_finance_recurrence_frequency not null,
  starts_on date not null,
  next_occurrence date not null,
  ends_on date,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint personal_finance_recurring_rules_income_source_check
    check (entry_type <> 'income' or char_length(btrim(coalesce(source, ''))) between 1 and 120),
  constraint personal_finance_recurring_rules_dates_check
    check (ends_on is null or ends_on >= starts_on),
  constraint personal_finance_recurring_rules_id_user_unique unique (id, user_id)
);

create table public.personal_finance_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  entry_type public.personal_finance_entry_type not null,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  source text,
  amount numeric(12, 2) not null check (amount > 0),
  category text not null check (char_length(btrim(category)) between 1 and 100),
  entry_date date not null default current_date,
  payment_method text not null default 'Other'
    check (char_length(btrim(payment_method)) between 1 and 80),
  description text check (description is null or char_length(description) <= 2000),
  recurring_rule_id uuid,
  occurrence_date date,
  idempotency_key uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint personal_finance_entries_income_source_check
    check (entry_type <> 'income' or char_length(btrim(coalesce(source, ''))) between 1 and 120),
  constraint personal_finance_entries_rule_owner_fk
    foreign key (recurring_rule_id, user_id)
    references public.personal_finance_recurring_rules (id, user_id)
    on delete set null (recurring_rule_id),
  constraint personal_finance_entries_id_user_unique unique (id, user_id),
  constraint personal_finance_entries_user_idempotency_unique unique (user_id, idempotency_key)
);

create unique index personal_finance_entries_rule_occurrence_unique
  on public.personal_finance_entries (user_id, recurring_rule_id, occurrence_date)
  where recurring_rule_id is not null;

create table public.personal_finance_budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  category text not null check (char_length(btrim(category)) between 1 and 100),
  month_start date not null,
  amount numeric(12, 2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint personal_finance_budgets_month_start_check
    check (month_start = date_trunc('month', month_start)::date),
  constraint personal_finance_budgets_user_category_month_unique
    unique (user_id, category, month_start),
  constraint personal_finance_budgets_id_user_unique unique (id, user_id)
);

create table public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 160),
  target_amount numeric(12, 2) not null check (target_amount > 0),
  target_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint savings_goals_id_user_unique unique (id, user_id)
);

create table public.savings_goal_contributions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  goal_id uuid not null,
  amount numeric(12, 2) not null check (amount > 0),
  contribution_date date not null default current_date,
  notes text check (notes is null or char_length(notes) <= 1000),
  idempotency_key uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint savings_goal_contributions_goal_owner_fk
    foreign key (goal_id, user_id)
    references public.savings_goals (id, user_id)
    on delete cascade,
  constraint savings_goal_contributions_user_idempotency_unique
    unique (user_id, idempotency_key)
);

create index personal_finance_entries_user_date_idx
  on public.personal_finance_entries (user_id, entry_date desc);
create index personal_finance_entries_user_category_date_idx
  on public.personal_finance_entries (user_id, category, entry_date desc);
create index personal_finance_entries_recurring_rule_idx
  on public.personal_finance_entries (recurring_rule_id, user_id)
  where recurring_rule_id is not null;
create index personal_finance_recurring_rules_due_idx
  on public.personal_finance_recurring_rules (next_occurrence, user_id)
  where is_active;
create index personal_finance_budgets_user_month_idx
  on public.personal_finance_budgets (user_id, month_start desc);
create index savings_goals_user_created_idx
  on public.savings_goals (user_id, created_at desc);
create index savings_goal_contributions_goal_date_idx
  on public.savings_goal_contributions (goal_id, user_id, contribution_date desc);

create trigger personal_finance_entries_set_updated_at
  before update on public.personal_finance_entries
  for each row execute function public.set_updated_at();
create trigger personal_finance_recurring_rules_set_updated_at
  before update on public.personal_finance_recurring_rules
  for each row execute function public.set_updated_at();
create trigger personal_finance_budgets_set_updated_at
  before update on public.personal_finance_budgets
  for each row execute function public.set_updated_at();
create trigger savings_goals_set_updated_at
  before update on public.savings_goals
  for each row execute function public.set_updated_at();
create trigger savings_goal_contributions_set_updated_at
  before update on public.savings_goal_contributions
  for each row execute function public.set_updated_at();

alter table public.personal_finance_entries enable row level security;
alter table public.personal_finance_recurring_rules enable row level security;
alter table public.personal_finance_budgets enable row level security;
alter table public.savings_goals enable row level security;
alter table public.savings_goal_contributions enable row level security;

create policy personal_finance_entries_owner_access
  on public.personal_finance_entries for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy personal_finance_recurring_rules_owner_access
  on public.personal_finance_recurring_rules for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy personal_finance_budgets_owner_access
  on public.personal_finance_budgets for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy savings_goals_owner_access
  on public.savings_goals for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy savings_goal_contributions_owner_access
  on public.savings_goal_contributions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.personal_finance_entries, public.personal_finance_recurring_rules,
  public.personal_finance_budgets, public.savings_goals, public.savings_goal_contributions
  from anon;
grant select, insert, update, delete on public.personal_finance_entries,
  public.personal_finance_recurring_rules, public.personal_finance_budgets,
  public.savings_goals, public.savings_goal_contributions to authenticated;
grant usage on type public.personal_finance_entry_type,
  public.personal_finance_recurrence_frequency to authenticated;

alter table public.sync_tombstones
  drop constraint sync_tombstones_table_name_check,
  add constraint sync_tombstones_table_name_check
    check (table_name in (
      'people', 'transactions', 'payments', 'reminders', 'reminder_rules',
      'person_reminder_preferences', 'transaction_reminder_preferences', 'message_history',
      'personal_finance_entries', 'personal_finance_recurring_rules', 'personal_finance_budgets',
      'savings_goals', 'savings_goal_contributions'
    ));

alter table public.sync_conflict_resolutions
  drop constraint sync_conflict_resolutions_table_check,
  add constraint sync_conflict_resolutions_table_check
    check (table_name in (
      'profiles', 'user_settings', 'people', 'transactions', 'payments',
      'reminders', 'reminder_rules', 'person_reminder_preferences',
      'transaction_reminder_preferences', 'message_history',
      'personal_finance_entries', 'personal_finance_recurring_rules', 'personal_finance_budgets',
      'savings_goals', 'savings_goal_contributions'
    ));

create or replace function public.delete_personal_finance_sync_record(
  p_table_name text,
  p_record_id uuid
)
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
    raise exception 'Sign in before synchronizing finance deletions.';
  end if;
  if p_table_name not in (
    'personal_finance_entries', 'personal_finance_recurring_rules', 'personal_finance_budgets',
    'savings_goals', 'savings_goal_contributions'
  ) then
    raise exception 'This record type cannot be deleted through finance synchronization.';
  end if;

  if p_table_name = 'personal_finance_entries' then
    delete from public.personal_finance_entries where id = p_record_id and user_id = current_user_id;
  elsif p_table_name = 'personal_finance_recurring_rules' then
    delete from public.personal_finance_recurring_rules where id = p_record_id and user_id = current_user_id;
  elsif p_table_name = 'personal_finance_budgets' then
    delete from public.personal_finance_budgets where id = p_record_id and user_id = current_user_id;
  elsif p_table_name = 'savings_goals' then
    insert into public.sync_tombstones (user_id, table_name, record_id)
    select current_user_id, 'savings_goal_contributions', c.id
    from public.savings_goal_contributions c
    where c.goal_id = p_record_id and c.user_id = current_user_id
    on conflict (user_id, table_name, record_id) do nothing;
    delete from public.savings_goals where id = p_record_id and user_id = current_user_id;
  else
    delete from public.savings_goal_contributions where id = p_record_id and user_id = current_user_id;
  end if;
  get diagnostics deleted_count = row_count;

  if deleted_count = 0 and not exists (
    select 1 from public.sync_tombstones t
    where t.user_id = current_user_id and t.table_name = p_table_name and t.record_id = p_record_id
  ) then
    raise exception 'This finance record could not be found in your account.';
  end if;

  insert into public.sync_tombstones (user_id, table_name, record_id)
  values (current_user_id, p_table_name, p_record_id)
  on conflict (user_id, table_name, record_id) do nothing;
  return true;
end;
$$;

revoke all on function public.delete_personal_finance_sync_record(text, uuid) from public, anon;
grant execute on function public.delete_personal_finance_sync_record(text, uuid) to authenticated;

create or replace function public.record_sync_conflict_resolution(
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
    'transaction_reminder_preferences', 'message_history',
    'personal_finance_entries', 'personal_finance_recurring_rules', 'personal_finance_budgets',
    'savings_goals', 'savings_goal_contributions'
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

create function public.next_personal_finance_occurrence(
  p_occurrence date,
  p_anchor date,
  p_frequency public.personal_finance_recurrence_frequency
)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  target_month date;
  last_day date;
begin
  if p_frequency = 'weekly' then
    return p_occurrence + 7;
  end if;

  if p_frequency = 'monthly' then
    target_month := pg_catalog.date_trunc('month', p_occurrence + interval '1 month')::date;
  else
    target_month := pg_catalog.make_date(
      pg_catalog.date_part('year', p_occurrence)::integer + 1,
      pg_catalog.date_part('month', p_anchor)::integer,
      1
    );
  end if;

  last_day := (target_month + interval '1 month' - interval '1 day')::date;
  return target_month + least(
    pg_catalog.date_part('day', p_anchor)::integer,
    pg_catalog.date_part('day', last_day)::integer
  ) - 1;
end;
$$;

create function public.generate_due_personal_finance_entries(p_until date default current_date)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  rule_row public.personal_finance_recurring_rules%rowtype;
  due_on date;
  inserted_count integer;
  processed_count integer;
  total_inserted integer := 0;
begin
  if current_user_id is null then
    raise exception 'Sign in before generating recurring finance entries.';
  end if;
  if p_until is null then
    raise exception 'Choose a valid date through which to generate recurring entries.';
  end if;

  for rule_row in
    select r.*
    from public.personal_finance_recurring_rules r
    where r.user_id = current_user_id
      and r.is_active
      and r.next_occurrence <= p_until
    order by r.next_occurrence, r.id
    for update
  loop
    due_on := rule_row.next_occurrence;
    inserted_count := 0;
    processed_count := 0;
    while due_on <= p_until
      and (rule_row.ends_on is null or due_on <= rule_row.ends_on)
      and processed_count < 500
    loop
      insert into public.personal_finance_entries (
        user_id, entry_type, title, source, amount, category, entry_date,
        payment_method, description, recurring_rule_id, occurrence_date
      )
      values (
        current_user_id, rule_row.entry_type, rule_row.title, rule_row.source,
        rule_row.amount, rule_row.category, due_on, rule_row.payment_method,
        rule_row.description, rule_row.id, due_on
      )
      on conflict do nothing;
      get diagnostics inserted_count = row_count;
      total_inserted := total_inserted + inserted_count;
      processed_count := processed_count + 1;
      due_on := public.next_personal_finance_occurrence(
        due_on, rule_row.starts_on, rule_row.frequency
      );
    end loop;

    update public.personal_finance_recurring_rules
    set next_occurrence = due_on,
        is_active = ends_on is null or due_on <= ends_on
    where id = rule_row.id
      and user_id = current_user_id;
  end loop;
  return total_inserted;
end;
$$;

revoke all on function public.next_personal_finance_occurrence(
  date, date, public.personal_finance_recurrence_frequency
) from public, anon, authenticated;
revoke all on function public.generate_due_personal_finance_entries(date) from public, anon;
grant execute on function public.generate_due_personal_finance_entries(date) to authenticated;

commit;
