import { Inject, Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { APP_CONFIG, type AppConfig } from '../config/env';

export interface MailMessage {
  to: string;
  subject: string;
  /** Plain-text body. Every email has one (works in every mail app). */
  text: string;
}

/**
 * Anything that can deliver an email. Production picks a provider later (owner decision); in
 * development this is Mailpit over SMTP. Tests replace it with an in-memory inbox.
 */
export interface MailSender {
  send(message: MailMessage): Promise<void>;
}

export const MAIL_SENDER = Symbol('MAIL_SENDER');

/** Sends through any SMTP server (locally: Mailpit on 127.0.0.1:1025, which keeps the mail). */
@Injectable()
export class SmtpMailSender implements MailSender {
  private readonly transport: Transporter;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.transport = nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: false,
      // Never load attachments or content from files or URLs.
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.config.MAIL_FROM,
      to: message.to,
      subject: message.subject,
      text: message.text,
    });
  }
}

/**
 * What the rest of the app uses. Sending happens in the request for now (a queue with retries and a
 * delivery log comes in Phase 11). A failure is logged with the request id, never hidden.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');

  constructor(@Inject(MAIL_SENDER) private readonly sender: MailSender) {}

  /** Throws if the email could not be handed to the mail server. */
  async send(message: MailMessage): Promise<void> {
    await this.sender.send(message);
  }

  /**
   * For emails whose failure must not change the API answer (for example "forgot password", where a
   * different answer would reveal whether an account exists). The failure is logged as an error.
   */
  async sendAndLogFailure(message: MailMessage, requestId: string | null): Promise<boolean> {
    try {
      await this.sender.send(message);
      return true;
    } catch (error) {
      this.logger.error(
        `Email "${message.subject}" could not be sent [${requestId ?? '-'}]`,
        error instanceof Error ? error.stack : String(error),
      );
      return false;
    }
  }
}
