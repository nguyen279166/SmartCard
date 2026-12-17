package vn.lab.smartcard.service;

import com.oracle.javacard.ams.config.CAPFile;

import javax.smartcardio.CommandAPDU;
import javax.smartcardio.ResponseAPDU;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Card-level operations on LabEquipmentApplet instances, one instance per student.
 * Every call selects the student's instance first; PIN-protected calls verify the PIN in the same
 * card session, so no unlocked state survives between calls.
 */
public final class CardOperations {
    static final String LOAD_FILE_AID = "aid:010203040502";
    static final String MODULE_AID = "aid:01020304050201";
    private static final int GP_ALREADY_PRESENT = 0x6985;
    private static final byte[] SELECT_MARKER = {'L', 'C'};
    private static final String INSTANCE_PREFIX = "01020304050202";
    private static final Pattern STUDENT_CODE = Pattern.compile("^(CT|DT|AT)[0-9]{6}$");
    private static final Pattern PIN = Pattern.compile("^[0-9]{6}$");
    private static final Pattern EQUIPMENT = Pattern.compile("^[A-Z0-9]{4}$");
    private static final byte[] SPKI_P256_PREFIX = HexFormat.of().parseHex(
            "3059301306072A8648CE3D020106082A8648CE3D030107034200");

    public record Installed(String aid, String publicKey) { }
    public record Verified(boolean mustChangePin, int triesLeft, int counter, String publicKey, List<String> holding) { }
    public record Signed(byte[] payload, byte[] signature, int counter, List<String> holding) { }
    public record Profile(String name, String dateOfBirth, String address, String insuranceNumber) { }

    private final CardTransport transport;

    public CardOperations(CardTransport transport) {
        this.transport = transport;
    }

    /** Loads the CAP once; a second load of the same package is refused by the card and ignored. */
    public void ensurePackageLoaded(Path capFile) {
        byte[] loadFile;
        try {
            loadFile = CAPFile.from(capFile.toString()).getBytes();
        } catch (Exception exception) {
            throw new IllegalStateException("Cannot read CAP file " + capFile, exception);
        }
        for (ResponseAPDU response : transport.manage(session -> session.load(LOAD_FILE_AID, loadFile))) {
            // GlobalPlatform answers 6985 when this load file is already on the card.
            if (response.getSW() != 0x9000 && response.getSW() != GP_ALREADY_PRESENT) {
                throw managementFailed(response);
            }
        }
    }

    public Installed install(String studentId, String defaultPin, byte[] adminKey) {
        requireStudent(studentId);
        requirePin(defaultPin);
        if (adminKey == null || adminKey.length != 16) {
            throw CardError.invalid("Admin key must be 16 bytes");
        }
        String aid = instanceAid(studentId);
        if (isOurInstance(transport.transmit(select(aid)))) {
            throw new CardError("CARD_EXISTS", 409, "Student already has a card instance");
        }
        byte[] params = concat(ascii(studentId), ascii(defaultPin), adminKey);
        requireAll(transport.manage(session -> session.install(LOAD_FILE_AID, MODULE_AID, "aid:" + aid, params)));
        try {
            if (!isOurInstance(transport.transmit(select(aid)))) {
                throw new CardError("CARD_ERROR", 502, "Installed instance did not answer SELECT");
            }
            return new Installed(aid, HexFormat.of().formatHex(ok(command(0x40, null))));
        } catch (RuntimeException failure) {
            // Never leave a half-issued card behind: the caller saw an error, so the student has no card.
            try {
                transport.manage(session -> session.uninstall("aid:" + aid));
            } catch (RuntimeException ignored) {
                // Reported failure stands; a retry will report CARD_EXISTS if the rollback also failed.
            }
            throw failure;
        }
    }

    void closeTransport() {
        transport.close();
    }

    public void delete(String studentId) {
        requireStudent(studentId);
        selectInstance(studentId);
        requireAll(transport.manage(session -> session.uninstall("aid:" + instanceAid(studentId))));
    }

    public Verified verify(String studentId, String pin) {
        unlock(studentId, pin);
        byte[] status = ok(command(0x33, null));
        boolean mustChange = status[3] == 1;
        List<String> holding = mustChange ? List.of() : parseHolding(ok(command(0x32, null)), 0);
        return new Verified(mustChange, status[4], counter(status, 1),
                HexFormat.of().formatHex(ok(command(0x40, null))), holding);
    }

    public void changePin(String studentId, String pin, String newPin) {
        requirePin(newPin);
        selectInstance(studentId);
        requirePin(pin);
        ok(command(0x11, concat(ascii(pin), ascii(newPin))));
    }

    public void unblock(String studentId, byte[] adminKey, String newPin) {
        requirePin(newPin);
        selectInstance(studentId);
        byte[] challenge = ok(command(0x50, null));
        ok(command(0x51, concat(AdminKeys.cryptogram(adminKey, challenge, ascii(newPin)), ascii(newPin))));
    }

    public Signed borrow(String studentId, String pin, String equipment) {
        return holdingChange(0x30, studentId, pin, equipment);
    }

    public Signed returnItem(String studentId, String pin, String equipment) {
        return holdingChange(0x31, studentId, pin, equipment);
    }

    public Profile profile(String studentId, String pin) {
        unlock(studentId, pin);
        return ProfileCodec.decrypt(ok(command(0x21, null)), pin);
    }

    public void updateProfile(String studentId, String pin, Profile profile) {
        unlock(studentId, pin);
        ok(command(0x22, ProfileCodec.encode(studentId, profile)));
    }

    static byte[] toSpki(byte[] uncompressedPoint) {
        return concat(SPKI_P256_PREFIX, uncompressedPoint);
    }

    static String instanceAid(String studentId) {
        return INSTANCE_PREFIX + HexFormat.of().formatHex(ascii(studentId)).toUpperCase();
    }

    private Signed holdingChange(int ins, String studentId, String pin, String equipment) {
        if (equipment == null || !EQUIPMENT.matcher(equipment).matches()) {
            throw CardError.invalid("Equipment code must be 4 characters A-Z or 0-9");
        }
        unlock(studentId, pin);
        byte[] response = ok(command(ins, ascii(equipment)));
        byte[] payload = Arrays.copyOfRange(response, 0, 16);
        byte[] signature = Arrays.copyOfRange(response, 16, response.length);
        List<String> holding = parseHolding(ok(command(0x32, null)), 0);
        return new Signed(payload, signature, counter(payload, 14), holding);
    }

    private void unlock(String studentId, String pin) {
        selectInstance(studentId);
        requirePin(pin);
        ok(command(0x10, ascii(pin)));
    }

    private void selectInstance(String studentId) {
        requireStudent(studentId);
        if (!isOurInstance(transport.transmit(select(instanceAid(studentId))))) {
            throw CardError.fromStatusWord(0x6A82);
        }
    }

    /**
     * The simulator may answer 9000 to a SELECT of an unknown AID and leave the card manager
     * selected, so trust only the applet's own SELECT marker "LC".
     */
    private static boolean isOurInstance(ResponseAPDU selectResponse) {
        return selectResponse.getSW() == 0x9000 && Arrays.equals(selectResponse.getData(), SELECT_MARKER);
    }

    private byte[] ok(CommandAPDU command) {
        ResponseAPDU response = transport.transmit(command);
        requireOk(response);
        return response.getData();
    }

    private static void requireOk(ResponseAPDU response) {
        if (response.getSW() != 0x9000) {
            throw CardError.fromStatusWord(response.getSW());
        }
    }

    /** Card-management (GlobalPlatform) status words mean something else than applet ones. */
    private static void requireAll(List<ResponseAPDU> responses) {
        for (ResponseAPDU response : responses) {
            if (response.getSW() != 0x9000) {
                throw managementFailed(response);
            }
        }
    }

    private static CardError managementFailed(ResponseAPDU response) {
        return new CardError("CARD_MANAGEMENT_FAILED", 502,
                String.format("Card management command failed with SW %04X", response.getSW()));
    }

    private static CommandAPDU command(int ins, byte[] data) {
        return data == null ? new CommandAPDU(0x00, ins, 0x00, 0x00, 256)
                : new CommandAPDU(0x00, ins, 0x00, 0x00, data, 256);
    }

    private static CommandAPDU select(String aidHex) {
        return new CommandAPDU(0x00, 0xA4, 0x04, 0x00, HexFormat.of().parseHex(aidHex), 256);
    }

    private static List<String> parseHolding(byte[] data, int offset) {
        List<String> items = new ArrayList<>();
        for (int i = 0; i < data[offset]; i++) {
            items.add(new String(data, offset + 1 + i * 4, 4, StandardCharsets.US_ASCII));
        }
        return items;
    }

    private static int counter(byte[] data, int offset) {
        return ((data[offset] & 0xFF) << 8) | (data[offset + 1] & 0xFF);
    }

    private static void requireStudent(String studentId) {
        if (studentId == null || !STUDENT_CODE.matcher(studentId).matches()) {
            throw CardError.invalid("Student code must be CT, DT or AT followed by 6 digits");
        }
    }

    private static void requirePin(String pin) {
        if (pin == null || !PIN.matcher(pin).matches()) {
            throw CardError.invalid("PIN must be 6 digits");
        }
    }

    static byte[] ascii(String value) {
        return value.getBytes(StandardCharsets.US_ASCII);
    }

    static byte[] concat(byte[]... parts) {
        int length = 0;
        for (byte[] part : parts) {
            length += part.length;
        }
        byte[] result = new byte[length];
        int position = 0;
        for (byte[] part : parts) {
            System.arraycopy(part, 0, result, position, part.length);
            position += part.length;
        }
        return result;
    }
}
