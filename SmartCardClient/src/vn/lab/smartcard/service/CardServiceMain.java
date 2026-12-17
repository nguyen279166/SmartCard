package vn.lab.smartcard.service;

import java.nio.file.Files;
import java.nio.file.Path;

/**
 * Entry point. Configuration comes from the environment:
 * SIMULATOR_HOST (default host.docker.internal), SIMULATOR_PORT (9025), LABCARD_CAP_PATH,
 * LABCARD_CLIENT_PROPERTIES, CARD_SERVICE_TOKEN, CARD_SERVICE_PORT (8085), CARD_SERVICE_BIND (0.0.0.0).
 */
public final class CardServiceMain {
    private CardServiceMain() { }

    public static void main(String[] args) throws Exception {
        Path cap = Path.of(required("LABCARD_CAP_PATH"));
        Path properties = Path.of(required("LABCARD_CLIENT_PROPERTIES"));
        if (!Files.isReadable(cap) || !Files.isReadable(properties)) {
            throw new IllegalStateException("CAP file or client properties not readable");
        }
        SimulatorConnection connection = new SimulatorConnection(
                env("SIMULATOR_HOST", "host.docker.internal"), Integer.parseInt(env("SIMULATOR_PORT", "9025")), properties);
        CardService service = new CardService(new CardOperations(connection), cap, 10_000);
        CardHttpServer server = CardHttpServer.start(env("CARD_SERVICE_BIND", "0.0.0.0"),
                Integer.parseInt(env("CARD_SERVICE_PORT", "8085")), required("CARD_SERVICE_TOKEN"), service);
        System.out.println("Card service listening on port " + server.port()
                + ", simulator " + (service.healthy() ? "reachable" : "NOT reachable yet"));
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            server.stop();
            service.close();
            connection.close();
        }));
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }

    private static String required(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException(name + " is not set");
        }
        return value;
    }
}
