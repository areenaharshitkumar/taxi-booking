-- CreateEnum
CREATE TYPE "rounding_mode" AS ENUM ('NONE', 'NEAREST_1_HALF_UP', 'NEAREST_10_HALF_UP');

-- AlterTable
ALTER TABLE "refresh_tokens" ADD COLUMN     "tenant_id" UUID;

-- CreateTable
CREATE TABLE "tenant_settings" (
    "tenant_id" UUID NOT NULL,
    "advance_percent" DECIMAL(5,2) NOT NULL DEFAULT 20.00,
    "pay_later_enabled" BOOLEAN NOT NULL DEFAULT false,
    "quote_validity_hours" INTEGER NOT NULL DEFAULT 48,
    "min_lead_time_minutes" INTEGER NOT NULL DEFAULT 120,
    "assignment_buffer_minutes" INTEGER NOT NULL DEFAULT 60,
    "rounding_mode" "rounding_mode" NOT NULL DEFAULT 'NEAREST_1_HALF_UP',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "locale" TEXT NOT NULL DEFAULT 'en-IN',
    "brand_primary_color" TEXT,
    "brand_accent_color" TEXT,
    "tagline" TEXT,
    "contact_phone" TEXT,
    "contact_email" TEXT,
    "contact_address" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenant_settings_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "platform_feature_flags" (
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_feature_flags_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "tenant_feature_overrides" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN,
    "limit_value" INTEGER,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenant_feature_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenant_feature_overrides_tenant_id_id_key" ON "tenant_feature_overrides"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_feature_overrides_tenant_id_key_key" ON "tenant_feature_overrides"("tenant_id", "key");

-- CreateIndex
CREATE INDEX "refresh_tokens_tenant_id_idx" ON "refresh_tokens"("tenant_id");

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_feature_overrides" ADD CONSTRAINT "tenant_feature_overrides_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_feature_overrides" ADD CONSTRAINT "tenant_feature_overrides_key_fkey" FOREIGN KEY ("key") REFERENCES "platform_feature_flags"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================================
-- Hand-written part: tenant isolation (docs/decisions/ADR-0013, docs/07 §3, docs/05 §4).
-- Prisma does not track functions, triggers, policies or grants, so they live only here.
-- =====================================================================================

-- ---- The tenant of the current transaction -----------------------------------------
-- The API runs `SELECT set_config('app.tenant_id', <tenant uuid>, true)` at the start of every tenant
-- transaction (true = transaction-local). Missing OR empty ('' on a pooled connection that ran a tenant
-- transaction before) gives NULL, and `tenant_id = NULL` is never true: no context means zero rows.
-- Plain SQL function, NOT security definer.
CREATE FUNCTION public.current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;

-- ---- refresh_tokens.tenant_id: copied from the session, never chosen by the app ------------
UPDATE "refresh_tokens" AS rt
   SET "tenant_id" = s."tenant_id"
  FROM "auth_sessions" AS s
 WHERE s."id" = rt."session_id";

-- Runs with the rights of the inserting role, so RLS applies to the lookup: a role can only attach a
-- token to a session it can see. Unknown or invisible session -> error.
CREATE FUNCTION public.refresh_tokens_set_tenant() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  SELECT s.tenant_id INTO NEW.tenant_id FROM public.auth_sessions AS s WHERE s.id = NEW.session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'refresh token for an unknown session' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "refresh_tokens_set_tenant"
  BEFORE INSERT OR UPDATE OF "session_id", "tenant_id" ON "refresh_tokens"
  FOR EACH ROW EXECUTE FUNCTION public.refresh_tokens_set_tenant();

-- ---- CHECK constraints ----------------------------------------------------------------
-- Reserved subdomains can never become a tenant (ADR-0013). Keep in sync with RESERVED_SUBDOMAINS in @taxi/shared.
ALTER TABLE "tenants"
  ADD CONSTRAINT "tenants_slug_not_reserved" CHECK ("slug" NOT IN (
    'admin', 'www', 'api', 'app', 'mail', 'support', 'help', 'static', 'assets', 'cdn', 'status', 'billing'));

ALTER TABLE "tenant_settings"
  ADD CONSTRAINT "tenant_settings_advance_percent" CHECK ("advance_percent" >= 0 AND "advance_percent" <= 100),
  ADD CONSTRAINT "tenant_settings_quote_validity_hours" CHECK ("quote_validity_hours" BETWEEN 1 AND 720),
  ADD CONSTRAINT "tenant_settings_min_lead_time_minutes" CHECK ("min_lead_time_minutes" BETWEEN 0 AND 10080),
  ADD CONSTRAINT "tenant_settings_assignment_buffer_minutes" CHECK ("assignment_buffer_minutes" BETWEEN 0 AND 1440),
  ADD CONSTRAINT "tenant_settings_timezone" CHECK (length("timezone") BETWEEN 1 AND 64),
  ADD CONSTRAINT "tenant_settings_locale" CHECK ("locale" IN ('en-IN', 'hi-IN')),
  ADD CONSTRAINT "tenant_settings_brand_primary_color" CHECK ("brand_primary_color" ~ '^#[0-9a-f]{6}$'),
  ADD CONSTRAINT "tenant_settings_brand_accent_color" CHECK ("brand_accent_color" ~ '^#[0-9a-f]{6}$'),
  ADD CONSTRAINT "tenant_settings_tagline" CHECK (length("tagline") BETWEEN 1 AND 120 AND "tagline" !~ '[\r\n]'),
  ADD CONSTRAINT "tenant_settings_contact_phone" CHECK ("contact_phone" ~ '^\+[1-9][0-9]{7,14}$'),
  ADD CONSTRAINT "tenant_settings_contact_email" CHECK ("contact_email" = lower("contact_email") AND length("contact_email") <= 254),
  ADD CONSTRAINT "tenant_settings_contact_address" CHECK (length("contact_address") BETWEEN 1 AND 300);

ALTER TABLE "tenant_feature_overrides"
  ADD CONSTRAINT "tenant_feature_overrides_reason" CHECK (length("reason") BETWEEN 3 AND 500),
  ADD CONSTRAINT "tenant_feature_overrides_limit_value" CHECK ("limit_value" >= 0);

-- ---- Catalogue: platform feature switches, all OFF ("Coming soon", CLAUDE.md scope decisions) ----
-- Keep in sync with FEATURE_FLAGS in @taxi/shared.
INSERT INTO "platform_feature_flags" ("key", "enabled", "description", "updated_at") VALUES
  ('sms', false, 'SMS notifications', now()),
  ('whatsapp', false, 'Automated WhatsApp messages', now()),
  ('push', false, 'Push notifications to the mobile apps', now()),
  ('online_payment', false, 'Online payment (Razorpay)', now()),
  ('google_maps', false, 'Distance and travel time from Google Maps', now()),
  ('mobile_otp', false, 'Login with a mobile OTP', now());

-- Every existing tenant gets its settings row with the defaults.
INSERT INTO "tenant_settings" ("tenant_id", "updated_at")
SELECT "id", now() FROM "tenants"
ON CONFLICT ("tenant_id") DO NOTHING;

-- ---- Privileges: start from nothing, then grant table by table ---------------------------
-- New tables no longer get rights automatically: each migration grants what its table needs.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM taxi_app;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM taxi_app, taxi_platform;

-- taxi_app: tenant data of ONE tenant at a time (RLS below), catalogues read-only.
GRANT SELECT ON "modules", "permissions", "platform_feature_flags" TO taxi_app;
GRANT SELECT ON "tenants", "tenant_domains", "tenant_feature_overrides" TO taxi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "users", "roles", "role_permissions", "user_roles", "auth_sessions", "refresh_tokens", "auth_tokens"
  TO taxi_app;
GRANT SELECT, INSERT, UPDATE ON "tenant_settings" TO taxi_app;
GRANT SELECT, INSERT ON "audit_logs" TO taxi_app; -- append-only
-- No rights at all on platform_admins and platform_admin_recovery_codes.

-- taxi_platform: platform data only. No rights on users, roles or any tenant business table.
GRANT SELECT ON "modules", "permissions", "platform_feature_flags", "tenants", "tenant_domains" TO taxi_platform;
GRANT SELECT, UPDATE ON "platform_admins" TO taxi_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON "platform_admin_recovery_codes" TO taxi_platform;
GRANT SELECT, INSERT, UPDATE ON "auth_sessions", "refresh_tokens" TO taxi_platform; -- own rows only (RLS)
GRANT SELECT, INSERT ON "audit_logs" TO taxi_platform; -- platform rows only (RLS), append-only

-- ---- Row Level Security ------------------------------------------------------------------
-- FORCE = also applies to the table owner. taxi_migrator has BYPASSRLS (it owns the tables and could switch
-- RLS off anyway); the running API never uses it. Policies are per role: a role without a policy sees nothing.

ALTER TABLE "tenants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_own_row" ON "tenants" FOR SELECT TO taxi_app
  USING ("id" = public.current_tenant_id());
CREATE POLICY "platform_read" ON "tenants" FOR SELECT TO taxi_platform
  USING (true);

ALTER TABLE "tenant_domains" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_domains" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_domains" FOR SELECT TO taxi_app
  USING ("tenant_id" = public.current_tenant_id());
CREATE POLICY "platform_read" ON "tenant_domains" FOR SELECT TO taxi_platform
  USING (true);

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "users" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "roles" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "roles" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "role_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "role_permissions" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "user_roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_roles" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "user_roles" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "auth_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auth_tokens" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "auth_tokens" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "tenant_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_settings" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

ALTER TABLE "tenant_feature_overrides" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_feature_overrides" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_feature_overrides" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());

-- Shared tables: tenant rows for taxi_app, platform rows (tenant_id IS NULL) for taxi_platform.
ALTER TABLE "auth_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auth_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "auth_sessions" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());
CREATE POLICY "platform_rows" ON "auth_sessions" FOR ALL TO taxi_platform
  USING ("tenant_id" IS NULL)
  WITH CHECK ("tenant_id" IS NULL);

ALTER TABLE "refresh_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "refresh_tokens" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "refresh_tokens" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());
CREATE POLICY "platform_rows" ON "refresh_tokens" FOR ALL TO taxi_platform
  USING ("tenant_id" IS NULL)
  WITH CHECK ("tenant_id" IS NULL);

ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "audit_logs" FOR ALL TO taxi_app
  USING ("tenant_id" = public.current_tenant_id())
  WITH CHECK ("tenant_id" = public.current_tenant_id());
CREATE POLICY "platform_rows" ON "audit_logs" FOR ALL TO taxi_platform
  USING ("tenant_id" IS NULL)
  WITH CHECK ("tenant_id" IS NULL);
