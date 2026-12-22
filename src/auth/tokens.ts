import { Inject, Injectable } from '@nestjs/common'
import { createHash, randomBytes } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { newId } from '../common/ids'
import { CONFIG, type AppConfig } from '../config/config'

const ISSUER = 'siakad-backend'

export interface AccessClaims {
  userId: string
  username: string
  sid: string
}

export class TokenExpired extends Error {}
export class TokenInvalid extends Error {}

@Injectable()
export class TokenService {
  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {}

  issue(userId: string, username: string, sessionId: string, now: Date): string {
    const iat = Math.floor(now.getTime() / 1000)
    return jwt.sign(
      {
        userId,
        username,
        sid: sessionId,
        iss: ISSUER,
        sub: userId,
        exp: iat + this.cfg.jwt.accessTtlSec,
        iat,
        jti: newId(),
      },
      this.cfg.jwt.secret,
      { algorithm: 'HS256' },
    )
  }

  verify(token: string): AccessClaims {
    let claims: jwt.JwtPayload | string
    try {
      claims = jwt.verify(token, this.cfg.jwt.secret, { algorithms: ['HS256'], issuer: ISSUER })
    } catch (err) {
      if (err instanceof jwt.TokenExpiredError) throw new TokenExpired()
      throw new TokenInvalid()
    }
    if (typeof claims === 'string' || !claims.userId || !claims.sid) throw new TokenInvalid()
    return {
      userId: String(claims.userId),
      username: String(claims.username ?? ''),
      sid: String(claims.sid),
    }
  }
}

export function bearerToken(header: string | undefined): string {
  if (header && header.length > 7 && header.slice(0, 7).toUpperCase() === 'BEARER ') {
    return header.slice(7).trim()
  }
  return ''
}

export const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex')

export function newOpaqueToken() {
  const raw = randomBytes(32).toString('base64url')
  return { raw, digest: hashToken(raw) }
}
