create table if not exists hr_damages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  employee_id uuid not null references employees(id) on delete cascade,
  date date not null,
  kind varchar(15) not null,
  asset_id uuid references hr_assets(id) on delete set null,
  vehicle_id uuid references vehicles(id) on delete set null,
  description varchar(200) not null default '',
  cost numeric(18,2) not null default 0,
  insurance numeric(18,2) not null default 0,
  fault varchar(10) not null default 'A_APURAR',
  status varchar(10) not null default 'ABERTO',
  notes text not null default '',
  created_at timestamptz not null default now()
);
--> statement-breakpoint
create index if not exists hr_damages_idx on hr_damages(company_id, employee_id, date);
