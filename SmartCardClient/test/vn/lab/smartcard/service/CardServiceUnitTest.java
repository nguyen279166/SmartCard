package vn.lab.smartcard.service;

import javax.smartcardio.CommandAPDU;
import javax.smartcardio.ResponseAPDU;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;

import static vn.lab.smartcard.service.TestSupport.check;
import static vn.lab.smartcard.service.TestSupport.expectError;

/** Timeout handling of CardService with a transport that hangs like a stalled simulator socket. */
public final class CardServiceUnitTest {
    public static void main(String[] args) throws Exception {
        HangingTransport transport = new HangingTransport();
        CardService service = new CardService(new CardOperations(transport), Path.of("unused.cap"), 300);

        transport.hang = new CountDownLatch(1);
        CompletableFuture<Void> queued = new CompletableFuture<>();
        Thread second = new Thread(() -> {
            try {
                Thread.sleep(50);
                expectError("request queued behind a stuck one is BUSY", "BUSY",
                        () -> service.run(() -> service.operations().verify("CT000001", "111111")));
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
            queued.complete(null);
        });
        second.start();
        expectError("stuck card call reports OUTCOME_UNKNOWN", "OUTCOME_UNKNOWN",
                () -> service.run(() -> service.operations().verify("CT000001", "111111")));
        check("connection is dropped so the socket read ends", transport.closed.get() == 1);
        queued.get();

        transport.hang.countDown();
        transport.hang = null;
        expectError("next call runs on a fresh thread and reaches the card", "CARD_NOT_FOUND",
                () -> service.run(() -> service.operations().verify("CT000001", "111111")));
        service.close();
        TestSupport.finish();
    }

    /** Hangs on transmit while `hang` is set; otherwise answers like a card without our applet. */
    private static final class HangingTransport implements CardTransport {
        volatile CountDownLatch hang;
        final AtomicInteger closed = new AtomicInteger();

        @Override
        public ResponseAPDU transmit(CommandAPDU command) {
            CountDownLatch latch = hang;
            if (latch != null) {
                try {
                    latch.await();
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
            }
            return new ResponseAPDU(new byte[] {0x6A, (byte) 0x82});
        }

        @Override
        public List<ResponseAPDU> manage(Script script) {
            return List.of();
        }

        @Override
        public void close() {
            closed.incrementAndGet();
        }
    }
}
