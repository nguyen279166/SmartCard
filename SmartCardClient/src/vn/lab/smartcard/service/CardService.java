package vn.lab.smartcard.service;

import java.nio.file.Path;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Runs every card operation on one thread: the simulator accepts a single connection and an APDU
 * sequence (select, verify, command) must never interleave with another request's.
 */
public final class CardService implements AutoCloseable {
    private final CardOperations operations;
    private final Path capFile;
    private final long timeoutMillis;
    private final ExecutorService executor = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "card-apdu");
        thread.setDaemon(true);
        return thread;
    });
    private boolean packageLoaded;

    public CardService(CardOperations operations, Path capFile, long timeoutMillis) {
        this.operations = operations;
        this.capFile = capFile;
        this.timeoutMillis = timeoutMillis;
    }

    public CardOperations.Installed install(String studentId, String defaultPin, byte[] adminKey) {
        return run(() -> {
            if (!packageLoaded) {
                operations.ensurePackageLoaded(capFile);
                packageLoaded = true;
            }
            return operations.install(studentId, defaultPin, adminKey);
        });
    }

    /** True when the simulator answers; also loads the package so the first install is fast. */
    public boolean healthy() {
        try {
            return run(() -> {
                if (!packageLoaded) {
                    operations.ensurePackageLoaded(capFile);
                    packageLoaded = true;
                }
                return true;
            });
        } catch (CardError error) {
            return false;
        }
    }

    public <T> T run(Callable<T> work) {
        Future<T> future = executor.submit(work);
        try {
            return future.get(timeoutMillis, TimeUnit.MILLISECONDS);
        } catch (TimeoutException timeout) {
            future.cancel(true);
            throw new CardError("BUSY", 503, "Card is busy, try again");
        } catch (ExecutionException failed) {
            if (failed.getCause() instanceof CardError error) {
                throw error;
            }
            throw new IllegalStateException("Card operation failed", failed.getCause());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new CardError("BUSY", 503, "Card request interrupted");
        }
    }

    public CardOperations operations() {
        return operations;
    }

    @Override
    public void close() {
        executor.shutdownNow();
    }
}
