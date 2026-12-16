-- CreateEnum
CREATE TYPE "trip_type" AS ENUM ('ONE_WAY', 'ROUND_TRIP', 'LOCAL', 'AIRPORT_TRANSFER', 'RAILWAY_TRANSFER');

-- CreateEnum
CREATE TYPE "empty_return_mode" AS ENUM ('NONE', 'FIXED_KM', 'PERCENT', 'FULL');

-- CreateEnum
CREATE TYPE "gst_split_mode" AS ENUM ('CGST_SGST', 'IGST');

-- CreateTable
CREATE TABLE "pricing_settings_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "empty_return_mode" "empty_return_mode" NOT NULL DEFAULT 'FULL',
    "empty_return_value" DECIMAL(8,2),
    "empty_return_night_charge" BOOLEAN NOT NULL DEFAULT false,
    "empty_return_toll" BOOLEAN NOT NULL DEFAULT false,
    "night_start_minute" INTEGER NOT NULL DEFAULT 1320,
    "night_end_minute" INTEGER NOT NULL DEFAULT 360,
    "extra_time_block_minutes" INTEGER NOT NULL DEFAULT 30,
    "note" TEXT,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pricing_settings_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "vehicle_category_id" UUID NOT NULL,
    "trip_type" "trip_type" NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pricing_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_rule_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "pricing_rule_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "per_km_rate" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "min_km_per_day" INTEGER NOT NULL DEFAULT 0,
    "driver_allowance_per_day" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "night_charge" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "extra_km_rate" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "extra_hour_rate" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "transfer_charge" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "note" TEXT,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pricing_rule_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "local_packages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "pricing_rule_version_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "included_hours" INTEGER NOT NULL,
    "included_km" INTEGER NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "local_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_config_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "gst_enabled" BOOLEAN NOT NULL DEFAULT false,
    "gst_rate_percent" DECIMAL(5,2),
    "split_mode" "gst_split_mode" NOT NULL DEFAULT 'CGST_SGST',
    "sac_code" TEXT,
    "taxable_line_types" TEXT[],
    "ca_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_config_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "route_distances" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "from_city" TEXT NOT NULL,
    "to_city" TEXT NOT NULL,
    "distance_km" DECIMAL(8,1) NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "bidirectional" BOOLEAN NOT NULL DEFAULT true,
    "toll_estimate" DECIMAL(10,2),
    "parking_estimate" DECIMAL(10,2),
    "empty_return_mode" "empty_return_mode",
    "empty_return_value" DECIMAL(8,2),
    "notes" TEXT,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "route_distances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pricing_settings_versions_tenant_id_id_key" ON "pricing_settings_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_settings_versions_tenant_id_version_no_key" ON "pricing_settings_versions"("tenant_id", "version_no");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_rules_tenant_id_id_key" ON "pricing_rules"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_rules_tenant_id_vehicle_category_id_trip_type_key" ON "pricing_rules"("tenant_id", "vehicle_category_id", "trip_type");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_rule_versions_tenant_id_id_key" ON "pricing_rule_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_rule_versions_tenant_id_pricing_rule_id_version_no_key" ON "pricing_rule_versions"("tenant_id", "pricing_rule_id", "version_no");

-- CreateIndex
CREATE INDEX "local_packages_tenant_id_pricing_rule_version_id_idx" ON "local_packages"("tenant_id", "pricing_rule_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "local_packages_tenant_id_id_key" ON "local_packages"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_config_versions_tenant_id_id_key" ON "tax_config_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_config_versions_tenant_id_version_no_key" ON "tax_config_versions"("tenant_id", "version_no");

-- CreateIndex
CREATE UNIQUE INDEX "route_distances_tenant_id_id_key" ON "route_distances"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "pricing_settings_versions" ADD CONSTRAINT "pricing_settings_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_tenant_id_vehicle_category_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_category_id") REFERENCES "vehicle_categories"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_rule_versions" ADD CONSTRAINT "pricing_rule_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_rule_versions" ADD CONSTRAINT "pricing_rule_versions_tenant_id_pricing_rule_id_fkey" FOREIGN KEY ("tenant_id", "pricing_rule_id") REFERENCES "pricing_rules"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_packages" ADD CONSTRAINT "local_packages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "local_packages" ADD CONSTRAINT "local_packages_tenant_id_pricing_rule_version_id_fkey" FOREIGN KEY ("tenant_id", "pricing_rule_version_id") REFERENCES "pricing_rule_versions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_config_versions" ADD CONSTRAINT "tax_config_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "route_distances" ADD CONSTRAINT "route_distances_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================================
-- Hand-written part: pricing and route table (docs/decisions/ADR-0017). Prisma does not track CHECK constraints,
-- expression indexes, grants or RLS policies, so they live only here.
-- =====================================================================================

-- ---- CHECK constraints ----------------------------------------------------------------
-- A CHECK passes when its expression is NULL, so the empty-return rules use CASE and COALESCE(…, false).
-- Company pricing settings (ADR-0017 §3). The empty-return value is km (FIXED_KM) or % (PERCENT), else NULL.
ALTER TABLE "pricing_settings_versions"
  ADD CONSTRAINT "pricing_settings_versions_version_no" CHECK ("version_no" >= 1),
  ADD CONSTRAINT "pricing_settings_versions_empty_return" CHECK (
    CASE
      WHEN "empty_return_mode" IN ('NONE', 'FULL') THEN "empty_return_value" IS NULL
      WHEN "empty_return_mode" = 'FIXED_KM' THEN COALESCE("empty_return_value" BETWEEN 1 AND 5000, false)
      ELSE COALESCE("empty_return_value" BETWEEN 1 AND 100, false)
    END),
  ADD CONSTRAINT "pricing_settings_versions_night_window" CHECK (
    "night_start_minute" BETWEEN 0 AND 1439 AND "night_end_minute" BETWEEN 0 AND 1439
    AND "night_start_minute" <> "night_end_minute"),
  ADD CONSTRAINT "pricing_settings_versions_extra_time_block" CHECK ("extra_time_block_minutes" BETWEEN 1 AND 60),
  ADD CONSTRAINT "pricing_settings_versions_note" CHECK (length("note") BETWEEN 1 AND 200 AND "note" !~ '[\r\n]');

-- Rates are money: never negative (numeric(10,2) caps the size).
ALTER TABLE "pricing_rule_versions"
  ADD CONSTRAINT "pricing_rule_versions_version_no" CHECK ("version_no" >= 1),
  ADD CONSTRAINT "pricing_rule_versions_rates" CHECK (
    "per_km_rate" >= 0 AND "driver_allowance_per_day" >= 0 AND "night_charge" >= 0
    AND "extra_km_rate" >= 0 AND "extra_hour_rate" >= 0 AND "transfer_charge" >= 0),
  ADD CONSTRAINT "pricing_rule_versions_min_km_per_day" CHECK ("min_km_per_day" BETWEEN 0 AND 2000),
  ADD CONSTRAINT "pricing_rule_versions_note" CHECK (length("note") BETWEEN 1 AND 200 AND "note" !~ '[\r\n]');

ALTER TABLE "local_packages"
  ADD CONSTRAINT "local_packages_name" CHECK (
    length("name") BETWEEN 1 AND 40 AND "name" = btrim("name") AND "name" !~ '[\r\n]'),
  ADD CONSTRAINT "local_packages_included_hours" CHECK ("included_hours" BETWEEN 1 AND 24),
  ADD CONSTRAINT "local_packages_included_km" CHECK ("included_km" BETWEEN 1 AND 1000),
  ADD CONSTRAINT "local_packages_price" CHECK ("price" > 0),
  ADD CONSTRAINT "local_packages_sort_order" CHECK ("sort_order" BETWEEN 0 AND 999);

-- GST (Q-P8-5): no rate is built in; a rate is required when GST is on. The taxed lines are a subset of the line
-- types that can carry GST (keep in sync with TAXABLE_LINE_TYPES in packages/shared/src/pricing.ts).
ALTER TABLE "tax_config_versions"
  ADD CONSTRAINT "tax_config_versions_version_no" CHECK ("version_no" >= 1),
  ADD CONSTRAINT "tax_config_versions_rate" CHECK ("gst_rate_percent" BETWEEN 0.01 AND 99.99),
  ADD CONSTRAINT "tax_config_versions_rate_when_enabled" CHECK (NOT "gst_enabled" OR "gst_rate_percent" IS NOT NULL),
  ADD CONSTRAINT "tax_config_versions_sac_code" CHECK ("sac_code" ~ '^[0-9]{4,8}$'),
  ADD CONSTRAINT "tax_config_versions_taxable_line_types" CHECK (
    "taxable_line_types" IS NOT NULL
    AND "taxable_line_types" <@ ARRAY['BASE_KM', 'EMPTY_RETURN', 'PACKAGE', 'EXTRA_KM', 'EXTRA_HOUR',
      'DRIVER_ALLOWANCE', 'NIGHT_CHARGE', 'AIRPORT', 'RAILWAY', 'TOLL', 'PARKING', 'STATE_TAX', 'OTHER']::text[]),
  ADD CONSTRAINT "tax_config_versions_note" CHECK (length("note") BETWEEN 1 AND 200 AND "note" !~ '[\r\n]');

-- Route table (FR-QTE-02): city names as typed (trimmed, single spaces), from and to differ (ignoring case).
ALTER TABLE "route_distances"
  ADD CONSTRAINT "route_distances_cities" CHECK (
    length("from_city") BETWEEN 1 AND 60 AND "from_city" = btrim("from_city") AND "from_city" !~ '[\r\n]'
    AND length("to_city") BETWEEN 1 AND 60 AND "to_city" = btrim("to_city") AND "to_city" !~ '[\r\n]'
    AND lower("from_city") <> lower("to_city")),
  ADD CONSTRAINT "route_distances_distance_km" CHECK ("distance_km" > 0 AND "distance_km" <= 5000),
  ADD CONSTRAINT "route_distances_duration_minutes" CHECK ("duration_minutes" BETWEEN 1 AND 6000),
  ADD CONSTRAINT "route_distances_estimates" CHECK ("toll_estimate" >= 0 AND "parking_estimate" >= 0),
  -- No override (NULL mode) means no value either.
  ADD CONSTRAINT "route_distances_empty_return" CHECK (
    CASE
      WHEN "empty_return_mode" IS NULL OR "empty_return_mode" IN ('NONE', 'FULL') THEN "empty_return_value" IS NULL
      WHEN "empty_return_mode" = 'FIXED_KM' THEN COALESCE("empty_return_value" BETWEEN 1 AND 5000, false)
      ELSE COALESCE("empty_return_value" BETWEEN 1 AND 100, false)
    END),
  ADD CONSTRAINT "route_distances_notes" CHECK (length("notes") BETWEEN 1 AND 200 AND "notes" !~ '[\r\n]');

-- ---- Indexes Prisma cannot express ----------------------------------------------------
-- One route per direction per company, ignoring upper/lower case, among routes that are not deleted.
CREATE UNIQUE INDEX "route_distances_tenant_route_active_key"
  ON "route_distances" ("tenant_id", lower("from_city"), lower("to_city")) WHERE "deleted_at" IS NULL;

-- Package names are unique inside one rule version, ignoring upper/lower case.
CREATE UNIQUE INDEX "local_packages_version_name_key"
  ON "local_packages" ("tenant_id", "pricing_rule_version_id", lower("name"));

-- ---- Privileges ----------------------------------------------------------------------
-- taxi_app: one company at a time (RLS below). The four version tables are IMMUTABLE (ADR-0005 §3, ADR-0017 §1):
-- only SELECT and INSERT, so the database itself refuses to change or delete a saved version that a quote snapshot
-- may point to. Rules are switched off (UPDATE is_active); routes are hidden with deleted_at.
GRANT SELECT, INSERT ON "pricing_settings_versions", "pricing_rule_versions", "local_packages", "tax_config_versions"
  TO taxi_app;
GRANT SELECT, INSERT, UPDATE ON "pricing_rules", "route_distances" TO taxi_app;
-- taxi_platform: no rights on these tables. The Super Admin reads company data AS the company (ADR-0014 §4).

-- ---- Row Level Security --------------------------------------------------------------
ALTER TABLE "pricing_settings_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pricing_settings_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "pricing_settings_versions" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "pricing_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pricing_rules" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "pricing_rules" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "pricing_rule_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pricing_rule_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "pricing_rule_versions" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "local_packages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "local_packages" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "local_packages" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "tax_config_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tax_config_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tax_config_versions" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "route_distances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "route_distances" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "route_distances" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());
