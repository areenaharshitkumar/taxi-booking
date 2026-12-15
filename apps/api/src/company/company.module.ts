import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { APP_CONFIG, type AppConfig, fileStorageRoot } from '../config/env';
import { CompanyController } from './company.controller';
import { CompanyService } from './company.service';
import { FILE_STORAGE, LocalDiskStorage } from './file-storage';
import { PagesService } from './pages.service';
import { PublicController } from './public.controller';

/** The company's own back office: profile, logo, payment details, pages, checklist, dashboard (ADR-0015). */
@Module({
  imports: [AuthModule],
  controllers: [CompanyController, PublicController],
  providers: [
    CompanyService,
    PagesService,
    {
      provide: FILE_STORAGE,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => new LocalDiskStorage(fileStorageRoot(config)),
    },
  ],
})
export class CompanyModule {}
