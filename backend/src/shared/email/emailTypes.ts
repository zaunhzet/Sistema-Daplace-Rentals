export type EmailProviderName = 'mock' | 'gmail' | 'resend';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  tags?: Array<{ name: string; value: string }>;
}

export interface EmailSendResult {
  provider: EmailProviderName;
  messageId: string;
  deliveredTo?: string;
  redirectedFrom?: string | null;
}

export interface IEmailProvider {
  readonly name: EmailProviderName;
  isConfigured(): boolean;
  send(message: EmailMessage): Promise<EmailSendResult>;
}
