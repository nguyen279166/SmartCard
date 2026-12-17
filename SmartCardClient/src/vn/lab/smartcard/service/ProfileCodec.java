package vn.lab.smartcard.service;

import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;

/**
 * Off-card side of the applet's profile format (see ProfileStore.java):
 * plaintext = studentId(8) name(32) dateOfBirth(10) address(48) insuranceNumber(16) photo(44) reserved(2);
 * card returns salt(16) IV(16) AES-128-CBC ciphertext(160), key = SHA-256(PIN || salt)[0..15].
 */
final class ProfileCodec {
    static final int LENGTH = 160;
    private static final int[][] FIELDS = {{8, 32}, {40, 10}, {50, 48}, {98, 16}};

    private ProfileCodec() { }

    static CardOperations.Profile decrypt(byte[] response, String pin) {
        if (response.length != 32 + LENGTH) {
            throw new CardError("CARD_ERROR", 502, "Card returned a malformed profile");
        }
        try {
            byte[] salt = Arrays.copyOfRange(response, 0, 16);
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            digest.update(pin.getBytes(StandardCharsets.US_ASCII));
            byte[] key = Arrays.copyOf(digest.digest(salt), 16);
            Cipher cipher = Cipher.getInstance("AES/CBC/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"),
                    new IvParameterSpec(response, 16, 16));
            byte[] plain = cipher.doFinal(response, 32, LENGTH);
            return new CardOperations.Profile(text(plain, 0), text(plain, 1), text(plain, 2), text(plain, 3));
        } catch (CardError error) {
            throw error;
        } catch (Exception exception) {
            throw new CardError("CARD_ERROR", 502, "Could not decrypt the card profile");
        }
    }

    static byte[] encode(String studentId, CardOperations.Profile profile) {
        byte[] plain = new byte[LENGTH];
        Arrays.fill(plain, 8, 114, (byte) ' ');
        System.arraycopy(CardOperations.ascii(studentId), 0, plain, 0, 8);
        String[] values = {profile.name(), profile.dateOfBirth(), profile.address(), profile.insuranceNumber()};
        for (int i = 0; i < FIELDS.length; i++) {
            byte[] value = values[i] == null ? new byte[0] : values[i].getBytes(StandardCharsets.UTF_8);
            if (value.length > FIELDS[i][1]) {
                throw CardError.invalid("Profile field " + (i + 1) + " is longer than " + FIELDS[i][1] + " bytes");
            }
            System.arraycopy(value, 0, plain, FIELDS[i][0], value.length);
        }
        return plain;
    }

    private static String text(byte[] plain, int field) {
        int start = FIELDS[field][0];
        int end = start + FIELDS[field][1];
        while (end > start && (plain[end - 1] == ' ' || plain[end - 1] == 0)) {
            end--;
        }
        return new String(plain, start, end - start, StandardCharsets.UTF_8);
    }
}
