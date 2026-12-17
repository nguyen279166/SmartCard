import { cardMail } from "./card-mail-template";
import { CardMailOutbox, DueCardMail } from "./card-mail-outbox";

export interface MailMessage { to: string; subject: string; text: string }
export interface MailTransport { send(message: MailMessage): Promise<void> }
export interface MailLog { warn(message: string): void }
export interface CardMailJobOptions { intervalMs: number; maxAttempts: number; publicUrl: string; log: MailLog }

const BATCH = 5;
const FIRST_RETRY_MS = 30_000;
const MAX_RETRY_MS = 10 * 60_000;

/**
 * Only a 5xx answer to RCPT TO (the recipient was refused, e.g. 550 mailbox not found) will not get
 * better by retrying. A 5xx elsewhere (535 wrong SMTP password, relay settings) is the operator's
 * to fix, so those mails keep their PIN and are retried.
 */
function isPermanent(error: unknown): boolean {
  const { responseCode, command } = (error ?? {}) as { responseCode?: unknown; command?: unknown };
  return typeof responseCode === "number" && responseCode >= 500 && command === "RCPT TO";
}

function reason(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim();
}

/**
 * Sends queued card mails in the background, every `intervalMs`. Card issuing only writes to the
 * outbox, so it never waits for SMTP. A failure is a warning in the log and on the admin's card
 * list, never an error for the caller.
 */
export class CardMailJob {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<{ sent: number; failed: number; retried: number }> | null = null;

  constructor(private readonly outbox: CardMailOutbox, private readonly transport: MailTransport,
    private readonly options: CardMailJobOptions) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.runOnce().catch((error) => this.options.log.warn(`Card mail job: ${reason(error)}`));
    }, this.options.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass over the due mails; a pass already in progress is joined, not repeated. */
  runOnce(): Promise<{ sent: number; failed: number; retried: number }> {
    this.running ??= this.pass().finally(() => { this.running = null; });
    return this.running;
  }

  private async pass() {
    const { due, dropped } = await this.outbox.claimDue(BATCH, this.options.maxAttempts);
    const counts = { sent: 0, failed: dropped, retried: 0 };
    for (const mail of due) {
      try {
        const outcome = await this.deliver(mail);
        if (outcome) counts[outcome] += 1;
      } catch (error) {
        // A database error on one mail must not hold back the others; this one is retried after its lease.
        this.options.log.warn(`Card mail ${mail.id} to ${mail.email}: ${reason(error)}`);
      }
    }
    return counts;
  }

  private async deliver(mail: DueCardMail): Promise<"sent" | "failed" | "retried" | null> {
    if (mail.cardStatus === "REMOVED") {
      await this.outbox.markFailed(mail.id, "Thẻ đã gỡ trước khi gửi thư");
      return "failed";
    }
    // Replaced by a newer mail (new PIN) or cancelled since it was claimed: send nothing.
    if (!(await this.outbox.isPending(mail.id))) return null;
    try {
      await this.transport.send({ to: mail.email, ...cardMail(mail, this.options.publicUrl) });
    } catch (error) {
      const why = reason(error);
      if (isPermanent(error) || mail.attempts >= this.options.maxAttempts) {
        await this.outbox.markFailed(mail.id, why);
        this.options.log.warn(`Card mail to ${mail.email} (card ${mail.cardId}) was not sent: ${why}`);
        return "failed";
      }
      await this.outbox.reschedule(mail.id, why, Math.min(FIRST_RETRY_MS * 2 ** (mail.attempts - 1), MAX_RETRY_MS));
      return "retried";
    }
    // Outside the try: a failed write after a successful send must not be taken for a send failure.
    await this.outbox.markSent(mail.id);
    return "sent";
  }
}
