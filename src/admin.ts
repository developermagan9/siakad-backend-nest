import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { AppModule } from './app.module'
import { loadConfig } from './config/config'
import { UsersService } from './users/users.service'

const USAGE =
  'Pemakaian: admin create-superadmin --username U --full-name N [--email E] [--if-not-exists]'

async function run(argv: string[]): Promise<number> {
  if (argv[0] !== 'create-superadmin') {
    console.error(USAGE)
    return 2
  }
  const { values } = parseArgs({
    args: argv.slice(1),
    options: {
      username: { type: 'string', default: '' },
      'full-name': { type: 'string', default: '' },
      email: { type: 'string', default: '' },
      'if-not-exists': { type: 'boolean', default: false },
    },
  })
  const username = values.username.trim()
  const fullName = values['full-name'].trim()
  if (!username || !fullName) {
    console.error('--username dan --full-name wajib diisi')
    return 2
  }
  let password = process.env.SIAKAD_ADMIN_PASSWORD ?? ''
  if (!password) {
    const rl = createInterface({ input: process.stdin, output: process.stderr })
    password = await rl.question('Kata sandi awal: ')
    rl.close()
  }

  const app = await NestFactory.createApplicationContext(AppModule.forRoot(loadConfig()), {
    logger: false,
  })
  try {
    const created = await app
      .get(UsersService)
      .createSuperAdmin(
        username,
        fullName,
        values.email.trim() || null,
        password,
        values['if-not-exists'],
      )
    console.log(
      created
        ? `Super Admin "${username}" dibuat. Kata sandi wajib diganti saat login pertama.`
        : `Username "${username}" sudah ada; tidak ada perubahan.`,
    )
    return 0
  } catch (err) {
    console.error(`gagal membuat Super Admin: ${(err as Error).message}`)
    return 1
  } finally {
    await app.close()
  }
}

run(process.argv.slice(2)).then((code) => process.exit(code))
