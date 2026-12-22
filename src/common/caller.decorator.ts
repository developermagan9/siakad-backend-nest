import { createParamDecorator } from '@nestjs/common'
import type { Principal } from './principal'
import { currentRequest } from './request-context'

export const Caller = createParamDecorator((): Principal => {
  const p = currentRequest().principal
  if (!p) throw new Error('principal missing: route is not authenticated')
  return p
})
