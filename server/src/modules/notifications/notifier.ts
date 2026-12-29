import type { FastifyBaseLogger } from 'fastify';

export type NotificationEvent =
  | 'assign'
  | 'completed'
  | 'could-not-complete'
  | 'report-uncleaned'
  | 'follow-up-request'
  | 'feedback'
  | 'auto-close'
  | 'expire'
  | 'new-request'
  | 'pending-reminder'
  | 'low-rating'
  | 'cancel'
  | 'moved-to-backup'
  | 'done-check'
  | 'slot-reminder';

export interface NotificationPayload {
  requestId: string;
  roomId: string | null;
  blockId?: string;
  /** For feedback: who wrote it, so the other side is told. */
  fromRole?: 'STUDENT' | 'CLEANER' | 'SUPERVISOR' | 'ADMIN' | 'SUPERADMIN';
  /** For cancel / moved-to-backup: why, in the person's own words. */
  reason?: string;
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
