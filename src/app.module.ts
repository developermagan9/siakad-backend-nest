import { Module, type DynamicModule } from '@nestjs/common'
import { APP_FILTER, DiscoveryModule } from '@nestjs/core'
import { CLOCK, systemClock } from './common/clock'
import { ProblemFilter } from './common/http'
import { RouteCatalog } from './common/route-catalog'
import { AcademicTermsModule } from './academic-terms/academic-terms.module'
import { AcademicModule } from './academic/academic.module'
import { AuthModule } from './auth/auth.module'
import { CoursesModule } from './courses/courses.module'
import { CONFIG, type AppConfig } from './config/config'
import { DatabaseModule } from './database/database.module'
import { RolesModule } from './roles/roles.module'
import { RoomsModule } from './rooms/rooms.module'
import { UsersModule } from './users/users.module'
import { HealthController } from './health/health.controller'
import { OpenApiController } from './openapi/openapi.controller'

@Module({})
export class AppModule {
  static forRoot(cfg: AppConfig): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [
        DiscoveryModule,
        DatabaseModule,
        AuthModule,
        UsersModule,
        RolesModule,
        AcademicModule,
        RoomsModule,
        AcademicTermsModule,
        CoursesModule,
      ],
      controllers: [HealthController, OpenApiController],
      providers: [
        { provide: CONFIG, useValue: cfg },
        { provide: CLOCK, useValue: systemClock },
        RouteCatalog,
        { provide: APP_FILTER, useClass: ProblemFilter },
      ],
      exports: [CONFIG, CLOCK, RouteCatalog],
    }
  }
}
