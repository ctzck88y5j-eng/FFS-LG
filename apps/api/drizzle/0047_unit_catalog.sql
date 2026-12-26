-- Lista única de unidades: um só código por tipo de unidade (Unidade UN, Garrafa GRF, Caixa CX, Pack PACK, Tabuleiro TAB, Palete PAL…; ex.: GFA, GA e GR passam a GRF).
-- Só as fichas dos artigos e as unidades da empresa; os documentos já emitidos não mudam.
create temporary table unit_alias(alias varchar(10) primary key, code varchar(10)) on commit drop;
--> statement-breakpoint
insert into unit_alias values ('U','UN'),('UNI','UN'),('UND','UN'),('UNID','UN'),('UNIDADE','UN'),('PC','UN'),('PCS','UN'),('PEC','UN'),('PECA','UN'),('GR','GRF'),('GFA','GRF'),('GA','GRF'),('GAR','GRF'),('GARR','GRF'),('GARRAFA','GRF'),('GRR','GRF'),('GF','GRF'),('BOT','GRF'),('CXA','CX'),('CAIXA','CX'),('CXS','CX'),('BOX','CX'),('PK','PACK'),('PCK','PACK'),('PAC','PACK'),('PAK','PACK'),('TB','TAB'),('TABUL','TAB'),('TABULEIRO','TAB'),('BANDEJA','TAB'),('BDJ','TAB'),('EMBALAGEM','EMB'),('FAR','FD'),('FARDO','FD'),('PLT','PAL'),('PALETE','PAL'),('PALETTE','PAL'),('BARRIL','BAR'),('BRL','BAR'),('LATA','LT'),('LAT','LT'),('KGS','KG'),('KILO','KG'),('QUILO','KG'),('QUILOGRAMA','KG'),('GRS','G'),('GRAMA','G'),('GRAMAS','G'),('LTR','L'),('LITRO','L'),('LITROS','L'),('LTS','L'),('MILILITRO','ML'),('MT','M'),('MTS','M'),('METRO','M'),('MQ','M2'),('MC','M3'),('DUZ','DZ'),('DUZIA','DZ'),('PARES','PAR'),('RL','ROL'),('ROLO','ROL'),('HR','H'),('HRS','H'),('HORA','H'),('HORAS','H'),('DIAS','DIA'),('D','DIA'),('SERV','SRV'),('SERVICO','SRV'),('SV','SRV');
--> statement-breakpoint
update products p set unit = a.code from unit_alias a where upper(p.unit) = a.alias;
--> statement-breakpoint
update products p set sale_unit = a.code from unit_alias a where upper(p.sale_unit) = a.alias;
--> statement-breakpoint
update products p set purchase_unit = a.code from unit_alias a where upper(p.purchase_unit) = a.alias;
--> statement-breakpoint
update products p set units = coalesce((
  select jsonb_agg(case when a.code is not null then jsonb_set(x, '{unit}', to_jsonb(a.code)) else x end order by o)
  from jsonb_array_elements(p.units) with ordinality as t(x, o) left join unit_alias a on a.alias = upper(x->>'unit')
), '[]'::jsonb) where jsonb_array_length(p.units) > 0;
--> statement-breakpoint
update products set sale_unit = '' where sale_unit = unit;
--> statement-breakpoint
update products set purchase_unit = '' where purchase_unit = unit;
--> statement-breakpoint
delete from unit_types t using unit_alias a where upper(t.code) = a.alias;
