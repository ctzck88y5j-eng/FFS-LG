-- Nota de crédito emitida a partir de uma guia de devolução do cliente
alter table documents add column if not exists source_guide_id uuid;
