import { Controller, Get, Param, Patch, Post, Put, Query, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { z } from 'zod'
import { RevokeResult, SessionInfo } from '../auth/auth.schemas'
import { JsonBody } from '../common/body.decorator'
import { Caller } from '../common/caller.decorator'
import { parsePage, queryString } from '../common/pagination'
import { P } from '../common/permissions'
import type { Principal } from '../common/principal'
import { API, Perm, Route, Tag } from '../common/route'
import {
  AdminResetPasswordRequest,
  CreateUserRequest,
  SetRolesRequest,
  SetStatusRequest,
  UpdateUserRequest,
  UserDetail,
  UserListQuery,
  UserPage,
} from './users.schemas'
import { UsersService } from './users.service'
import { USER_SORT } from './users.storage'

const read = Perm(P.userRead)
const write = Perm(P.userRead, P.userWrite)

@Controller(`${API}/users`)
@Tag('Users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @Route({
    id: 'listUsers',
    summary: 'Daftar pengguna (pagination, pencarian, filter)',
    access: read,
    query: UserListQuery,
    response: UserPage,
    sort: { default: 'fullName,asc', fields: USER_SORT },
  })
  list(@Query() q: Record<string, unknown>) {
    return this.users.list(
      parsePage(q, USER_SORT, 'fullName,asc'),
      queryString(q.status),
      queryString(q.roleId),
    )
  }

  @Post()
  @Route({
    id: 'createUser',
    summary: 'Tambah pengguna (kata sandi sementara, wajib diganti saat login pertama)',
    access: write,
    body: CreateUserRequest,
    response: UserDetail,
    status: 201,
    errors: [409],
  })
  async create(
    @Caller() actor: Principal,
    @JsonBody(CreateUserRequest) body: z.infer<typeof CreateUserRequest>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = await this.users.create(actor, body)
    res.setHeader('Location', `${req.path}/${user.id}`)
    return user
  }

  @Get(':id')
  @Route({ id: 'getUser', summary: 'Detail pengguna', access: read, response: UserDetail })
  get(@Param('id') id: string) {
    return this.users.get(id)
  }

  @Patch(':id')
  @Route({
    id: 'updateUser',
    summary: 'Ubah username, nama, dan email (optimistic locking lewat version)',
    access: write,
    body: UpdateUserRequest,
    response: UserDetail,
    errors: [409],
  })
  update(
    @Caller() actor: Principal,
    @Param('id') id: string,
    @JsonBody(UpdateUserRequest) body: z.infer<typeof UpdateUserRequest>,
  ) {
    return this.users.update(actor, id, body)
  }

  @Put(':id/roles')
  @Route({
    id: 'setUserRoles',
    summary: 'Atur peran pengguna',
    access: write,
    body: SetRolesRequest,
    response: UserDetail,
    errors: [409],
  })
  setRoles(
    @Caller() actor: Principal,
    @Param('id') id: string,
    @JsonBody(SetRolesRequest) body: z.infer<typeof SetRolesRequest>,
  ) {
    return this.users.setRoles(actor, id, body)
  }

  @Put(':id/status')
  @Route({
    id: 'setUserStatus',
    summary: 'Aktifkan atau nonaktifkan pengguna (menonaktifkan mengakhiri semua sesi)',
    access: write,
    body: SetStatusRequest,
    response: UserDetail,
    errors: [409],
  })
  setStatus(
    @Caller() actor: Principal,
    @Param('id') id: string,
    @JsonBody(SetStatusRequest) body: z.infer<typeof SetStatusRequest>,
  ) {
    return this.users.setStatus(actor, id, body)
  }

  @Post(':id/unlock')
  @Route({
    id: 'unlockUser',
    summary: 'Buka kunci akun yang terkunci karena gagal login berulang',
    access: write,
    response: UserDetail,
  })
  unlock(@Caller() actor: Principal, @Param('id') id: string) {
    return this.users.unlock(actor, id)
  }

  @Post(':id/reset-password')
  @Route({
    id: 'resetUserPassword',
    summary: 'Setel kata sandi sementara (wajib diganti, semua sesi diakhiri)',
    access: write,
    body: AdminResetPasswordRequest,
  })
  async resetPassword(
    @Caller() actor: Principal,
    @Param('id') id: string,
    @JsonBody(AdminResetPasswordRequest) body: z.infer<typeof AdminResetPasswordRequest>,
  ) {
    await this.users.resetPassword(actor, id, body.newPassword)
  }

  @Get(':id/sessions')
  @Route({
    id: 'listUserSessions',
    summary: 'Sesi aktif pengguna',
    access: read,
    response: z.array(SessionInfo),
  })
  sessions(@Param('id') id: string) {
    return this.users.sessions(id)
  }

  @Post(':id/revoke-sessions')
  @Route({
    id: 'revokeUserSessions',
    summary: 'Paksa keluar dari semua perangkat',
    access: write,
    response: RevokeResult,
  })
  async revokeSessions(@Caller() actor: Principal, @Param('id') id: string) {
    return { revoked: await this.users.revokeSessions(actor, id) }
  }
}
