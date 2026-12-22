import { Controller, Get, Inject, Res } from '@nestjs/common'
import type { Response } from 'express'
import { z } from 'zod'
import { API, Public, Route } from '../common/route'
import { CONFIG, type AppConfig } from '../config/config'
import { Database } from '../database/database.service'
import { named } from '../openapi/schemas'

const ServiceStatus = named(
  'ServiceStatus',
  z.object({
    status_code: z.number().int(),
    version: z.string(),
    tag: z.string(),
    hashCommit: z.string(),
    buildTime: z.string(),
    appName: z.string(),
    appDesc: z.string(),
  }),
)

@Controller()
export class HealthController {
  constructor(
    private readonly db: Database,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Get(['health', 'actuator/health'])
  async health(@Res({ passthrough: true }) res: Response) {
    try {
      await Promise.race([
        this.db.ping(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000).unref()),
      ])
      return { status: 'UP', components: { db: 'UP' } }
    } catch {
      res.status(503)
      return { status: 'DOWN', components: { db: 'DOWN' } }
    }
  }

  @Get('actuator/info')
  info() {
    return this.cfg.info
  }

  @Get(`${API}/service-status`)
  @Route({
    id: 'getServiceStatus',
    summary: 'Versi build layanan',
    access: Public(),
    tag: 'Status',
    response: ServiceStatus,
  })
  status() {
    return { status_code: 200, ...this.cfg.info }
  }
}
