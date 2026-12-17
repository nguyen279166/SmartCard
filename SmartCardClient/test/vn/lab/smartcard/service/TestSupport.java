package vn.lab.smartcard.service;

/** Minimal assertion helpers so the tests run with plain javac/java (no JUnit download). */
final class TestSupport {
    private static int passed;
    private static int failed;

    private TestSupport() { }

    interface Action {
        void run() throws Exception;
    }

    static void check(String name, boolean condition) {
        if (condition) {
            passed++;
            System.out.println("PASS " + name);
        } else {
            failed++;
            System.out.println("FAIL " + name);
        }
    }

    static void expectError(String name, String code, Action action) {
        try {
            action.run();
            check(name + " (expected " + code + ", got success)", false);
        } catch (CardError error) {
            check(name + (error.code().equals(code) ? "" : " (expected " + code + ", got " + error.code() + ")"),
                    error.code().equals(code));
        } catch (Exception other) {
            check(name + " (expected " + code + ", got " + other + ")", false);
        }
    }

    static void finish() {
        System.out.println(passed + " passed, " + failed + " failed");
        System.exit(failed == 0 ? 0 : 1);
    }
}
