import { Module } from '@nestjs/common'
import { UsersController } from './users.controller'
import { UsersService } from './users.service'
import { UsersStorage } from './users.storage'

@Module({
  controllers: [UsersController],
  providers: [UsersStorage, UsersService],
  exports: [UsersService],
})
export class UsersModule {}
