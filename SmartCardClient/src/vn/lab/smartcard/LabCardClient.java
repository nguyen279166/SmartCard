package vn.lab.smartcard;

import com.oracle.javacard.ams.AMService;
import com.oracle.javacard.ams.AMServiceFactory;
import com.oracle.javacard.ams.AMSession;
import com.oracle.javacard.ams.config.AID;
import com.oracle.javacard.ams.config.CAPFile;
import com.oracle.javacard.ams.script.APDUScript;

import javax.smartcardio.Card;
import javax.smartcardio.CardTerminal;
import javax.smartcardio.CommandAPDU;
import javax.smartcardio.ResponseAPDU;
import javax.smartcardio.TerminalFactory;
import java.io.FileInputStream;
import java.lang.reflect.Method;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.NoSuchProviderException;
import java.security.Security;
import java.util.List;
import java.util.Properties;

import com.oracle.smartcardio.socket.SocketCardTerminalProvider;

/** Client dùng để deploy CAP và kiểm thử LabEquipmentApplet trên simulator. */
public final class LabCardClient {
    private static final String ISD_AID = "aid:A000000151000000";
    // CAP/Load File AID from SmartCardDemo.json (CAP_AID).
    // This is distinct from the Java Card package AID inside the CAP.
    private static final String LOAD_FILE_AID = "aid:010203040502";
    private static final String APPLET_AID = "aid:01020304050201";
    private static final Path CAP_PATH = configuredPath("LABCARD_CAP_PATH",
            workspaceRoot().resolve("SmartCardDemo/deliverables/SmartCardDemo/javacard/SmartCardDemo.cap"));
    private static final Path PROPERTIES_PATH = configuredPath("LABCARD_CLIENT_PROPERTIES",
            Path.of(envOrDefault("JC_HOME_SIMULATOR", "C:/JavaCard/simulator"), "samples", "client.config.properties"));

    private LabCardClient() { }

    private static String envOrDefault(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }

    private static Path configuredPath(String name, Path fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : Path.of(value);
    }

    /** Repo root: the compiled classes live in SmartCardClient/target/classes (or bin). */
    private static Path workspaceRoot() {
        try {
            Path classes = Path.of(LabCardClient.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            for (Path dir = classes; dir != null; dir = dir.getParent()) {
                if (dir.getFileName() != null && "SmartCardClient".equals(dir.getFileName().toString())) {
                    return dir.getParent();
                }
            }
        } catch (Exception ignored) {
            // Fall back to the working directory below.
        }
        return Path.of("").toAbsolutePath();
    }

    public static void main(String[] args) {
        try {
            if (args.length == 2 && "--install-if-missing".equals(args[0])) {
                installIfMissing(Integer.parseInt(args[1]));
                return;
            }
            if (args.length > 0 && "--backend".equals(args[0])) {
                runBackendCommand(args);
                return;
            }

            CAPFile cap = CAPFile.from(CAP_PATH.toString());
            Properties properties = new Properties();
            try (FileInputStream input = new FileInputStream(PROPERTIES_PATH.toFile())) {
                properties.load(input);
            }

            AMService service = createAMService();
            service.setProperties(properties);
            registerSocketCardProvider();

            TerminalFactory factory = TerminalFactory.getInstance(
                    "SocketCardTerminalFactoryType",
                    List.of(new InetSocketAddress("127.0.0.1", 9025)),
                    "SocketCardTerminalProvider");
            CardTerminal terminal = factory.terminals().list().get(0);
            if (!terminal.waitForCardPresent(10_000)) {
                throw new IllegalStateException("Không thấy simulator card trên cổng 9025");
            }

            Card cardConnection = terminal.connect("*");
            try {
            System.out.println("=== PHASE 1: CLEAN OLD DEPLOYMENT ===");
            List<ResponseAPDU> cleanupResponses = runScript(cardConnection,
                    service.openSession(ISD_AID).uninstall(APPLET_AID).close());
            printResponses("CLEANUP UNINSTALL", cleanupResponses);
            cleanupResponses = runScript(cardConnection,
                    service.openSession(ISD_AID).unload(LOAD_FILE_AID).close());
            printResponses("CLEANUP UNLOAD", cleanupResponses);

            System.out.println("=== PHASE 2: DEPLOY CAP ===");
            List<ResponseAPDU> loadResponses = runScript(cardConnection,
                    service.openSession(ISD_AID).load(LOAD_FILE_AID, cap.getBytes()).close());
            printResponses("LOAD CAP", loadResponses);
            requireSuccess("LOAD CAP", loadResponses);

            System.out.println("=== PHASE 3: INSTALL APPLET ===");
            List<ResponseAPDU> installResponses = runScript(cardConnection,
                    service.openSession(ISD_AID)
                            .install(LOAD_FILE_AID, APPLET_AID, APPLET_AID)
                            .close());
            printResponses("INSTALL APPLET", installResponses);
            requireSuccess("INSTALL APPLET", installResponses);

            System.out.println("=== PHASE 4: SELECT APPLET ===");
                ResponseAPDU selectResponse = cardConnection.getBasicChannel().transmit(selectApplet());
                printResponse("SELECT APPLET", selectResponse);
                requireSuccess("SELECT APPLET", selectResponse);

                System.out.println("=== PHASE 5: VERIFY PIN ===");
                ResponseAPDU pinResponse = cardConnection.getBasicChannel().transmit(
                        command(0x10, ascii("1234"), 256));
                printResponse("VERIFY PIN (INS 10, ASCII 1234)", pinResponse);
                requireSuccess("VERIFY PIN", pinResponse);

            System.out.println("=== PHASE 6: BUSINESS APDUs ===");
                List<NamedCommand> commands = List.of(
                         new NamedCommand("GET PROFILE (INS 20)", command(0x20, null, 256)),
                         new NamedCommand("GET ENCRYPTED PROFILE (INS 21)", command(0x21, null, 256)),
                        new NamedCommand("BORROW OSC1 (INS 30)", command(0x30, ascii("OSC1"), 256)),
                        new NamedCommand("GET HOLDING (INS 32)", command(0x32, null, 256)),
                        new NamedCommand("GET STATUS (INS 33)", command(0x33, null, 256)),
                        new NamedCommand("RETURN OSC1 (INS 31)", command(0x31, ascii("OSC1"), 256)),
                        new NamedCommand("GET HOLDING AFTER RETURN (INS 32)", command(0x32, null, 256)));
                for (NamedCommand named : commands) {
                    ResponseAPDU response = cardConnection.getBasicChannel().transmit(named.command());
                    printResponse(named.label(), response);
                if (response.getSW() != 0x9000) {
                        throw new IllegalStateException(named.label() + " thất bại, dừng tại SW=" +
                                String.format("%04X", response.getSW()));
                    }
                }
                System.out.println("Hoàn tất toàn bộ APDU.");
            } finally {
                cardConnection.disconnect(false);
            }
        } catch (Exception exception) {
            System.err.println("Client thất bại: " + exception.getMessage());
            if (args.length > 0 && ("--backend".equals(args[0]) || "--install-if-missing".equals(args[0]))) {
                System.err.println("BACKEND_CARD_ERROR: " + exception.getMessage());
                System.exit(1);
            } else {
                exception.printStackTrace();
            }
        }
    }

    /** Enroll another simulator without deleting the card or running demo transactions. */
    private static void installIfMissing(int port) throws Exception {
        Card card = connectSimulator(port);
        try {
            ResponseAPDU select = card.getBasicChannel().transmit(selectApplet());
            if (select.getSW() == 0x9000) {
                System.out.println("Applet đã có sẵn trên cổng " + port);
                return;
            }
            if (select.getSW() != 0x6A82) requireSuccess("SELECT APPLET", select);
            CAPFile cap = CAPFile.from(CAP_PATH.toString());
            Properties properties = new Properties();
            try (FileInputStream input = new FileInputStream(PROPERTIES_PATH.toFile())) {
                properties.load(input);
            }
            AMService service = createAMService();
            service.setProperties(properties);
            requireSuccess("LOAD CAP", runScript(card, service.openSession(ISD_AID).load(LOAD_FILE_AID, cap.getBytes()).close()));
            requireSuccess("INSTALL APPLET", runScript(card, service.openSession(ISD_AID)
                    .install(LOAD_FILE_AID, APPLET_AID, APPLET_AID).close()));
            requireSuccess("SELECT APPLET", card.getBasicChannel().transmit(selectApplet()));
            System.out.println("Đã cài applet trên cổng " + port);
        } finally {
            card.disconnect(false);
        }
    }

    private static Card connectSimulator(int port) throws Exception {
        if (port < 1 || port > 65535) throw new IllegalArgumentException("Cổng simulator không hợp lệ");
        registerSocketCardProvider();
        TerminalFactory factory = TerminalFactory.getInstance(
                "SocketCardTerminalFactoryType",
                List.of(new InetSocketAddress("127.0.0.1", port)),
                "SocketCardTerminalProvider");
        CardTerminal terminal = factory.terminals().list().get(0);
        if (!terminal.waitForCardPresent(10_000)) {
            throw new IllegalStateException("Không thấy simulator card trên cổng " + port);
        }
        return terminal.connect("*");
    }

    /**
     * Small stdout JSON bridge used by SmartCardBackend. Each invocation opens
     * one simulator connection, selects the applet, verifies the PIN and runs
     * exactly one operation. Deployment remains an explicit Eclipse operation
     * and is never performed implicitly by the HTTP API.
     */
    private static void runBackendCommand(String[] args) throws Exception {
        if (args.length < 3) {
            throw new IllegalArgumentException(
                    "Usage: --backend <verify-pin|profile|encrypted-profile|change-pin|update-profile|borrow|return> <pin> [value]");
        }

        String operation = args[1];
        String pin = args[2];
        if (pin.length() != 4) {
            throw new IllegalArgumentException("PIN phải có đúng 4 ký tự");
        }
        if (("borrow".equals(operation) || "return".equals(operation)
                || "change-pin".equals(operation) || "update-profile".equals(operation)) && args.length < 4) {
            throw new IllegalArgumentException("Thiếu equipmentId");
        }
        if ("change-pin".equals(operation) && args[3].length() != 4) {
            throw new IllegalArgumentException("PIN mới phải có đúng 4 ký tự");
        }
        if ("update-profile".equals(operation) && hexToBytes(args[3]).length != 160) {
            throw new IllegalArgumentException("Profile mã hóa đầu vào phải có đúng 160 byte");
        }

        String configuredPort = System.getenv("LABCARD_SIMULATOR_PORT");
        int port = configuredPort == null ? 9025 : Integer.parseInt(configuredPort);
        Card cardConnection = connectSimulator(port);
        try {
            ResponseAPDU select = cardConnection.getBasicChannel().transmit(selectApplet());
            requireSuccess("SELECT APPLET", select);

            ResponseAPDU verify = cardConnection.getBasicChannel().transmit(
                    command(0x10, ascii(pin), 256));
            requireSuccess("VERIFY PIN", verify);

            String expectedKey = System.getenv("LABCARD_EXPECTED_KEY");
            if (expectedKey != null && !expectedKey.isBlank()) {
                ResponseAPDU key = cardConnection.getBasicChannel().transmit(command(0x40, null, 256));
                requireSuccess("GET PUBLIC KEY", key);
                if (!expectedKey.trim().equalsIgnoreCase(hex(key.getData()).trim())) {
                    throw new IllegalStateException("LABCARD_KEY_MISMATCH");
                }
            }

            if ("change-pin".equals(operation)) {
                byte[] pinData = new byte[8];
                System.arraycopy(ascii(pin), 0, pinData, 0, 4);
                System.arraycopy(ascii(args[3]), 0, pinData, 4, 4);
                ResponseAPDU changed = cardConnection.getBasicChannel().transmit(command(0x11, pinData, 256));
                requireSuccess("CHANGE PIN", changed);
                System.out.println("{\"ok\":true,\"operation\":\"change-pin\"}");
                return;
            }

            if ("update-profile".equals(operation)) {
                ResponseAPDU updated = cardConnection.getBasicChannel().transmit(
                        command(0x22, hexToBytes(args[3]), 256));
                requireSuccess("UPDATE PROFILE", updated);
                System.out.println("{\"ok\":true,\"operation\":\"update-profile\"}");
                return;
            }

            if ("verify-pin".equals(operation)) {
                printBackendProfile("verify-pin", profileResponse(cardConnection), cardConnection);
                return;
            }

            if ("profile".equals(operation)) {
                printBackendProfile("profile", profileResponse(cardConnection), cardConnection);
                return;
            }

            if ("encrypted-profile".equals(operation)) {
                printBackendProfile("encrypted-profile", profileResponse(cardConnection), cardConnection);
                return;
            }

            String equipmentId = args[3];
            if (equipmentId.length() != 4) {
                throw new IllegalArgumentException("equipmentId trên thẻ phải có đúng 4 ký tự");
            }
            int instruction = "borrow".equals(operation) ? 0x30 : 0x31;
            ResponseAPDU transaction = cardConnection.getBasicChannel().transmit(
                    command(instruction, ascii(equipmentId), 256));
            requireSuccess(operation.toUpperCase(), transaction);
            ResponseAPDU publicKey = cardConnection.getBasicChannel().transmit(command(0x40, null, 256));
            requireSuccess("GET PUBLIC KEY", publicKey);
            ResponseAPDU holding = cardConnection.getBasicChannel().transmit(command(0x32, null, 256));
            requireSuccess("GET HOLDING", holding);
            ResponseAPDU status = cardConnection.getBasicChannel().transmit(command(0x33, null, 256));
            requireSuccess("GET STATUS", status);
            ResponseAPDU encryptedProfile = cardConnection.getBasicChannel().transmit(command(0x21, null, 256));
            requireSuccess("GET ENCRYPTED PROFILE", encryptedProfile);
            printBackendJson(operation, equipmentId,
                    transactionResult(operation, equipmentId, transaction, publicKey, holding, status, encryptedProfile));
        } finally {
            cardConnection.disconnect(false);
        }
    }

    private static ResponseAPDU profileResponse(Card card) throws Exception {
        ResponseAPDU response = card.getBasicChannel().transmit(command(0x20, null, 256));
        requireSuccess("GET PROFILE", response);
        return response;
    }

    private static void printBackendProfile(String operation, ResponseAPDU profile, Card card)
            throws Exception {
        ResponseAPDU publicKey = card.getBasicChannel().transmit(command(0x40, null, 256));
        requireSuccess("GET PUBLIC KEY", publicKey);
        ResponseAPDU holding = card.getBasicChannel().transmit(command(0x32, null, 256));
        requireSuccess("GET HOLDING", holding);
        ResponseAPDU status = card.getBasicChannel().transmit(command(0x33, null, 256));
        requireSuccess("GET STATUS", status);
        ResponseAPDU encryptedProfile = card.getBasicChannel().transmit(command(0x21, null, 256));
        requireSuccess("GET ENCRYPTED PROFILE", encryptedProfile);
        System.out.println("{\"ok\":true,\"operation\":\"" + json(operation)
                + "\",\"data\":\"" + json(hex(profile.getData()))
                + "\",\"publicKey\":\"" + json(hex(publicKey.getData()))
                + "\",\"holding\":\"" + json(hex(holding.getData()))
                + "\",\"status\":\"" + json(hex(status.getData()))
                + "\",\"encryptedProfile\":\"" + json(hex(encryptedProfile.getData())) + "\"}");
    }

    private static String transactionResult(String operation, String equipmentId,
            ResponseAPDU transaction, ResponseAPDU publicKey,
            ResponseAPDU holding, ResponseAPDU status, ResponseAPDU encryptedProfile) {
        String[] signedParts = hex(transaction.getData()).split(" ");
        StringBuilder payload = new StringBuilder();
        StringBuilder signature = new StringBuilder();
        for (int i = 0; i < signedParts.length; i++) {
            StringBuilder target = i < 12 ? payload : signature;
            if (target.length() > 0) target.append(' ');
            target.append(signedParts[i]);
        }
        return "{\"action\":\"" + json(operation.toUpperCase())
                + "\",\"deviceId\":\"" + json(equipmentId)
                + "\",\"payload\":\"" + json(payload.toString())
                + "\",\"signature\":\"" + json(signature.toString())
                + "\",\"publicKey\":\"" + json(hex(publicKey.getData()))
                + "\",\"holding\":\"" + json(hex(holding.getData()))
                + "\",\"status\":\"" + json(hex(status.getData()))
                + "\",\"encryptedProfile\":\"" + json(hex(encryptedProfile.getData())) + "\"}";
    }

    private static void printBackendJson(String operation, String equipmentId, ResponseAPDU response) {
        String data = response == null ? "" : hex(response.getData());
        System.out.println("{\"ok\":true,\"operation\":\"" + json(operation)
                + "\",\"equipmentId\":\"" + json(equipmentId == null ? "" : equipmentId)
                + "\",\"data\":\"" + json(data) + "\"}");
    }

    private static void printBackendJson(String operation, String equipmentId, String resultJson) {
        System.out.println("{\"ok\":true,\"operation\":\"" + json(operation)
                + "\",\"equipmentId\":\"" + json(equipmentId == null ? "" : equipmentId)
                + "\",\"result\":" + resultJson + "}");
    }

    private static String json(String value) {
        return value.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    private static List<ResponseAPDU> runScript(Card card, AMSession session) throws Exception {
        APDUScript script = new APDUScript();
        script.append(session);
        return script.run(card.getBasicChannel());
    }

    private static void requireSuccess(String phase, List<ResponseAPDU> responses) {
        for (int i = 0; i < responses.size(); i++) {
            if (responses.get(i).getSW() != 0x9000) {
                throw new IllegalStateException(phase + " response " + (i + 1) +
                        " thất bại, SW=" + String.format("%04X", responses.get(i).getSW()));
            }
        }
    }

    private static void requireSuccess(String phase, ResponseAPDU response) {
        if (response.getSW() != 0x9000) {
            String explanation = response.getSW() == 0x6982
                    ? " (PIN sai hoặc OwnerPIN đã bị khóa sau quá số lần thử)"
                    : "";
            throw new IllegalStateException(phase + " thất bại, SW="
                    + String.format("%04X", response.getSW()) + explanation);
        }
    }

    private static void printResponses(String phase, List<ResponseAPDU> responses) {
        for (int i = 0; i < responses.size(); i++) {
            printResponse(phase + " [" + String.format("%02d", i + 1) + "]", responses.get(i));
        }
    }

    private static void printResponse(String label, ResponseAPDU response) {
        System.out.printf("[%s] SW=%04X DATA=%s%n", label, response.getSW(), hex(response.getData()));
    }

    private record NamedCommand(String label, CommandAPDU command) { }

    /**
     * AMService uses a module service declaration. Eclipse/Maven may put the
     * SDK jars on the plain classpath, where that declaration is not visible.
     * Keep the normal module-path lookup and fall back to the SDK provider for
     * that classpath launch mode.
     */
    private static AMService createAMService() throws Exception {
        try {
            return AMServiceFactory.getInstance("GP2.2");
        } catch (NoSuchProviderException moduleServiceUnavailable) {
            Class<?> providerClass = Class.forName(
                    "com.oracle.javacard.ams.impl.AMServiceProviderImpl");
            Object provider = providerClass.getDeclaredConstructor().newInstance();
            Method getInstance = providerClass.getMethod("getInstance", String.class);
            return (AMService) getInstance.invoke(provider, "GP2.2");
        }
    }

    /** Register the socket Smart Card I/O provider for Eclipse classpath runs. */
    private static void registerSocketCardProvider() {
        if (Security.getProvider("SocketCardTerminalProvider") == null) {
            Security.addProvider(new SocketCardTerminalProvider());
        }
    }

    private static CommandAPDU selectApplet() {
        return new CommandAPDU(0x00, 0xA4, 0x04, 0x00, AID.from(APPLET_AID).toBytes(), 256);
    }

    private static CommandAPDU command(int instruction, byte[] data, int le) {
        return data == null
                ? new CommandAPDU(0x00, instruction, 0x00, 0x00, le)
                : new CommandAPDU(0x00, instruction, 0x00, 0x00, data, le);
    }

    private static byte[] ascii(String value) {
        return value.getBytes(StandardCharsets.US_ASCII);
    }

    private static byte[] hexToBytes(String value) {
        String compact = value.replace(" ", "");
        if ((compact.length() & 1) != 0) throw new IllegalArgumentException("Hex không hợp lệ");
        byte[] result = new byte[compact.length() / 2];
        for (int i = 0; i < result.length; i++) {
            int high = Character.digit(compact.charAt(i * 2), 16);
            int low = Character.digit(compact.charAt(i * 2 + 1), 16);
            if (high < 0 || low < 0) throw new IllegalArgumentException("Hex không hợp lệ");
            result[i] = (byte) ((high << 4) | low);
        }
        return result;
    }

    private static String hex(byte[] bytes) {
        StringBuilder result = new StringBuilder();
        for (byte value : bytes) result.append(String.format("%02X ", value));
        return result.toString().trim();
    }
}
