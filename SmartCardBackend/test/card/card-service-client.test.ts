import assert from "node:assert/strict";
import { createServer, IncomingMessage, Server, ServerResponse } from "node:http";
import { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { CardServiceClient } from "../../src/card/card-service-client";

let server: Server;
let url = "";
let reply: (req: IncomingMessage, body: string, res: ServerResponse) => void;
const seen: { method?: string; path?: string; token?: string; body?: string } = {};

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      Object.assign(seen, { method: req.method, path: req.url, token: req.headers["x-service-token"], body });
      reply(req, body, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

const json = (status: number, body: unknown) => (_req: IncomingMessage, _body: string, res: ServerResponse) => {
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
};

test("sends the token and form-encoded fields to the card route", async () => {
  reply = json(200, { mustChangePin: false, triesLeft: 3, counter: 4, publicKey: "04ab", holding: ["OSC1"] });
  const status = await new CardServiceClient(url, "service-token-0123456789").verify("CT000001", "123456");
  assert.deepEqual(status.holding, ["OSC1"]);
  assert.deepEqual([seen.method, seen.path, seen.token, seen.body], ["POST", "/cards/CT000001/verify", "service-token-0123456789", "pin=123456"]);
});

test("maps card-service error codes to API errors and hides unknown ones", async () => {
  const client = new CardServiceClient(url, "t".repeat(24));
  for (const [code, status] of [["PIN_INVALID", 401], ["PIN_BLOCKED", 423], ["SIMULATOR_DOWN", 503], ["ALREADY_HOLDING", 409], ["OUTCOME_UNKNOWN", 504]] as const) {
    reply = json(500, { code, message: "raw message from the service" });
    await assert.rejects(client.verify("CT000001", "123456"), (error: any) => {
      assert.deepEqual([error.status, error.code], [status, code]);
      assert.ok(!error.message.includes("raw message"));
      return true;
    });
  }
  reply = json(500, { code: "SOMETHING_NEW", message: "stack trace" });
  await assert.rejects(client.verify("CT000001", "123456"), { status: 502, code: "SOMETHING_NEW" });
  reply = (_req, _body, res) => res.writeHead(502).end("not json");
  await assert.rejects(client.verify("CT000001", "123456"), { status: 502, code: "CARD_ERROR" });
});

test("an unreachable service and a hung call are told apart", async () => {
  await assert.rejects(new CardServiceClient("http://127.0.0.1:1", "t".repeat(24)).verify("CT000001", "123456"),
    { status: 503, code: "CARD_SERVICE_DOWN" });
  reply = () => undefined; // never answers
  await assert.rejects(new CardServiceClient(url, "t".repeat(24), 200).borrow("CT000001", "123456", "OSC1"),
    { status: 504, code: "OUTCOME_UNKNOWN" });
});

test("health is false when the simulator is down or the service is unreachable", async () => {
  reply = json(200, { simulator: "down" });
  assert.equal(await new CardServiceClient(url, "t".repeat(24)).healthy(), false);
  reply = json(200, { simulator: "up" });
  assert.equal(await new CardServiceClient(url, "t".repeat(24)).healthy(), true);
  assert.equal(await new CardServiceClient("http://127.0.0.1:1", "t".repeat(24)).healthy(), false);
});
