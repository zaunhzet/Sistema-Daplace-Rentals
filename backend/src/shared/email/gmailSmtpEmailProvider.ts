import nodemailer from 'nodemailer';
import type { EmailMessage, EmailSendResult, IEmailProvider } from './emailTypes.js';

export interface GmailSmtpTransporter {
  sendMail(mailOptions: Record<string, unknown>): Promise<{ messageId?: string }>;
}

export interface GmailSmtpProviderConfig {
  user?: string;
  appPassword?: string;
  from?: string;
  replyTo?: string;
  host?: string;
  port?: number;
  secure?: boolean;
  transporter?: GmailSmtpTransporter;
}

export class GmailSmtpEmailProvider implements IEmailProvider {
  public readonly name = 'gmail' as const;
  private readonly user: string;
  private readonly appPassword: string;
  private readonly from: string;
  private readonly defaultReplyTo?: string;
  private readonly host: string;
  private readonly port: number;
  private readonly secure: boolean;
  private transporter?: GmailSmtpTransporter;

  constructor(config: GmailSmtpProviderConfig) {
    this.user = (config.user || '').trim();
    this.appPassword = (config.appPassword || '').trim();
    this.from = (config.from || '').trim() || this.user;
    this.defaultReplyTo = config.replyTo?.trim() || undefined;
    this.host = (config.host || 'smtp.gmail.com').trim();
    const parsedPort =
      typeof config.port === 'number' && Number.isFinite(config.port) && config.port > 0
        ? config.port
        : 465;
    this.port = parsedPort;
    this.secure = config.secure !== undefined ? config.secure : parsedPort === 465;
    this.transporter = config.transporter;
  }

  public isConfigured(): boolean {
    return this.user.length > 0 && this.appPassword.length > 0 && this.from.length > 0;
  }

  private getOrCreateTransporter(): GmailSmtpTransporter {
    if (this.transporter) {
      return this.transporter;
    }

    this.transporter = nodemailer.createTransport({
      host: this.host,
      port: this.port,
      secure: this.secure,
      auth: {
        user: this.user,
        pass: this.appPassword,
      },
    });
    return this.transporter;
  }

  public async send(message: EmailMessage): Promise<EmailSendResult> {
    if (!this.isConfigured()) {
      throw new Error(
        'Gmail SMTP no está configurado en el servidor (GMAIL_SMTP_USER / GMAIL_SMTP_APP_PASSWORD / EMAIL_FROM).'
      );
    }

    const transporter = this.getOrCreateTransporter();
    const replyTo = message.replyTo || this.defaultReplyTo;

    const info = await transporter.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
      ...(replyTo ? { replyTo } : {}),
    });

    const messageId =
      typeof info?.messageId === 'string' && info.messageId.trim().length > 0
        ? info.messageId.trim()
        : `gmail-msg-${Date.now()}`;

    return {
      provider: this.name,
      messageId,
    };
  }
}
