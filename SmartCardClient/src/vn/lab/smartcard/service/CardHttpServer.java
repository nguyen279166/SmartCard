package vn.lab.smartcard.service;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Internal HTTP API for the backend. Requests are form-encoded, responses JSON. Every route except
 * /health needs the shared X-Service-Token. Error bodies never repeat request values (PINs, keys).
 */
public final class CardHttpServer {
    private static final Pattern CARD_ROUTE = Pattern.compile("^/cards/([A-Z0-9]{1,16})(?:/([a-z-]+))?$");
    private static final int MAX_BODY = 4096;

    private final HttpServer server;
    private final byte[] token;
    private final CardService cards;

    private CardHttpServer(HttpServer server, String token, CardService cards) {
        this.server = server;
        this.token = token.getBytes(StandardCharsets.UTF_8);
        this.cards = cards;
    }

    public static CardHttpServer start(String host, int port, String token, CardService cards) throws IOException {
        if (token == null || token.length() < 24) {
            throw new IllegalArgumentException("CARD_SERVICE_TOKEN must be at least 24 characters");
        }
        // Drop clients that hold a request open: 8 slow bodies must not pin every worker thread.
        System.setProperty("sun.net.httpserver.maxReqTime", "15");
        System.setProperty("sun.net.httpserver.maxRspTime", "30");
        HttpServer http = HttpServer.create(new InetSocketAddress(host, port), 0);
        CardHttpServer server = new CardHttpServer(http, token, cards);
        http.createContext("/", server::handle);
        http.setExecutor(Executors.newFixedThreadPool(8, runnable -> {
            Thread thread = new Thread(runnable, "card-http");
            thread.setDaemon(true);
            return thread;
        }));
        http.start();
        return server;
    }

    public int port() {
        return server.getAddress().getPort();
    }

    public void stop() {
        server.stop(0);
    }

    private void handle(HttpExchange exchange) throws IOException {
        try {
            String method = exchange.getRequestMethod();
            String path = exchange.getRequestURI().getPath();
            if ("GET".equals(method) && "/health".equals(path)) {
                boolean up = cards.healthy();
                send(exchange, up ? 200 : 503, Map.of("simulator", up ? "up" : "down"));
                return;
            }
            if (!authorized(exchange)) {
                send(exchange, 401, error("UNAUTHORIZED", "Missing or wrong service token"));
                return;
            }
            Map<String, String> form = readForm(exchange);
            Object result = route(method, path, form);
            if (result == null) {
                send(exchange, 404, error("NOT_FOUND", "No such route"));
            } else {
                send(exchange, "POST".equals(method) && "/cards".equals(path) ? 201 : 200, result);
            }
        } catch (CardError failure) {
            send(exchange, failure.httpStatus(), error(failure.code(), failure.getMessage()));
        } catch (Exception unexpected) {
            System.err.println("Card service error: " + unexpected.getClass().getName());
            send(exchange, 500, error("INTERNAL", "Unexpected card service error"));
        } finally {
            exchange.close();
        }
    }

    private Object route(String method, String path, Map<String, String> form) {
        if ("/cards".equals(path)) {
            if (!"POST".equals(method)) {
                return null;
            }
            CardOperations.Installed installed = cards.install(form.get("studentId"), form.get("defaultPin"), hex(form.get("adminKey")));
            return Map.of("aid", installed.aid(), "publicKey", installed.publicKey());
        }
        Matcher match = CARD_ROUTE.matcher(path);
        if (!match.matches()) {
            return null;
        }
        String id = match.group(1);
        String action = match.group(2) == null ? "" : match.group(2);
        String pin = form.get("pin");
        CardOperations ops = cards.operations();
        switch (method + " " + action) {
            case "DELETE ": cards.run(() -> { ops.delete(id); return null; }); return ok();
            case "POST verify": return verified(cards.run(() -> ops.verify(id, pin)));
            case "POST change-pin": cards.run(() -> { ops.changePin(id, pin, form.get("newPin")); return null; }); return ok();
            case "POST unblock":
                cards.run(() -> { ops.unblock(id, hex(form.get("adminKey")), form.get("newPin")); return null; });
                return ok();
            case "POST profile": return profile(cards.run(() -> ops.profile(id, pin)));
            case "PUT profile":
                CardOperations.Profile update = new CardOperations.Profile(form.get("name"), form.get("dateOfBirth"),
                        form.get("address"), form.get("insuranceNumber"));
                cards.run(() -> { ops.updateProfile(id, pin, update); return null; });
                return ok();
            case "POST borrow": return signed(cards.run(() -> ops.borrow(id, pin, form.get("equipment"))));
            case "POST return": return signed(cards.run(() -> ops.returnItem(id, pin, form.get("equipment"))));
            default: return null;
        }
    }

    private static Map<String, Object> verified(CardOperations.Verified v) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("mustChangePin", v.mustChangePin());
        body.put("triesLeft", v.triesLeft());
        body.put("counter", v.counter());
        body.put("publicKey", v.publicKey());
        body.put("holding", v.holding());
        return body;
    }

    private static Map<String, Object> signed(CardOperations.Signed s) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("payload", HexFormat.of().formatHex(s.payload()));
        body.put("signature", HexFormat.of().formatHex(s.signature()));
        body.put("counter", s.counter());
        body.put("holding", s.holding());
        return body;
    }

    private static Map<String, Object> profile(CardOperations.Profile p) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("name", p.name());
        body.put("dateOfBirth", p.dateOfBirth());
        body.put("address", p.address());
        body.put("insuranceNumber", p.insuranceNumber());
        return body;
    }

    private static Map<String, Object> ok() {
        return Map.of("ok", true);
    }

    private static Map<String, Object> error(String code, String message) {
        return Map.of("code", code, "message", message);
    }

    private static byte[] hex(String value) {
        if (value == null || !value.matches("^[0-9a-fA-F]{32}$")) {
            throw CardError.invalid("Admin key must be 32 hex characters");
        }
        return HexFormat.of().parseHex(value);
    }

    private boolean authorized(HttpExchange exchange) {
        String given = exchange.getRequestHeaders().getFirst("X-Service-Token");
        return given != null && MessageDigest.isEqual(token, given.getBytes(StandardCharsets.UTF_8));
    }

    private static Map<String, String> readForm(HttpExchange exchange) throws IOException {
        try (InputStream input = exchange.getRequestBody()) {
            byte[] body = input.readNBytes(MAX_BODY + 1);
            if (body.length > MAX_BODY) {
                throw CardError.invalid("Request body too large");
            }
            Map<String, String> form = new HashMap<>();
            for (String pair : new String(body, StandardCharsets.UTF_8).split("&")) {
                if (pair.isEmpty()) {
                    continue;
                }
                int split = pair.indexOf('=');
                try {
                    String key = URLDecoder.decode(split < 0 ? pair : pair.substring(0, split), StandardCharsets.UTF_8);
                    String value = split < 0 ? "" : URLDecoder.decode(pair.substring(split + 1), StandardCharsets.UTF_8);
                    form.put(key, value);
                } catch (IllegalArgumentException malformed) {
                    // The decoder's message quotes part of the input (maybe a PIN), so it is not passed on.
                    throw CardError.invalid("Malformed form encoding");
                }
            }
            return form;
        }
    }

    private static void send(HttpExchange exchange, int status, Object body) throws IOException {
        byte[] bytes = Json.write(body).getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream output = exchange.getResponseBody()) {
            output.write(bytes);
        }
    }
}
