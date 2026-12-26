alter table receipts add column if not exists account_id uuid;
--> statement-breakpoint
alter table treasury_movements add column if not exists deposit_id uuid;
--> statement-breakpoint
create table if not exists cheques (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  origin_type varchar(10) not null,
  origin_id uuid not null,
  origin_number varchar(60) not null default '',
  movement_id uuid,
  customer_id uuid,
  customer_name varchar(200) not null default '',
  bank varchar(100) not null,
  number varchar(40) not null,
  cheque_date date not null,
  received_date date not null,
  amount numeric(18,2) not null default 0,
  status varchar(1) not null default 'C',
  deposit_id uuid,
  created_at timestamptz not null default now()
);
--> statement-breakpoint
create index if not exists cheques_status_idx on cheques (company_id, status, cheque_date);
--> statement-breakpoint
create index if not exists cheques_origin_idx on cheques (origin_id);
--> statement-breakpoint
create table if not exists cash_deposits (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  number integer not null,
  full_number varchar(30) not null,
  date date not null,
  account_id uuid not null references treasury_accounts(id),
  cash_account_id uuid not null references treasury_accounts(id),
  cash_amount numeric(18,2) not null default 0,
  cheques_amount numeric(18,2) not null default 0,
  total numeric(18,2) not null default 0,
  status varchar(1) not null default 'N',
  bank_reference varchar(100) not null default '',
  notes text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz
);
--> statement-breakpoint
create unique index if not exists cash_deposits_number_uq on cash_deposits (company_id, full_number);
