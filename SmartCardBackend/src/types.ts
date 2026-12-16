export type TransactionAction = "BORROW" | "RETURN";

export interface Device {
  id: string;
  name: string;
  totalQuantity: number;
  availableQuantity: number;
}

export interface Transaction {
  id: string;
  action: TransactionAction;
  cardId: string;
  userId: string;
  ownerId?: string;
  deviceId: string;
  cardEquipmentId?: string;
  quantity: number;
  timestamp: string;
  counter: number;
  signature?: string;
  payload?: string;
  signatureValid?: boolean;
  source: "SIMULATOR";
  holding?: string[];
}
