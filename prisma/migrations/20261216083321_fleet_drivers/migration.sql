-- CreateEnum
CREATE TYPE "customer_contact_for_driver" AS ENUM ('ASSIGNED_UNTIL_COMPLETE', 'HIDDEN');

-- CreateEnum
CREATE TYPE "vehicle_status" AS ENUM ('ACTIVE', 'MAINTENANCE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "fuel_type" AS ENUM ('PETROL', 'DIESEL', 'CNG', 'LPG', 'ELECTRIC', 'HYBRID');

-- CreateEnum
CREATE TYPE "vehicle_doc_type" AS ENUM ('RC', 'INSURANCE', 'PERMIT', 'FITNESS', 'PUC');

-- CreateEnum
CREATE TYPE "driver_status" AS ENUM ('ACTIVE', 'ON_LEAVE', 'INACTIVE');

-- AlterTable
ALTER TABLE "tenant_settings" ADD COLUMN     "customer_contact_for_driver" "customer_contact_for_driver" NOT NULL DEFAULT 'ASSIGNED_UNTIL_COMPLETE';

-- CreateTable
CREATE TABLE "vehicle_categories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "seats" INTEGER NOT NULL,
    "is_ac" BOOLEAN NOT NULL DEFAULT true,
    "description" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vehicle_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "vehicle_category_id" UUID NOT NULL,
    "registration_no" TEXT NOT NULL,
    "make_model" TEXT NOT NULL,
    "seating_capacity" INTEGER NOT NULL,
    "is_ac" BOOLEAN NOT NULL DEFAULT true,
    "fuel_type" "fuel_type",
    "colour" TEXT,
    "status" "vehicle_status" NOT NULL DEFAULT 'ACTIVE',
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "doc_type" "vehicle_doc_type" NOT NULL,
    "doc_number" TEXT,
    "expiry_date" DATE NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vehicle_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drivers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "user_id" UUID,
    "name" TEXT NOT NULL,
    "mobile" TEXT NOT NULL,
    "alt_mobile" TEXT,
    "address" TEXT,
    "licence_no" TEXT NOT NULL,
    "licence_expiry" DATE NOT NULL,
    "joining_date" DATE,
    "status" "driver_status" NOT NULL DEFAULT 'ACTIVE',
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "drivers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "driver_unavailability" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "driver_id" UUID NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "period" tstzrange,
    "reason" TEXT,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "driver_unavailability_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_categories_tenant_id_sort_order_idx" ON "vehicle_categories"("tenant_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_categories_tenant_id_id_key" ON "vehicle_categories"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "vehicles_tenant_id_vehicle_category_id_idx" ON "vehicles"("tenant_id", "vehicle_category_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_tenant_id_id_key" ON "vehicles"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_tenant_registration_active_key" ON "vehicles"("tenant_id", "registration_no") WHERE (deleted_at IS NULL);

-- CreateIndex
CREATE INDEX "vehicle_documents_tenant_id_expiry_date_idx" ON "vehicle_documents"("tenant_id", "expiry_date");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_documents_tenant_id_id_key" ON "vehicle_documents"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_documents_tenant_id_vehicle_id_doc_type_key" ON "vehicle_documents"("tenant_id", "vehicle_id", "doc_type");

-- CreateIndex
CREATE INDEX "drivers_tenant_id_licence_expiry_idx" ON "drivers"("tenant_id", "licence_expiry");

-- CreateIndex
CREATE UNIQUE INDEX "drivers_tenant_id_id_key" ON "drivers"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "drivers_tenant_id_user_id_key" ON "drivers"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "drivers_tenant_licence_active_key" ON "drivers"("tenant_id", "licence_no") WHERE (deleted_at IS NULL);

-- CreateIndex
CREATE INDEX "driver_unavailability_tenant_id_driver_id_starts_on_idx" ON "driver_unavailability"("tenant_id", "driver_id", "starts_on");

-- CreateIndex
CREATE UNIQUE INDEX "driver_unavailability_tenant_id_id_key" ON "driver_unavailability"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "vehicle_categories" ADD CONSTRAINT "vehicle_categories_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_tenant_id_vehicle_category_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_category_id") REFERENCES "vehicle_categories"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_documents" ADD CONSTRAINT "vehicle_documents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_documents" ADD CONSTRAINT "vehicle_documents_tenant_id_vehicle_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_id") REFERENCES "vehicles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_unavailability" ADD CONSTRAINT "driver_unavailability_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_unavailability" ADD CONSTRAINT "driver_unavailability_tenant_id_driver_id_fkey" FOREIGN KEY ("tenant_id", "driver_id") REFERENCES "drivers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================================
-- Hand-written part: fleet and drivers (docs/decisions/ADR-0016). Prisma does not track CHECK constraints,
-- expression indexes, exclusion constraints, triggers, grants or RLS policies, so they live only here.
-- =====================================================================================

-- ---- Extension -----------------------------------------------------------------------
-- btree_gist lets one GiST index combine "=" on uuid columns with "&&" on time ranges: overlapping driver leave
-- now, double bookings in Phase 9. A trusted extension: the database owner (taxi_migrator) may create it.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---- CHECK constraints ----------------------------------------------------------------
ALTER TABLE "vehicle_categories"
  ADD CONSTRAINT "vehicle_categories_name" CHECK (
    length("name") BETWEEN 1 AND 40 AND "name" = btrim("name") AND "name" !~ '[\r\n]'),
  ADD CONSTRAINT "vehicle_categories_seats" CHECK ("seats" BETWEEN 1 AND 60),
  ADD CONSTRAINT "vehicle_categories_description" CHECK (length("description") BETWEEN 1 AND 300),
  ADD CONSTRAINT "vehicle_categories_sort_order" CHECK ("sort_order" BETWEEN 0 AND 999);

-- Registration numbers are normalised by the API: upper case, letters and digits only ("UP25AB1234").
ALTER TABLE "vehicles"
  ADD CONSTRAINT "vehicles_registration_no" CHECK ("registration_no" ~ '^[A-Z0-9]{4,12}$'),
  ADD CONSTRAINT "vehicles_make_model" CHECK (length("make_model") BETWEEN 1 AND 100 AND "make_model" !~ '[\r\n]'),
  ADD CONSTRAINT "vehicles_seating_capacity" CHECK ("seating_capacity" BETWEEN 1 AND 60),
  ADD CONSTRAINT "vehicles_colour" CHECK (length("colour") BETWEEN 1 AND 30 AND "colour" !~ '[\r\n]');

ALTER TABLE "vehicle_documents"
  ADD CONSTRAINT "vehicle_documents_doc_number" CHECK (
    length("doc_number") BETWEEN 1 AND 50 AND "doc_number" !~ '[\r\n]'),
  ADD CONSTRAINT "vehicle_documents_expiry_date" CHECK ("expiry_date" BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  ADD CONSTRAINT "vehicle_documents_notes" CHECK (length("notes") BETWEEN 1 AND 500);

ALTER TABLE "drivers"
  ADD CONSTRAINT "drivers_name" CHECK (length("name") BETWEEN 1 AND 100 AND "name" !~ '[\r\n]'),
  ADD CONSTRAINT "drivers_mobile" CHECK ("mobile" ~ '^\+[1-9][0-9]{7,14}$'),
  ADD CONSTRAINT "drivers_alt_mobile" CHECK ("alt_mobile" ~ '^\+[1-9][0-9]{7,14}$'),
  ADD CONSTRAINT "drivers_address" CHECK (length("address") BETWEEN 1 AND 300),
  ADD CONSTRAINT "drivers_licence_no" CHECK ("licence_no" ~ '^[A-Z0-9]{6,20}$'),
  ADD CONSTRAINT "drivers_licence_expiry" CHECK ("licence_expiry" BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
  ADD CONSTRAINT "drivers_joining_date" CHECK ("joining_date" BETWEEN DATE '1950-01-01' AND DATE '2100-12-31');

-- Leave: whole days, both included, at most 366 days. "period" is filled by the trigger below; the column is
-- nullable for Prisma (it cannot write a tstzrange), so this CHECK makes it required.
ALTER TABLE "driver_unavailability"
  ADD CONSTRAINT "driver_unavailability_dates" CHECK ("ends_on" >= "starts_on" AND "ends_on" - "starts_on" <= 365),
  ADD CONSTRAINT "driver_unavailability_period" CHECK ("period" IS NOT NULL AND NOT isempty("period")),
  ADD CONSTRAINT "driver_unavailability_reason" CHECK (length("reason") BETWEEN 1 AND 200 AND "reason" !~ '[\r\n]');

-- ---- Indexes Prisma cannot express ----------------------------------------------------
-- A category name once per company, ignoring upper/lower case, among categories that are not deleted.
CREATE UNIQUE INDEX "vehicle_categories_tenant_name_active_key"
  ON "vehicle_categories" ("tenant_id", lower("name")) WHERE "deleted_at" IS NULL;

-- ---- Leave period: computed in the company's time zone ---------------------------------
-- From 00:00 on the first day to 00:00 after the last day, in tenant_settings.timezone (default Asia/Kolkata).
-- Runs with the rights of the inserting role, so RLS applies to the settings lookup (own company only).
-- Plain function, NOT security definer.
CREATE FUNCTION public.driver_unavailability_set_period() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  zone text;
BEGIN
  -- Wrong order of dates: leave the period empty, so the CHECK "driver_unavailability_dates" reports it clearly.
  IF NEW.ends_on < NEW.starts_on THEN
    NEW.period := NULL;
    RETURN NEW;
  END IF;
  SELECT s.timezone INTO zone FROM public.tenant_settings AS s WHERE s.tenant_id = NEW.tenant_id;
  zone := COALESCE(zone, 'Asia/Kolkata');
  NEW.period := tstzrange(
    NEW.starts_on::timestamp AT TIME ZONE zone,
    (NEW.ends_on + 1)::timestamp AT TIME ZONE zone,
    '[)');
  RETURN NEW;
END
$$;

CREATE TRIGGER "driver_unavailability_set_period"
  BEFORE INSERT OR UPDATE ON "driver_unavailability"
  FOR EACH ROW EXECUTE FUNCTION public.driver_unavailability_set_period();

-- Two leave entries of the same driver can never overlap, even when saved at the same moment (FR-DRV-03).
ALTER TABLE "driver_unavailability"
  ADD CONSTRAINT "driver_unavailability_no_overlap"
  EXCLUDE USING gist ("tenant_id" WITH =, "driver_id" WITH =, "period" WITH &&);

-- ---- Privileges ----------------------------------------------------------------------
-- taxi_app: one company at a time (RLS below). Categories, vehicles and drivers are never deleted (deleted_at);
-- documents and leave entries are (the audit log keeps the record). Leave is never edited: removed and added again.
GRANT SELECT, INSERT, UPDATE ON "vehicle_categories", "vehicles", "drivers" TO taxi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "vehicle_documents" TO taxi_app;
GRANT SELECT, INSERT, DELETE ON "driver_unavailability" TO taxi_app;
-- taxi_platform: no rights on these tables. The Super Admin reads company data AS the company (ADR-0014 §4).

-- ---- Row Level Security --------------------------------------------------------------
ALTER TABLE "vehicle_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vehicle_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "vehicle_categories" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "vehicles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vehicles" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "vehicles" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "vehicle_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vehicle_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "vehicle_documents" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "drivers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "drivers" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "drivers" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "driver_unavailability" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "driver_unavailability" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "driver_unavailability" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());
