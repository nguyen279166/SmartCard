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
