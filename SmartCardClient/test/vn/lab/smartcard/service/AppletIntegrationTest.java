package vn.lab.smartcard.service;

import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.HexFormat;

import static vn.lab.smartcard.service.TestSupport.check;
import static vn.lab.smartcard.service.TestSupport.expectError;

/**
 * Runs against a FRESH simulator (no applet instances) on SIMULATOR_PORT. Covers the phase-01
 * applet contract: personalisation, forced PIN change, PIN blocking, admin unblock, isolation
 * between two instances and the 16-byte signed payload.
 */
public final class AppletIntegrationTest {
    private static final byte[] KEY_A = HexFormat.of().parseHex("00112233445566778899AABBCCDDEEFF");
    private static final byte[] KEY_B = HexFormat.of().parseHex("FFEEDDCCBBAA99887766554433221100");

    public static void main(String[] args) throws Exception {
        int port = Integer.parseInt(System.getenv().getOrDefault("SIMULATOR_PORT", "9031"));
        SimulatorConnection connection = new SimulatorConnection("127.0.0.1", port,
                Path.of(System.getenv("LABCARD_CLIENT_PROPERTIES")));
        CardOperations cards = new CardOperations(connection);
        cards.ensurePackageLoaded(Path.of(System.getenv("LABCARD_CAP_PATH")));
        cards.ensurePackageLoaded(Path.of(System.getenv("LABCARD_CAP_PATH")));

        expectError("bad PIN format at install", "INVALID_INPUT", () -> cards.install("CT050123", "12a456", KEY_A));
        CardOperations.Installed a = cards.install("CT050123", "111111", KEY_A);
        CardOperations.Installed b = cards.install("AT050124", "222222", KEY_B);
        check("instance AID embeds student code", a.aid().endsWith(HexFormat.of().formatHex("CT050123".getBytes())));
        check("each card has its own key pair", !a.publicKey().equals(b.publicKey()));
        expectError("same student twice", "CARD_EXISTS", () -> cards.install("CT050123", "111111", KEY_A));

        CardOperations.Verified first = cards.verify("CT050123", "111111");
        check("new card must change PIN", first.mustChangePin());
        expectError("business blocked before PIN change", "PIN_CHANGE_REQUIRED",
                () -> cards.borrow("CT050123", "111111", "OSC1"));
        expectError("new PIN equal to old", "INVALID_PIN_FORMAT", () -> cards.changePin("CT050123", "111111", "111111"));
        cards.changePin("CT050123", "111111", "135790");
        check("flag cleared after change", !cards.verify("CT050123", "135790").mustChangePin());

        CardOperations.Signed borrow = cards.borrow("CT050123", "135790", "OSC1");
        check("payload is 16 bytes", borrow.payload().length == 16);
        check("payload starts with student code", new String(borrow.payload(), 0, 8).equals("CT050123"));
        check("payload counter is 1", borrow.counter() == 1);
        check("signature verifies with card key", verifies(a.publicKey(), borrow));
        expectError("borrow twice", "ALREADY_HOLDING", () -> cards.borrow("CT050123", "135790", "OSC1"));
        check("holding has OSC1", cards.verify("CT050123", "135790").holding().contains("OSC1"));

        cards.changePin("AT050124", "222222", "246802");
        check("cards are isolated", cards.verify("AT050124", "246802").holding().isEmpty());
        expectError("return not held", "NOT_HOLDING", () -> cards.returnItem("AT050124", "246802", "OSC1"));

        cards.updateProfile("CT050123", "135790", new CardOperations.Profile("Nguyen An", "01/02/2003", "Ha Noi", "BH123"));
        check("profile round-trips", cards.profile("CT050123", "135790").name().equals("Nguyen An"));

        expectError("wrong PIN 1", "PIN_INVALID", () -> cards.verify("AT050124", "000000"));
        expectError("wrong PIN 2", "PIN_INVALID", () -> cards.verify("AT050124", "000000"));
        expectError("wrong PIN 3 blocks", "PIN_BLOCKED", () -> cards.verify("AT050124", "000000"));
        expectError("right PIN after block", "PIN_BLOCKED", () -> cards.verify("AT050124", "246802"));
        expectError("unblock with other card's key", "ADMIN_KEY_REJECTED", () -> cards.unblock("AT050124", KEY_A, "333333"));
        check("cryptogram for another PIN is rejected", swappedPinRejected(connection));
        cards.unblock("AT050124", KEY_B, "333333");
        check("unblocked card must change PIN again", cards.verify("AT050124", "333333").mustChangePin());

        cards.returnItem("CT050123", "135790", "OSC1");
        cards.delete("CT050123");
        expectError("deleted card is gone", "CARD_NOT_FOUND", () -> cards.verify("CT050123", "135790"));
        check("other card survives delete", cards.verify("AT050124", "333333").mustChangePin());
        cards.delete("AT050124");

        // Memory headroom: ten cards on one simulator, each with its own EC key pair.
        for (int i = 0; i < 10; i++) {
            cards.install(String.format("DT%06d", i), "123456", KEY_A);
        }
        check("ten instances fit on one simulator", cards.verify("DT000009", "123456").mustChangePin());
        for (int i = 0; i < 10; i++) {
            cards.delete(String.format("DT%06d", i));
        }
        connection.close();
        TestSupport.finish();
    }

    /** A relay that keeps the cryptogram but swaps the new PIN must fail. */
    private static boolean swappedPinRejected(SimulatorConnection connection) {
        connection.transmit(new javax.smartcardio.CommandAPDU(0x00, 0xA4, 0x04, 0x00,
                HexFormat.of().parseHex(CardOperations.instanceAid("AT050124")), 256));
        byte[] challenge = connection.transmit(new javax.smartcardio.CommandAPDU(0x00, 0x50, 0x00, 0x00, 256)).getData();
        byte[] cryptogram = AdminKeys.cryptogram(KEY_B, challenge, "444444".getBytes());
        int sw = connection.transmit(new javax.smartcardio.CommandAPDU(0x00, 0x51, 0x00, 0x00,
                CardOperations.concat(cryptogram, "555555".getBytes()), 256)).getSW();
        return sw == 0x6300;
    }

    private static boolean verifies(String publicKeyHex, CardOperations.Signed signed) throws Exception {
        Signature verifier = Signature.getInstance("SHA256withECDSA");
        verifier.initVerify(KeyFactory.getInstance("EC").generatePublic(
                new X509EncodedKeySpec(CardOperations.toSpki(HexFormat.of().parseHex(publicKeyHex)))));
        verifier.update(signed.payload());
        return verifier.verify(signed.signature());
    }
}
