import { FailureLimiter, KeyedMutex } from "./auth/rate-limit";
import { PinVault } from "./auth/pin-vault";
import { SessionStore } from "./auth/session-store";
import { CardGateway } from "./card/card-gateway";
import { AppConfig } from "./config";
import { Db } from "./db/pool";
import { AdminsRepository } from "./repositories/admins-repository";
import { CardsRepository } from "./repositories/cards-repository";
import { DevicesRepository } from "./repositories/devices-repository";
import { LoginAttemptsRepository } from "./repositories/login-attempts-repository";
import { StudentsRepository } from "./repositories/students-repository";
import { TransactionsRepository } from "./repositories/transactions-repository";
import { CardAdminService } from "./services/card-admin-service";

/** Everything the routes share; built once per app so tests can supply their own pieces. */
export interface AppContext {
  db: Db;
  card: CardGateway;
  config: AppConfig;
  sessions: SessionStore;
  pins: PinVault;
  adminLimiter: FailureLimiter;
  studentLogins: KeyedMutex;
  admins: AdminsRepository;
  students: StudentsRepository;
  cards: CardsRepository;
  devices: DevicesRepository;
  transactions: TransactionsRepository;
  attempts: LoginAttemptsRepository;
  cardAdmin: CardAdminService;
}

export function buildContext(db: Db, card: CardGateway, config: AppConfig): AppContext {
  return {
    db, card, config,
    sessions: new SessionStore(config.sessionTtlMs),
    pins: new PinVault(),
    adminLimiter: new FailureLimiter(config.adminLock.maxFailures, config.adminLock.lockMs),
    studentLogins: new KeyedMutex(),
    admins: new AdminsRepository(db),
    students: new StudentsRepository(db),
    cards: new CardsRepository(db),
    devices: new DevicesRepository(db),
    transactions: new TransactionsRepository(db),
    attempts: new LoginAttemptsRepository(db),
    cardAdmin: new CardAdminService(db, card, config.cardMasterKey),
  };
}
