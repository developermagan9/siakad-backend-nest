import { Module } from '@nestjs/common'
import { AcademicTermsController } from './academic-terms.controller'
import { AcademicTermsService } from './academic-terms.service'
import { AcademicTermsStorage } from './academic-terms.storage'

@Module({
  controllers: [AcademicTermsController],
  providers: [AcademicTermsStorage, AcademicTermsService],
})
export class AcademicTermsModule {}
