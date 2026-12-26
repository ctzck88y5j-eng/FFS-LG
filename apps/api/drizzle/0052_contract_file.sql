alter table hr_contracts add column if not exists file bytea;
--> statement-breakpoint
alter table hr_contracts add column if not exists file_name varchar(200) not null default '';
--> statement-breakpoint
alter table hr_contracts add column if not exists file_mime varchar(100) not null default '';
--> statement-breakpoint
alter table hr_contracts add column if not exists file_size integer not null default 0;
