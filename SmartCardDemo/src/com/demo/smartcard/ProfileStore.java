package com.demo.smartcard;

import javacard.framework.APDU;
import javacard.framework.ISO7816;
import javacard.framework.ISOException;
import javacard.framework.JCSystem;
import javacard.framework.Util;
import javacard.security.AESKey;
import javacard.security.KeyBuilder;
import javacard.security.MessageDigest;
import javacard.security.RandomData;
import javacardx.crypto.Cipher;

/**
 * Card-holder profile, stored only as AES-128-CBC ciphertext.
 * Key = SHA-256(PIN || salt)[0..15]; it is derived after each successful PIN check and lives only
 * in transient memory. With a 6-digit PIN and no key stretching, the ciphertext alone would fall to
 * an offline search: the profile protects against casual reads, not against a full card dump.
 *
 * Plaintext layout (160 bytes): studentId(8) name(32) dateOfBirth(10) address(48)
 * insuranceNumber(16) photo(44) reserved(2).
 */
final class ProfileStore {
    static final short LENGTH = (short) 160;
    private static final short SALT_LENGTH = (short) 16;
    private static final short BLOCK_LENGTH = (short) 16;
    private static final short TEXT_END = (short) 114;

    private final RandomData random;
    private final short pinLength;
    private final AESKey key;
    private final Cipher cipher;
    private final MessageDigest digest;
    private final byte[] salt;
    private final byte[] iv;
    private final byte[] ciphertext;
    private final byte[] plaintext;
    private final byte[] digestOutput;

    ProfileStore(RandomData random, short pinLength) {
        this.random = random;
        this.pinLength = pinLength;
        // Transient: the PIN-derived key must never be persisted, or a card dump would bypass the PIN.
        key = (AESKey) KeyBuilder.buildKey(KeyBuilder.TYPE_AES_TRANSIENT_DESELECT, KeyBuilder.LENGTH_AES_128, false);
        cipher = Cipher.getInstance(Cipher.ALG_AES_BLOCK_128_CBC_NOPAD, false);
        digest = MessageDigest.getInstance(MessageDigest.ALG_SHA_256, false);
        salt = new byte[SALT_LENGTH];
        iv = new byte[BLOCK_LENGTH];
        ciphertext = new byte[LENGTH];
        plaintext = JCSystem.makeTransientByteArray(LENGTH, JCSystem.CLEAR_ON_DESELECT);
        digestOutput = JCSystem.makeTransientByteArray(MessageDigest.LENGTH_SHA_256, JCSystem.CLEAR_ON_DESELECT);
    }

    /** Starts an empty profile for studentId, encrypted under the given PIN, with a fresh salt. */
    void reset(byte[] studentId, byte[] pin, short pinOffset) {
        random.generateData(salt, (short) 0, SALT_LENGTH);
        Util.arrayFillNonAtomic(plaintext, (short) 0, LENGTH, (byte) 0);
        Util.arrayFillNonAtomic(plaintext, LabEquipmentApplet.STUDENT_ID_LENGTH,
                (short) (TEXT_END - LabEquipmentApplet.STUDENT_ID_LENGTH), (byte) ' ');
        Util.arrayCopyNonAtomic(studentId, (short) 0, plaintext, (short) 0, LabEquipmentApplet.STUDENT_ID_LENGTH);
        deriveKey(pin, pinOffset);
        encrypt();
    }

    void deriveKey(byte[] pin, short pinOffset) {
        digest.reset();
        digest.update(pin, pinOffset, pinLength);
        digest.doFinal(salt, (short) 0, SALT_LENGTH, digestOutput, (short) 0);
        key.setKey(digestOutput, (short) 0);
        Util.arrayFillNonAtomic(digestOutput, (short) 0, (short) digestOutput.length, (byte) 0);
    }

    /** Decrypts with the old PIN's key and encrypts again with the new PIN's key. */
    void reencrypt(byte[] buffer, short oldPinOffset, short newPinOffset) {
        deriveKey(buffer, oldPinOffset);
        cipher.init(key, Cipher.MODE_DECRYPT, iv, (short) 0, BLOCK_LENGTH);
        cipher.doFinal(ciphertext, (short) 0, LENGTH, plaintext, (short) 0);
        deriveKey(buffer, newPinOffset);
        encrypt();
    }

    void update(APDU apdu, byte[] studentId) {
        if (receiveIncoming(apdu, LENGTH) != LENGTH) {
            ISOException.throwIt(ISO7816.SW_WRONG_LENGTH);
        }
        Util.arrayCopyNonAtomic(apdu.getBuffer(), ISO7816.OFFSET_CDATA, plaintext, (short) 0, LENGTH);
        // The card identity is owned by the applet, never by the client.
        Util.arrayCopyNonAtomic(studentId, (short) 0, plaintext, (short) 0, LabEquipmentApplet.STUDENT_ID_LENGTH);
        encrypt();
    }

    void send(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        Util.arrayCopyNonAtomic(salt, (short) 0, buffer, (short) 0, SALT_LENGTH);
        Util.arrayCopyNonAtomic(iv, (short) 0, buffer, SALT_LENGTH, BLOCK_LENGTH);
        Util.arrayCopyNonAtomic(ciphertext, (short) 0, buffer, (short) (SALT_LENGTH + BLOCK_LENGTH), LENGTH);
        apdu.setOutgoingAndSend((short) 0, (short) (SALT_LENGTH + BLOCK_LENGTH + LENGTH));
    }

    private void encrypt() {
        random.generateData(iv, (short) 0, BLOCK_LENGTH);
        cipher.init(key, Cipher.MODE_ENCRYPT, iv, (short) 0, BLOCK_LENGTH);
        cipher.doFinal(plaintext, (short) 0, LENGTH, ciphertext, (short) 0);
        Util.arrayFillNonAtomic(plaintext, (short) 0, LENGTH, (byte) 0);
    }

    static short receiveIncoming(APDU apdu, short expected) {
        short total = apdu.setIncomingAndReceive();
        while (total < expected) {
            short next = apdu.receiveBytes((short) (ISO7816.OFFSET_CDATA + total));
            if (next <= 0) {
                break;
            }
            total += next;
        }
        return total;
    }
}
