-- Objetivos: várias medidas (valor, quantidade, clientes compradores), período (mês, trimestre, ano) e parceiros
alter table targets add column if not exists partner_ids jsonb not null default '[]'::jsonb;
--> statement-breakpoint
alter table targets add column if not exists period varchar(1) not null default 'Y';
--> statement-breakpoint
alter table targets add column if not exists qty_unit varchar(10) not null default '';
--> statement-breakpoint
alter table targets add column if not exists goals jsonb not null default '[]'::jsonb;
--> statement-breakpoint
update targets set period = case when split = 'MANUAL' then 'M' else 'Y' end,
  goals = jsonb_build_array(jsonb_build_object('measure', measure, 'amount', amount::text, 'monthly', monthly))
where goals = '[]'::jsonb;
--> statement-breakpoint
alter table targets alter column measure type varchar(10);
