import type { MailMessage } from '../mail/mail.service';

/**
 * Text of the authentication emails. Plain text only for now (HTML templates with tenant branding come
 * with the notification work in Phase 11). Never put a password in an email.
 */
interface Ctx {
  to: string;
  name: string;
  company: string;
}

export const authEmails = {
  verifyEmail: (c: Ctx & { link: string; hours: number }): MailMessage => ({
    to: c.to,
    subject: `Confirm your email for ${c.company}`,
    text: [
      `Hello ${c.name},`,
      '',
      `Please confirm your email address for your ${c.company} account:`,
      c.link,
      '',
      `This link works once and expires in ${c.hours} hours.`,
      'If you did not create this account, you can ignore this email.',
    ].join('\n'),
  }),

  accountAlreadyExists: (c: Ctx & { resetLink: string }): MailMessage => ({
    to: c.to,
    subject: `Someone tried to register with your email at ${c.company}`,
    text: [
      `Hello ${c.name},`,
      '',
      `Someone tried to create a new ${c.company} account with this email address, but you already have one.`,
      'If it was you and you forgot your password, you can reset it here:',
      c.resetLink,
      '',
      'If it was not you, you can ignore this email. Your account has not changed.',
    ].join('\n'),
  }),

  resetPassword: (c: Ctx & { link: string; minutes: number }): MailMessage => ({
    to: c.to,
    subject: `Reset your ${c.company} password`,
    text: [
      `Hello ${c.name},`,
      '',
      'We received a request to reset your password. Choose a new one here:',
      c.link,
      '',
      `This link works once and expires in ${c.minutes} minutes.`,
      'If you did not ask for this, ignore this email: your password stays the same.',
    ].join('\n'),
  }),

  passwordChanged: (c: Ctx): MailMessage => ({
    to: c.to,
    subject: `Your ${c.company} password was changed`,
    text: [
      `Hello ${c.name},`,
      '',
      'Your password was just changed, and you were logged out on all devices.',
      'If this was not you, contact the company immediately.',
    ].join('\n'),
  }),

  invite: (c: Ctx & { link: string; hours: number }): MailMessage => ({
    to: c.to,
    subject: `You are invited to ${c.company}`,
    text: [
      `Hello ${c.name},`,
      '',
      `You have been invited to use the ${c.company} booking system. Set your password here:`,
      c.link,
      '',
      `This link works once and expires in ${c.hours} hours.`,
    ].join('\n'),
  }),

  adminRecoveryCodeUsed: (c: {
    to: string;
    name: string;
    remaining: number;
    platform: string;
  }): MailMessage => ({
    to: c.to,
    subject: `${c.platform}: a recovery code was used to log in`,
    text: [
      `Hello ${c.name},`,
      '',
      `A recovery code was just used to log in to your ${c.platform} Super Admin account.`,
      `Recovery codes left: ${c.remaining}.`,
      'If this was not you, reset your password and your 2-step login immediately.',
    ].join('\n'),
  }),

  adminBreakGlass: (c: {
    to: string;
    name: string;
    targetEmail: string;
    platform: string;
  }): MailMessage => ({
    to: c.to,
    subject: `${c.platform}: emergency 2-step reset for ${c.targetEmail}`,
    text: [
      `Hello ${c.name},`,
      '',
      `The 2-step login of the Super Admin ${c.targetEmail} was reset with the server break-glass command.`,
      'All their sessions were ended and they must set up 2-step login again at the next login.',
      'If nobody on your team expected this, treat it as a security incident.',
    ].join('\n'),
  }),
};
