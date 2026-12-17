package vn.lab.smartcard.service;

import javax.crypto.Cipher;
import javax.crypto.spec.SecretKeySpec;

/** Admin unblock cryptogram: AES-128-ECB(cardAdminKey, challenge), matching the applet's INS 51 check. */
final class AdminKeys {
    private AdminKeys() { }

    static byte[] cryptogram(byte[] adminKey, byte[] challenge) {
        if (adminKey == null || adminKey.length != 16) {
            throw CardError.invalid("Admin key must be 16 bytes");
        }
        if (challenge.length != 16) {
            throw new CardError("CARD_ERROR", 502, "Card returned a malformed challenge");
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/ECB/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(adminKey, "AES"));
            return cipher.doFinal(challenge);
        } catch (Exception exception) {
            throw new IllegalStateException("AES is unavailable", exception);
        }
    }
}
