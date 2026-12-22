import 'reflect-metadata'
import { Logger } from '@nestjs/common'
import { createApp } from './app'
import { loadConfig } from './config/config'

async function main() {
  const cfg = loadConfig()
  const app = await createApp(cfg)
  await app.listen(cfg.port)
  new Logger('main').log(`${cfg.info.appName} ${cfg.info.version} listening on :${cfg.port}`)
}

void main()
