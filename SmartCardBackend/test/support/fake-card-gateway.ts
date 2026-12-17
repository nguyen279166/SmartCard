import { generateKeyPairSync, KeyObject, sign } from "node:crypto";
import { CardGateway, CardProfile, CardSignedResult, CardStatus } from "../../src/card/card-gateway";
import { AppError } from "../../src/errors";

interface FakeCard {
  pin: string;
  adminKey: string;
  tries: number;
  mustChangePin: boolean;
  counter: number;
  holding: string[];
  profile: CardProfile;
  privateKey: KeyObject;
  publicKey: string;
}

const fail = (status: number, code: string) => new AppError(status, code, code);

/** Behaves like one applet instance per student: 3 PIN tries, forced PIN change, ECDSA-signed loans. */
export class FakeCardGateway implements CardGateway {
  readonly cards = new Map<string, FakeCard>();
  verifyCalls = 0;
  up = true;
  /** Replace the next signature with garbage, to test that the backend checks it. */
  forgeNextSignature = false;
  /** Makes borrow slow, to hold the student's lock while something else races it. */
  borrowDelayMs = 0;

  async install(studentCode: string, defaultPin: string, adminKeyHex: string) {
    if (this.cards.has(studentCode)) throw fail(409, "CARD_EXISTS");
    const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).subarray(-65).toString("hex");
    this.cards.set(studentCode, {
      pin: defaultPin, adminKey: adminKeyHex, tries: 3, mustChangePin: true, counter: 0, holding: [],
      profile: { name: "", dateOfBirth: "", address: "", insuranceNumber: "" }, privateKey: keys.privateKey, publicKey,
    });
    return { aid: `01020304050202${Buffer.from(studentCode).toString("hex")}`, publicKey };
  }

  async remove(studentCode: string) {
    if (!this.cards.delete(studentCode)) throw fail(404, "CARD_NOT_FOUND");
  }

  async verify(studentCode: string, pin: string): Promise<CardStatus> {
    this.verifyCalls++;
    const card = this.unlock(studentCode, pin);
    return { mustChangePin: card.mustChangePin, triesLeft: card.tries, counter: card.counter, publicKey: card.publicKey, holding: [...card.holding] };
  }

  async changePin(studentCode: string, pin: string, newPin: string) {
    const card = this.unlock(studentCode, pin);
    if (!/^\d{6}$/.test(newPin) || newPin === pin) throw fail(400, "INVALID_PIN_FORMAT");
    card.pin = newPin;
    card.mustChangePin = false;
  }

  async unblock(studentCode: string, adminKeyHex: string, newPin: string) {
    const card = this.get(studentCode);
    if (card.adminKey !== adminKeyHex) throw fail(403, "ADMIN_KEY_REJECTED");
    Object.assign(card, { pin: newPin, tries: 3, mustChangePin: true });
  }

  async profile(studentCode: string, pin: string) {
    return { ...this.ready(studentCode, pin).profile };
  }

  async updateProfile(studentCode: string, pin: string, profile: CardProfile) {
    this.ready(studentCode, pin).profile = { ...profile };
  }

  async borrow(studentCode: string, pin: string, equipment: string) {
    if (this.borrowDelayMs) await new Promise((resolve) => setTimeout(resolve, this.borrowDelayMs));
    const card = this.ready(studentCode, pin);
    if (card.holding.includes(equipment)) throw fail(409, "ALREADY_HOLDING");
    card.holding.push(equipment);
    return this.signed(studentCode, card, 1, equipment);
  }

  async giveBack(studentCode: string, pin: string, equipment: string) {
    const card = this.ready(studentCode, pin);
    if (!card.holding.includes(equipment)) throw fail(409, "NOT_HOLDING");
    card.holding = card.holding.filter((code) => code !== equipment);
    return this.signed(studentCode, card, 2, equipment);
  }

  async healthy() {
    return this.up;
  }

  private get(studentCode: string): FakeCard {
    const card = this.cards.get(studentCode);
    if (!card) throw fail(404, "CARD_NOT_FOUND");
    return card;
  }

  private unlock(studentCode: string, pin: string): FakeCard {
    const card = this.get(studentCode);
    if (card.tries === 0) throw fail(423, "PIN_BLOCKED");
    if (card.pin !== pin) {
      card.tries--;
      throw card.tries === 0 ? fail(423, "PIN_BLOCKED") : fail(401, "PIN_INVALID");
    }
    card.tries = 3;
    return card;
  }

  private ready(studentCode: string, pin: string): FakeCard {
    const card = this.unlock(studentCode, pin);
    if (card.mustChangePin) throw fail(403, "PIN_CHANGE_REQUIRED");
    return card;
  }

  private signed(studentCode: string, card: FakeCard, action: number, equipment: string): CardSignedResult {
    card.counter++;
    const payload = Buffer.alloc(16);
    payload.write(studentCode, 0, "ascii");
    payload[8] = action;
    payload.write(equipment, 9, "ascii");
    payload[13] = 1;
    payload.writeUInt16BE(card.counter, 14);
    let signature = sign("sha256", payload, card.privateKey).toString("hex");
    if (this.forgeNextSignature) {
      this.forgeNextSignature = false;
      signature = sign("sha256", Buffer.alloc(16), card.privateKey).toString("hex");
    }
    return { payload: payload.toString("hex"), signature, counter: card.counter, holding: [...card.holding] };
  }
}
