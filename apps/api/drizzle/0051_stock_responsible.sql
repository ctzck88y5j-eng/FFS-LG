alter table stock_movements add column if not exists responsible_id uuid;
--> statement-breakpoint
alter table stock_movements add column if not exists responsible_name varchar(200) not null default '';
--> statement-breakpoint
alter table stock_movements add column if not exists charge_responsible boolean not null default false;
