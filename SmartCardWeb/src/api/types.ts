/** Shapes returned by SmartCardBackend (src/routes/*). */
export type Me =
  | { role: "ADMIN"; username: string; mustChangePassword: boolean }
  | { role: "STUDENT"; studentCode: string; mustChangePin: boolean };

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Student {
  code: string;
  fullName: string;
  createdAt: string;
}

export type CardStatus = "ACTIVE" | "DISABLED" | "REMOVED";

/** The latest card mail (default PIN and card details) the background job sends to the student. */
export interface CardMail {
  status: "PENDING" | "SENT" | "FAILED";
  email: string;
  error: string | null;
  updatedAt: string;
}

/** Returned when a card is issued or unblocked: where the PIN is mailed, or why it is not. */
export interface MailNotice {
  email: string;
  queued: boolean;
  warning: string | null;
}

export interface Card {
  id: string;
  studentCode: string;
  studentName: string;
  instanceAid: string;
  publicKey: string;
  counter: number;
  status: CardStatus;
  createdAt: string;
  removedAt: string | null;
  /** In the card list only; null when no mail was queued for this card. */
  mail?: CardMail | null;
}

export interface Device {
  id: number;
  cardCode: string;
  name: string;
  total: number;
  available: number;
  archived: boolean;
}

export interface Transaction {
  id: string;
  action: "BORROW" | "RETURN";
  cardId: string;
  studentCode: string;
  studentName: string;
  deviceId: number;
  deviceName: string;
  cardCode: string;
  counter: number;
  signatureValid: boolean;
  createdAt: string;
}

export interface Overview {
  students: number;
  cards: Record<CardStatus, number>;
  devicesOnLoan: number;
  stockMismatches: { deviceId: number; name: string; onLoanByStock: number; onLoanByLedger: number }[];
  lockedLogins: { studentCode: string; failedCount: number; lastFailedAt: string }[];
  cardService: boolean;
}

export interface ActivityDay {
  /** Calendar day in the lab's time zone, YYYY-MM-DD. */
  date: string;
  borrows: number;
  returns: number;
}

export interface Stats {
  days: number;
  daily: ActivityDay[];
  topDevices: { deviceId: number; name: string; borrows: number }[];
}

export interface CardProfile {
  name: string;
  dateOfBirth: string;
  address: string;
  insuranceNumber: string;
}

export interface StudentMe {
  studentCode: string;
  fullName: string;
  card: { id: string; status: CardStatus; triesLeft: number; counter: number };
  profile: CardProfile;
  holding: { cardCode: string; deviceId: number | null; name: string }[];
  reconcile: { onCardOnly: string[]; inLedgerOnly: string[]; cardCounterAhead: boolean };
}
