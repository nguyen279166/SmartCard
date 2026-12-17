package com.demo.smartcard;

import javacard.framework.APDU;
import javacard.framework.Applet;
import javacard.framework.ISO7816;
import javacard.framework.ISOException;
import javacard.framework.JCSystem;
import javacard.framework.OwnerPIN;
import javacard.framework.Util;
import javacard.security.AESKey;
import javacard.security.ECKey;
import javacard.security.ECPublicKey;
import javacard.security.KeyBuilder;
import javacard.security.KeyPair;
import javacard.security.MessageDigest;
import javacard.security.RandomData;
import javacard.security.Signature;
import javacardx.crypto.Cipher;

/**
 * Lab equipment loan card. One applet instance per student, personalised at INSTALL time.
 *
 * Install parameters (applet data): studentId(8 ASCII) || defaultPin(6 ASCII digits) || adminKey(16)
 *
 * APDU commands (CLA 00, P1 P2 00 00):
 *   10 VERIFY PIN        pin(6)                          wrong: 63Cx (x = tries left), blocked: 6983
 *   11 CHANGE PIN        oldPin(6) || newPin(6)          same PIN or non-digit: 6A80
 *   20 GET PROFILE       -> studentId(8) role(1) counter(2)
 *   21 GET ENC PROFILE   -> salt(16) IV(16) ciphertext(160)
 *   22 UPDATE PROFILE    profile(160), bytes 0..7 forced to studentId
 *   30 BORROW / 31 RETURN equipmentId(4) -> payload(16) || ECDSA signature
 *                        already holding: 6A89, not holding: 6A83, list full: 6A84, counter exhausted: 6A8A
 *   32 GET HOLDING       -> count(1) ids(4 each)
 *   33 GET STATUS        -> status(1) counter(2) mustChangePin(1) triesLeft(1)   (no PIN needed)
 *   40 GET PUBLIC KEY    -> uncompressed P-256 point (65)                         (no PIN needed)
 *   50 GET CHALLENGE     -> challenge(16), single use
 *   51 ADMIN UNBLOCK     AES-128-ECB(adminKey, challenge XOR pad(newPin))(16) || newPin(6)
 *                        rejected: 6300. The cryptogram binds the new PIN to this challenge.
 *
 * SELECT answers "LC" (4C 43) so the host can tell this applet from the card manager.
 * While mustChangePin is set (after install and after unblock), commands 20-32 return 6985.
 * Signed payload: studentId(8) action(1) equipmentId(4) quantity(1) counter(2).
 */
public class LabEquipmentApplet extends Applet {
    private static final byte INS_VERIFY_PIN = (byte) 0x10;
    private static final byte INS_CHANGE_PIN = (byte) 0x11;
    private static final byte INS_GET_PROFILE = (byte) 0x20;
    private static final byte INS_GET_ENCRYPTED_PROFILE = (byte) 0x21;
    private static final byte INS_UPDATE_PROFILE = (byte) 0x22;
    private static final byte INS_BORROW = (byte) 0x30;
    private static final byte INS_RETURN = (byte) 0x31;
    private static final byte INS_GET_HOLDING = (byte) 0x32;
    private static final byte INS_GET_STATUS = (byte) 0x33;
    private static final byte INS_GET_PUBLIC_KEY = (byte) 0x40;
    private static final byte INS_GET_CHALLENGE = (byte) 0x50;
    private static final byte INS_ADMIN_UNBLOCK = (byte) 0x51;

    static final short STUDENT_ID_LENGTH = (short) 8;
    static final short PIN_LENGTH = (short) 6;
    static final short ADMIN_KEY_LENGTH = (short) 16;
    private static final short INSTALL_DATA_LENGTH = (short) (STUDENT_ID_LENGTH + PIN_LENGTH + ADMIN_KEY_LENGTH);
    private static final short EQUIPMENT_ID_LENGTH = (short) 4;
    private static final byte MAX_EQUIPMENT = (byte) 8;
    private static final byte PIN_TRY_LIMIT = (byte) 3;
    private static final byte ROLE_BORROWER = (byte) 0x01;
    private static final byte ACTION_BORROW = (byte) 0x01;
    private static final byte ACTION_RETURN = (byte) 0x02;
    private static final short SIGNED_PAYLOAD_LENGTH = (short) 16;
    private static final short EC_PUBLIC_KEY_LENGTH = (short) 65;
    private static final short CHALLENGE_LENGTH = (short) 16;
    private static final byte STATUS_READY = (byte) 0x00;
    private static final byte STATUS_OFFLINE = (byte) 0x01;
    private static final short SW_PIN_TRIES_BASE = (short) 0x63C0;
    private static final short SW_ALREADY_HOLDING = (short) 0x6A89;
    private static final short SW_COUNTER_EXHAUSTED = (short) 0x6A8A;
    private static final short SW_ADMIN_REJECTED = (short) 0x6300;
    private static final short MAX_COUNTER = (short) 0xFFFF;
    private static final byte[] SELECT_MARKER = {(byte) 'L', (byte) 'C'};

    private final OwnerPIN pin;
    private final byte[] studentId;
    private final byte[] holding;
    private final byte[] signedPayload;
    private final KeyPair signingKeyPair;
    private final Signature signer;
    private final AESKey adminKey;
    private final Cipher adminCipher;
    private final RandomData random;
    private final byte[] challenge;
    private final byte[] scratch;
    private final ProfileStore profile;
    private boolean mustChangePin;
    private byte holdingCount;
    private short transactionCounter;
    private byte cardStatus;

    private LabEquipmentApplet(byte[] data, short offset) {
        random = RandomData.getInstance(RandomData.ALG_SECURE_RANDOM);
        signingKeyPair = new KeyPair(KeyPair.ALG_EC_FP, KeyBuilder.LENGTH_EC_FP_256);
        P256Curve.configure((ECKey) signingKeyPair.getPublic());
        P256Curve.configure((ECKey) signingKeyPair.getPrivate());
        signingKeyPair.genKeyPair();
        signer = Signature.getInstance(Signature.ALG_ECDSA_SHA_256, false);

        studentId = new byte[STUDENT_ID_LENGTH];
        Util.arrayCopy(data, offset, studentId, (short) 0, STUDENT_ID_LENGTH);
        short pinOffset = (short) (offset + STUDENT_ID_LENGTH);

        adminKey = (AESKey) KeyBuilder.buildKey(KeyBuilder.TYPE_AES, KeyBuilder.LENGTH_AES_128, false);
        adminKey.setKey(data, (short) (pinOffset + PIN_LENGTH));
        adminCipher = Cipher.getInstance(Cipher.ALG_AES_BLOCK_128_ECB_NOPAD, false);
        challenge = JCSystem.makeTransientByteArray((short) (CHALLENGE_LENGTH + 1), JCSystem.CLEAR_ON_DESELECT);
        scratch = JCSystem.makeTransientByteArray(CHALLENGE_LENGTH, JCSystem.CLEAR_ON_DESELECT);

        pin = new OwnerPIN(PIN_TRY_LIMIT, (byte) PIN_LENGTH);
        pin.update(data, pinOffset, (byte) PIN_LENGTH);
        profile = new ProfileStore(random, PIN_LENGTH);
        profile.reset(studentId, data, pinOffset);

        holding = new byte[(short) (MAX_EQUIPMENT * EQUIPMENT_ID_LENGTH)];
        signedPayload = JCSystem.makeTransientByteArray(SIGNED_PAYLOAD_LENGTH, JCSystem.CLEAR_ON_DESELECT);
        mustChangePin = true;
        cardStatus = STATUS_READY;
    }

    /** bArray holds GP install data: [Li AID] [Lc control] [La applet data]. */
    public static void install(byte[] bArray, short bOffset, byte bLength) {
        short end = (short) (bOffset + (bLength & 0xFF));
        short aidLength = (short) (bArray[bOffset] & 0xFF);
        short controlOffset = (short) (bOffset + 1 + aidLength);
        if (aidLength < 5 || aidLength > 16 || controlOffset >= end) {
            ISOException.throwIt(ISO7816.SW_WRONG_DATA);
        }
        short dataLengthOffset = (short) (controlOffset + 1 + (bArray[controlOffset] & 0xFF));
        if (dataLengthOffset >= end) {
            ISOException.throwIt(ISO7816.SW_WRONG_DATA);
        }
        short dataLength = (short) (bArray[dataLengthOffset] & 0xFF);
        short dataOffset = (short) (dataLengthOffset + 1);
        // Some loaders keep the GP "C9 len" wrapper around the applet data.
        if (dataLength == (short) (INSTALL_DATA_LENGTH + 2) && bArray[dataOffset] == (byte) 0xC9
                && bArray[(short) (dataOffset + 1)] == (byte) INSTALL_DATA_LENGTH) {
            dataOffset += 2;
            dataLength -= 2;
        }
        if (dataLength != INSTALL_DATA_LENGTH || (short) (dataOffset + dataLength) > end) {
            ISOException.throwIt(ISO7816.SW_WRONG_LENGTH);
        }
        // Validate everything before allocating persistent objects that could never be freed.
        requireStudentCode(bArray, dataOffset);
        requireDigits(bArray, (short) (dataOffset + STUDENT_ID_LENGTH));
        new LabEquipmentApplet(bArray, dataOffset).register(bArray, (short) (bOffset + 1), (byte) aidLength);
    }

    public void process(APDU apdu) {
        if (selectingApplet()) {
            Util.arrayCopyNonAtomic(SELECT_MARKER, (short) 0, apdu.getBuffer(), (short) 0, (short) 2);
            apdu.setOutgoingAndSend((short) 0, (short) 2);
            return;
        }
        byte[] buffer = apdu.getBuffer();
        if (buffer[ISO7816.OFFSET_CLA] != (byte) 0x00
                || buffer[ISO7816.OFFSET_P1] != (byte) 0x00
                || buffer[ISO7816.OFFSET_P2] != (byte) 0x00) {
            ISOException.throwIt(ISO7816.SW_CLA_NOT_SUPPORTED);
        }
        switch (buffer[ISO7816.OFFSET_INS]) {
            case INS_VERIFY_PIN: verifyPin(apdu); return;
            case INS_CHANGE_PIN: changePin(apdu); return;
            case INS_GET_STATUS: sendStatus(apdu); return;
            case INS_GET_PUBLIC_KEY: sendPublicKey(apdu); return;
            case INS_GET_CHALLENGE: sendChallenge(apdu); return;
            case INS_ADMIN_UNBLOCK: adminUnblock(apdu); return;
            default: break;
        }
        requireReady();
        switch (buffer[ISO7816.OFFSET_INS]) {
            case INS_GET_PROFILE: sendProfile(apdu); return;
            case INS_GET_ENCRYPTED_PROFILE: profile.send(apdu); return;
            case INS_UPDATE_PROFILE: profile.update(apdu, studentId); return;
            case INS_BORROW: updateHolding(apdu, true); return;
            case INS_RETURN: updateHolding(apdu, false); return;
            case INS_GET_HOLDING: sendHolding(apdu); return;
            default: ISOException.throwIt(ISO7816.SW_INS_NOT_SUPPORTED);
        }
    }

    private void verifyPin(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        short length = apdu.setIncomingAndReceive();
        if (pin.getTriesRemaining() == 0) {
            ISOException.throwIt(ISO7816.SW_FILE_INVALID);
        }
        if (length != PIN_LENGTH || !pin.check(buffer, ISO7816.OFFSET_CDATA, (byte) PIN_LENGTH)) {
            byte left = pin.getTriesRemaining();
            ISOException.throwIt(left == 0 ? ISO7816.SW_FILE_INVALID : (short) (SW_PIN_TRIES_BASE | left));
        }
        profile.deriveKey(buffer, ISO7816.OFFSET_CDATA);
    }

    private void changePin(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        if (ProfileStore.receiveIncoming(apdu, (short) (PIN_LENGTH * 2)) != (short) (PIN_LENGTH * 2)) {
            ISOException.throwIt(ISO7816.SW_WRONG_LENGTH);
        }
        short newPin = (short) (ISO7816.OFFSET_CDATA + PIN_LENGTH);
        if (pin.getTriesRemaining() == 0) {
            ISOException.throwIt(ISO7816.SW_FILE_INVALID);
        }
        if (!pin.check(buffer, ISO7816.OFFSET_CDATA, (byte) PIN_LENGTH)) {
            byte left = pin.getTriesRemaining();
            ISOException.throwIt(left == 0 ? ISO7816.SW_FILE_INVALID : (short) (SW_PIN_TRIES_BASE | left));
        }
        requireDigits(buffer, newPin);
        if (Util.arrayCompare(buffer, ISO7816.OFFSET_CDATA, buffer, newPin, PIN_LENGTH) == 0) {
            ISOException.throwIt(ISO7816.SW_WRONG_DATA);
        }
        // One transaction: a tear must never leave the profile keyed to a PIN the card does not accept.
        JCSystem.beginTransaction();
        profile.reencrypt(buffer, ISO7816.OFFSET_CDATA, newPin);
        pin.update(buffer, newPin, (byte) PIN_LENGTH);
        mustChangePin = false;
        JCSystem.commitTransaction();
        // pin.update() resets validation; re-check so the session stays unlocked with the new PIN.
        pin.check(buffer, newPin, (byte) PIN_LENGTH);
    }

    private void sendChallenge(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        random.generateData(challenge, (short) 0, CHALLENGE_LENGTH);
        challenge[CHALLENGE_LENGTH] = (byte) 1;
        Util.arrayCopyNonAtomic(challenge, (short) 0, buffer, (short) 0, CHALLENGE_LENGTH);
        apdu.setOutgoingAndSend((short) 0, CHALLENGE_LENGTH);
    }

    private void adminUnblock(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        short received = ProfileStore.receiveIncoming(apdu, (short) (CHALLENGE_LENGTH + PIN_LENGTH));
        boolean challengeIssued = challenge[CHALLENGE_LENGTH] == (byte) 1;
        challenge[CHALLENGE_LENGTH] = (byte) 0;
        if (received != (short) (CHALLENGE_LENGTH + PIN_LENGTH)) {
            ISOException.throwIt(ISO7816.SW_WRONG_LENGTH);
        }
        short newPin = (short) (ISO7816.OFFSET_CDATA + CHALLENGE_LENGTH);
        requireDigits(buffer, newPin);
        if (!challengeIssued) {
            ISOException.throwIt(SW_ADMIN_REJECTED);
        }
        // Expected cryptogram = AES(adminKey, challenge XOR (newPin || zeros)).
        for (short i = 0; i < PIN_LENGTH; i++) {
            challenge[i] ^= buffer[(short) (newPin + i)];
        }
        adminCipher.init(adminKey, Cipher.MODE_ENCRYPT);
        adminCipher.doFinal(challenge, (short) 0, CHALLENGE_LENGTH, scratch, (short) 0);
        byte difference = 0;
        for (short i = 0; i < CHALLENGE_LENGTH; i++) {
            difference |= (byte) (scratch[i] ^ buffer[(short) (ISO7816.OFFSET_CDATA + i)]);
        }
        if (difference != 0) {
            ISOException.throwIt(SW_ADMIN_REJECTED);
        }
        // The old profile key came from the forgotten PIN, so the profile restarts empty.
        JCSystem.beginTransaction();
        pin.resetAndUnblock();
        pin.update(buffer, newPin, (byte) PIN_LENGTH);
        mustChangePin = true;
        profile.reset(studentId, buffer, newPin);
        JCSystem.commitTransaction();
    }

    private void requireReady() {
        if (!pin.isValidated()) {
            ISOException.throwIt(ISO7816.SW_SECURITY_STATUS_NOT_SATISFIED);
        }
        if (mustChangePin) {
            ISOException.throwIt(ISO7816.SW_CONDITIONS_NOT_SATISFIED);
        }
    }

    /** CT, DT or AT followed by six digits. */
    private static void requireStudentCode(byte[] source, short offset) {
        byte first = source[offset];
        if ((first != (byte) 'C' && first != (byte) 'D' && first != (byte) 'A')
                || source[(short) (offset + 1)] != (byte) 'T') {
            ISOException.throwIt(ISO7816.SW_WRONG_DATA);
        }
        for (short i = 2; i < STUDENT_ID_LENGTH; i++) {
            byte digit = source[(short) (offset + i)];
            if (digit < (byte) '0' || digit > (byte) '9') {
                ISOException.throwIt(ISO7816.SW_WRONG_DATA);
            }
        }
    }

    private static void requireDigits(byte[] source, short offset) {
        for (short i = 0; i < PIN_LENGTH; i++) {
            byte digit = source[(short) (offset + i)];
            if (digit < (byte) '0' || digit > (byte) '9') {
                ISOException.throwIt(ISO7816.SW_WRONG_DATA);
            }
        }
    }

    private void sendProfile(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        Util.arrayCopyNonAtomic(studentId, (short) 0, buffer, (short) 0, STUDENT_ID_LENGTH);
        buffer[STUDENT_ID_LENGTH] = ROLE_BORROWER;
        Util.setShort(buffer, (short) (STUDENT_ID_LENGTH + 1), transactionCounter);
        apdu.setOutgoingAndSend((short) 0, (short) (STUDENT_ID_LENGTH + 3));
    }

    private void updateHolding(APDU apdu, boolean borrow) {
        byte[] buffer = apdu.getBuffer();
        if (apdu.setIncomingAndReceive() != EQUIPMENT_ID_LENGTH) {
            ISOException.throwIt(ISO7816.SW_WRONG_LENGTH);
        }
        if (transactionCounter == MAX_COUNTER) {
            ISOException.throwIt(SW_COUNTER_EXHAUSTED);
        }
        short position = findEquipment(buffer, ISO7816.OFFSET_CDATA);
        if (borrow && position >= 0) {
            ISOException.throwIt(SW_ALREADY_HOLDING);
        }
        if (borrow && holdingCount >= MAX_EQUIPMENT) {
            ISOException.throwIt(ISO7816.SW_FILE_FULL);
        }
        if (!borrow && position < 0) {
            ISOException.throwIt(ISO7816.SW_RECORD_NOT_FOUND);
        }
        short nextCounter = (short) (transactionCounter + 1);
        Util.arrayCopyNonAtomic(studentId, (short) 0, signedPayload, (short) 0, STUDENT_ID_LENGTH);
        signedPayload[8] = borrow ? ACTION_BORROW : ACTION_RETURN;
        Util.arrayCopyNonAtomic(buffer, ISO7816.OFFSET_CDATA, signedPayload, (short) 9, EQUIPMENT_ID_LENGTH);
        signedPayload[13] = (byte) 1;
        Util.setShort(signedPayload, (short) 14, nextCounter);

        // State changes and the signature succeed together: if signing fails, nothing is committed.
        JCSystem.beginTransaction();
        if (borrow) {
            Util.arrayCopy(signedPayload, (short) 9, holding,
                    (short) (holdingCount * EQUIPMENT_ID_LENGTH), EQUIPMENT_ID_LENGTH);
            holdingCount++;
        } else {
            short last = (short) ((holdingCount - 1) * EQUIPMENT_ID_LENGTH);
            if (position != last) {
                Util.arrayCopy(holding, last, holding, position, EQUIPMENT_ID_LENGTH);
            }
            holdingCount--;
        }
        transactionCounter = nextCounter;
        cardStatus = STATUS_OFFLINE;
        signer.init(signingKeyPair.getPrivate(), Signature.MODE_SIGN);
        short signatureLength = signer.sign(signedPayload, (short) 0, SIGNED_PAYLOAD_LENGTH,
                buffer, SIGNED_PAYLOAD_LENGTH);
        JCSystem.commitTransaction();
        Util.arrayCopyNonAtomic(signedPayload, (short) 0, buffer, (short) 0, SIGNED_PAYLOAD_LENGTH);
        apdu.setOutgoingAndSend((short) 0, (short) (SIGNED_PAYLOAD_LENGTH + signatureLength));
    }

    private void sendPublicKey(APDU apdu) {
        short length = ((ECPublicKey) signingKeyPair.getPublic()).getW(apdu.getBuffer(), (short) 0);
        if (length != EC_PUBLIC_KEY_LENGTH) {
            ISOException.throwIt(ISO7816.SW_DATA_INVALID);
        }
        apdu.setOutgoingAndSend((short) 0, length);
    }

    private short findEquipment(byte[] buffer, short offset) {
        for (byte i = 0; i < holdingCount; i++) {
            short current = (short) (i * EQUIPMENT_ID_LENGTH);
            if (Util.arrayCompare(holding, current, buffer, offset, EQUIPMENT_ID_LENGTH) == 0) {
                return current;
            }
        }
        return (short) -1;
    }

    private void sendHolding(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        buffer[0] = holdingCount;
        short length = (short) (1 + holdingCount * EQUIPMENT_ID_LENGTH);
        Util.arrayCopyNonAtomic(holding, (short) 0, buffer, (short) 1, (short) (length - 1));
        apdu.setOutgoingAndSend((short) 0, length);
    }

    private void sendStatus(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        buffer[0] = cardStatus;
        Util.setShort(buffer, (short) 1, transactionCounter);
        buffer[3] = mustChangePin ? (byte) 1 : (byte) 0;
        buffer[4] = pin.getTriesRemaining();
        apdu.setOutgoingAndSend((short) 0, (short) 5);
    }
}
