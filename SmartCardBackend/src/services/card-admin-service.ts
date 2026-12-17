import { CardGateway } from "../card/card-gateway";
import { cardAdminKey, newCardId, newDefaultPin } from "../card/card-keys";
import { Db, inTransaction } from "../db/pool";
import { RowDataPacket } from "mysql2/promise";
import { AppError } from "../errors";
import { KeyedMutex } from "../auth/rate-limit";
import { cancelPendingMails, CardMailKind, CardMailOutbox, studentEmail } from "../mail/card-mail-outbox";
import { Card, CardsRepository } from "../repositories/cards-repository";
import { LoginAttemptsRepository } from "../repositories/login-attempts-repository";
import { StudentsRepository } from "../repositories/students-repository";
import { TransactionsRepository } from "../repositories/transactions-repository";

/** Where the default PIN will be mailed; a warning, never an error, when it will not be. */
export interface MailNotice {
  email: string;
  queued: boolean;
  warning: string | null;
}

/** Issue, unblock and remove cards: the steps that touch both the card service and the database. */
export class CardAdminService {
  private readonly cards: CardsRepository;
  private readonly attempts: LoginAttemptsRepository;

  constructor(
    private readonly db: Db,
    private readonly card: CardGateway,
    private readonly masterKey: Buffer,
    private readonly studentLocks: KeyedMutex,
    /** null when SMTP is not configured: no mail is queued. */
    private readonly mailOutbox: CardMailOutbox | null = null,
  ) {
    this.cards = new CardsRepository(db);
    this.attempts = new LoginAttemptsRepository(db);
  }

  /**
   * Installs an applet instance personalised with the student code, a fresh default PIN and the
   * card's admin key, then records it as ACTIVE: the default PIN already guards it. The PIN is
   * returned once and never stored.
   */
  issue(studentCode: string): Promise<{ card: Card; defaultPin: string; mail: MailNotice }> {
    return this.studentLocks.run(studentCode, () => this.issueLocked(studentCode));
  }

  private async issueLocked(studentCode: string): Promise<{ card: Card; defaultPin: string; mail: MailNotice }> {
    if (!(await new StudentsRepository(this.db).get(studentCode))) {
      throw new AppError(404, "STUDENT_NOT_FOUND", "Không tìm thấy sinh viên");
    }
    if (await this.cards.currentForStudent(studentCode)) {
      throw new AppError(409, "STUDENT_HAS_CARD", "Sinh viên đã có thẻ chưa gỡ. Hãy gỡ thẻ cũ trước.");
    }
    const defaultPin = newDefaultPin();
    const adminKey = cardAdminKey(this.masterKey, studentCode);
    let installed;
    try {
      installed = await this.card.install(studentCode, defaultPin, adminKey);
    } catch (error) {
      if (!(error instanceof AppError && error.code === "CARD_EXISTS")) throw error;
      // The database has no live card for this student (checked above), so the instance on the
      // simulator is an orphan from an interrupted issue: remove it and install once more.
      await this.card.remove(studentCode);
      installed = await this.card.install(studentCode, defaultPin, adminKey);
    }
    const id = newCardId();
    // Reset before the card goes live: nothing that can fail runs between an ACTIVE row and
    // handing the default PIN back.
    await this.attempts.reset(studentCode);
    try {
      await this.cards.create({ id, studentCode, instanceAid: installed.aid, publicKey: installed.publicKey, counter: 0 });
    } catch (error) {
      // The database refused the card: remove the instance so the student can be issued again.
      await this.card.remove(studentCode).catch(() => undefined);
      throw error;
    }
    const mail = await this.queueMail(id, studentCode, "ISSUED", defaultPin);
    return { card: (await this.cards.get(id))!, defaultPin, mail };
  }

  /** Clears a PIN block with the card's admin key and sets a new default PIN the student must change. */
  async unblock(cardId: string): Promise<{ defaultPin: string; mail: MailNotice }> {
    const card = await this.inUse(cardId);
    return this.studentLocks.run(card.studentCode, async () => {
      const defaultPin = newDefaultPin();
      await this.card.unblock(card.studentCode, cardAdminKey(this.masterKey, card.studentCode), defaultPin);
      await this.attempts.reset(card.studentCode);
      return { defaultPin, mail: await this.queueMail(card.id, card.studentCode, "PIN_RESET", defaultPin) };
    });
  }

  /**
   * Only a card with nothing on loan (by the ledger) can be removed. The card row is locked and set
   * DISABLED first: a borrow holds the same lock, so none can be in flight or start afterwards, and
   * the loan check cannot miss one. Then the instance is deleted and the card marked REMOVED; if
   * deleting fails the card simply stays DISABLED and the admin can retry.
   */
  async remove(cardId: string): Promise<void> {
    const studentCode = (await this.inUse(cardId)).studentCode;
    await this.studentLocks.run(studentCode, () => this.removeLocked(cardId));
  }

  private async removeLocked(cardId: string): Promise<void> {
    const card = await inTransaction(this.db, async (connection) => {
      const [rows] = await connection.query<RowDataPacket[]>(
        "SELECT student_code, status FROM cards WHERE id = ? FOR UPDATE", [cardId]);
      if (!rows[0] || rows[0].status === "REMOVED") throw new AppError(404, "CARD_NOT_FOUND", "Không tìm thấy thẻ đang dùng");
      const loans = await new TransactionsRepository(this.db).openLoans(cardId, connection);
      if (loans.length > 0) {
        throw new AppError(409, "CARD_HOLDING", `Thẻ còn đang mượn: ${loans.map((loan) => loan.cardCode).join(", ")}. Hãy thu hồi thiết bị trước.`);
      }
      await connection.query("UPDATE cards SET status = 'DISABLED' WHERE id = ?", [cardId]);
      await cancelPendingMails(connection, cardId, "Thẻ đã gỡ trước khi gửi thư");
      return { studentCode: rows[0].student_code as string };
    });
    try {
      await this.card.remove(card.studentCode);
    } catch (error) {
      if (!(error instanceof AppError && error.code === "CARD_NOT_FOUND")) throw error;
    }
    await this.cards.markRemoved(cardId);
  }

  /**
   * Only writes the mail to the outbox (one insert); the background job sends it. Any problem here
   * is reported as a warning so it can never undo or fail the card operation itself.
   */
  private async queueMail(cardId: string, studentCode: string, kind: CardMailKind, pin: string): Promise<MailNotice> {
    const email = studentEmail(studentCode);
    if (!this.mailOutbox) {
      return { email, queued: false, warning: `Chưa cấu hình SMTP nên không gửi thư tới ${email}. Hãy đưa PIN cho sinh viên.` };
    }
    try {
      await this.mailOutbox.enqueue(cardId, studentCode, kind, pin);
      return { email, queued: true, warning: null };
    } catch (error) {
      console.warn(`Could not queue the card mail for ${email}: ${error instanceof Error ? error.message : error}`);
      return { email, queued: false, warning: `Không xếp được thư tới ${email}. Hãy đưa PIN cho sinh viên.` };
    }
  }

  private async inUse(cardId: string): Promise<Card> {
    const card = await this.cards.get(cardId);
    if (!card || card.status === "REMOVED") throw new AppError(404, "CARD_NOT_FOUND", "Không tìm thấy thẻ đang dùng");
    return card;
  }
}
