import type { EmailMessage, EmailProviderName, EmailSendResult, IEmailProvider } from './emailTypes.js';
import { GmailSmtpEmailProvider } from './gmailSmtpEmailProvider.js';
import { MockEmailProvider } from './mockEmailProvider.js';
import { ResendEmailProvider } from './resendEmailProvider.js';

export interface EmailServiceOptions {
  testRecipient?: string | null;
}

export class EmailService {
  private readonly provider: IEmailProvider;
  private readonly testRecipient: string | null;

  constructor(provider?: IEmailProvider, options?: EmailServiceOptions) {
    this.provider = provider ?? new MockEmailProvider();
    const cleanTestRecipient = (options?.testRecipient || '').trim();
    this.testRecipient = cleanTestRecipient.length > 0 ? cleanTestRecipient : null;
  }

  public getProviderName(): EmailProviderName {
    return this.provider.name;
  }

  public getProvider(): IEmailProvider {
    return this.provider;
  }

  public getTestRecipient(): string | null {
    return this.testRecipient;
  }

  public isConfigured(): boolean {
    return this.provider.isConfigured();
  }

  public async send(message: EmailMessage): Promise<EmailSendResult> {
    const originalRecipient = (message.to || '').trim();
    if (!originalRecipient) {
      throw new Error('El correo destinatario es obligatorio.');
    }

    let deliveredTo = originalRecipient;
    let redirectedFrom: string | null = null;
    let effectiveSubject = message.subject;

    if (this.testRecipient) {
      deliveredTo = this.testRecipient;
      if (this.testRecipient.toLowerCase() !== originalRecipient.toLowerCase()) {
        redirectedFrom = originalRecipient;
        effectiveSubject = `[PRUEBA -> ${originalRecipient}] ${message.subject}`;
      }
    }

    const result = await this.provider.send({
      ...message,
      to: deliveredTo,
      subject: effectiveSubject,
    });

    return {
      ...result,
      deliveredTo,
      redirectedFrom,
    };
  }
}

export function createEmailServiceFromEnv(): EmailService {
  const nodeEnv = (process.env.NODE_ENV || 'development').toLowerCase();
  const configuredProvider = (process.env.EMAIL_PROVIDER || 'mock').trim().toLowerCase();
  const testRecipient = (process.env.EMAIL_TEST_RECIPIENT || '').trim() || null;
  const from = (process.env.EMAIL_FROM || '').trim();
  const replyTo = (process.env.EMAIL_REPLY_TO || '').trim() || undefined;

  if (nodeEnv !== 'test') {
    if (configuredProvider === 'gmail') {
      const gmailUser = (process.env.GMAIL_SMTP_USER || '').trim();
      const gmailAppPassword = (process.env.GMAIL_SMTP_APP_PASSWORD || '').trim();
      const rawPort = process.env.GMAIL_SMTP_PORT ? Number(process.env.GMAIL_SMTP_PORT) : undefined;
      if (gmailUser && gmailAppPassword) {
        return new EmailService(
          new GmailSmtpEmailProvider({
            user: gmailUser,
            appPassword: gmailAppPassword,
            from: from || gmailUser,
            replyTo,
            host: process.env.GMAIL_SMTP_HOST,
            port: rawPort,
          }),
          { testRecipient }
        );
      }
    }

    if (configuredProvider === 'resend') {
      const apiKey = (process.env.RESEND_API_KEY || '').trim();
      if (apiKey && from) {
        return new EmailService(
          new ResendEmailProvider({
            apiKey,
            from,
            replyTo,
          }),
          { testRecipient }
        );
      }
    }
  }

  return new EmailService(new MockEmailProvider(), { testRecipient });
}
