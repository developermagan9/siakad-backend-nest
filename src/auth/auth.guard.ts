import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { Request } from 'express'
import { hasAll, hasAny } from '../common/principal'
import { forbidden, unauthorized } from '../common/problem'
import { requestContext } from '../common/request-context'
import { requiresPasswordChanged, ROUTE_OP, type RouteOp } from '../common/route'
import { AuthService } from './auth.service'
import { bearerToken, TokenExpired, TokenService } from './tokens'

const noPermission = () => forbidden('FORBIDDEN', 'Anda tidak memiliki izin untuk tindakan ini.')

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const op = this.reflector.get<RouteOp | undefined>(ROUTE_OP, ctx.getHandler())
    if (!op || op.access.kind === 'public') return true

    const raw = bearerToken(ctx.switchToHttp().getRequest<Request>().header('authorization'))
    if (!raw) throw unauthorized('UNAUTHORIZED', 'Token autentikasi diperlukan.')
    let claims
    try {
      claims = this.tokens.verify(raw)
    } catch (err) {
      if (err instanceof TokenExpired)
        throw unauthorized('TOKEN_EXPIRED', 'Sesi Anda perlu diperbarui.')
      throw unauthorized('TOKEN_INVALID', 'Token autentikasi tidak valid.')
    }
    const p = await this.auth.loadPrincipal(claims.userId, claims.sid)
    const store = requestContext.getStore()
    if (store) store.principal = p

    if (requiresPasswordChanged(op) && p.mustChangePassword) {
      throw forbidden(
        'PASSWORD_CHANGE_REQUIRED',
        'Anda harus mengganti kata sandi sementara sebelum melanjutkan.',
      )
    }
    if (op.access.kind === 'all' && !hasAll(p, op.access.perms)) throw noPermission()
    if (op.access.kind === 'any' && !hasAny(p, op.access.perms)) throw noPermission()
    return true
  }
}
