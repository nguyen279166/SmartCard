package vn.lab.smartcard.service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;

import static vn.lab.smartcard.service.TestSupport.check;

/** HTTP contract of the card service against a fresh simulator on SIMULATOR_PORT. */
public final class CardServiceIntegrationTest {
    private static final String TOKEN = "test-token-0123456789abcdef";
    private static final String KEY = "00112233445566778899aabbccddeeff";
    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static String base;

    public static void main(String[] args) throws Exception {
        CardService service = new CardService(new CardOperations(new SimulatorConnection("127.0.0.1",
                Integer.parseInt(System.getenv().getOrDefault("SIMULATOR_PORT", "9031")),
                Path.of(System.getenv("LABCARD_CLIENT_PROPERTIES")))),
                Path.of(System.getenv("LABCARD_CAP_PATH")), 10_000);
        CardHttpServer server = CardHttpServer.start("127.0.0.1", 0, TOKEN, service);
        base = "http://127.0.0.1:" + server.port();
        try {
            check("health without token is allowed", call("GET", "/health", null, null).statusCode() == 200);
            check("missing token is rejected", call("POST", "/cards", "studentId=CT000001", null).statusCode() == 401);
            check("wrong token is rejected", call("POST", "/cards", "studentId=CT000001", "nope").statusCode() == 401);
            check("bad student code is 400", post("/cards", "studentId=XX000001&defaultPin=111111&adminKey=" + KEY).statusCode() == 400);

            HttpResponse<String> created = post("/cards", "studentId=CT000001&defaultPin=111111&adminKey=" + KEY);
            check("install returns 201 with public key", created.statusCode() == 201 && created.body().contains("\"publicKey\":\"04"));
            check("install twice is 409", post("/cards", "studentId=CT000001&defaultPin=111111&adminKey=" + KEY).statusCode() == 409);
            HttpResponse<String> unknown = post("/cards/CT999999/verify", "pin=111111");
            check("unknown card is 404 (got " + unknown.statusCode() + " " + unknown.body() + ")", unknown.statusCode() == 404);

            HttpResponse<String> verified = post("/cards/CT000001/verify", "pin=111111");
            check("verify reports forced change", verified.body().contains("\"mustChangePin\":true"));
            HttpResponse<String> blocked = post("/cards/CT000001/borrow", "pin=111111&equipment=OSC1");
            check("borrow before change is 403 PIN_CHANGE_REQUIRED",
                    blocked.statusCode() == 403 && blocked.body().contains("PIN_CHANGE_REQUIRED"));
            check("change PIN ok", post("/cards/CT000001/change-pin", "pin=111111&newPin=135790").statusCode() == 200);
            HttpResponse<String> wrong = post("/cards/CT000001/verify", "pin=000000");
            check("wrong PIN is 401 without echoing it", wrong.statusCode() == 401 && !wrong.body().contains("000000"));

            HttpResponse<String> borrowed = post("/cards/CT000001/borrow", "pin=135790&equipment=OSC1");
            check("borrow returns payload and signature", borrowed.statusCode() == 200
                    && borrowed.body().contains("\"payload\":\"4354303030303031") && borrowed.body().contains("\"signature\":\"30"));
            check("profile update ok", call("PUT", "/cards/CT000001/profile",
                    "pin=135790&name=Nguy%E1%BB%85n+An&dateOfBirth=01%2F02%2F2003&address=HN&insuranceNumber=BH1", TOKEN).statusCode() == 200);
            check("profile read keeps Vietnamese text", post("/cards/CT000001/profile", "pin=135790").body().contains("Nguyễn An"));

            List<CompletableFuture<HttpResponse<String>>> parallel = new ArrayList<>();
            for (int i = 0; i < 4; i++) {
                parallel.add(HTTP.sendAsync(request("POST", "/cards/CT000001/verify", "pin=135790", TOKEN),
                        HttpResponse.BodyHandlers.ofString()));
            }
            boolean allOk = true;
            for (CompletableFuture<HttpResponse<String>> future : parallel) {
                allOk &= future.get().statusCode() == 200;
            }
            check("parallel requests are serialised, all succeed", allOk);

            check("return ok", post("/cards/CT000001/return", "pin=135790&equipment=OSC1").statusCode() == 200);
            check("unblock with right key ok", post("/cards/CT000001/unblock", "adminKey=" + KEY + "&newPin=246802").statusCode() == 200);
            check("delete ok", call("DELETE", "/cards/CT000001", null, TOKEN).statusCode() == 200);
            check("unknown route is 404", post("/nope", "").statusCode() == 404);
            HttpResponse<String> malformed = post("/cards/CT000001/verify", "pin=%G1");
            check("malformed encoding is 400", malformed.statusCode() == 400 && !malformed.body().contains("G1"));
        } finally {
            server.stop();
            service.close();
        }
        TestSupport.finish();
    }

    private static HttpResponse<String> post(String path, String form) throws Exception {
        return call("POST", path, form, TOKEN);
    }

    private static HttpResponse<String> call(String method, String path, String form, String token) throws Exception {
        return HTTP.send(request(method, path, form, token), HttpResponse.BodyHandlers.ofString());
    }

    private static HttpRequest request(String method, String path, String form, String token) {
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(base + path))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .method(method, form == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(form));
        if (token != null) {
            builder.header("X-Service-Token", token);
        }
        return builder.build();
    }
}
