package vn.lab.smartcard.service;

import javax.crypto.Cipher;
import javax.crypto.spec.SecretKeySpec;

/**
 * Admin unblock cryptogram: AES-128-ECB(cardAdminKey, challenge XOR (newPin || zeros)), matching the
 * applet's INS 51 check. Binding the new PIN stops a relay from swapping it.
 */
final class AdminKeys {
    private AdminKeys() { }

    static byte[] cryptogram(byte[] adminKey, byte[] challenge, byte[] newPin) {
        if (adminKey == null || adminKey.length != 16) {
            throw CardError.invalid("Admin key must be 16 bytes");
        }
        if (challenge.length != 16) {
            throw new CardError("CARD_ERROR", 502, "Card returned a malformed challenge");
        }
        byte[] block = challenge.clone();
        for (int i = 0; i < newPin.length; i++) {
            block[i] ^= newPin[i];
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/ECB/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(adminKey, "AES"));
            return cipher.doFinal(block);
        } catch (Exception exception) {
            throw new IllegalStateException("AES is unavailable", exception);
        }
    }
}
