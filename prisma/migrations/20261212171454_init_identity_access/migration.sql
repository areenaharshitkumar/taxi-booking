-- CreateEnum
CREATE TYPE "tenant_status" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "domain_type" AS ENUM ('SUBDOMAIN', 'CUSTOM');

-- CreateEnum
CREATE TYPE "user_status" AS ENUM ('INVITED', 'ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "auth_token_purpose" AS ENUM ('INVITE', 'RESET_PASSWORD', 'VERIFY_EMAIL', 'GUEST_BOOKING');

-- CreateEnum
CREATE TYPE "actor_type" AS ENUM ('USER', 'PLATFORM_ADMIN', 'CUSTOMER', 'SYSTEM');

-- CreateTable
CREATE TABLE "tenants" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "legal_name" TEXT,
    "status" "tenant_status" NOT NULL DEFAULT 'ACTIVE',
    "suspension_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_domains" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "host" TEXT NOT NULL,
    "type" "domain_type" NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "verified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenant_domains_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules" (
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "modules_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "permissions" (
    "key" TEXT NOT NULL,
    "module_key" TEXT NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "platform_admins" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "status" "user_status" NOT NULL DEFAULT 'ACTIVE',
    "failed_login_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(6),
    "last_login_at" TIMESTAMPTZ(6),
    "totp_secret_encrypted" TEXT,
    "totp_enabled_at" TIMESTAMPTZ(6),
    "totp_last_used_step" BIGINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_admin_recovery_codes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "platform_admin_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "batch_id" UUID NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_admin_recovery_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "mobile" TEXT,
    "name" TEXT NOT NULL,
    "password_hash" TEXT,
    "email_verified_at" TIMESTAMPTZ(6),
    "status" "user_status" NOT NULL DEFAULT 'INVITED',
    "failed_login_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(6),
    "last_login_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "tenant_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "permission_key" TEXT NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id","permission_key")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("user_id","role_id")
);

-- CreateTable
CREATE TABLE "auth_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID,
    "user_id" UUID,
    "platform_admin_id" UUID,
    "ip" INET,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "absolute_expires_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "revoke_reason" TEXT,

    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "session_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "replaced_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "user_id" UUID,
    "purpose" "auth_token_purpose" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID,
    "actor_type" "actor_type" NOT NULL,
    "actor_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT,
    "entity_id" UUID,
    "changes" JSONB,
    "ip" INET,
    "user_agent" TEXT,
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenants_slug_key" ON "tenants"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_domains_host_key" ON "tenant_domains"("host");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_domains_tenant_id_id_key" ON "tenant_domains"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_domains_one_primary" ON "tenant_domains"("tenant_id") WHERE (is_primary);

-- CreateIndex
CREATE UNIQUE INDEX "platform_admins_email_key" ON "platform_admins"("email");

-- CreateIndex
CREATE INDEX "platform_admin_recovery_codes_platform_admin_id_idx" ON "platform_admin_recovery_codes"("platform_admin_id");

-- CreateIndex
CREATE UNIQUE INDEX "users_tenant_id_id_key" ON "users"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "users_tenant_email_active_key" ON "users"("tenant_id", "email") WHERE (deleted_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "roles_tenant_id_id_key" ON "roles"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "roles_tenant_id_key_key" ON "roles"("tenant_id", "key");

-- CreateIndex
CREATE INDEX "role_permissions_tenant_id_role_id_idx" ON "role_permissions"("tenant_id", "role_id");

-- CreateIndex
CREATE INDEX "user_roles_tenant_id_role_id_idx" ON "user_roles"("tenant_id", "role_id");

-- CreateIndex
CREATE INDEX "auth_sessions_tenant_id_user_id_idx" ON "auth_sessions"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "auth_sessions_platform_admin_id_idx" ON "auth_sessions"("platform_admin_id");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_session_id_idx" ON "refresh_tokens"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "auth_tokens_token_hash_key" ON "auth_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "auth_tokens_tenant_id_user_id_purpose_idx" ON "auth_tokens"("tenant_id", "user_id", "purpose");

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_created_at_idx" ON "audit_logs"("tenant_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_entity_type_entity_id_idx" ON "audit_logs"("tenant_id", "entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "tenant_domains" ADD CONSTRAINT "tenant_domains_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "permissions" ADD CONSTRAINT "permissions_module_key_fkey" FOREIGN KEY ("module_key") REFERENCES "modules"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_admin_recovery_codes" ADD CONSTRAINT "platform_admin_recovery_codes_platform_admin_id_fkey" FOREIGN KEY ("platform_admin_id") REFERENCES "platform_admins"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles" ADD CONSTRAINT "roles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_tenant_id_role_id_fkey" FOREIGN KEY ("tenant_id", "role_id") REFERENCES "roles"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_key_fkey" FOREIGN KEY ("permission_key") REFERENCES "permissions"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_tenant_id_role_id_fkey" FOREIGN KEY ("tenant_id", "role_id") REFERENCES "roles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_platform_admin_id_fkey" FOREIGN KEY ("platform_admin_id") REFERENCES "platform_admins"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "auth_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_tokens" ADD CONSTRAINT "auth_tokens_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_tokens" ADD CONSTRAINT "auth_tokens_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "users"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- =====================================================================================
-- Hand-written part (Prisma cannot express these). See docs/05-DB-SCHEMA-PROPOSAL.md.
-- =====================================================================================

-- ---- CHECK constraints ----
ALTER TABLE "tenants"
  ADD CONSTRAINT "tenants_slug_format" CHECK ("slug" ~ '^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$'),
  ADD CONSTRAINT "tenants_suspension_reason" CHECK ("status" <> 'SUSPENDED' OR "suspension_reason" IS NOT NULL);

ALTER TABLE "tenant_domains"
  ADD CONSTRAINT "tenant_domains_host_lowercase" CHECK ("host" = lower("host"));

ALTER TABLE "platform_admins"
  ADD CONSTRAINT "platform_admins_email_lowercase" CHECK ("email" = lower("email")),
  ADD CONSTRAINT "platform_admins_failed_login_count" CHECK ("failed_login_count" >= 0),
  ADD CONSTRAINT "platform_admins_totp_consistent" CHECK (("totp_enabled_at" IS NULL) = ("totp_secret_encrypted" IS NULL));

ALTER TABLE "users"
  ADD CONSTRAINT "users_email_lowercase" CHECK ("email" = lower("email")),
  ADD CONSTRAINT "users_failed_login_count" CHECK ("failed_login_count" >= 0),
  ADD CONSTRAINT "users_active_has_password" CHECK ("status" <> 'ACTIVE' OR "password_hash" IS NOT NULL);

-- A session belongs to exactly one subject: a tenant user (with its tenant) or a platform admin.
ALTER TABLE "auth_sessions"
  ADD CONSTRAINT "auth_sessions_one_subject" CHECK (("user_id" IS NOT NULL) <> ("platform_admin_id" IS NOT NULL)),
  ADD CONSTRAINT "auth_sessions_tenant_with_user" CHECK (("tenant_id" IS NOT NULL) = ("user_id" IS NOT NULL));

-- Every token except a guest-booking link belongs to a user. GUEST_BOOKING is allowed from Phase 9,
-- when bookings exist and the CHECK (purpose = 'GUEST_BOOKING') = (booking_id IS NOT NULL) is added.
ALTER TABLE "auth_tokens"
  ADD CONSTRAINT "auth_tokens_user_required" CHECK ("user_id" IS NOT NULL),
  ADD CONSTRAINT "auth_tokens_no_guest_yet" CHECK ("purpose" <> 'GUEST_BOOKING');

-- ---- Catalogues (needed in every environment) ----
INSERT INTO "modules" ("key", "name", "description") VALUES
  ('company', 'Company', 'Company profile, branding, website and settings'),
  ('staff', 'Staff', 'Staff, roles and sessions'),
  ('customers', 'Customers', 'Customer management'),
  ('fleet', 'Fleet', 'Vehicles and drivers'),
  ('pricing', 'Pricing', 'Pricing, taxes, policies and route table'),
  ('bookings', 'Bookings', 'Quotes, bookings and trips'),
  ('payments', 'Payments', 'Payments, refunds and invoices'),
  ('notifications', 'Notifications', 'Notification settings and log'),
  ('audit', 'Audit', 'Audit log'),
  ('dashboard', 'Dashboard', 'Dashboard'),
  ('portals', 'Portals', 'Driver and customer self-service areas');

INSERT INTO "permissions" ("key", "module_key", "description") VALUES
  ('company.read', 'company', 'View company profile'),
  ('company.update', 'company', 'Edit company profile'),
  ('branding.update', 'company', 'Edit logo and colours'),
  ('website.update', 'company', 'Edit website content and payment instructions'),
  ('settings.read', 'company', 'View booking settings'),
  ('settings.update', 'company', 'Edit booking settings'),
  ('pages.manage', 'company', 'Edit policy pages'),
  ('subscription.read', 'company', 'View the subscription and billing'),
  ('staff.read', 'staff', 'View staff'),
  ('staff.manage', 'staff', 'Invite, edit and deactivate staff'),
  ('roles.manage', 'staff', 'Change role permissions'),
  ('sessions.force_logout', 'staff', 'Log out other users'),
  ('customer.read', 'customers', 'View customers'),
  ('customer.manage', 'customers', 'Create and edit customers'),
  ('customer.anonymise', 'customers', 'Anonymise a customer on request'),
  ('fleet.read', 'fleet', 'View vehicles and categories'),
  ('fleet.manage', 'fleet', 'Manage vehicles and categories'),
  ('driver.read', 'fleet', 'View drivers'),
  ('driver.manage', 'fleet', 'Manage drivers'),
  ('pricing.read', 'pricing', 'View pricing rules'),
  ('pricing.manage', 'pricing', 'Change pricing rules'),
  ('tax.manage', 'pricing', 'Change GST settings'),
  ('cancellation_policy.manage', 'pricing', 'Change the cancellation policy'),
  ('route.read', 'pricing', 'View the route table'),
  ('route.manage', 'pricing', 'Edit the route table'),
  ('quote.create', 'bookings', 'Create fare quotes'),
  ('quote.override', 'bookings', 'Override a quoted fare (with reason)'),
  ('booking.read', 'bookings', 'View bookings'),
  ('booking.create', 'bookings', 'Create bookings'),
  ('booking.update', 'bookings', 'Edit bookings'),
  ('booking.confirm', 'bookings', 'Confirm bookings'),
  ('booking.reject', 'bookings', 'Reject bookings'),
  ('booking.cancel', 'bookings', 'Cancel bookings'),
  ('booking.assign', 'bookings', 'Assign driver and vehicle'),
  ('trip.operate', 'bookings', 'Start and complete trips, add expenses'),
  ('trip.correct', 'bookings', 'Correct trip actuals before invoicing'),
  ('payment.read', 'payments', 'View payments'),
  ('payment.record', 'payments', 'Record payments'),
  ('payment.verify', 'payments', 'Verify payments against the bank/UPI app'),
  ('payment.refund', 'payments', 'Record refunds'),
  ('refund.override', 'payments', 'Override the policy refund amount (with reason)'),
  ('invoice.read', 'payments', 'View invoices'),
  ('invoice.issue', 'payments', 'Issue invoices'),
  ('notification.settings', 'notifications', 'Turn notifications on or off'),
  ('notification.read', 'notifications', 'View the notification log'),
  ('audit.read', 'audit', 'View the audit log'),
  ('dashboard.read', 'dashboard', 'View the dashboard'),
  ('driver_portal.access', 'portals', 'Driver area: own trips only'),
  ('customer_portal.access', 'portals', 'Customer area: own bookings only');

-- ---- Privileges for the running app (role taxi_app, created by scripts/db-setup.mjs) ----
-- The app may read and write ordinary tables, but:
--   * it can never change the table structure (it owns nothing),
--   * catalogues are read-only,
--   * audit_logs is append-only (no UPDATE / DELETE),
--   * it cannot see the migration history.
GRANT USAGE ON SCHEMA public TO taxi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO taxi_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "modules", "permissions" FROM taxi_app;
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_logs" FROM taxi_app;
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON TABLE public._prisma_migrations FROM taxi_app;
  END IF;
END $$;
-- Tables added by later migrations get the same ordinary rights automatically;
-- immutable tables revoke UPDATE/DELETE in their own migration.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO taxi_app;