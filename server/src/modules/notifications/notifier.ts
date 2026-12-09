import type { FastifyBaseLogger } from 'fastify';

export type NotificationEvent =
  | 'assign'
  | 'could-not-complete'
  | 'feedback'
  | 'auto-close';

export interface NotificationPayload {
  requestId: string;
  roomId: string;
  blockId?: string;
}

export interface Notifier {
  notify(event: NotificationEvent, payload: NotificationPayload): Promise<void>;
}

export class ConsoleNotifier implements Notifier {
  constructor(private readonly logger?: FastifyBaseLogger) {}

  async notify(event: NotificationEvent, payload: NotificationPayload): Promise<void> {
    // Log only non-PII identifiers
    const entry = {
      notificationEvent: event,
      requestId: payload.requestId,
      roomId: payload.roomId,
      ...(payload.blockId ? { blockId: payload.blockId } : {}),
    };
    if (this.logger) {
      this.logger.info(entry, 'Notification dispatched');
    } else {
      console.info('[ConsoleNotifier]', JSON.stringify(entry));
    }
  }
}
