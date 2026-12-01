import { randomUUID } from 'node:crypto';
import type { EmailMessage, EmailSendResult, IEmailProvider } from './emailTypes.js';

export interface SentMockEmail extends EmailMessage {
  messageId: string;
  sentAt: string;
}

export class MockEmailProvider implements IEmailProvider {
  public readonly name = 'mock' as const;
  private sentEmails: SentMockEmail[] = [];
  private nextFailureMessage: string | null = null;

  public isConfigured(): boolean {
    return true;
  }

  public setFailNext(message: string | null): void {
    this.nextFailureMessage = message;
  }

  public getSentEmails(): SentMockEmail[] {
    return this.sentEmails.map((item) => ({ ...item }));
  }

  public reset(): void {
    this.sentEmails = [];
    this.nextFailureMessage = null;
  }

  public async send(message: EmailMessage): Promise<EmailSendResult> {
    if (this.nextFailureMessage) {
      const errMsg = this.nextFailureMessage;
      this.nextFailureMessage = null;
      throw new Error(errMsg);
    }

    const messageId = `mock-msg-${randomUUID()}`;
    this.sentEmails.push({
      ...message,
      messageId,
      sentAt: new Date().toISOString(),
    });

    return {
      provider: this.name,
      messageId,
    };
  }
}
