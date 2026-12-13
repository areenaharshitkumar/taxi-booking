-- CreateEnum
CREATE TYPE "subscription_status" AS ENUM ('TRIAL', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "billing_cycle" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('CASH', 'UPI', 'BANK_TRANSFER', 'ONLINE');

-- CreateEnum
CREATE TYPE "plan_limit" AS ENUM ('VEHICLES', 'DRIVERS', 'STAFF');

-- CreateEnum
CREATE TYPE "subscription_notice_kind" AS ENUM ('REMINDER', 'GRACE_STARTED', 'EXPIRED');

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "setup_completed_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "subscription_plans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "description" TEXT,
    "price_monthly" DECIMAL(12,2) NOT NULL,
    "price_yearly" DECIMAL(12,2) NOT NULL,
    "trial_days" INTEGER NOT NULL DEFAULT 30,
    "max_vehicles" INTEGER,
    "max_drivers" INTEGER,
    "max_staff" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan_modules" (
    "plan_id" UUID NOT NULL,
    "module_key" TEXT NOT NULL,

    CONSTRAINT "plan_modules_pkey" PRIMARY KEY ("plan_id","module_key")
);

-- CreateTable
CREATE TABLE "tenant_subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "billing_cycle" "billing_cycle" NOT NULL DEFAULT 'MONTHLY',
    "status" "subscription_status" NOT NULL,
    "trial_ends_on" DATE,
    "period_start" DATE,
    "period_end" DATE,
    "grace_ends_on" DATE,
    "grace_days" INTEGER,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenant_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" "payment_method" NOT NULL,
    "paid_on" DATE NOT NULL,
    "reference" TEXT,
    "note" TEXT,
    "covers_until" DATE,
    "recorded_by_admin_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_module_overrides" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "module_key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "reason" TEXT NOT NULL,
    "updated_by_admin_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenant_module_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_limit_overrides" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "limit_key" "plan_limit" NOT NULL,
    "max_value" INTEGER,
    "reason" TEXT NOT NULL,
    "updated_by_admin_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenant_limit_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "platform_admin_id" UUID NOT NULL,
    "admin_name" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),

    CONSTRAINT "support_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_notices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "kind" "subscription_notice_kind" NOT NULL,
    "ref_date" DATE NOT NULL,
    "days_before" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_notices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_settings" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "platform_name" TEXT NOT NULL DEFAULT 'TaxiPlatform',
    "support_email" TEXT,
    "legal_footer" TEXT,
    "reminder_time" TEXT NOT NULL DEFAULT '09:00',
    "reminder_days" INTEGER[] DEFAULT ARRAY[7, 1]::INTEGER[],
    "default_grace_days" INTEGER NOT NULL DEFAULT 7,
    "updated_by_admin_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_job_runs" (
    "job" TEXT NOT NULL,
    "run_date" DATE NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "summary" JSONB,

    CONSTRAINT "platform_job_runs_pkey" PRIMARY KEY ("job","run_date")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscription_plans_name_key" ON "subscription_plans"("name");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_subscriptions_tenant_id_key" ON "tenant_subscriptions"("tenant_id");

-- CreateIndex
CREATE INDEX "tenant_subscriptions_status_idx" ON "tenant_subscriptions"("status");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_subscriptions_tenant_id_id_key" ON "tenant_subscriptions"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "subscription_payments_tenant_id_paid_on_idx" ON "subscription_payments"("tenant_id", "paid_on" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "subscription_payments_tenant_id_id_key" ON "subscription_payments"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_module_overrides_tenant_id_id_key" ON "tenant_module_overrides"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_module_overrides_tenant_id_module_key_key" ON "tenant_module_overrides"("tenant_id", "module_key");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_limit_overrides_tenant_id_id_key" ON "tenant_limit_overrides"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_limit_overrides_tenant_id_limit_key_key" ON "tenant_limit_overrides"("tenant_id", "limit_key");

-- CreateIndex
CREATE INDEX "support_sessions_tenant_id_started_at_idx" ON "support_sessions"("tenant_id", "started_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "support_sessions_tenant_id_id_key" ON "support_sessions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "support_sessions_one_open" ON "support_sessions"("tenant_id", "platform_admin_id") WHERE (ended_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "subscription_notices_tenant_id_id_key" ON "subscription_notices"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_notices_subscription_id_kind_ref_date_days_bef_key" ON "subscription_notices"("subscription_id", "kind", "ref_date", "days_before");

-- AddForeignKey
ALTER TABLE "plan_modules" ADD CONSTRAINT "plan_modules_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_modules" ADD CONSTRAINT "plan_modules_module_key_fkey" FOREIGN KEY ("module_key") REFERENCES "modules"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_subscriptions" ADD CONSTRAINT "tenant_subscriptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_subscriptions" ADD CONSTRAINT "tenant_subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_tenant_id_subscription_id_fkey" FOREIGN KEY ("tenant_id", "subscription_id") REFERENCES "tenant_subscriptions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_recorded_by_admin_id_fkey" FOREIGN KEY ("recorded_by_admin_id") REFERENCES "platform_admins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_module_overrides" ADD CONSTRAINT "tenant_module_overrides_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_module_overrides" ADD CONSTRAINT "tenant_module_overrides_module_key_fkey" FOREIGN KEY ("module_key") REFERENCES "modules"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_limit_overrides" ADD CONSTRAINT "tenant_limit_overrides_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_sessions" ADD CONSTRAINT "support_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_sessions" ADD CONSTRAINT "support_sessions_platform_admin_id_fkey" FOREIGN KEY ("platform_admin_id") REFERENCES "platform_admins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_notices" ADD CONSTRAINT "subscription_notices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_notices" ADD CONSTRAINT "subscription_notices_tenant_id_subscription_id_fkey" FOREIGN KEY ("tenant_id", "subscription_id") REFERENCES "tenant_subscriptions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================================
-- Hand-written part: Super Admin (docs/decisions/ADR-0014). Prisma does not track CHECK constraints,
-- grants or RLS policies, so they live only here.
-- =====================================================================================

-- Companies that existed before this migration are fully set up.
UPDATE "tenants" SET "setup_completed_at" = "created_at" WHERE "setup_completed_at" IS NULL;

-- ---- CHECK constraints ----------------------------------------------------------------
ALTER TABLE "subscription_plans"
  ADD CONSTRAINT "subscription_plans_name" CHECK (length("name") BETWEEN 1 AND 60 AND "name" = btrim("name") AND "name" !~ '[\r\n]'),
  ADD CONSTRAINT "subscription_plans_description" CHECK (length("description") BETWEEN 1 AND 300),
  ADD CONSTRAINT "subscription_plans_prices" CHECK ("price_monthly" >= 0 AND "price_yearly" >= 0),
  ADD CONSTRAINT "subscription_plans_trial_days" CHECK ("trial_days" BETWEEN 0 AND 90),
  ADD CONSTRAINT "subscription_plans_limits" CHECK (
    coalesce("max_vehicles", 0) >= 0 AND coalesce("max_drivers", 0) >= 0 AND coalesce("max_staff", 0) >= 0);

ALTER TABLE "tenant_subscriptions"
  ADD CONSTRAINT "tenant_subscriptions_grace_days" CHECK ("grace_days" BETWEEN 0 AND 60),
  ADD CONSTRAINT "tenant_subscriptions_trial_has_end" CHECK ("status" <> 'TRIAL' OR "trial_ends_on" IS NOT NULL),
  ADD CONSTRAINT "tenant_subscriptions_active_has_period" CHECK (
    "status" <> 'ACTIVE' OR ("period_start" IS NOT NULL AND "period_end" IS NOT NULL)),
  ADD CONSTRAINT "tenant_subscriptions_period_order" CHECK ("period_end" >= "period_start"),
  ADD CONSTRAINT "tenant_subscriptions_grace_has_end" CHECK (
    "status" NOT IN ('PAST_DUE', 'EXPIRED') OR "grace_ends_on" IS NOT NULL),
  ADD CONSTRAINT "tenant_subscriptions_cancelled" CHECK ("status" <> 'CANCELLED' OR "cancelled_at" IS NOT NULL),
  ADD CONSTRAINT "tenant_subscriptions_cancel_reason" CHECK (length("cancel_reason") BETWEEN 3 AND 500);

ALTER TABLE "subscription_payments"
  ADD CONSTRAINT "subscription_payments_amount" CHECK ("amount" > 0),
  ADD CONSTRAINT "subscription_payments_reference" CHECK (length("reference") BETWEEN 1 AND 100),
  ADD CONSTRAINT "subscription_payments_note" CHECK (length("note") BETWEEN 1 AND 500);

-- Core modules (company, staff, dashboard) can be added but never removed for a tenant.
-- Keep in sync with CORE_MODULES in @taxi/shared.
ALTER TABLE "tenant_module_overrides"
  ADD CONSTRAINT "tenant_module_overrides_reason" CHECK (length("reason") BETWEEN 3 AND 500),
  ADD CONSTRAINT "tenant_module_overrides_core_stays_on" CHECK (
    "enabled" OR "module_key" NOT IN ('company', 'staff', 'dashboard'));

ALTER TABLE "tenant_limit_overrides"
  ADD CONSTRAINT "tenant_limit_overrides_reason" CHECK (length("reason") BETWEEN 3 AND 500),
  ADD CONSTRAINT "tenant_limit_overrides_max_value" CHECK ("max_value" >= 0);

ALTER TABLE "support_sessions"
  ADD CONSTRAINT "support_sessions_reason" CHECK (length("reason") BETWEEN 10 AND 500),
  ADD CONSTRAINT "support_sessions_admin_name" CHECK (length("admin_name") BETWEEN 1 AND 100),
  ADD CONSTRAINT "support_sessions_times" CHECK (
    "expires_at" > "started_at" AND ("ended_at" IS NULL OR "ended_at" >= "started_at"));

ALTER TABLE "subscription_notices"
  ADD CONSTRAINT "subscription_notices_days_before" CHECK ("days_before" >= 0);

ALTER TABLE "platform_settings"
  ADD CONSTRAINT "platform_settings_single_row" CHECK ("id" = 1),
  ADD CONSTRAINT "platform_settings_platform_name" CHECK (
    length("platform_name") BETWEEN 1 AND 60 AND "platform_name" = btrim("platform_name") AND "platform_name" !~ '[\r\n]'),
  ADD CONSTRAINT "platform_settings_support_email" CHECK (
    "support_email" = lower("support_email") AND length("support_email") <= 254),
  ADD CONSTRAINT "platform_settings_legal_footer" CHECK (length("legal_footer") BETWEEN 1 AND 500),
  ADD CONSTRAINT "platform_settings_reminder_time" CHECK ("reminder_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- Prisma lists cannot be declared NOT NULL, so the CHECK does it.
  ADD CONSTRAINT "platform_settings_reminder_days" CHECK (
    "reminder_days" IS NOT NULL AND cardinality("reminder_days") BETWEEN 1 AND 5
    AND array_position("reminder_days", NULL) IS NULL
    AND 1 <= ALL ("reminder_days") AND 60 >= ALL ("reminder_days")),
  ADD CONSTRAINT "platform_settings_default_grace_days" CHECK ("default_grace_days" BETWEEN 0 AND 60);

ALTER TABLE "platform_job_runs"
  ADD CONSTRAINT "platform_job_runs_job" CHECK (length("job") BETWEEN 1 AND 60);

-- The one settings row, with the defaults (owner decisions Q-P5-5).
INSERT INTO "platform_settings" ("id", "updated_at") VALUES (1, now());

-- ---- Privileges ----------------------------------------------------------------------
-- taxi_platform: manages companies, plans, subscriptions and support sessions. It still has no access to
-- users, roles, tenant sessions or any tenant business table (ADR-0014 §2). Nothing is ever deleted except
-- plan-module links, overrides and an unsent notice.
GRANT INSERT, UPDATE ON "tenants", "tenant_domains" TO taxi_platform;
GRANT UPDATE ON "platform_feature_flags" TO taxi_platform;
GRANT SELECT, INSERT, UPDATE ON "subscription_plans" TO taxi_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON "plan_modules" TO taxi_platform;
GRANT SELECT, INSERT, UPDATE ON "tenant_subscriptions" TO taxi_platform;
GRANT SELECT, INSERT ON "subscription_payments" TO taxi_platform; -- append-only
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "tenant_module_overrides", "tenant_limit_overrides", "tenant_feature_overrides" TO taxi_platform;
GRANT SELECT, INSERT, UPDATE ON "support_sessions" TO taxi_platform;
GRANT SELECT, INSERT, DELETE ON "subscription_notices" TO taxi_platform;
GRANT SELECT, UPDATE ON "platform_settings" TO taxi_platform;
GRANT SELECT, INSERT, UPDATE ON "platform_job_runs" TO taxi_platform;

-- taxi_app: a company can READ its own plan, subscription, payments, overrides and support sessions (RLS),
-- never change them. No access to platform settings or job runs.
GRANT SELECT ON
  "subscription_plans", "plan_modules", "tenant_subscriptions", "subscription_payments",
  "tenant_module_overrides", "tenant_limit_overrides", "support_sessions", "subscription_notices"
  TO taxi_app;

-- ---- Row Level Security --------------------------------------------------------------
-- The platform role now creates and edits companies (never deletes: no DELETE grant).
CREATE POLICY "platform_insert" ON "tenants" FOR INSERT TO taxi_platform WITH CHECK (true);
CREATE POLICY "platform_update" ON "tenants" FOR UPDATE TO taxi_platform USING (true) WITH CHECK (true);
CREATE POLICY "platform_insert" ON "tenant_domains" FOR INSERT TO taxi_platform WITH CHECK (true);
CREATE POLICY "platform_update" ON "tenant_domains" FOR UPDATE TO taxi_platform USING (true) WITH CHECK (true);

-- Per-tenant switches are written by the Super Admin (ADR-0013); tenants keep their read-only policy.
CREATE POLICY "platform_all" ON "tenant_feature_overrides" FOR ALL TO taxi_platform USING (true) WITH CHECK (true);

-- New tables with tenant_id: the company reads its own rows; the platform role manages them.
ALTER TABLE "tenant_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_subscriptions" FOR SELECT TO taxi_app
  USING ("tenant_id" = public.current_tenant_id());
CREATE POLICY "platform_all" ON "tenant_subscriptions" FOR ALL TO taxi_platform USING (true) WITH CHECK (true);

ALTER TABLE "subscription_payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subscription_payments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "subscription_payments" FOR SELECT TO taxi_app
  USING ("tenant_id" = public.current_tenant_id());
CREATE POLICY "platform_all" ON "subscription_payments" FOR ALL TO taxi_platform USING (true) WITH CHECK (true);

ALTER TABLE "tenant_module_overrides" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_module_overrides" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_module_overrides" FOR SELECT TO taxi_app
  USING ("tenant_id" = public.current_tenant_id());
CREATE POLICY "platform_all" ON "tenant_module_overrides" FOR ALL TO taxi_platform USING (true) WITH CHECK (true);

ALTER TABLE "tenant_limit_overrides" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_limit_overrides" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_limit_overrides" FOR SELECT TO taxi_app
  USING ("tenant_id" = public.current_tenant_id());
CREATE POLICY "platform_all" ON "tenant_limit_overrides" FOR ALL TO taxi_platform USING (true) WITH CHECK (true);

ALTER TABLE "support_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "support_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "support_sessions" FOR SELECT TO taxi_app
  USING ("tenant_id" = public.current_tenant_id());
CREATE POLICY "platform_all" ON "support_sessions" FOR ALL TO taxi_platform USING (true) WITH CHECK (true);

ALTER TABLE "subscription_notices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subscription_notices" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "subscription_notices" FOR SELECT TO taxi_app
  USING ("tenant_id" = public.current_tenant_id());
CREATE POLICY "platform_all" ON "subscription_notices" FOR ALL TO taxi_platform USING (true) WITH CHECK (true);

-- Plans: a company sees ONLY the plan it is on (a custom plan for one company stays private).
-- The subquery itself runs under the tenant_subscriptions policy above (own row only).
ALTER TABLE "subscription_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subscription_plans" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_own_plan" ON "subscription_plans" FOR SELECT TO taxi_app
  USING ("id" IN (SELECT s."plan_id" FROM "tenant_subscriptions" AS s WHERE s."tenant_id" = public.current_tenant_id()));
CREATE POLICY "platform_all" ON "subscription_plans" FOR ALL TO taxi_platform USING (true) WITH CHECK (true);

ALTER TABLE "plan_modules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "plan_modules" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_own_plan" ON "plan_modules" FOR SELECT TO taxi_app
  USING ("plan_id" IN (SELECT s."plan_id" FROM "tenant_subscriptions" AS s WHERE s."tenant_id" = public.current_tenant_id()));
CREATE POLICY "platform_all" ON "plan_modules" FOR ALL TO taxi_platform USING (true) WITH CHECK (true);

-- platform_settings and platform_job_runs have no tenant data and no RLS: only taxi_platform can reach them.
