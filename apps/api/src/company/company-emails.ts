import type { MailMessage } from '../mail/mail.service';

/** Emails of the company back office (plain text; branded HTML templates come in Phase 11). */
export const companyEmails = {
  /** Q-P6-4: every Owner is told when the payment details change (protection if a login was misused). */
  paymentDetailsChanged: (c: {
    to: string;
    name: string;
    company: string;
    changedBy: string;
    upiId: string | null;
    when: string;
  }): MailMessage => ({
    to: c.to,
    subject: `Payment details of ${c.company} were changed`,
    text: [
      `Hello ${c.name},`,
      '',
      `The payment details (UPI / bank) that customers of ${c.company} see were changed by ${c.changedBy} on ${c.when}.`,
      c.upiId ? `UPI ID now: ${c.upiId}` : 'The payment details were removed.',
      '',
      'If you did not expect this change, log in at once, check the payment details and change your password.',
      'Every change is listed in the audit log.',
    ].join('\n'),
  }),
};
