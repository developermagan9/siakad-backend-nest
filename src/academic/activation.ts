import type { AuthService } from '../auth/auth.service'
import type { Principal } from '../common/principal'
import type { ActivationDto } from './academic.schemas'

export async function startActivation(
  auth: AuthService,
  actor: Principal,
  userId: string,
  email: string | null,
): Promise<{ activation: ActivationDto; send?: () => void }> {
  if (email && auth.activationEmailAvailable) {
    const send = await auth.prepareActivation(userId, actor.userId)
    return { activation: { method: 'EMAIL', email, temporaryPassword: null }, send }
  }
  const temporaryPassword = await auth.issueTemporaryPassword(userId, actor.userId)
  return { activation: { method: 'TEMPORARY_PASSWORD', email, temporaryPassword } }
}

export const trimOrNull = (s: string | null | undefined) => s?.trim() || null
