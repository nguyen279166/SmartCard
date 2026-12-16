import { execFile } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
import { Transaction, TransactionAction } from "./types";

interface BridgeResponse {
  ok: boolean;
  operation: string;
  equipmentId?: string;
  data?: string;
  holding?: string;
  status?: string;
  publicKey?: string;
  encryptedProfile?: string;
  result?: {
    action: string;
    deviceId: string;
    holding: string;
    status: string;
    payload: string;
    signature: string;
    publicKey: string;
    encryptedProfile: string;
  };
}

/** Adapter from the REST backend to the real Java Card simulator client. */
export class CardSimulatorClient {
  constructor(readonly simulatorPort = 9025) {}

  private readonly cardId = "CARD-SIM-001";
  private readonly userId = "U001";
  private authenticated = false;
  private sessionPin = "";
  private publicKeyHex = "";

  logout(): void {
    this.authenticated = false;
    this.sessionPin = "";
    this.publicKeyHex = "";
  }

  async verifyPin(input: string) {
    try {
      const response = await this.runBridge("verify-pin", input);
      this.assertBridge(response);
      this.authenticated = true;
      this.sessionPin = input;
      return this.readProfile(response);
    } catch (error) {
      // Do not leave an earlier successful backend session usable after a
      // failed PIN attempt.
      this.logout();
      throw error;
    }
  }

  async changePin(newPin: string): Promise<void> {
    if (!this.authenticated || this.sessionPin.length !== 4) {
      throw new Error("Cần xác thực PIN hiện tại trước");
    }
    if (!/^\d{4}$/.test(newPin)) throw new Error("PIN mới phải có đúng 4 chữ số");
    try {
      const response = await this.runBridge("change-pin", this.sessionPin, newPin);
      this.assertBridge(response);
      this.sessionPin = newPin;
    } catch (error) {
      // The card may have been reinstalled/reset while the backend process was
      // still alive. Never keep an old PIN/session after a failed change.
      this.logout();
      throw error;
    }
  }

  async updateProfile(input: ProfileInput): Promise<void> {
    if (!this.authenticated) throw new Error("Cần xác thực PIN trước");
    const payload = encodeProfile(input, this.userId);
    const response = await this.runBridge("update-profile", this.sessionPin, payload.toString("hex"));
    this.assertBridge(response);
  }

  async profile() {
    if (!this.authenticated) {
      return {
        cardId: this.cardId,
        userId: this.userId,
        role: "BORROWER",
        locked: false,
        authenticated: false as const,
        transactionCounter: 0,
        holding: [],
      };
    }

    const response = await this.runBridge("profile", this.sessionPin);
    this.assertBridge(response);
    return this.readProfile(response);
  }

  private readProfile(response: BridgeResponse) {
    if (response.publicKey) this.publicKeyHex = response.publicKey;
    const data = hexBytes(response.data ?? "");
    if (data.length < 7) throw new Error("Dữ liệu profile từ thẻ không hợp lệ");
    const encryptedProfile = hexBytes(response.encryptedProfile ?? "");
    const profile = decryptProfile(encryptedProfile, this.sessionPin);
    return {
      cardId: this.cardId,
      userId: Buffer.from(data.slice(0, 4)).toString("ascii"),
      role: data[4] === 1 ? "BORROWER" : "UNKNOWN",
      locked: false,
      authenticated: true as const,
      transactionCounter: (data[5] << 8) | data[6],
      holding: decodeHolding(response.holding ?? "").map(toAppDeviceId),
      publicKey: this.publicKeyHex,
      encrypted: encryptedProfile.length > 0,
      personal: profile,
    };
  }

  async transact(action: TransactionAction, deviceId: string, quantity: number): Promise<Transaction> {
    if (!this.authenticated) throw new Error("Cần xác thực PIN trước");
    if (quantity !== 1) throw new Error("Prototype hiện chỉ hỗ trợ quantity = 1");

    const cardEquipmentId = toCardEquipmentId(deviceId);
    const operation = action === "BORROW" ? "borrow" : "return";
    const response = await this.runBridge(operation, this.sessionPin, cardEquipmentId);
    this.assertBridge(response);
    if (!response.result) throw new Error("Thẻ không trả về kết quả giao dịch");

    const status = hexBytes(response.result.status);
    const holding = decodeHolding(response.result.holding).map(toAppDeviceId);
    this.publicKeyHex = response.result.publicKey;
    const transaction: Transaction = {
      id: crypto.randomUUID(),
      action,
      cardId: this.cardId,
      userId: this.userId,
      deviceId,
      cardEquipmentId,
      quantity,
      timestamp: new Date().toISOString(),
      counter: status.length >= 3 ? (status[1] << 8) | status[2] : 0,
      source: "SIMULATOR",
      holding,
      payload: response.result.payload,
      signature: Buffer.from(hexBytes(response.result.signature)).toString("base64"),
    };
    const expectedPayload = Buffer.alloc(12);
    expectedPayload.write(transaction.userId, 0, 4, "ascii");
    expectedPayload[4] = action === "BORROW" ? 1 : 2;
    expectedPayload.write(cardEquipmentId, 5, 4, "ascii");
    expectedPayload[9] = quantity;
    expectedPayload.writeUInt16BE(transaction.counter, 10);
    transaction.signatureValid = status.length >= 3 &&
      expectedPayload.equals(Buffer.from(hexBytes(transaction.payload ?? ""))) && this.verifySignature(transaction);
    if (!transaction.signatureValid) throw new Error("Không xác minh được giao dịch đã ký. Hãy đối chiếu trạng thái thẻ trước khi thử lại.");
    return transaction;
  }

  publicKey(): string {
    return this.publicKeyHex;
  }

  verifySignature(transaction: Transaction): boolean {
    if (!this.publicKeyHex || !transaction.payload || !transaction.signature) return false;
    try {
      const publicKey = crypto.createPublicKey({
        key: ecPublicKeyToSpki(Buffer.from(hexBytes(this.publicKeyHex))),
        format: "der",
        type: "spki",
      });
      const verifier = crypto.createVerify("SHA256");
      verifier.update(Buffer.from(hexBytes(transaction.payload)));
      verifier.end();
      return verifier.verify(publicKey, signatureToDer(Buffer.from(transaction.signature, "base64")));
    } catch {
      return false;
    }
  }

  private async runBridge(operation: string, pin: string, equipmentId?: string): Promise<BridgeResponse> {
    const java = process.env.JAVA_BIN || defaultJavaBinary();
    const clientClasses = process.env.SMARTCARD_CLIENT_CLASSES ||
      path.resolve(__dirname, "..", "..", "SmartCardClient", "target", "classes");
    const simulatorHome = process.env.JC_HOME_SIMULATOR || "C:\\JavaCard\\simulator";
    const amservice = process.env.AMSERVICE_JAR ||
      path.join(simulatorHome, "client", "AMService", "amservice.jar");
    const socketProvider = process.env.SOCKETPROVIDER_JAR ||
      path.join(simulatorHome, "client", "COMService", "socketprovider.jar");
    const classpath = [clientClasses, amservice, socketProvider].join(path.delimiter);
    const args = ["-cp", classpath, "vn.lab.smartcard.LabCardClient", "--backend", operation, pin];
    if (equipmentId) args.push(equipmentId);

    let stdout: string;
    try {
      ({ stdout } = await exec(java, args, {
        cwd: clientClasses,
        env: { ...process.env, LABCARD_SIMULATOR_PORT: String(this.simulatorPort), LABCARD_EXPECTED_KEY: operation === "verify-pin" ? "" : this.publicKeyHex },
        encoding: "utf8",
        timeout: 30_000,
        windowsHide: true,
        maxBuffer: 256 * 1024,
      }));
    } catch (error) {
      const candidate = error as { stderr?: Buffer | string; killed?: boolean };
      const detail = candidate.stderr?.toString() ?? "";
      if (detail.includes("LABCARD_KEY_MISMATCH")) throw new Error("Thẻ trong khe đã thay đổi. Hãy xác thực lại.");
      if (/\b6982\b/i.test(detail)) {
        throw new Error("PIN sai hoặc thẻ đã bị khóa sau 3 lần nhập sai; hãy cài lại applet để reset PIN demo");
      }
      if (/\b6A84\b/i.test(detail)) throw new Error("Thẻ đã đầy danh sách thiết bị đang giữ");
      if (/\b6A82\b/i.test(detail)) throw new Error("Chưa tìm thấy applet. Hãy kiểm tra applet đã được cài trên simulator.");
      throw new Error(candidate.killed ? "Java Card không phản hồi kịp. Hãy kiểm tra simulator." : `Không kết nối được Java Card. Hãy kiểm tra simulator cổng ${this.simulatorPort} và cấu hình Java client.`);
    }

    const jsonLine = stdout.trim().split(/\r?\n/).reverse().find((line) => line.startsWith("{"));
    if (!jsonLine) throw new Error("Java Card client không trả dữ liệu hợp lệ");
    try {
      return JSON.parse(jsonLine) as BridgeResponse;
    } catch {
      throw new Error("Không đọc được phản hồi từ Java Card client");
    }
  }

  private assertBridge(response: BridgeResponse): void {
    if (!response.ok) throw new Error("Thao tác trên thẻ thất bại");
  }
}

export interface ProfileInput {
  name: string;
  dateOfBirth: string;
  address: string;
  insuranceNumber: string;
  photo?: string;
}

function encodeProfile(input: ProfileInput, userId: string): Buffer {
  const profile = Buffer.alloc(160, 0x20);
  Buffer.from(userId, "ascii").copy(profile, 0, 0, 4);
  writeFixed(input.name, profile, 4, 32);
  writeFixed(input.dateOfBirth, profile, 36, 10);
  writeFixed(input.address, profile, 46, 48);
  writeFixed(input.insuranceNumber, profile, 94, 16);
  // The demo stores a 48-byte photo/thumbnail area. Accept base64 when
  // supplied; the applet encrypts this area together with the text fields.
  if (input.photo) {
    try {
      Buffer.from(input.photo, "base64").copy(profile, 110, 0, 48);
    } catch { /* keep zero/space placeholder */ }
  }
  return profile;
}

function writeFixed(value: string, target: Buffer, offset: number, length: number): void {
  Buffer.from(value ?? "", "utf8").subarray(0, length).copy(target, offset);
}

function decryptProfile(encoded: number[], pin: string): {
  name: string;
  dateOfBirth: string;
  address: string;
  insuranceNumber: string;
  photo: string;
} | undefined {
  if (encoded.length !== 192) return undefined;
  const salt = Buffer.from(encoded.slice(0, 16));
  const iv = Buffer.from(encoded.slice(16, 32));
  const ciphertext = Buffer.from(encoded.slice(32));
  const key = crypto.createHash("sha256")
    .update(Buffer.from(pin, "ascii"))
    .update(salt)
    .digest()
    .subarray(0, 16);
  try {
    const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv);
    decipher.setAutoPadding(false);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return {
      name: fixedText(plaintext, 4, 32),
      dateOfBirth: fixedText(plaintext, 36, 10),
      address: fixedText(plaintext, 46, 48),
      insuranceNumber: fixedText(plaintext, 94, 16),
      photo: plaintext.subarray(110, 158).toString("base64"),
    };
  } catch {
    throw new Error("Không giải mã được hồ sơ AES: PIN hoặc dữ liệu thẻ không hợp lệ");
  }
}

function fixedText(value: Buffer, offset: number, length: number): string {
  return value.subarray(offset, offset + length).toString("utf8").replace(/[\0 ]+$/g, "");
}

function defaultJavaBinary(): string {
  const javaHome = process.env.JAVA_HOME;
  return javaHome ? path.join(javaHome, "bin", process.platform === "win32" ? "java.exe" : "java") : "java";
}

function toCardEquipmentId(deviceId: string): string {
  const mapping: Record<string, string> = {
    "OSC-001": "OSC1",
    OSC1: "OSC1",
    "ARD-001": "ARD1",
    ARD1: "ARD1",
    "PSU-001": "PSU1",
    PSU1: "PSU1",
  };
  const cardId = mapping[deviceId] ?? deviceId;
  if (cardId.length !== 4) throw new Error("Mã thiết bị phải có ánh xạ 4 ký tự trên thẻ");
  return cardId;
}

function toAppDeviceId(cardEquipmentId: string): string {
  const mapping: Record<string, string> = {
    OSC1: "OSC-001",
    ARD1: "ARD-001",
    PSU1: "PSU-001",
  };
  return mapping[cardEquipmentId] ?? cardEquipmentId;
}

function hexBytes(value: string): number[] {
  return value.split(/\s+/).filter(Boolean).map((part) => Number.parseInt(part, 16));
}

function decodeHolding(value: string): string[] {
  const bytes = hexBytes(value);
  if (bytes.length === 0) return [];
  const count = bytes[0];
  const result: string[] = [];
  for (let index = 0; index < count; index++) {
    const start = 1 + index * 4;
    result.push(Buffer.from(bytes.slice(start, start + 4)).toString("ascii"));
  }
  return result;
}

function signatureToDer(raw: Buffer): Buffer {
  if (raw.length !== 64 && raw[0] === 0x30) return raw;
  if (raw.length !== 64) throw new Error("ECDSA raw signature phải dài 64 byte");
  const integer = (part: Buffer) => {
    let value = part;
    while (value.length > 1 && value[0] === 0) value = value.subarray(1);
    if (value[0] & 0x80) value = Buffer.concat([Buffer.from([0]), value]);
    return Buffer.concat([Buffer.from([0x02, value.length]), value]);
  };
  const body = Buffer.concat([integer(raw.subarray(0, 32)), integer(raw.subarray(32))]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

function ecPublicKeyToSpki(raw: Buffer): Buffer {
  if (raw.length !== 65 || raw[0] !== 0x04) throw new Error("P-256 public key không hợp lệ");
  return Buffer.concat([
    Buffer.from("3059301306072A8648CE3D020106082A8648CE3D030107034200", "hex"),
    raw,
  ]);
}
