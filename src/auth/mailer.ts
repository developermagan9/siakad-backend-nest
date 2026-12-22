import { Inject, Injectable, Logger } from '@nestjs/common'
import nodemailer, { type Transporter } from 'nodemailer'
import { CONFIG, type AppConfig } from '../config/config'

export interface MailMessage {
  to: string
  subject: string
  text: string
  html: string
}

@Injectable()
export class Mailer {
  private readonly log = new Logger('mailer')
  private readonly transport?: Transporter

  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {
    const m = cfg.mail
    if (!m.enabled) return
    this.transport = nodemailer.createTransport({
      host: m.host,
      port: m.port,
      secure: false,
      ignoreTLS: !m.startTls,
      requireTLS: m.startTls,
      tls: { minVersion: 'TLSv1.2', servername: m.host },
      auth: m.username ? { user: m.username, pass: m.password } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 10_000,
    })
  }

  get enabled() {
    return this.transport !== undefined
  }

  async send(msg: MailMessage) {
    if (!this.transport) {
      this.log.warn(`mail is disabled; message not sent (${msg.subject})`)
      return
    }
    await this.transport.sendMail({ from: this.cfg.mail.from, ...msg })
  }
}
