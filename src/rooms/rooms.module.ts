import { Module } from '@nestjs/common'
import { RoomsController } from './rooms.controller'
import { RoomsService } from './rooms.service'
import { RoomsStorage } from './rooms.storage'

@Module({ controllers: [RoomsController], providers: [RoomsStorage, RoomsService] })
export class RoomsModule {}
