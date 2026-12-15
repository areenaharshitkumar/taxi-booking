import { HttpStatus, Injectable } from '@nestjs/common';
import { PAGE_SLUGS, type PageSlugKey, type PageView, type PublicPageView } from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { UserPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import type { ClientInfo } from '../common/request-context';
import type { TenantPage } from '../generated/prisma/client';
import type { Db } from '../prisma/prisma.service';
import { TenantDb } from '../tenancy/tenant-db.service';
import { ensureSettings } from '../tenancy/tenant-settings.service';
import { pageTemplate, type TemplateFacts } from './page-templates';

/** Line endings normalised, outer blank space removed. */
export function normaliseBody(body: string): string {
  return body.replace(/\r\n?/g, '\n').trim();
}

/**
 * The four website pages of the current company (FR-OWN-03, ADR-0015 §8). A page that was never saved is the
 * template filled with the company's current details. Saving stores the text; "reviewed by a lawyer" freezes it.
 */
@Injectable()
export class PagesService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<PageView[]> {
    const tenantId = this.db.tenantId();
    return this.db.transaction(async (tx) => {
      const facts = await this.facts(tx, tenantId);
      const rows = await tx.tenantPage.findMany({ where: { tenantId } });
      return PAGE_SLUGS.map((slug) =>
        this.view(
          slug,
          rows.find((r) => r.slug === slug),
          facts,
        ),
      );
    });
  }

  async save(
    user: UserPrincipal,
    slug: PageSlugKey,
    input: { title: string; body: string },
    client: ClientInfo,
  ): Promise<PageView> {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    const body = normaliseBody(input.body);
    return this.db.transaction(async (tx) => {
      const facts = await this.facts(tx, tenantId);
      const template = pageTemplate(slug, facts);
      const before = await tx.tenantPage.findUnique({
        where: { tenantId_slug: { tenantId, slug } },
      });
      const textChanged = !before || before.title !== input.title || before.body !== body;
      const data = {
        title: input.title,
        body,
        isTemplate: input.title === template.title && body === template.body,
        updatedByUserId: user.userId,
        // Text a lawyer has not seen is not "reviewed" any more.
        ...(textChanged ? { reviewedAt: null, reviewedByUserId: null } : {}),
      };
      const row = await tx.tenantPage.upsert({
        where: { tenantId_slug: { tenantId, slug } },
        create: { tenantId, slug, ...data },
        update: data,
      });
      if (textChanged) {
        await this.audit.record(
          {
            action: 'tenant.page.updated',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'tenant_page',
            entityId: row.id,
            changes: {
              slug,
              title: { from: before?.title ?? null, to: row.title },
              length: { from: before?.body.length ?? null, to: row.body.length },
              isTemplate: row.isTemplate,
              ...(before?.reviewedAt ? { reviewMarkRemoved: true } : {}),
            },
            client,
          },
          tx,
        );
      }
      return this.view(slug, row, facts);
    });
  }

  /** Back to the template (the saved text is removed). */
  async reset(user: UserPrincipal, slug: PageSlugKey, client: ClientInfo): Promise<PageView> {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    return this.db.transaction(async (tx) => {
      const before = await tx.tenantPage.findUnique({
        where: { tenantId_slug: { tenantId, slug } },
      });
      if (before) {
        await tx.tenantPage.delete({ where: { id: before.id } });
        await this.audit.record(
          {
            action: 'tenant.page.reset',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'tenant_page',
            entityId: before.id,
            changes: { slug },
            client,
          },
          tx,
        );
      }
      return this.view(slug, undefined, await this.facts(tx, tenantId));
    });
  }

  /**
   * The Owner confirms (or withdraws) that a lawyer reviewed the text. Confirming saves the text as it is now,
   * so later changes to the company details cannot change a reviewed page.
   */
  async setReviewed(
    user: UserPrincipal,
    slug: PageSlugKey,
    reviewed: boolean,
    client: ClientInfo,
  ): Promise<PageView> {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    return this.db.transaction(async (tx) => {
      const facts = await this.facts(tx, tenantId);
      let row = await tx.tenantPage.findUnique({ where: { tenantId_slug: { tenantId, slug } } });
      if (!row && !reviewed) {
        throw new AppError(HttpStatus.CONFLICT, 'CONFLICT', 'This page is not marked as reviewed.');
      }
      const template = pageTemplate(slug, facts);
      row ??= await tx.tenantPage.create({
        data: {
          tenantId,
          slug,
          title: template.title,
          body: template.body,
          isTemplate: true,
          updatedByUserId: user.userId,
        },
      });
      const updated = await tx.tenantPage.update({
        where: { id: row.id },
        data: reviewed
          ? { reviewedAt: new Date(), reviewedByUserId: user.userId }
          : { reviewedAt: null, reviewedByUserId: null },
      });
      await this.audit.record(
        {
          action: 'tenant.page.reviewed',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'tenant_page',
          entityId: row.id,
          changes: { slug, reviewed },
          client,
        },
        tx,
      );
      return this.view(slug, updated, facts);
    });
  }

  /** For the customer website (Phase 10): the page, and whether it still needs the "template" label. */
  async publicPage(slug: PageSlugKey): Promise<PublicPageView> {
    const tenantId = this.db.tenantId();
    return this.db.transaction(async (tx) => {
      const row = await tx.tenantPage.findUnique({ where: { tenantId_slug: { tenantId, slug } } });
      const page = row ?? {
        ...pageTemplate(slug, await this.facts(tx, tenantId)),
        reviewedAt: null,
      };
      return { slug, title: page.title, body: page.body, reviewed: page.reviewedAt !== null };
    });
  }

  private async facts(tx: Db, tenantId: string): Promise<TemplateFacts> {
    const tenant = await tx.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { displayName: true },
    });
    const settings = await ensureSettings(tx, tenantId);
    return {
      company: tenant.displayName,
      phone: settings.contactPhone,
      email: settings.contactEmail,
      address: settings.contactAddress,
      // Decimal → "20" or "12.5" (no float conversion).
      advancePercent: settings.advancePercent.toString(),
    };
  }

  private view(slug: PageSlugKey, row: TenantPage | undefined, facts: TemplateFacts): PageView {
    if (!row) {
      const template = pageTemplate(slug, facts);
      return {
        slug,
        ...template,
        saved: false,
        isTemplate: true,
        reviewedAt: null,
        updatedAt: null,
      };
    }
    return {
      slug,
      title: row.title,
      body: row.body,
      saved: true,
      isTemplate: row.isTemplate,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
