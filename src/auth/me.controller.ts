import { Controller, Delete, Get, Param, Post } from '@nestjs/common'
import { z } from 'zod'
import { JsonBody } from '../common/body.decorator'
import { Caller } from '../common/caller.decorator'
import { isId } from '../common/ids'
import type { Principal } from '../common/principal'
import { notFound } from '../common/problem'
import { API, LoginOnly, Route, Tag } from '../common/route'
import { ChangePasswordRequest, RevokeResult, SessionInfo, UserInfo } from './auth.schemas'
import { AuthService, userInfo } from './auth.service'

@Controller(`${API}/me`)
@Tag('Me')
export class MeController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  @Route({
    id: 'getCurrentUser',
    summary: 'Pengguna saat ini beserta peran dan izin efektif',
    access: LoginOnly(),
    allowTemporaryPassword: true,
    response: UserInfo,
  })
  me(@Caller() p: Principal) {
    return userInfo(p)
  }

  @Post('password')
  @Route({
    id: 'changePassword',
    summary: 'Ganti kata sandi sendiri',
    access: LoginOnly(),
    allowTemporaryPassword: true,
    body: ChangePasswordRequest,
    errors: [429],
  })
  async changePassword(
    @Caller() p: Principal,
    @JsonBody(ChangePasswordRequest) body: z.infer<typeof ChangePasswordRequest>,
  ) {
    await this.auth.changePassword(p, body.currentPassword, body.newPassword)
  }

  @Get('sessions')
  @Route({
    id: 'listMySessions',
    summary: 'Sesi aktif (perangkat yang sedang masuk)',
    access: LoginOnly(),
    response: z.array(SessionInfo),
  })
  sessions(@Caller() p: Principal) {
    return this.auth.listSessions(p.userId, p.sessionId)
  }

  @Post('sessions/revoke-others')
  @Route({
    id: 'revokeMyOtherSessions',
    summary: 'Keluar dari semua perangkat lain',
    access: LoginOnly(),
    response: RevokeResult,
  })
  async revokeOthers(@Caller() p: Principal) {
    return { revoked: await this.auth.revokeOtherOwnSessions(p) }
  }

  @Delete('sessions/:sessionId')
  @Route({ id: 'revokeMySession', summary: 'Akhiri satu sesi', access: LoginOnly() })
  async revokeSession(@Caller() p: Principal, @Param('sessionId') sessionId: string) {
    if (!isId(sessionId))
      throw notFound('SESSION_NOT_FOUND', 'Sesi tidak ditemukan atau sudah berakhir.')
    await this.auth.revokeOwnSession(p, sessionId)
  }
}
