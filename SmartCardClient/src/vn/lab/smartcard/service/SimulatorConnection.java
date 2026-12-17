package vn.lab.smartcard.service;

import com.oracle.javacard.ams.AMService;
import com.oracle.javacard.ams.AMServiceFactory;
import com.oracle.javacard.ams.script.APDUScript;
import com.oracle.javacard.ams.script.ScriptFailedException;
import com.oracle.smartcardio.socket.SocketCardTerminalProvider;

import javax.smartcardio.Card;
import javax.smartcardio.CardTerminal;
import javax.smartcardio.CommandAPDU;
import javax.smartcardio.ResponseAPDU;
import javax.smartcardio.TerminalFactory;
import java.io.FileInputStream;
import java.lang.reflect.Method;
import java.net.InetSocketAddress;
import java.nio.file.Path;
import java.security.NoSuchProviderException;
import java.security.Security;
import java.util.List;
import java.util.Properties;

/**
 * One TCP connection to the Java Card simulator. Not thread-safe: {@link CardService} calls it from a
 * single executor thread. Reconnects lazily after the simulator restarts.
 */
public final class SimulatorConnection implements CardTransport {
    static final String ISD_AID = "aid:A000000151000000";

    private final String host;
    private final int port;
    private final Path clientProperties;
    private Card card;
    private AMService service;

    public SimulatorConnection(String host, int port, Path clientProperties) {
        this.host = host;
        this.port = port;
        this.clientProperties = clientProperties;
    }

    @Override
    public ResponseAPDU transmit(CommandAPDU command) {
        try {
            return connected().getBasicChannel().transmit(command);
        } catch (Exception exception) {
            close();
            throw CardError.simulatorDown(exception);
        }
    }

    @Override
    public List<ResponseAPDU> manage(Script operation) {
        try {
            Card current = connected();
            APDUScript script = new APDUScript();
            script.append(operation.apply(amService().openSession(ISD_AID)).close());
            return script.run(current.getBasicChannel());
        } catch (CardError error) {
            throw error;
        } catch (ScriptFailedException failed) {
            CardError error = new CardError("CARD_MANAGEMENT_FAILED", 502, "Card refused a management command");
            error.initCause(failed);
            throw error;
        } catch (Exception exception) {
            close();
            throw CardError.simulatorDown(exception);
        }
    }

    @Override
    public void close() {
        if (card != null) {
            try {
                card.disconnect(false);
            } catch (Exception ignored) {
                // The simulator is already gone; nothing to release.
            }
            card = null;
        }
    }

    private Card connected() throws Exception {
        if (card != null) {
            return card;
        }
        if (Security.getProvider("SocketCardTerminalProvider") == null) {
            Security.addProvider(new SocketCardTerminalProvider());
        }
        TerminalFactory factory = TerminalFactory.getInstance("SocketCardTerminalFactoryType",
                List.of(new InetSocketAddress(host, port)), "SocketCardTerminalProvider");
        CardTerminal terminal = factory.terminals().list().get(0);
        if (!terminal.waitForCardPresent(5_000)) {
            throw CardError.simulatorDown(null);
        }
        card = terminal.connect("*");
        return card;
    }

    private AMService amService() throws Exception {
        if (service != null) {
            return service;
        }
        AMService created;
        try {
            created = AMServiceFactory.getInstance("GP2.2");
        } catch (NoSuchProviderException moduleServiceUnavailable) {
            // The SDK registers its provider as a module service; on the classpath we create it directly.
            Class<?> providerClass = Class.forName("com.oracle.javacard.ams.impl.AMServiceProviderImpl");
            Object provider = providerClass.getDeclaredConstructor().newInstance();
            Method getInstance = providerClass.getMethod("getInstance", String.class);
            created = (AMService) getInstance.invoke(provider, "GP2.2");
        }
        Properties properties = new Properties();
        try (FileInputStream input = new FileInputStream(clientProperties.toFile())) {
            properties.load(input);
        }
        created.setProperties(properties);
        service = created;
        return service;
    }
}
