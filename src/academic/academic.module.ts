import { Module } from '@nestjs/common'
import { UsersModule } from '../users/users.module'
import { FacultiesController, StudyProgramsController } from './faculties.controller'
import { FacultiesService } from './faculties.service'
import { FacultiesStorage } from './faculties.storage'
import { LecturersController } from './lecturers.controller'
import { LecturersService } from './lecturers.service'
import { LecturersStorage } from './lecturers.storage'
import { MyStudentController, StudentsController } from './students.controller'
import { StudentsService } from './students.service'
import { StudentsStorage } from './students.storage'

@Module({
  imports: [UsersModule],
  controllers: [
    FacultiesController,
    StudyProgramsController,
    LecturersController,
    StudentsController,
    MyStudentController,
  ],
  providers: [
    FacultiesStorage,
    FacultiesService,
    LecturersStorage,
    LecturersService,
    StudentsStorage,
    StudentsService,
  ],
})
export class AcademicModule {}
