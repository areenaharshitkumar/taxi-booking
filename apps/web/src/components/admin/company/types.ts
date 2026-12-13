import type { TenantListItem } from '@taxi/shared';

export interface CompanyDetail extends TenantListItem {
  legalName: string | null;
  suspensionReason: string | null;
  domains: {
    id: string;
    host: string;
    type: string;
    isPrimary: boolean;
    verifiedAt: string | null;
  }[];
}

export interface CompanySettings {
  booking: {
    advancePercent: string;
    payLaterEnabled: boolean;
    quoteValidityHours: number;
    minLeadTimeMinutes: number;
    assignmentBufferMinutes: number;
    roundingMode: string;
  };
  branding: { primaryColor: string | null; accentColor: string | null; tagline: string | null };
  contact: { phone: string | null; email: string | null; address: string | null };
}

/** Link to the company's website, on the same port as this panel (3000 in development). */
export function siteUrl(host: string): string {
  if (typeof window === 'undefined') return `http://${host}`;
  const port = window.location.port ? `:${window.location.port}` : '';
  return `${window.location.protocol}//${host}${port}`;
}
