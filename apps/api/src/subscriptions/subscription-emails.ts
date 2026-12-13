import type { MailMessage } from '../mail/mail.service';

/**
 * Subscription emails (FR-SA-06, 06a). Plain text for now (HTML templates come with Phase 11).
 * The same text goes to the Super Admins and to the company's Owner(s); each mail has one recipient.
 */
interface Ctx {
  to: string;
  name: string;
  company: string;
  platform: string;
  supportEmail: string | null;
}

const help = (c: Ctx) =>
  c.supportEmail
    ? `Questions? Write to ${c.supportEmail}.`
    : 'Questions? Contact the platform team.';

/** "15 Jan 2027" — dates are calendar dates in India time. */
export function displayDate(date: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

const what = (isTrial: boolean) => (isTrial ? 'free trial' : 'subscription');

export const subscriptionEmails = {
  reminder: (c: Ctx & { endDate: string; daysLeft: number; isTrial: boolean }): MailMessage => ({
    to: c.to,
    subject:
      c.daysLeft === 0
        ? `${c.platform}: ${c.company} – ${what(c.isTrial)} ends today`
        : `${c.platform}: ${c.company} – ${what(c.isTrial)} ends in ${c.daysLeft} day${c.daysLeft === 1 ? '' : 's'}`,
    text: [
      `Hello ${c.name},`,
      '',
      `The ${what(c.isTrial)} of ${c.company} on ${c.platform} ends on ${displayDate(c.endDate)}.`,
      'To continue without interruption, please arrange the payment for the next period.',
      '',
      help(c),
    ].join('\n'),
  }),

  graceStarted: (
    c: Ctx & { endDate: string; graceEndsOn: string; isTrial: boolean },
  ): MailMessage => ({
    to: c.to,
    subject: `${c.platform}: ${c.company} – payment due (grace period until ${displayDate(c.graceEndsOn)})`,
    text: [
      `Hello ${c.name},`,
      '',
      `The ${what(c.isTrial)} of ${c.company} ended on ${displayDate(c.endDate)}.`,
      `Everything keeps working during the grace period, until ${displayDate(c.graceEndsOn)}.`,
      'Please arrange the payment before then.',
      '',
      help(c),
    ].join('\n'),
  }),

  /** To the Super Admins only (FR-SA-06a). */
  expired: (c: Omit<Ctx, 'supportEmail'> & { graceEndsOn: string }): MailMessage => ({
    to: c.to,
    subject: `${c.platform}: ${c.company} – subscription EXPIRED`,
    text: [
      `Hello ${c.name},`,
      '',
      `The grace period of ${c.company} ended on ${displayDate(c.graceEndsOn)} and its subscription is now EXPIRED.`,
      'The company has NOT been suspended: it keeps working until a Super Admin decides otherwise.',
      'Open the admin panel to record a payment, extend the subscription or suspend the company.',
    ].join('\n'),
  }),
};
