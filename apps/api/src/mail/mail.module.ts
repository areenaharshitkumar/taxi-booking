import { Global, Module } from '@nestjs/common';
import { MAIL_SENDER, MailService, SmtpMailSender } from './mail.service';

@Global()
@Module({
  providers: [{ provide: MAIL_SENDER, useClass: SmtpMailSender }, MailService],
  exports: [MailService],
})
export class MailModule {}
