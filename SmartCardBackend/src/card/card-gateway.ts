import { SignedCardResult } from "./signed-transaction";

export interface CardStatus {
  mustChangePin: boolean;
  triesLeft: number;
  counter: number;
  /** Uncompressed P-256 point, hex. */
  publicKey: string;
  /** 4-character device codes the card says the student holds. */
  holding: string[];
}

export interface CardProfile {
  name: string;
  dateOfBirth: string;
  address: string;
  insuranceNumber: string;
}

export interface CardSignedResult extends SignedCardResult {
  holding: string[];
}

/** The operations the backend needs from the card service; one applet instance per student code. */
export interface CardGateway {
  install(studentCode: string, defaultPin: string, adminKeyHex: string): Promise<{ aid: string; publicKey: string }>;
  remove(studentCode: string): Promise<void>;
  verify(studentCode: string, pin: string): Promise<CardStatus>;
  changePin(studentCode: string, pin: string, newPin: string): Promise<void>;
  unblock(studentCode: string, adminKeyHex: string, newPin: string): Promise<void>;
  profile(studentCode: string, pin: string): Promise<CardProfile>;
  updateProfile(studentCode: string, pin: string, profile: CardProfile): Promise<void>;
  borrow(studentCode: string, pin: string, equipment: string): Promise<CardSignedResult>;
  giveBack(studentCode: string, pin: string, equipment: string): Promise<CardSignedResult>;
  healthy(): Promise<boolean>;
}
