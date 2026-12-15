-- CreateEnum
CREATE TYPE "driver_contact_visibility" AS ENUM ('ASSIGNED_UNTIL_COMPLETE', 'NEVER');

-- CreateEnum
CREATE TYPE "driver_contact_mode" AS ENUM ('SHOW_NUMBER', 'CALL_BUTTON');

-- CreateEnum
CREATE TYPE "payment_display_mode" AS ENUM ('UPI_ONLY', 'UPI_AND_BANK');

-- CreateEnum
CREATE TYPE "page_slug" AS ENUM ('TERMS', 'PRIVACY', 'CANCELLATION', 'ABOUT');

-- AlterTable
ALTER TABLE "tenant_settings" ADD COLUMN     "booking_settings_confirmed_at" TIMESTAMPTZ(6),
ADD COLUMN     "driver_contact_mode" "driver_contact_mode" NOT NULL DEFAULT 'SHOW_NUMBER',
ADD COLUMN     "driver_contact_visibility" "driver_contact_visibility" NOT NULL DEFAULT 'ASSIGNED_UNTIL_COMPLETE',
ADD COLUMN     "gstin" TEXT,
ADD COLUMN     "hero_heading" TEXT,
ADD COLUMN     "hero_subtext" TEXT,
ADD COLUMN     "logo_file" TEXT;

-- CreateTable
CREATE TABLE "tenant_payment_details" (
    "tenant_id" UUID NOT NULL,
    "upi_id" TEXT NOT NULL,
    "account_holder_name" TEXT,
    "account_number" TEXT,
    "ifsc" TEXT,
    "bank_name" TEXT,
    "display_mode" "payment_display_mode" NOT NULL DEFAULT 'UPI_ONLY',
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenant_payment_details_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "tenant_pages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "slug" "page_slug" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "is_template" BOOLEAN NOT NULL DEFAULT true,
    "reviewed_at" TIMESTAMPTZ(6),
    "reviewed_by_user_id" UUID,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenant_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "user_id" UUID,
    "name" TEXT NOT NULL,
    "mobile" TEXT,
    "email" TEXT,
    "notes" TEXT,
    "anonymised_at" TIMESTAMPTZ(6),
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenant_pages_tenant_id_id_key" ON "tenant_pages"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_pages_tenant_id_slug_key" ON "tenant_pages"("tenant_id", "slug");

-- CreateIndex
CREATE INDEX "customers_tenant_id_mobile_idx" ON "customers"("tenant_id", "mobile");

-- CreateIndex
CREATE INDEX "customers_tenant_id_email_idx" ON "customers"("tenant_id", "email");

-- CreateIndex
CREATE INDEX "customers_tenant_id_created_at_idx" ON "customers"("tenant_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "customers_tenant_id_id_key" ON "customers"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "customers_tenant_id_user_id_key" ON "customers"("tenant_id", "user_id");

-- AddForeignKey
ALTER TABLE "tenant_payment_details" ADD CONSTRAINT "tenant_payment_details_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_pages" ADD CONSTRAINT "tenant_pages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================================
-- Hand-written part: Taxi Owner dashboard (docs/decisions/ADR-0015). Prisma does not track CHECK constraints,
-- grants or RLS policies, so they live only here.
-- =====================================================================================

-- ---- CHECK constraints ----------------------------------------------------------------
-- GSTIN: 2-digit state code + PAN (5 letters, 4 digits, 1 letter) + entity code + 'Z' + check character.
-- The check character itself is verified by the API (Luhn mod 36).
ALTER TABLE "tenant_settings"
  ADD CONSTRAINT "tenant_settings_gstin" CHECK ("gstin" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  ADD CONSTRAINT "tenant_settings_logo_file" CHECK ("logo_file" ~ '^logo-[0-9a-f]{32}\.(png|jpg|webp)$'),
  ADD CONSTRAINT "tenant_settings_hero_heading" CHECK (length("hero_heading") BETWEEN 1 AND 80 AND "hero_heading" !~ '[\r\n]'),
  ADD CONSTRAINT "tenant_settings_hero_subtext" CHECK (length("hero_subtext") BETWEEN 1 AND 200 AND "hero_subtext" !~ '[\r\n]');

-- Payment details (owner decision Q-P6-4): bank fields all set or all empty; "UPI + bank" needs them.
ALTER TABLE "tenant_payment_details"
  ADD CONSTRAINT "tenant_payment_details_upi_id" CHECK (
    "upi_id" = lower("upi_id") AND length("upi_id") <= 100 AND "upi_id" ~ '^[a-z0-9][a-z0-9._-]{1,63}@[a-z][a-z0-9]{1,63}$'),
  ADD CONSTRAINT "tenant_payment_details_account_holder_name" CHECK (
    length("account_holder_name") BETWEEN 2 AND 100 AND "account_holder_name" !~ '[\r\n]'),
  ADD CONSTRAINT "tenant_payment_details_account_number" CHECK ("account_number" ~ '^[0-9]{9,18}$'),
  ADD CONSTRAINT "tenant_payment_details_ifsc" CHECK ("ifsc" ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  ADD CONSTRAINT "tenant_payment_details_bank_name" CHECK (
    length("bank_name") BETWEEN 2 AND 100 AND "bank_name" !~ '[\r\n]'),
  ADD CONSTRAINT "tenant_payment_details_bank_all_or_none" CHECK (
    num_nonnulls("account_holder_name", "account_number", "ifsc", "bank_name") IN (0, 4)),
  ADD CONSTRAINT "tenant_payment_details_display_needs_bank" CHECK (
    "display_mode" = 'UPI_ONLY' OR "account_number" IS NOT NULL);

ALTER TABLE "tenant_pages"
  ADD CONSTRAINT "tenant_pages_title" CHECK (length("title") BETWEEN 1 AND 100 AND "title" !~ '[\r\n]'),
  ADD CONSTRAINT "tenant_pages_body" CHECK (length("body") BETWEEN 1 AND 20000),
  ADD CONSTRAINT "tenant_pages_reviewed_by" CHECK ("reviewed_at" IS NULL OR "reviewed_by_user_id" IS NOT NULL);

ALTER TABLE "customers"
  ADD CONSTRAINT "customers_name" CHECK (length("name") BETWEEN 1 AND 100 AND "name" !~ '[\r\n]'),
  ADD CONSTRAINT "customers_mobile" CHECK ("mobile" ~ '^\+[1-9][0-9]{7,14}$'),
  ADD CONSTRAINT "customers_email" CHECK ("email" = lower("email") AND length("email") <= 254),
  ADD CONSTRAINT "customers_notes" CHECK (length("notes") BETWEEN 1 AND 1000),
  -- Staff-entered customers always have a mobile; registered ones may not (it is optional at registration).
  ADD CONSTRAINT "customers_reachable" CHECK (
    "mobile" IS NOT NULL OR "user_id" IS NOT NULL OR "anonymised_at" IS NOT NULL);

-- ---- Permission catalogue (keep in sync with PERMISSIONS in @taxi/shared) ---------------
INSERT INTO "permissions" ("key", "module_key", "description") VALUES
  ('payment_details.manage', 'company', 'Change payment instructions (UPI / bank details)');
UPDATE "permissions" SET "description" = 'Edit website text and contact details' WHERE "key" = 'website.update';

-- Every existing Owner role gets the new Owner-only permission (new companies get it from ensureSystemRoles).
INSERT INTO "role_permissions" ("tenant_id", "role_id", "permission_key")
SELECT r."tenant_id", r."id", 'payment_details.manage' FROM "roles" AS r WHERE r."key" = 'owner'
ON CONFLICT DO NOTHING;

-- ---- Existing registered customers get their customer record ----------------------------
INSERT INTO "customers" ("tenant_id", "user_id", "name", "mobile", "email", "created_at", "updated_at")
SELECT u."tenant_id", u."id", u."name", u."mobile", u."email", u."created_at", now()
  FROM "users" AS u
 WHERE u."deleted_at" IS NULL
   AND EXISTS (
     SELECT 1 FROM "user_roles" AS ur
       JOIN "roles" AS r ON r."tenant_id" = ur."tenant_id" AND r."id" = ur."role_id"
      WHERE ur."tenant_id" = u."tenant_id" AND ur."user_id" = u."id" AND r."key" = 'customer')
ON CONFLICT DO NOTHING;

-- ---- Privileges ----------------------------------------------------------------------
-- taxi_app: one company at a time (RLS below). Customers are never deleted (anonymised instead).
GRANT SELECT, INSERT, UPDATE, DELETE ON "tenant_payment_details", "tenant_pages" TO taxi_app;
GRANT SELECT, INSERT, UPDATE ON "customers" TO taxi_app;
-- A company may rename ITSELF (display and legal name only); every other column stays read-only.
GRANT UPDATE ("display_name", "legal_name", "updated_at") ON "tenants" TO taxi_app;
-- taxi_platform: no rights on these tables. The Super Admin reads company data AS the company (ADR-0014 §4).

-- ---- Row Level Security --------------------------------------------------------------
CREATE POLICY "tenant_update_own_row" ON "tenants" FOR UPDATE TO taxi_app
  USING ("id" = public.current_tenant_id())
  WITH CHECK ("id" = public.current_tenant_id());

ALTER TABLE "tenant_payment_details" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_payment_details" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_payment_details" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "tenant_pages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_pages" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_pages" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customers" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "customers" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());
