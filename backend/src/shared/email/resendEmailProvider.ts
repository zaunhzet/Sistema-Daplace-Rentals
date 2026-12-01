import type { EmailMessage, EmailSendResult, IEmailProvider } from './emailTypes.js';

export interface ResendProviderConfig {
  apiKey?: string;
  from?: string;
  replyTo?: string;
  endpointUrl?: string;
}

const DEFAULT_RESEND_ENDPOINT = 'https://api.resend.com/emails';

export class ResendEmailProvider implements IEmailProvider {
  public readonly name = 'resend' as const;
  private readonly apiKey: string;
  private readonly from: string;
  private readonly defaultReplyTo?: string;
  private readonly endpointUrl: string;

  constructor(config: ResendProviderConfig) {
    this.apiKey = (config.apiKey || '').trim();
    this.from = (config.from || '').trim();
    this.defaultReplyTo = config.replyTo?.trim() || undefined;
    this.endpointUrl = (config.endpointUrl || DEFAULT_RESEND_ENDPOINT).trim();
  }

  public isConfigured(): boolean {
    return this.apiKey.length > 0 && this.from.length > 0;
  }

  public async send(message: EmailMessage): Promise<EmailSendResult> {
    if (!this.isConfigured()) {
      throw new Error('Resend no está configurado en el servidor (RESEND_API_KEY / EMAIL_FROM).');
    }

    const replyTo = message.replyTo || this.defaultReplyTo;
    const bodyPayload: Record<string, unknown> = {
      from: this.from,
      to: [message.to],
      subject: message.subject,
      html: message.html,
      text: message.text,
      ...(replyTo ? { reply_to: replyTo } : {}),
      ...(message.tags && message.tags.length > 0 ? { tags: message.tags } : {}),
    };

    const response = await fetch(this.endpointUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(bodyPayload),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(
        `Error del proveedor Resend (${response.status}): ${errorText.slice(0, 300) || response.statusText}`
      );
    }

    const parsed = (await response.json()) as { id?: string };
    if (!parsed?.id) {
      throw new Error('Resend no devolvió identificador de envío.');
    }

    return {
      provider: this.name,
      messageId: parsed.id,
    };
  }
}
