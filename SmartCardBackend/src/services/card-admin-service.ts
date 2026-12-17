import { CardGateway } from "../card/card-gateway";
import { cardAdminKey, newCardId, newDefaultPin } from "../card/card-keys";
import { Db } from "../db/pool";
import { AppError } from "../errors";
import { Card, CardsRepository } from "../repositories/cards-repository";
import { LoginAttemptsRepository } from "../repositories/login-attempts-repository";
import { StudentsRepository } from "../repositories/students-repository";
import { TransactionsRepository } from "../repositories/transactions-repository";

/** Issue, unblock and remove cards: the steps that touch both the card service and the database. */
export class CardAdminService {
  private readonly cards: CardsRepository;
  private readonly attempts: LoginAttemptsRepository;

  constructor(private readonly db: Db, private readonly card: CardGateway, private readonly masterKey: Buffer) {
    this.cards = new CardsRepository(db);
    this.attempts = new LoginAttemptsRepository(db);
  }

  /**
   * Installs an applet instance personalised with the student code, a fresh default PIN and the
   * card's admin key, then records it (DISABLED until an admin activates it). The default PIN is
   * returned once and never stored.
   */
  async issue(studentCode: string): Promise<{ card: Card; defaultPin: string }> {
    if (!(await new StudentsRepository(this.db).get(studentCode))) {
      throw new AppError(404, "STUDENT_NOT_FOUND", "Không tìm thấy sinh viên");
    }
    if (await this.cards.currentForStudent(studentCode)) {
      throw new AppError(409, "STUDENT_HAS_CARD", "Sinh viên đã có thẻ chưa gỡ. Hãy gỡ thẻ cũ trước.");
    }
    const defaultPin = newDefaultPin();
    const installed = await this.card.install(studentCode, defaultPin, cardAdminKey(this.masterKey, studentCode));
    const id = newCardId();
    try {
      await this.cards.create({ id, studentCode, instanceAid: installed.aid, publicKey: installed.publicKey, counter: 0 });
    } catch (error) {
      // The database refused the card: remove the instance so the student can be issued again.
      await this.card.remove(studentCode).catch(() => undefined);
      throw error;
    }
    await this.attempts.reset(studentCode);
    return { card: (await this.cards.get(id))!, defaultPin };
  }

  /** Clears a PIN block with the card's admin key and sets a new default PIN the student must change. */
  async unblock(cardId: string): Promise<{ defaultPin: string }> {
    const card = await this.inUse(cardId);
    const defaultPin = newDefaultPin();
    await this.card.unblock(card.studentCode, cardAdminKey(this.masterKey, card.studentCode), defaultPin);
    await this.attempts.reset(card.studentCode);
    return { defaultPin };
  }

  /** Only a card with nothing on loan (by the ledger) can be removed; the instance is deleted. */
  async remove(cardId: string): Promise<void> {
    const card = await this.inUse(cardId);
    const loans = await new TransactionsRepository(this.db).openLoans(cardId);
    if (loans.length > 0) {
      throw new AppError(409, "CARD_HOLDING", `Thẻ còn đang mượn: ${loans.map((loan) => loan.cardCode).join(", ")}. Hãy thu hồi thiết bị trước.`);
    }
    try {
      await this.card.remove(card.studentCode);
    } catch (error) {
      if (!(error instanceof AppError && error.code === "CARD_NOT_FOUND")) throw error;
    }
    await this.cards.markRemoved(cardId);
  }

  private async inUse(cardId: string): Promise<Card> {
    const card = await this.cards.get(cardId);
    if (!card || card.status === "REMOVED") throw new AppError(404, "CARD_NOT_FOUND", "Không tìm thấy thẻ đang dùng");
    return card;
  }
}
