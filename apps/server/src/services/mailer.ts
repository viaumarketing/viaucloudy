import nodemailer, { type Transporter } from 'nodemailer';
import type { FastifyBaseLogger } from 'fastify';
import type { SettingsService } from './settings';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Sends transactional email via SMTP (settings: mail.smtpUrl). Without SMTP, mail is logged (dev / LAN-only installs). */
export class Mailer {
  /** Every message sent (kept in memory, last 50) — handy for tests and the dev console. */
  readonly outbox: MailMessage[] = [];
  private transport: Transporter | null = null;
  private transportUrl = '';

  constructor(
    private readonly settings: SettingsService,
    private readonly log: FastifyBaseLogger,
  ) {}

  async isConfigured(): Promise<boolean> {
    return (await this.settings.get('mail.smtpUrl')) !== '';
  }

  async send(message: MailMessage): Promise<void> {
    this.outbox.push(message);
    if (this.outbox.length > 50) this.outbox.shift();
    const url = await this.settings.get('mail.smtpUrl');
    if (!url) {
      this.log.info({ to: message.to, subject: message.subject, text: message.text }, 'mail (SMTP not configured, logged only)');
      return;
    }
    if (!this.transport || this.transportUrl !== url) {
      this.transport = nodemailer.createTransport(url);
      this.transportUrl = url;
    }
    const from = await this.settings.get('mail.from');
    await this.transport.sendMail({ from, ...message });
  }
}
