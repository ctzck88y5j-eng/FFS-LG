ALTER TABLE "tms_vehicles" ALTER COLUMN "type" SET DEFAULT 'COMERCIAL';--> statement-breakpoint
ALTER TABLE "tms_vehicles" ALTER COLUMN "status" SET DATA TYPE varchar(14);--> statement-breakpoint
ALTER TABLE "tms_vehicles" ALTER COLUMN "status" SET DEFAULT 'DISPONIVEL';--> statement-breakpoint
ALTER TABLE "tms_vehicles" ADD COLUMN "legal_category" varchar(3) DEFAULT 'N1' NOT NULL;--> statement-breakpoint
ALTER TABLE "tms_vehicles" ADD COLUMN "usage" varchar(14) DEFAULT 'DISTRIBUICAO' NOT NULL;--> statement-breakpoint
ALTER TABLE "tms_vehicles" ADD COLUMN "ownership" varchar(10) DEFAULT 'PROPRIA' NOT NULL;--> statement-breakpoint
ALTER TABLE "tms_vehicles" ADD COLUMN "body" varchar(14) DEFAULT 'FURGAO' NOT NULL;--> statement-breakpoint
ALTER TABLE "tms_vehicles" ADD COLUMN "allocation" varchar(14) DEFAULT 'EMPRESA' NOT NULL;--> statement-breakpoint
ALTER TABLE "tms_vehicles" ADD COLUMN "allocation_ref" varchar(120) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "tms_vehicles" ADD COLUMN "usage_regime" varchar(12) DEFAULT 'FROTA_COMUM' NOT NULL;--> statement-breakpoint
INSERT INTO "tms_vehicles" ("vehicle_id", "company_id") SELECT "id", "company_id" FROM "vehicles" ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "tms_vehicles" SET "body" = CASE "type" WHEN 'FRIO' THEN 'FRIGORIFICA' WHEN 'LIGEIRO' THEN 'PASSAGEIROS' WHEN 'PESADO' THEN 'CAIXA_FECHADA' WHEN 'TRATOR' THEN 'CAIXA_FECHADA' ELSE 'FURGAO' END;--> statement-breakpoint
UPDATE "tms_vehicles" tv SET "type" = CASE tv."type" WHEN 'CARRINHA' THEN 'COMERCIAL' WHEN 'TRATOR' THEN 'PESADO' WHEN 'FRIO' THEN 'PESADO' ELSE tv."type" END;--> statement-breakpoint
UPDATE "tms_vehicles" tv SET "legal_category" = CASE
  WHEN tv."type" = 'LIGEIRO' THEN 'M1'
  WHEN coalesce(v."gross_kg", 0) > 12000 THEN 'N3'
  WHEN coalesce(v."gross_kg", 0) > 3500 THEN 'N2'
  ELSE 'N1' END,
  "usage" = CASE WHEN tv."type" = 'LIGEIRO' THEN 'COMERCIAL' ELSE 'DISTRIBUICAO' END
  FROM "vehicles" v WHERE v."id" = tv."vehicle_id";--> statement-breakpoint
UPDATE "tms_vehicles" SET "status" = CASE "status" WHEN 'ROTA' THEN 'EM_UTILIZACAO' WHEN 'OFICINA' THEN 'MANUTENCAO' WHEN 'INATIVO' THEN 'IMOBILIZADA' ELSE "status" END;--> statement-breakpoint
UPDATE "tms_vehicles" tv SET "status" = 'ABATIDA' FROM "vehicles" v WHERE v."id" = tv."vehicle_id" AND v."active" = false;--> statement-breakpoint
UPDATE "tms_vehicles" tv SET "ownership" = CASE l."kind" WHEN 'LEASING' THEN 'LEASING' ELSE 'RENTING' END FROM "leases" l WHERE l."vehicle_id" = tv."vehicle_id" AND l."active";
