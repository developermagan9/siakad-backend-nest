import { Controller, Inject, Post, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { JsonBody } from '../common/body.decorator'
import { AppError } from '../common/problem'
import { API, Public, Route, Tag } from '../common/route'
import { CONFIG, isProduction, type AppConfig } from '../config/config'
import { MessageResponseSchema } from '../openapi/schemas'
import {
  AuthResponse,
  ForgotPasswordRequest,
  LoginRequest,
  ResetPasswordRequest,
} from './auth.schemas'
import { AuthService, type SessionResult } from './auth.service'
import { bearerToken, TokenService, type AccessClaims } from './tokens'
import type { z } from 'zod'

export const REFRESH_COOKIE = 'siakad_refresh_token'
const COOKIE_PATH = '/api/v1/auth'

@Controller(`${API}/auth`)
@Tag('Auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: TokenService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Post('login')
  @Route({
    id: 'login',
    summary: 'Masuk dengan username (NIM/NIP) atau email',
    access: Public(),
    body: LoginRequest,
    response: AuthResponse,
    setCookie: true,
    errors: [401, 403, 429],
  })
  async login(
    @JsonBody(LoginRequest) body: z.infer<typeof LoginRequest>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.withCookie(req, res, await this.auth.login(body.username, body.password))
  }

  @Post('refresh')
  @Route({
    id: 'refreshSession',
    summary: 'Perbarui access token dan putar refresh token',
    access: Public(),
    security: ['refreshCookie'],
    response: AuthResponse,
    errors: [401, 409],
  })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      return this.withCookie(req, res, await this.auth.refresh(readCookie(req)))
    } catch (err) {
      if (!(err instanceof AppError && err.code === 'AUTH_REFRESH_STALE'))
        this.clearCookie(req, res)
      throw err
    }
  }

  @Post('logout')
  @Route({
    id: 'logout',
    summary: 'Keluar (mengakhiri sesi ini)',
    access: Public(),
    security: ['refreshCookie', 'bearerAuth', ''],
  })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    let claims: AccessClaims | null = null
    const raw = bearerToken(req.header('authorization'))
    if (raw) {
      try {
        claims = this.tokens.verify(raw)
      } catch {
        claims = null
      }
    }
    await this.auth.logout(readCookie(req), claims)
    this.clearCookie(req, res)
  }

  @Post('password/forgot')
  @Route({
    id: 'forgotPassword',
    summary: 'Minta tautan reset kata sandi lewat email',
    access: Public(),
    body: ForgotPasswordRequest,
    response: MessageResponseSchema,
    status: 202,
    errors: [429],
  })
  async forgotPassword(
    @JsonBody(ForgotPasswordRequest) body: z.infer<typeof ForgotPasswordRequest>,
  ) {
    return { message: await this.auth.forgotPassword(body.identity) }
  }

  @Post('password/reset')
  @Route({
    id: 'resetPassword',
    summary: 'Atur kata sandi baru memakai token dari email',
    access: Public(),
    body: ResetPasswordRequest,
    response: MessageResponseSchema,
    errors: [429],
  })
  async resetPassword(
    @JsonBody(ResetPasswordRequest) body: z.infer<typeof ResetPasswordRequest>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.resetPassword(body.token, body.newPassword)
    this.clearCookie(req, res)
    return { message: 'Kata sandi berhasil diubah. Silakan masuk dengan kata sandi baru.' }
  }

  private withCookie(req: Request, res: Response, result: SessionResult) {
    const maxAge = Math.max(1, Math.floor((result.refreshExpiresAt.getTime() - Date.now()) / 1000))
    res.cookie(REFRESH_COOKIE, result.refreshToken, {
      ...this.cookieOptions(req),
      maxAge: maxAge * 1000,
    })
    return result.response
  }

  private clearCookie(req: Request, res: Response) {
    res.clearCookie(REFRESH_COOKIE, this.cookieOptions(req))
  }

  private cookieOptions(req: Request) {
    const secure =
      isProduction(this.cfg) ||
      req.secure ||
      req.header('x-forwarded-proto')?.toLowerCase() === 'https'
    return { path: COOKIE_PATH, httpOnly: true, secure, sameSite: 'strict' as const }
  }
}

function readCookie(req: Request): string {
  const v = (req.cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE]
  return typeof v === 'string' ? v.trim() : ''
}
