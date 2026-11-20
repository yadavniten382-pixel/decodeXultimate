begin;

do $$
begin
  if to_regclass('public.people') is null
    or to_regclass('public.profiles') is null
    or to_regclass('public.transactions') is null
    or to_regclass('public.payments') is null
    or to_regclass('public.reminders') is null
    or to_regclass('public.user_settings') is null
  then
    raise exception 'The legacy LEN_DEN tables are incomplete; compatibility upgrade stopped.';
  end if;

  if exists (
    select 1
    from public.transactions t
    where t.due_date is not null
      and t.due_date < t.created_at::date
  ) then
    raise exception 'Some legacy due dates are before transaction creation dates; resolve them before upgrading.';
  end if;

  if exists (
    select 1
    from public.reminders r
    left join public.transactions t
      on t.id = r.transaction_id
      and t.user_id = r.user_id
    where r.transaction_id is null
      or t.person_id is null
  ) then
    raise exception 'Some legacy reminders are not linked to a person; resolve them before upgrading.';
  end if;
end;
$$;

do $$
begin
  create type public.transaction_type as enum ('lent', 'borrowed');
exception
  when duplicate_object then null;
end;
$$;

do $$
begin
  create type public.reminder_status as enum ('pending', 'sent', 'dismissed', 'completed');
exception
  when duplicate_object then null;
end;
$$;

alter table public.people rename column display_name to full_name;
alter table public.people
  add column address text,
  add column notes text;

alter table public.profiles
  add column phone text;

alter table public.transactions
  drop constraint transactions_direction_check;
alter table public.transactions
  rename column direction to transaction_type;

alter table public.transactions
  alter column transaction_type type public.transaction_type
    using transaction_type::public.transaction_type,
  alter column currency set default 'NPR',
  alter column status set default 'pending',
  add column description text,
  add column transaction_date date,
  add column notes text;

update public.transactions
set description = coalesce(nullif(pg_catalog.btrim(note), ''), 'Legacy transaction (no description recorded)'),
    transaction_date = created_at::date,
    notes = note;

alter table public.transactions
  alter column description set not null,
  alter column transaction_date set default current_date,
  alter column transaction_date set not null,
  add constraint transactions_due_date_check
    check (due_date is null or due_date >= transaction_date),
  add constraint transactions_amount_max_check
    check (amount <= 9999999999.99);

create unique index people_id_user_id_compat_idx
  on public.people (id, user_id);
create unique index transactions_id_user_id_compat_idx
  on public.transactions (id, user_id);
create unique index transactions_id_user_person_compat_idx
  on public.transactions (id, user_id, person_id);

alter table public.payments
  rename column amount to payment_amount;
alter table public.payments
  rename column paid_at to payment_date;
alter table public.payments
  rename column note to notes;
alter table public.payments
  alter column payment_date drop default,
  alter column payment_date type date using payment_date::date,
  alter column payment_date set default current_date,
  add column payment_method text not null default 'Other',
  add column reference_number text,
  add constraint payments_payment_method_check
    check (payment_method in ('Cash', 'Bank Transfer', 'eSewa', 'Khalti', 'Other')),
  add constraint payments_amount_max_check
    check (payment_amount <= 9999999999.99),
  add constraint payments_reference_number_length_check
    check (reference_number is null or char_length(reference_number) <= 120);

alter table public.reminders
  rename column title to message;
alter table public.reminders
  rename column remind_at to reminder_date;
alter table public.reminders
  drop constraint reminders_status_check;
alter table public.reminders
  alter column reminder_date type date using reminder_date::date,
  alter column message set default 'Reminder',
  add column person_id uuid;

update public.reminders r
set person_id = t.person_id,
    status = case r.status
      when 'scheduled' then 'pending'
      else r.status
    end
from public.transactions t
where t.id = r.transaction_id
  and t.user_id = r.user_id;

alter table public.reminders
  alter column status drop default,
  alter column status type public.reminder_status
    using status::public.reminder_status,
  alter column status set default 'pending',
  alter column reminder_date set default current_date,
  alter column person_id set not null,
  drop constraint reminders_transaction_owner_fk,
  add constraint reminders_person_owner_fk
    foreign key (person_id, user_id)
    references public.people (id, user_id)
    on delete cascade,
  add constraint reminders_transaction_person_owner_fk
    foreign key (transaction_id, user_id, person_id)
    references public.transactions (id, user_id, person_id)
    on delete cascade;

alter table public.user_settings
  add column id uuid not null default gen_random_uuid(),
  add column language text not null default 'en'
    check (language ~ '^[a-z]{2}(-[A-Z]{2})?$');

create unique index user_settings_id_compat_idx
  on public.user_settings (id);

create index if not exists transactions_user_date_idx
  on public.transactions (user_id, transaction_date desc);
create index if not exists transactions_user_due_idx
  on public.transactions (user_id, due_date)
  where due_date is not null;
create index if not exists payments_user_date_idx
  on public.payments (user_id, payment_date desc);
create index if not exists reminders_user_date_idx
  on public.reminders (user_id, reminder_date);

drop policy if exists payments_owner_access on public.payments;
create policy payments_select_own
  on public.payments for select to authenticated
  using (user_id = (select auth.uid()));
create policy payments_insert_own
  on public.payments for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy payments_update_own
  on public.payments for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy payments_delete_own
  on public.payments for delete to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  supplied_name text;
  supplied_phone text;
begin
  supplied_name := coalesce(
    nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(pg_catalog.split_part(coalesce(new.email, ''), '@', 1), ''),
    'LEN_DEN user'
  );
  supplied_phone := nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'phone'), '');

  insert into public.profiles (id, full_name, phone)
  values (new.id, supplied_name, supplied_phone)
  on conflict (id) do nothing;

  insert into public.user_settings (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

commit;
