import { Module } from '@nestjs/common'
import { PermissionsController, RolesController } from './roles.controller'
import { RolesService } from './roles.service'
import { RolesStorage } from './roles.storage'

@Module({
  controllers: [RolesController, PermissionsController],
  providers: [RolesStorage, RolesService],
})
export class RolesModule {}
