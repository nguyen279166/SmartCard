package vn.lab.smartcard.service;

import com.oracle.javacard.ams.AMSession;

import javax.smartcardio.CommandAPDU;
import javax.smartcardio.ResponseAPDU;
import java.util.List;

/** The two ways the service talks to the card: plain APDUs and GlobalPlatform card management. */
public interface CardTransport {
    ResponseAPDU transmit(CommandAPDU command);

    /** Runs a card-management script (load, install, delete) inside an ISD session. */
    List<ResponseAPDU> manage(Script script);

    /** Builds the card-management commands on an open ISD session. */
    interface Script {
        AMSession apply(AMSession session) throws Exception;
    }

    void close();
}
