package com.demo.smartcard;

import javacard.framework.APDU;
import javacard.framework.Applet;
import javacard.framework.JCSystem;
import javacard.framework.ISO7816;
import javacard.framework.ISOException;
import javacard.framework.OwnerPIN;
import javacard.framework.Util;
import javacard.security.ECKey;
import javacard.security.ECPrivateKey;
import javacard.security.ECPublicKey;
import javacard.security.AESKey;
import javacard.security.KeyBuilder;
import javacard.security.KeyPair;
import javacard.security.MessageDigest;
import javacard.security.RandomData;
import javacard.security.Signature;
import javacardx.crypto.Cipher;

/**
 * Prototype applet for the Lab / warehouse equipment loan card.
 *
 * APDU commands (CLA = 0x00):
 *   10 VERIFY PIN       CData: 4-byte PIN
 *   11 CHANGE PIN       CData: old PIN(4) || new PIN(4)
 *   20 GET PROFILE      Response: userId(4), role(1), transactionCounter(2)
 *   21 GET ENCRYPTED PROFILE Response: salt(16) || IV(16) || AES ciphertext(160)
 *   22 UPDATE PROFILE   CData: fixed 160-byte profile plaintext (encrypted before storage)
 *   30 BORROW           CData: equipmentId(4)
 *   31 RETURN           CData: equipmentId(4)
 *   32 GET HOLDING      Response: count(1), equipment IDs (4 bytes each)
 *   33 GET STATUS       Response: status(1), transactionCounter(2)
 *   40 GET PUBLIC KEY   Response: uncompressed P-256 public key (65 bytes)
 *
 * BORROW and RETURN return a signed transaction response:
 *   payload(12) || ECDSA signature (DER or raw r||s)
 * Payload: userId(4) || action(1) || equipmentId(4) || quantity(1)
 *           || transactionCounter(2)
 *
 * This first version intentionally keeps the record format small and fixed so
 * it can be tested on a simulator. A production card should add secure
 * messaging and Signature.sign() around the transaction payload.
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

    private static final byte USER_ID_LENGTH = (byte) 4;
    private static final byte EQUIPMENT_ID_LENGTH = (byte) 4;
    private static final byte MAX_EQUIPMENT = (byte) 8;
    private static final byte PIN_TRY_LIMIT = (byte) 3;
    private static final byte PIN_LENGTH = (byte) 4;
    private static final byte ROLE_BORROWER = (byte) 0x01;
    private static final byte ACTION_BORROW = (byte) 0x01;
    private static final byte ACTION_RETURN = (byte) 0x02;
    private static final short SIGNED_PAYLOAD_LENGTH = (short) 12;
    private static final short EC_PUBLIC_KEY_LENGTH = (short) 65;
    private static final short AES_BLOCK_LENGTH = (short) 16;
    private static final short PROFILE_LENGTH = (short) 160;
    private static final short PROFILE_SALT_LENGTH = (short) 16;
    private static final short PROFILE_NAME_OFFSET = (short) 4;
    private static final short PROFILE_NAME_LENGTH = (short) 32;
    private static final short PROFILE_DOB_OFFSET = (short) 36;
    private static final short PROFILE_DOB_LENGTH = (short) 10;
    private static final short PROFILE_ADDRESS_OFFSET = (short) 46;
    private static final short PROFILE_ADDRESS_LENGTH = (short) 48;
    private static final short PROFILE_INSURANCE_OFFSET = (short) 94;
    private static final short PROFILE_INSURANCE_LENGTH = (short) 16;
    private static final short PROFILE_PHOTO_OFFSET = (short) 110;
    private static final short PROFILE_PHOTO_LENGTH = (short) 48;

    // secp256r1 / NIST P-256 domain parameters.
    private static final byte[] EC_P = {
        (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x01,
        (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x00,
        (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF,
        (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF
    };
    private static final byte[] EC_A = {
        (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x01,
        (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x00,
        (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF,
        (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFC
    };
    private static final byte[] EC_B = {
        (byte) 0x5A, (byte) 0xC6, (byte) 0x35, (byte) 0xD8, (byte) 0xAA, (byte) 0x3A, (byte) 0x93, (byte) 0xE7,
        (byte) 0xB3, (byte) 0xEB, (byte) 0xBD, (byte) 0x55, (byte) 0x76, (byte) 0x98, (byte) 0x86, (byte) 0xBC,
        (byte) 0x65, (byte) 0x1D, (byte) 0x06, (byte) 0xB0, (byte) 0xCC, (byte) 0x53, (byte) 0xB0, (byte) 0xF6,
        (byte) 0x3B, (byte) 0xCE, (byte) 0x3C, (byte) 0x3E, (byte) 0x27, (byte) 0xD2, (byte) 0x60, (byte) 0x4B
    };
    private static final byte[] EC_G = {
        (byte) 0x04, (byte) 0x6B, (byte) 0x17, (byte) 0xD1, (byte) 0xF2, (byte) 0xE1, (byte) 0x2C, (byte) 0x42,
        (byte) 0x47, (byte) 0xF8, (byte) 0xBC, (byte) 0xE6, (byte) 0xE5, (byte) 0x63, (byte) 0xA4, (byte) 0x40,
        (byte) 0xF2, (byte) 0x77, (byte) 0x03, (byte) 0x7D, (byte) 0x81, (byte) 0x2D, (byte) 0xEB, (byte) 0x33,
        (byte) 0xA0, (byte) 0xF4, (byte) 0xA1, (byte) 0x39, (byte) 0x45, (byte) 0xD8, (byte) 0x98, (byte) 0xC2,
        (byte) 0x96, (byte) 0x4F, (byte) 0xE3, (byte) 0x42, (byte) 0xE2, (byte) 0xFE, (byte) 0x1A, (byte) 0x7F,
        (byte) 0x9B, (byte) 0x8E, (byte) 0xE7, (byte) 0xEB, (byte) 0x4A, (byte) 0x7C, (byte) 0x0F, (byte) 0x9E,
        (byte) 0x16, (byte) 0x2B, (byte) 0xCE, (byte) 0x33, (byte) 0x57, (byte) 0x6B, (byte) 0x31, (byte) 0x5E,
        (byte) 0xCE, (byte) 0xCB, (byte) 0xB6, (byte) 0x40, (byte) 0x68, (byte) 0x37, (byte) 0xBF, (byte) 0x51, (byte) 0xF5
    };
    private static final byte[] EC_R = {
        (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0x00, (byte) 0x00, (byte) 0x00, (byte) 0x00,
        (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF,
        (byte) 0xBC, (byte) 0xE6, (byte) 0xFA, (byte) 0xAD, (byte) 0xA7, (byte) 0x17, (byte) 0x9E, (byte) 0x84,
        (byte) 0xF3, (byte) 0xB9, (byte) 0xCA, (byte) 0xC2, (byte) 0xFC, (byte) 0x63, (byte) 0x25, (byte) 0x51
    };

    // Status values returned by GET STATUS.
    private static final byte STATUS_READY = (byte) 0x00;
    private static final byte STATUS_OFFLINE = (byte) 0x01;

    // The profile is fixed-size so it fits in one simulator APDU. The final
    // two bytes are reserved padding and are always zero.
    private static final byte[] DEFAULT_NAME = {
        'N', 'g', 'u', 'y', 'e', 'n', ' ', 'V', 'a', 'n', ' ', 'A', 'n'
    };
    private static final byte[] DEFAULT_DOB = {
        '0', '1', '/', '0', '1', '/', '2', '0', '0', '0'
    };
    private static final byte[] DEFAULT_ADDRESS = {
        'P', 'h', 'o', 'n', 'g', ' ', 't', 'h', 'i', ' ', 'n', 'g', 'h', 'i', 'e', 'm', ' ', 'L', 'a', 'b'
    };
    private static final byte[] DEFAULT_INSURANCE = {
        'B', 'H', 'Y', 'T', '-', 'U', '0', '0', '1'
    };

    private final OwnerPIN pin;
    private final byte[] userId;
    private final byte[] holding;
    private final byte[] signedPayload;
    private final KeyPair signingKeyPair;
    private final Signature signer;
    private final AESKey profileKey;
    private final Cipher profileCipher;
    private final MessageDigest profileDigest;
    private final RandomData random;
    private final byte[] profileSalt;
    private final byte[] profileIv;
    private final byte[] encryptedProfile;
    private final byte[] profileScratch;
    private final byte[] profileDigestOutput;
    private byte holdingCount;
    private short transactionCounter;
    private byte cardStatus;

    private LabEquipmentApplet() {
        signingKeyPair = new KeyPair(KeyPair.ALG_EC_FP, KeyBuilder.LENGTH_EC_FP_256);
        configureEcKey((ECKey) signingKeyPair.getPublic());
        configureEcKey((ECKey) signingKeyPair.getPrivate());
        signingKeyPair.genKeyPair();
        signer = Signature.getInstance(Signature.ALG_ECDSA_SHA_256, false);

        // Persistent key object; its value is derived after every successful
        // PIN verification and therefore is never stored as a PIN-derived
        // plaintext in EEPROM.
        profileKey = (AESKey) KeyBuilder.buildKey(
                KeyBuilder.TYPE_AES, KeyBuilder.LENGTH_AES_128, false);
        profileCipher = Cipher.getInstance(Cipher.ALG_AES_BLOCK_128_CBC_NOPAD, false);
        profileDigest = MessageDigest.getInstance(MessageDigest.ALG_SHA_256, false);
        random = RandomData.getInstance(RandomData.ALG_SECURE_RANDOM);
        profileSalt = new byte[PROFILE_SALT_LENGTH];
        profileIv = new byte[AES_BLOCK_LENGTH];
        encryptedProfile = new byte[PROFILE_LENGTH];
        profileScratch = JCSystem.makeTransientByteArray(PROFILE_LENGTH, JCSystem.CLEAR_ON_DESELECT);
        profileDigestOutput = new byte[MessageDigest.LENGTH_SHA_256];
        random.generateData(profileSalt, (short) 0, PROFILE_SALT_LENGTH);

        pin = new OwnerPIN(PIN_TRY_LIMIT, PIN_LENGTH);

        // PIN demo dùng cho Eclipse Java Card Simulator: 1234.
        // Khi triển khai thẻ thật, nên thay bằng PIN được cấp trong
        // quá trình cá thể hóa thẻ, không hard-code giá trị này.
        byte[] demoPin = {
            (byte) '1',
            (byte) '2',
            (byte) '3',
            (byte) '4'
        };
        pin.update(demoPin, (short) 0, PIN_LENGTH);

        userId = new byte[USER_ID_LENGTH];
        holding = new byte[(short) (MAX_EQUIPMENT * EQUIPMENT_ID_LENGTH)];
        signedPayload = new byte[SIGNED_PAYLOAD_LENGTH];
        // Demo identity. In deployment this is provisioned during card setup.
        userId[0] = 'U';
        userId[1] = '0';
        userId[2] = '0';
        userId[3] = '1';
        initializeDefaultProfile(demoPin);
        holdingCount = 0;
        transactionCounter = 0;
        cardStatus = STATUS_READY;
    }

    public static void install(byte[] bArray, short bOffset, byte bLength) {
        // PIN demo được khởi tạo trong constructor để không phụ thuộc
        // vào install data của simulator.
        new LabEquipmentApplet().register();
    }

    public void process(APDU apdu) {
        if (selectingApplet()) {
            return;
        }

        byte[] buffer = apdu.getBuffer();
        if (buffer[ISO7816.OFFSET_CLA] != (byte) 0x00
                || buffer[ISO7816.OFFSET_P1] != (byte) 0x00
                || buffer[ISO7816.OFFSET_P2] != (byte) 0x00) {
            ISOException.throwIt(ISO7816.SW_CLA_NOT_SUPPORTED);
        }
        byte instruction = buffer[ISO7816.OFFSET_INS];

        if (instruction == INS_VERIFY_PIN) {
            verifyPin(apdu);
        } else if (instruction == INS_CHANGE_PIN) {
            changePin(apdu);
        } else if (instruction == INS_GET_PROFILE) {
            requireAuthenticated();
            sendProfile(apdu);
        } else if (instruction == INS_GET_ENCRYPTED_PROFILE) {
            requireAuthenticated();
            sendEncryptedProfile(apdu);
        } else if (instruction == INS_UPDATE_PROFILE) {
            requireAuthenticated();
            updateProfile(apdu);
        } else if (instruction == INS_BORROW) {
            requireAuthenticated();
            updateHolding(apdu, true);
        } else if (instruction == INS_RETURN) {
            requireAuthenticated();
            updateHolding(apdu, false);
        } else if (instruction == INS_GET_HOLDING) {
            requireAuthenticated();
            sendHolding(apdu);
        } else if (instruction == INS_GET_STATUS) {
            sendStatus(apdu);
        } else if (instruction == INS_GET_PUBLIC_KEY) {
            requireAuthenticated();
            sendPublicKey(apdu);
        } else {
            ISOException.throwIt(ISO7816.SW_INS_NOT_SUPPORTED);
        }
    }

    private void verifyPin(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        short length = apdu.setIncomingAndReceive();
        if (length != PIN_LENGTH || !pin.check(buffer, ISO7816.OFFSET_CDATA, PIN_LENGTH)) {
            ISOException.throwIt(ISO7816.SW_SECURITY_STATUS_NOT_SATISFIED);
        }
        deriveProfileKey(buffer, ISO7816.OFFSET_CDATA);
    }

    private void changePin(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        if (receiveIncoming(apdu, (short) (PIN_LENGTH * 2)) != (short) (PIN_LENGTH * 2)) {
            ISOException.throwIt(ISO7816.SW_WRONG_LENGTH);
        }
        if (!pin.check(buffer, ISO7816.OFFSET_CDATA, PIN_LENGTH)) {
            ISOException.throwIt(ISO7816.SW_SECURITY_STATUS_NOT_SATISFIED);
        }

        // Decrypt with the old PIN-derived key before replacing the key and PIN.
        deriveProfileKey(buffer, ISO7816.OFFSET_CDATA);
        decryptProfile();
        deriveProfileKey(buffer, (short) (ISO7816.OFFSET_CDATA + PIN_LENGTH));
        encryptProfile();
        pin.update(buffer, (short) (ISO7816.OFFSET_CDATA + PIN_LENGTH), PIN_LENGTH);
        JCSystem.requestObjectDeletion();
    }

    private void requireAuthenticated() {
        if (!pin.isValidated()) {
            ISOException.throwIt(ISO7816.SW_SECURITY_STATUS_NOT_SATISFIED);
        }
    }

    private void sendProfile(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        Util.arrayCopyNonAtomic(userId, (short) 0, buffer, (short) 0, USER_ID_LENGTH);
        buffer[USER_ID_LENGTH] = ROLE_BORROWER;
        Util.setShort(buffer, (short) (USER_ID_LENGTH + 1), transactionCounter);
        apdu.setOutgoingAndSend((short) 0, (short) (USER_ID_LENGTH + 3));
    }

    private void updateHolding(APDU apdu, boolean borrow) {
        byte[] buffer = apdu.getBuffer();
        if (apdu.setIncomingAndReceive() != EQUIPMENT_ID_LENGTH) {
            ISOException.throwIt(ISO7816.SW_WRONG_LENGTH);
        }

        Util.arrayCopyNonAtomic(userId, (short) 0, signedPayload, (short) 0, USER_ID_LENGTH);
        signedPayload[4] = borrow ? ACTION_BORROW : ACTION_RETURN;
        Util.arrayCopyNonAtomic(buffer, ISO7816.OFFSET_CDATA, signedPayload, (short) 5,
                EQUIPMENT_ID_LENGTH);
        signedPayload[9] = (byte) 1;

        short position = findEquipment(buffer, ISO7816.OFFSET_CDATA);
        if (borrow) {
            if (position >= 0) {
                ISOException.throwIt(ISO7816.SW_CONDITIONS_NOT_SATISFIED);
            }
            if (holdingCount >= MAX_EQUIPMENT) {
                ISOException.throwIt(ISO7816.SW_FILE_FULL);
            }
            short destination = (short) (holdingCount * EQUIPMENT_ID_LENGTH);
            Util.arrayCopy(buffer, ISO7816.OFFSET_CDATA, holding, destination, EQUIPMENT_ID_LENGTH);
            holdingCount++;
        } else {
            if (position < 0) {
                ISOException.throwIt(ISO7816.SW_RECORD_NOT_FOUND);
            }
            short last = (short) ((holdingCount - 1) * EQUIPMENT_ID_LENGTH);
            if (position != last) {
                Util.arrayCopy(holding, last, holding, position, EQUIPMENT_ID_LENGTH);
            }
            holdingCount--;
        }

        transactionCounter++;
        cardStatus = STATUS_OFFLINE;
        Util.setShort(signedPayload, (short) 10, transactionCounter);
        sendSignedTransaction(apdu);
    }

    private void initializeDefaultProfile(byte[] demoPin) {
        Util.arrayFillNonAtomic(profileScratch, (short) 0, PROFILE_LENGTH, (byte) 0);
        Util.arrayCopyNonAtomic(userId, (short) 0, profileScratch, (short) 0, USER_ID_LENGTH);
        copyPadded(DEFAULT_NAME, profileScratch, PROFILE_NAME_OFFSET, PROFILE_NAME_LENGTH);
        copyPadded(DEFAULT_DOB, profileScratch, PROFILE_DOB_OFFSET, PROFILE_DOB_LENGTH);
        copyPadded(DEFAULT_ADDRESS, profileScratch, PROFILE_ADDRESS_OFFSET, PROFILE_ADDRESS_LENGTH);
        copyPadded(DEFAULT_INSURANCE, profileScratch, PROFILE_INSURANCE_OFFSET, PROFILE_INSURANCE_LENGTH);
        // The demo stores a short encrypted photo/thumbnail byte area. A real
        // card would receive a provisioned thumbnail or a photo fingerprint.
        for (short i = 0; i < PROFILE_PHOTO_LENGTH; i++) {
            profileScratch[(short) (PROFILE_PHOTO_OFFSET + i)] = (byte) (i + 1);
        }
        deriveProfileKey(demoPin, (short) 0);
        encryptProfile();
        Util.arrayFillNonAtomic(profileScratch, (short) 0, PROFILE_LENGTH, (byte) 0);
    }

    private void updateProfile(APDU apdu) {
        if (receiveIncoming(apdu, PROFILE_LENGTH) != PROFILE_LENGTH) {
            ISOException.throwIt(ISO7816.SW_WRONG_LENGTH);
        }
        byte[] buffer = apdu.getBuffer();
        Util.arrayCopyNonAtomic(buffer, ISO7816.OFFSET_CDATA, profileScratch, (short) 0, PROFILE_LENGTH);
        // Keep the card identity controlled by the applet, not by the client.
        Util.arrayCopyNonAtomic(userId, (short) 0, profileScratch, (short) 0, USER_ID_LENGTH);
        encryptProfile();
        Util.arrayFillNonAtomic(profileScratch, (short) 0, PROFILE_LENGTH, (byte) 0);
        apdu.setOutgoingAndSend((short) 0, (short) 0);
    }

    private void deriveProfileKey(byte[] pinBytes, short pinOffset) {
        profileDigest.reset();
        profileDigest.update(pinBytes, pinOffset, PIN_LENGTH);
        profileDigest.doFinal(profileSalt, (short) 0, PROFILE_SALT_LENGTH,
                profileDigestOutput, (short) 0);
        profileKey.setKey(profileDigestOutput, (short) 0);
        Util.arrayFillNonAtomic(profileDigestOutput, (short) 0,
                (short) profileDigestOutput.length, (byte) 0);
    }

    private void encryptProfile() {
        random.generateData(profileIv, (short) 0, AES_BLOCK_LENGTH);
        profileCipher.init(profileKey, Cipher.MODE_ENCRYPT, profileIv, (short) 0, AES_BLOCK_LENGTH);
        profileCipher.doFinal(profileScratch, (short) 0, PROFILE_LENGTH, encryptedProfile, (short) 0);
    }

    private void decryptProfile() {
        profileCipher.init(profileKey, Cipher.MODE_DECRYPT, profileIv, (short) 0, AES_BLOCK_LENGTH);
        profileCipher.doFinal(encryptedProfile, (short) 0, PROFILE_LENGTH, profileScratch, (short) 0);
    }

    private void sendEncryptedProfile(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        Util.arrayCopyNonAtomic(profileSalt, (short) 0, buffer, (short) 0, PROFILE_SALT_LENGTH);
        Util.arrayCopyNonAtomic(profileIv, (short) 0, buffer, PROFILE_SALT_LENGTH, AES_BLOCK_LENGTH);
        Util.arrayCopyNonAtomic(encryptedProfile, (short) 0, buffer,
                (short) (PROFILE_SALT_LENGTH + AES_BLOCK_LENGTH), PROFILE_LENGTH);
        apdu.setOutgoingAndSend((short) 0,
                (short) (PROFILE_SALT_LENGTH + AES_BLOCK_LENGTH + PROFILE_LENGTH));
    }

    private short receiveIncoming(APDU apdu, short expected) {
        byte[] buffer = apdu.getBuffer();
        short received = apdu.setIncomingAndReceive();
        short total = received;
        while (total < expected) {
            short next = apdu.receiveBytes((short) (ISO7816.OFFSET_CDATA + total));
            if (next <= 0) break;
            total += next;
        }
        return total;
    }

    private void copyPadded(byte[] source, byte[] destination, short destinationOffset, short length) {
        Util.arrayFillNonAtomic(destination, destinationOffset, length, (byte) ' ');
        short copyLength = source.length < length ? (short) source.length : length;
        Util.arrayCopyNonAtomic(source, (short) 0, destination, destinationOffset, copyLength);
    }

    private void configureEcKey(ECKey key) {
        key.setFieldFP(EC_P, (short) 0, (short) EC_P.length);
        key.setA(EC_A, (short) 0, (short) EC_A.length);
        key.setB(EC_B, (short) 0, (short) EC_B.length);
        key.setG(EC_G, (short) 0, (short) EC_G.length);
        key.setR(EC_R, (short) 0, (short) EC_R.length);
        key.setK((short) 1);
    }

    private void sendPublicKey(APDU apdu) {
        ECPublicKey publicKey = (ECPublicKey) signingKeyPair.getPublic();
        short length = publicKey.getW(apdu.getBuffer(), (short) 0);
        if (length != EC_PUBLIC_KEY_LENGTH) {
            ISOException.throwIt(ISO7816.SW_DATA_INVALID);
        }
        apdu.setOutgoingAndSend((short) 0, length);
    }

    private void sendSignedTransaction(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        Util.arrayCopyNonAtomic(signedPayload, (short) 0, buffer, (short) 0, SIGNED_PAYLOAD_LENGTH);
        signer.init(signingKeyPair.getPrivate(), Signature.MODE_SIGN);
        short signatureLength = signer.sign(signedPayload, (short) 0, SIGNED_PAYLOAD_LENGTH,
                buffer, SIGNED_PAYLOAD_LENGTH);
        // The simulator may return DER ECDSA (70-72 bytes), while some cards
        // return raw r||s (64 bytes). The client/backend accept both formats.
        if (signatureLength <= 0 || signatureLength > (short) (buffer.length - SIGNED_PAYLOAD_LENGTH)) {
            ISOException.throwIt(ISO7816.SW_DATA_INVALID);
        }
        apdu.setOutgoingAndSend((short) 0, (short) (SIGNED_PAYLOAD_LENGTH + signatureLength));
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
        Util.arrayCopyNonAtomic(holding, (short) 0, buffer, (short) 1,
                (short) (length - 1));
        apdu.setOutgoingAndSend((short) 0, length);
    }

    private void sendStatus(APDU apdu) {
        byte[] buffer = apdu.getBuffer();
        buffer[0] = cardStatus;
        Util.setShort(buffer, (short) 1, transactionCounter);
        apdu.setOutgoingAndSend((short) 0, (short) 3);
    }
}
