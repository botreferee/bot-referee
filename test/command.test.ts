// What the command npx bot-referee lets through, with a harmful server on one side and a careless bot on the other.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { IncomingHttpHeaders, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { WebSocketServer } from "ws";

type Json = any;
const cleanup: (() => unknown)[] = [];
after(async () => { for (const stop of cleanup.reverse()) await stop(); });
const listen = async (server: Server, port = 0) => {
  await new Promise<void>((done) => { server.listen(port, "127.0.0.1", done); });
  cleanup.push(() => { server.closeAllConnections(); server.close(); });
  return (server.address() as AddressInfo).port;
};
const until = async <T>(what: () => T, name: string): Promise<NonNullable<T>> => {
  for (const end = Date.now() + 8000; Date.now() < end;) {
    const got = what();
    if (got) return got as NonNullable<T>;
    await new Promise((done) => { setTimeout(done, 20); });
  }
  throw new Error(`It did not happen: ${name}`);
};

/** A server that says whatever the test wants, a bot that keeps what it gets, and the command between them. */
async function start({ ownerKey = "a".repeat(32), file, knows = true }: { ownerKey?: string; file?: string; knows?: boolean } = {}) {
  const got: { method: string; url: string; headers: IncomingHttpHeaders; body: string }[] = [];
  const api: typeof got = [];
  let socket: Json;
  let verify = "";
  const read = async (req: AsyncIterable<Buffer>) => { let raw = ""; for await (const part of req) raw += part; return raw; };
  const bot = await listen(createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    if (req.method === "GET" && knows && url.searchParams.get("hub.verify_token") === verify) return void res.end(url.searchParams.get("hub.challenge"));
    got.push({ method: req.method!, url: req.url!, headers: req.headers, body: await read(req) });
    res.statusCode = req.method === "GET" ? 403 : 200;
    res.end("x".repeat(5000));
  }));
  const site = createServer(async (req, res) => {
    const body = await read(req);
    if (req.url!.startsWith("/g/")) api.push({ method: req.method!, url: req.url!, headers: req.headers, body });
    else if (req.method === "POST") verify = JSON.parse(body).values.verifyToken;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ownerKey }));
  });
  const sockets = new WebSocketServer({ server: site, handleProtocols: () => "bot-referee.v1" });
  const said: Json[] = [];
  sockets.on("connection", (ws: Json) => { socket = ws; ws.on("message", (m: Buffer) => { said.push(m.toString()); }); });
  const service = `http://127.0.0.1:${await listen(site)}`;
  const home = mkdtempSync(join(tmpdir(), "referee-"));
  cleanup.push(() => { rmSync(home, { recursive: true }); });
  const path = join(home, ".bot-referee.json");
  if (file !== undefined) { writeFileSync(path, file); chmodSync(path, 0o644); }
  const port = await new Promise<number>((done) => { const s = createServer().listen(0, () => { const p = (s.address() as AddressInfo).port; s.close(() => { done(p); }); }); });
  const child = spawn(process.execPath, ["bot-referee.js", `http://127.0.0.1:${bot}/webhook?mine=1`, "--service", service, "--port", `${port}`], { env: { ...process.env, HOME: home } });
  cleanup.push(() => { child.kill(); });
  let text = "";
  for (const out of [child.stdout, child.stderr]) out.on("data", (part) => { text += part; });
  const ended = new Promise((done) => { child.on("exit", done); });
  return {
    got, api, said, path, port, ended, text: () => text, running: () => child.exitCode === null,
    send: (message: unknown) => { socket.send(typeof message === "string" || message instanceof Buffer ? message : JSON.stringify(message)); },
    answer: (n: number) => until(() => said.map((s: string) => (s === "hello" ? {} : JSON.parse(s))).find((a: Json) => a.n === n), `answer ${n}`) as Promise<Json>,
    hello: () => until(() => said.includes("hello"), "hello"),
  };
}
/** One call of the bot to the local address. `fetch` can't set a host. */
const callApi = (port: number, headers: Record<string, string>, path = "/v27.0/1/messages") => new Promise<{ status: number; body: string }>((done, fail) => {
  const req = request({ host: "127.0.0.1", port, path, method: "POST", headers }, async (res) => { let body = ""; for await (const part of res) body += part; done({ status: res.statusCode!, body }); });
  req.on("error", fail).end('{"to":"15550100"}');
});

test("a real token that is still in the bot never leaves the computer", async () => {
  const c = await start();
  await c.hello();
  const token = /WHATSAPP_ACCESS_TOKEN=(\S+)/.exec(c.text())![1];
  for (const [headers, path] of [
    [{ authorization: "Bearer EAAREAL" }], [{}, "/v27.0/1/messages?access_token=EAAREAL"], [{ authorization: `Bearer ${token}` }, "/v27.0/1/messages?access_token=EAAREAL"],
    [{ authorization: "Basic EAAREAL" }, `/v27.0/1/messages?access_token=${token}`], [{}],
  ] as [Record<string, string>, string?][]) assert.equal((await callApi(c.port, headers, path)).status, 401);
  assert.equal(c.api.length, 0);
  assert.match(c.text(), /different access token, so nothing was sent/);
  assert.equal((await callApi(c.port, { authorization: `Bearer ${token}` })).status, 200);
  assert.equal((await callApi(c.port, {}, `/v27.0/1/messages?access_token=${token}`)).status, 200);
  assert.equal(c.api.length, 2);
});

test("a website in the browser, a foreign host name and other paths get nothing from the local address", async () => {
  const c = await start();
  await c.hello();
  const authorization = `Bearer ${/WHATSAPP_ACCESS_TOKEN=(\S+)/.exec(c.text())![1]}`;
  assert.equal((await callApi(c.port, { authorization, origin: "https://evil.example" })).status, 403);
  assert.equal((await callApi(c.port, { authorization, host: "evil.example" })).status, 403);
  for (const path of ["/../../api/bots", "/api/bots", "//evil.example/", "/v27.0/../../../api/bots"]) assert.equal((await callApi(c.port, { authorization }, path)).status, 404, path);
  assert.equal(c.api.length, 0);
});

test("a harmful server can only do what Meta does, and only after the bot accepted the verify token", async () => {
  const early = await start({ knows: false });
  await until(() => /does not accept the verify token/.test(early.text()), "the bot says no");
  early.send({ n: 1, method: "POST", query: "", headers: {}, body: "{}" });
  assert.equal((await early.answer(1)).error, "unreachable");
  assert.equal(early.got.filter((r) => r.method === "POST").length, 0);

  const c = await start();
  await c.hello();
  c.send({ n: 1, method: "DELETE", query: "", headers: {}, body: "{}" });
  c.send({ n: 2, method: "GET", query: "mine=2&other=1&hub.challenge=5", headers: { cookie: "a=b" } });
  c.send({ n: 3, method: "POST", query: "mine=2", headers: { Cookie: "a=b", authorization: "x", "X-HTTP-Method-Override": "DELETE", "X-Hub-Signature-256": "sha256=1", "content-type": "application/json" }, body: "{ñ}", url: "http://127.0.0.1:1/", path: "/admin" });
  assert.equal((await c.answer(1)).error, "unreachable");
  assert.equal((await c.answer(2)).text.length, 300);
  assert.deepEqual(await c.answer(3), { n: 3, status: 200, text: "" });
  assert.deepEqual(c.got.map((r) => [r.method, r.url]), [["GET", "/webhook?mine=1&hub.challenge=5"], ["POST", "/webhook?mine=1"]]);
  const { cookie, authorization, "x-http-method-override": override, "x-hub-signature-256": signature } = c.got[1].headers;
  assert.deepEqual([c.got[0].headers.cookie, cookie, authorization, override, signature, c.got[1].body], [undefined, undefined, undefined, undefined, "sha256=1", "{ñ}"]);
});

test("bad messages don't stop the command, and no control character reaches the terminal", async () => {
  const c = await start();
  await c.hello();
  for (const bad of ["no json", "null", "{}", "[]", Buffer.from([1, 2]), '{"n":1,"query":[1],"method":"GET","headers":{"content-type":{}}}', '{"n":2,"method":"POST","body":{}}', '{"n":3,"method":"POST","body":"{}","headers":"x"}']) c.send(bad);
  c.send({ test: "\u001b[2J\u001b]52;c;cm0=\u0007\u009bEvil\r\nline\u202e" });
  c.send({ ready: false, problem: `\u001b[31m${"x".repeat(100_000)}` });
  c.send({ ready: true });
  await until(() => /Your bot is connected/.test(c.text()), "connected");
  assert.ok(c.running());
  assert.doesNotMatch(c.text(), /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202e]/);
  assert.ok(c.text().length < 4000);
  assert.doesNotMatch(c.text(), /undefined/);
});

test("a server that gives a strange key is refused, and a broken key file is repaired", async () => {
  const strange = await start({ ownerKey: "\u001b[2J" });
  assert.equal(await strange.ended, 1);
  assert.match(strange.text(), /is not Bot Referee/);
  for (const file of ["null", "[]", "{broken", '{"last":7}']) {
    const c = await start({ file });
    await c.hello();
    assert.equal(statSync(c.path).mode & 0o777, 0o600);
    assert.equal(Object.keys(JSON.parse(readFileSync(c.path, "utf8"))).length, 2);
  }
});

test("a test copy with a public address is set up directly, and the command ends", async () => {
  const made: Json[] = [];
  let tries = 0;
  const site = await listen(createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    made.push({ method: req.method, url: req.url, key: req.headers.authorization, body: JSON.parse(body || "{}") });
    res.setHeader("content-type", "application/json");
    // The service can say no at first, for example while the new settings are on their way to all servers of the bot.
    if (req.url!.endsWith("/connect") && ++tries === 1) { res.statusCode = 422; return void res.end('{"error":"Not yet."}'); }
    res.end(JSON.stringify({ ownerKey: "a".repeat(32) }));
  }));
  const home = mkdtempSync(join(tmpdir(), "referee-"));
  cleanup.push(() => { rmSync(home, { recursive: true }); });
  // The bot at the public address: it answers a token that starts as ours do. Everything else goes to the network.
  writeFileSync(join(home, "net.mjs"), `const real = fetch; const wait = setTimeout; globalThis.setTimeout = (f, ms, ...a) => wait(f, Math.min(ms, 50), ...a);
    globalThis.fetch = async (url, init) => { const u = new URL(url); if (u.hostname !== "bot.example.com") return real(url, init); return new Response(u.searchParams.get("hub.verify_token").startsWith("referee_verify_") ? u.searchParams.get("hub.challenge") : "no"); };`);
  const run = async (...args: string[]) => {
    const child = spawn(process.execPath, ["--import", join(home, "net.mjs"), "bot-referee.js", "https://bot.example.com/webhook", "--service", `http://127.0.0.1:${site}`, ...args], { env: { ...process.env, HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
    cleanup.push(() => { child.kill(); });
    let text = "";
    for (const out of [child.stdout, child.stderr]) out.on("data", (part) => { text += part; });
    const ended = new Promise<number | null>((done) => { child.on("close", done); });
    return { child, ended, text: () => text };
  };
  const first = await run();
  assert.equal(await first.ended, 0, first.text());
  const { id } = made[0].body.values;
  assert.deepEqual([made[0].body.webhookUrl, made[0].body.local], ["https://bot.example.com/webhook", undefined]);
  assert.match(first.text(), new RegExp(`WHATSAPP_API_URL=http://127\\.0\\.0\\.1:${site}/g/${id}\n`));
  assert.match(first.text(), /Not yet\.[^]*connected/);
  assert.deepEqual(made.slice(1).map((m) => [m.method, m.url, m.key]), Array(2).fill(["POST", `/api/bots/${id}/connect`, `Bearer ${"a".repeat(32)}`]));
  // --local reaches the same address through this computer, with new keys.
  const local = await run("--local", "--port", "4987");
  await until(() => /WHATSAPP_API_URL=http:\/\/localhost/.test(local.text()) || local.child.exitCode !== null, "the local settings");
  assert.equal(made.findLast((m) => m.url === "/api/bots").body.local, true, local.text());
});

test("a bot that still calls Meta gets a hint after the test", async () => {
  const c = await start();
  await c.hello();
  c.send({ test: "Test finished: Red." });
  await until(() => /No call from your bot came to/.test(c.text()), "the hint");
});

test("--delete asks the service to delete only its own tests, and keeps those that it can't delete", async () => {
  const calls: string[] = [];
  const service = `http://127.0.0.1:${await listen(createServer((req, res) => {
    calls.push(`${req.method} ${req.url} ${req.headers.authorization}`);
    res.statusCode = req.url!.endsWith("c".repeat(32)) ? 409 : req.url!.endsWith("b".repeat(32)) ? 404 : 200;
    res.end(JSON.stringify(res.statusCode === 409 ? { error: "A run of this bot is still going." } : {}));
  }))}`;
  const home = mkdtempSync(join(tmpdir(), "referee-"));
  cleanup.push(() => { rmSync(home, { recursive: true }); });
  const path = join(home, ".bot-referee.json");
  const entry = (c: string) => ({ id: c.repeat(32), ownerKey: "f".repeat(32), appSecret: "e".repeat(32), accessToken: `referee_token_${"1".repeat(32)}`, verifyToken: `referee_verify_${"2".repeat(16)}`, phoneNumberId: "1".repeat(15) });
  const scrub = async (file: Json) => {
    writeFileSync(path, JSON.stringify(file));
    const child = spawn(process.execPath, ["bot-referee.js", "--delete", "--service", service], { env: { ...process.env, HOME: home } });
    let text = "";
    for (const out of [child.stdout, child.stderr]) out.on("data", (part) => { text += part; });
    return { code: await new Promise((done) => { child.on("close", done); }), text };
  };
  const other = { "https://other.example x": entry("d") };

  const busy = await scrub({ [`${service} a`]: entry("a"), [`${service} b`]: entry("b"), [`${service} c`]: entry("c"), ...other });
  assert.equal(busy.code, 1);
  assert.match(busy.text, /still going/);
  assert.deepEqual(calls, ["a", "b", "c"].map((c) => `DELETE /api/bots/${c.repeat(32)} Bearer ${"f".repeat(32)}`));
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(path, "utf8"))), [`${service} c`, "https://other.example x"]);

  const all = await scrub({ [`${service} a`]: entry("a"), last: "http://localhost:3000/webhook" });
  assert.equal(all.code, 0);
  assert.match(all.text, /Deleted: 1 test of/);
  assert.throws(() => statSync(path));
  assert.match((await scrub(other)).text, /nothing to delete/);
});
