import { AsyncLocalStorage } from 'node:async_hooks'
import type { Principal } from './principal'

export interface RequestContext {
  traceId: string
  clientIp: string
  userAgent: string
  principal?: Principal
}

export const requestContext = new AsyncLocalStorage<RequestContext>()

export const currentRequest = (): RequestContext =>
  requestContext.getStore() ?? { traceId: '', clientIp: '', userAgent: '' }
