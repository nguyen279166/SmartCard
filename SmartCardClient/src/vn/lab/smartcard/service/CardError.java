package vn.lab.smartcard.service;

/** A failure with a stable code the backend maps to a user-facing message. Never carries a PIN or key. */
public final class CardError extends RuntimeException {
    private final String code;
    private final int httpStatus;

    public CardError(String code, int httpStatus, String message) {
        super(message);
        this.code = code;
        this.httpStatus = httpStatus;
    }

    public String code() {
        return code;
    }

    public int httpStatus() {
        return httpStatus;
    }

    static CardError simulatorDown(Exception cause) {
        CardError error = new CardError("SIMULATOR_DOWN", 503, "Java Card simulator is not reachable");
        if (cause != null) {
            error.initCause(cause);
        }
        return error;
    }

    static CardError invalid(String message) {
        return new CardError("INVALID_INPUT", 400, message);
    }

    /** Maps an applet status word to an error; 0x9000 never reaches here. */
    static CardError fromStatusWord(int sw) {
        if ((sw & 0xFFF0) == 0x63C0) {
            return new CardError("PIN_INVALID", 401, "Wrong PIN, " + (sw & 0x0F) + " tries left");
        }
        switch (sw) {
            case 0x6983: return new CardError("PIN_BLOCKED", 423, "Card is blocked");
            case 0x6985: return new CardError("PIN_CHANGE_REQUIRED", 403, "PIN must be changed first");
            case 0x6982: return new CardError("NOT_AUTHORIZED", 401, "Card refused the credentials");
            case 0x6300: return new CardError("ADMIN_KEY_REJECTED", 403, "Card rejected the admin unblock cryptogram");
            case 0x6A8A: return new CardError("COUNTER_EXHAUSTED", 409, "Card transaction counter is exhausted");
            case 0x6A80: return new CardError("INVALID_PIN_FORMAT", 400, "PIN must be 6 digits and differ from the current one");
            case 0x6A82: return new CardError("CARD_NOT_FOUND", 404, "Card instance is not installed");
            case 0x6A83: return new CardError("NOT_HOLDING", 409, "Card does not hold this equipment");
            case 0x6A89: return new CardError("ALREADY_HOLDING", 409, "Card already holds this equipment");
            case 0x6A84: return new CardError("HOLDING_FULL", 409, "Card already holds the maximum number of items");
            case 0x6700: return new CardError("INVALID_INPUT", 400, "Wrong data length");
            default: return new CardError("CARD_ERROR", 502, String.format("Card returned SW %04X", sw));
        }
    }
}
