import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** A PIN encrypted with this process's key; useless after a restart or outside this process. */
export interface SealedPin {
  iv: Buffer;
  tag: Buffer;
  data: Buffer;
}

/**
 * Holds student PINs for the length of a session, because every card operation must present the
 * PIN to the card. AES-256-GCM with a key made at start-up and never written anywhere, so a log or
 * serialised copy of a session object does not show PINs. It is not a defence against someone who
 * can read this process's memory: the key is in the same heap.
 */
export class PinVault {
  private readonly key = randomBytes(32);

  seal(pin: string): SealedPin {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([cipher.update(pin, "ascii"), cipher.final()]);
    return { iv, tag: cipher.getAuthTag(), data };
  }

  open(sealed: SealedPin): string {
    const decipher = createDecipheriv("aes-256-gcm", this.key, sealed.iv);
    decipher.setAuthTag(sealed.tag);
    return Buffer.concat([decipher.update(sealed.data), decipher.final()]).toString("ascii");
  }
}
