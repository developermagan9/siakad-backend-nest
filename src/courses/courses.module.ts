import { Module } from '@nestjs/common'
import { CoursesController } from './courses.controller'
import { CoursesService } from './courses.service'
import { CoursesStorage } from './courses.storage'

@Module({ controllers: [CoursesController], providers: [CoursesStorage, CoursesService] })
export class CoursesModule {}
