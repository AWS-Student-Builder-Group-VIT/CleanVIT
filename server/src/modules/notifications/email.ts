import { floorLabel } from '../requests/allocation.js';
import nodemailer, { type Transporter } from 'nodemailer';
import type { PrismaClient, ServiceType } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import { getEnv } from '../../config/env.js';
import { supervisorsOfBlock } from '../../guards/blockScope.js';
import { blindIndex, decrypt } from '../../lib/crypto.js';
import type { NotificationEvent, NotificationPayload, Notifier } from './notifier.js';

export interface EmailTemplateContext {
  serviceLabel: string;
  locationLabel: string;
  timeLabel: string;
  cleanerName?: string | null;
  completedByLabel?: string | null;
  completedAtLabel?: string | null;
  reason?: string | null;
}

const SERVICE_LABEL: Record<ServiceType, string> = {
  ROOM_CLEANING: 'Room Cleaning',
  DUSTBIN_CLEANING: 'Dustbin Cleaning',
  CORRIDOR_CLEANING: 'Corridor Cleaning',
};

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const STAGES = ['Created', 'Assigned', 'Completed'] as const;

/** Three-step strip (Created, Assigned, Completed). `step` is the stage this email is about. */
function progressStrip(step: 0 | 1 | 2): string {
  const cells = STAGES.map((label, i) => {
    const reached = i <= step;
    const bg = reached ? '#D85A30' : '#e7e5e4';
    const fg = reached ? '#1c1917' : '#a8a29e';
    return `<td style="width:33%;padding:0 3px;text-align:center;">
        <div style="height:6px;border-radius:999px;background:${bg};"></div>
        <div style="margin-top:6px;font-size:12px;font-weight:${i === step ? 700 : 500};color:${fg};">${i === step ? '&#9679; ' : ''}${label}</div>
      </td>`;
  }).join('');
  return `<table style="width:100%;border-collapse:collapse;margin:0 0 18px;"><tr>${cells}</tr></table>`;
}

/** Formats a time the way students read it, in India time. */
export function formatIst(date: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

function wrapHtml(
  title: string,
  badge: string,
  bodyRows: string,
  footerNote: string,
  step?: 0 | 1 | 2,
): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:24px;background:#f5f5f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1c1917;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;border:1px solid #e7e5e4;overflow:hidden;">
    <div style="background:#D85A30;padding:18px 24px;color:#ffffff;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;font-weight:700;">CLEANVIT</div>
      <div style="font-size:18px;font-weight:700;margin-top:4px;">${escapeHtml(title)}</div>
    </div>
    <div style="padding:24px;">
      ${step === undefined ? '' : progressStrip(step)}
      <div style="display:inline-block;padding:4px 10px;border-radius:999px;background:#fff7ed;color:#c2410c;font-size:12px;font-weight:600;margin-bottom:16px;">${escapeHtml(badge)}</div>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        ${bodyRows}
      </table>
      <p style="margin:20px 0 0;font-size:13px;color:#57534e;line-height:1.5;">${escapeHtml(footerNote)}</p>
    </div>
  </div>
</body>
</html>`;
}

function row(label: string, value: string): string {
  return `<tr>
    <td style="padding:8px 0;color:#78716c;width:130px;border-bottom:1px solid #f5f5f4;">${escapeHtml(label)}</td>
    <td style="padding:8px 0;color:#1c1917;font-weight:600;border-bottom:1px solid #f5f5f4;">${escapeHtml(value)}</td>
  </tr>`;
}

export function renderEmailTemplate(
  event: NotificationEvent,
  ctx: EmailTemplateContext,
): { subject: string; html: string } | null {
  switch (event) {
    case 'new-request':
      return {
        subject: `CleanVIT: Cleaning request created (${ctx.locationLabel})`,
        html: wrapHtml(
          'Your cleaning request has been created',
          'Status: Created',
          row('Location', ctx.locationLabel) +
            row('Service', ctx.serviceLabel) +
            row('Time', ctx.timeLabel),
          "We'll email you again as soon as a cleaner is assigned.",
          0,
        ),
      };
    case 'follow-up-request':
      return {
        subject: `CleanVIT: Follow-up cleaning request created (${ctx.locationLabel})`,
        html: wrapHtml(
          'Follow-up cleaning request created',
          'Status: Follow-up Scheduled',
          row('Location', ctx.locationLabel) +
            row('Service', ctx.serviceLabel) +
            row('Time', ctx.timeLabel),
          'A follow-up request linked to your complaint has been queued for supervisor assignment.',
        ),
      };
    case 'assign':
      return {
        subject: `CleanVIT: Cleaner assigned (${ctx.locationLabel})`,
        html: wrapHtml(
          'A cleaner has been assigned to your request',
          'Status: Assigned',
          row('Cleaner', ctx.cleanerName || 'Assigned Housekeeper') +
            row('Location', ctx.locationLabel) +
            row('Service', ctx.serviceLabel) +
            row('Time', ctx.timeLabel),
          "We'll email you again once the cleaning is completed. You can also track it live in CleanVIT.",
          1,
        ),
      };
    case 'completed':
      return {
        subject: `CleanVIT: Cleaning completed (${ctx.locationLabel})`,
        html: wrapHtml(
          'Your cleaning request has been marked completed',
          'Status: Completed',
          row('Location', ctx.locationLabel) +
            row('Service', ctx.serviceLabel) +
            (ctx.completedAtLabel ? row('Completed at', ctx.completedAtLabel) : '') +
            row('Completed by', ctx.completedByLabel || 'Student'),
          'Thank you for using CleanVIT. If anything was missed, you can report it directly from the app.',
          2,
        ),
      };
    case 'report-uncleaned':
      return {
        subject: `CleanVIT: Uncleaned report (${ctx.locationLabel})`,
        html: wrapHtml(
          'Cleaning reported as unsatisfactory',
          'Status: Reported Uncleaned',
          row('Location', ctx.locationLabel) +
            row('Service', ctx.serviceLabel) +
            row('Reason', ctx.reason || 'Reported by student'),
          'The block supervisor has been alerted to review this report.',
        ),
      };
    default:
      return null;
  }
}

export class EmailNotifier implements Notifier {
  private transporter: Transporter | null = null;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly logger?: FastifyBaseLogger,
  ) {}

  private getTransporter(): Transporter | null {
    const env = getEnv();
    if (!env.SMTP_HOST) return null;
    if (!this.transporter) {
      this.transporter = nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      });
    }
    return this.transporter;
  }

  async notify(event: NotificationEvent, payload: NotificationPayload): Promise<void> {
    // Created and assigned only show in the app; the student is emailed when cleaning is completed.
    if (event === 'new-request' || event === 'assign') return;
    const req = await this.prisma.request.findUnique({
      where: { id: payload.requestId },
      include: {
        room: { select: { id: true, number: true, block: { select: { name: true } } } },
        block: { select: { name: true } },
        assignedCleaner: { select: { name: true } },
      },
    });
    if (!req) return;

    const blockName = req.block?.name ?? req.room?.block.name ?? '';
    const locationLabel = req.room
      ? `Block ${blockName}, Room ${req.room.number}`
      : `Block ${blockName}, ${floorLabel(req.floor)}`;
    const timeLabel =
      req.slotStart && req.slotEnd ? `${req.slotStart} - ${req.slotEnd}` : 'Next available';

    const completedByLabel =
      req.completedByRole === 'SUPERVISOR'
        ? 'Supervisor'
        : req.completedByRole === 'CLEANER'
          ? 'Cleaner'
          : req.completedByRole === 'STUDENT'
            ? 'Student'
            : null;

    const rendered = renderEmailTemplate(event, {
      serviceLabel: SERVICE_LABEL[req.serviceType],
      locationLabel,
      timeLabel,
      cleanerName: req.assignedCleaner?.name ?? null,
      completedByLabel,
      completedAtLabel: formatIst(req.completedAt ?? new Date()),
      reason: req.closeReason,
    });
    if (!rendered) return;

    const found = await this.resolveRecipients(event, req);
    if (found.length === 0) return;

    const env = getEnv();
    const recipients = found;
    const transporter = this.getTransporter();

    for (const email of recipients) {
      const recipientHash = blindIndex(email);
      const dedupeKey = `${event}:${req.id}:${recipientHash}`;

      const existing = await this.prisma.notificationLog.findUnique({ where: { dedupeKey } });
      if (existing?.status === 'SENT') continue;

      if (!transporter) {
        await this.prisma.notificationLog.upsert({
          where: { dedupeKey },
          update: { status: 'SKIPPED', lastError: 'SMTP_HOST not configured' },
          create: {
            requestId: req.id,
            event,
            channel: 'EMAIL',
            recipientHash,
            dedupeKey,
            status: 'SKIPPED',
            lastError: 'SMTP_HOST not configured',
          },
        });
        continue;
      }

      let attempts = 0;
      let sent = false;
      let lastError: string | null = null;

      while (attempts < 3 && !sent) {
        attempts++;
        try {
          await transporter.sendMail({
            from: env.EMAIL_FROM,
            to: email,
            subject: rendered.subject,
            html: rendered.html,
          });
          sent = true;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          await new Promise((r) => setTimeout(r, attempts * 250));
        }
      }

      await this.prisma.notificationLog.upsert({
        where: { dedupeKey },
        update: {
          status: sent ? 'SENT' : 'FAILED',
          attempts,
          lastError: sent ? null : lastError,
          sentAt: sent ? new Date() : null,
        },
        create: {
          requestId: req.id,
          event,
          channel: 'EMAIL',
          recipientHash,
          dedupeKey,
          status: sent ? 'SENT' : 'FAILED',
          attempts,
          lastError: sent ? null : lastError,
          sentAt: sent ? new Date() : null,
        },
      });

      if (!sent) {
        this.logger?.warn({ event, requestId: req.id, lastError }, 'Email notification failed');
      }
    }
  }

  private async resolveRecipients(
    event: NotificationEvent,
    req: {
      roomId: string | null;
      blockId: string | null;
      createdById: string | null;
    },
  ): Promise<string[]> {
    const emails = new Set<string>();

    const add = (enc: string | null | undefined, isActive: boolean | undefined) => {
      if (!isActive || !enc) return;
      try {
        emails.add(decrypt(enc));
      } catch {
        // Skip malformed ciphertext
      }
    };

    // Roommates are whoever picked the same block and room when they set up their profile (same
    // roomId). Only approved (verified) roommates are told.
    if (req.roomId) {
      const profiles = await this.prisma.studentProfile.findMany({
        where: { roomId: req.roomId, status: 'VERIFIED' },
        include: { user: { select: { emailEnc: true, isActive: true } } },
      });
      for (const p of profiles) add(p.user.emailEnc, p.user.isActive);
    }

    // The student who made the request is always included, even if they have since left the room.
    const creator = req.createdById
      ? await this.prisma.user.findUnique({ where: { id: req.createdById }, select: { emailEnc: true, isActive: true } })
      : null;
    add(creator?.emailEnc, creator?.isActive);

    if (event === 'report-uncleaned' && req.blockId) {
      const supervisors = await this.prisma.user.findMany({
        where: supervisorsOfBlock(req.blockId),
        select: { emailEnc: true },
      });
      for (const s of supervisors) {
        if (s.emailEnc) {
          try {
            emails.add(decrypt(s.emailEnc));
          } catch {
            // Skip malformed ciphertext
          }
        }
      }
    }

    return [...emails];
  }
}

export class CompositeNotifier implements Notifier {
  constructor(private readonly notifiers: Notifier[]) {}

  async notify(event: NotificationEvent, payload: NotificationPayload): Promise<void> {
    await Promise.allSettled(this.notifiers.map((n) => n.notify(event, payload)));
  }
}
