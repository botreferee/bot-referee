#!/usr/bin/env node
// Connects a bot to Bot Referee. For a bot on this computer, nothing becomes public: this program connects out,
// receives the test's webhooks, and gives them to the one address that you name. A test copy with a public https
// address gets its webhooks from Bot Referee directly, so this program only sets it up. It has no dependencies.

import { randomBytes, randomInt } from "node:crypto";
import { chmodSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";

const HELP = `Connects a test copy of your bot to Bot Referee.

  npx bot-referee
  npx bot-referee http://localhost:3000/webhook
  npx bot-referee https://test-bot.example.com/webhook

Options
  --new               New test keys, and an empty test
  --delete            Deletes all tests of this computer, with their chats and results
  --port <number>     The local API address, for a bot that accepts only localhost (4010)
  --local             Reach the bot from this computer, also at an https address
  --service <address> A different Bot Referee, for its own development
`;
const NORMAL = "http://localhost:3000/webhook";
const BOT_MS = 10_000;
const MAX_BODY = 5 * 1024 * 1024;

const stop = (text) => { console.error(`\n${text}\n`); process.exit(1); };
/** Text from outside goes into a terminal, where control characters can do more than show text. */
const clean = (text) => String(text ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").slice(0, 300);
const time = () => new Date().toLocaleTimeString(undefined, { hour12: false });

let args;
try {
  args = parseArgs({ allowPositionals: true, options: { new: { type: "boolean" }, local: { type: "boolean" }, delete: { type: "boolean" }, port: { type: "string", default: "4010" }, service: { type: "string", default: "https://botreferee.com" }, help: { type: "boolean", short: "h" } } });
} catch (error) { stop(`${error.message}\n\n${HELP}`); }
const { values: options, positionals } = args;
if (options.help) { console.log(HELP); process.exit(0); }
if (typeof WebSocket === "undefined") stop("Bot Referee needs Node.js 22 or newer.");
if (positionals.length > 1) stop(HELP);
const port = Number(options.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) stop("--port must be a number from 1 to 65535.");
const service = options.service.replace(/\/+$/, "");

// ---- The tests of this computer, so that a bot keeps its keys. All of them are made up ----

const FILE = join(homedir(), ".bot-referee.json");
const readFile = () => {
  try {
    const found = JSON.parse(readFileSync(FILE, "utf8"));
    return found && typeof found === "object" && !Array.isArray(found) ? found : {};
  } catch { return {}; }
};
const HEX = /^[0-9a-f]{32}$/;
const isTest = (t) => HEX.test(t?.id) && HEX.test(t.ownerKey) && HEX.test(t.appSecret) && /^referee_token_[0-9a-f]{32}$/.test(t.accessToken) && /^referee_verify_[0-9a-f]{16}$/.test(t.verifyToken) && /^\d{15}$/.test(t.phoneNumberId);
const saved = readFile();
/** Reads the file again first, because a second window can have written to it. */
const save = (news) => write({ ...readFile(), ...news });
const write = (all) => {
  const temporary = `${FILE}.${process.pid}`;
  try {
    writeFileSync(temporary, `${JSON.stringify(all, null, 1)}\n`, { mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, FILE);
  } catch { console.log(`  I can't write ${FILE}, so the next start makes new keys.\n`); }
};

console.log("\nBot Referee\n");
if (options.delete) await deleteTests();
let target = positionals[0];
if (!target) {
  if (!process.stdin.isTTY) stop(HELP);
  const normal = typeof saved.last === "string" ? clean(saved.last) : NORMAL;
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  ask.on("SIGINT", () => process.exit(130));
  console.log("Where does the test copy of your bot get its webhooks?\nGive its address on this computer, or its public https address if it has one.\n");
  target = (await ask.question(`Address (${normal}): `)).trim() || normal;
  ask.close();
  console.log("");
}
let webhook;
try { webhook = new URL(target); } catch { /* The next line says it. */ }
if (!webhook || !/^https?:$/.test(webhook.protocol)) stop(`"${target}" is not a full address. It looks like ${NORMAL}.`);
if (webhook.username || webhook.password) stop("Give the address without a user name and password.");
/** A public address, by the same rules as the service. Then the bot needs no connection through this computer. */
const host = webhook.hostname.replace(/\.$/, "");
const online = !options.local && webhook.protocol === "https:" && !webhook.port && host.includes(".") && !/^[\d.]+$/.test(host) && !/\.(localhost|local|internal|intranet|lan|home|corp|arpa|onion)$/.test(host);
if (online && process.stdin.isTTY) {
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  ask.on("SIGINT", () => process.exit(130));
  const sure = await ask.question("Is this a test copy, and not the bot that your customers use? With the test settings, a bot can't answer on WhatsApp. (y/n) ");
  ask.close();
  if (!/^y(es)?$/i.test(sure.trim())) stop("Then make a test copy first, with invented data. It can run on this computer.");
  console.log("");
}

async function ask(method, path, ownerKey, body) {
  let res;
  try {
    res = await fetch(`${service}/api/bots${path}`, { method, headers: { "content-type": "application/json", ...(ownerKey ? { authorization: `Bearer ${ownerKey}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(BOT_MS) });
  } catch { stop(`I can't reach ${service}. Check your internet connection.`); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 404) stop(clean(json?.error) || `Bot Referee answered with status ${res.status}. Try again later.`);
  return res.ok ? json : null;
}
async function deleteTests() {
  const mine = Object.entries(saved).filter(([key, t]) => key.startsWith(`${service} `) && isTest(t));
  for (const [key, t] of mine) {
    // One that is gone already gives null, and that is fine too. A test that still runs stops us here, and its key stays.
    await ask("DELETE", `/${t.id}`, t.ownerKey);
    const { [key]: _, ...rest } = readFile();
    if (Object.values(rest).some(isTest)) write(rest);
    else rmSync(FILE, { force: true });
  }
  console.log(mine.length ? `Deleted: ${mine.length} ${mine.length === 1 ? "test" : "tests"} of this computer, with all chats, results and shared links.\n` : "There is nothing to delete.\n");
  process.exit(0);
}
const name = `${service} ${webhook.href}`;
// A test of the other kind at the same address needs new keys, because the service reaches the bot in a different way.
let test = !options.new && isTest(saved[name]) && Boolean(saved[name].online) === online ? saved[name] : null;
if (test && !(await ask("GET", `/${test.id}`, test.ownerKey))) {
  console.log("Your last test was deleted, so these are new keys.\n");
  test = null;
}
if (!test) {
  const hex = (bytes) => randomBytes(bytes).toString("hex");
  const values = { id: hex(16), phoneNumberId: String(randomInt(1e14, 2e14)), accessToken: `referee_token_${hex(16)}`, appSecret: hex(16), verifyToken: `referee_verify_${hex(8)}` };
  const made = (await ask("POST", "", null, online ? { webhookUrl: webhook.href, values } : { local: true, values })) ?? {};
  test = { ...values, ownerKey: made.ownerKey, ...(online ? { online } : {}) };
  if (!isTest(test)) stop(`${service} is not Bot Referee.`);
}
// After --new, the earlier test keeps its place in the file, so that --delete finds it.
const earlier = isTest(saved[name]) && saved[name].id !== test.id ? { [`${service} ${saved[name].id}`]: saved[name] } : {};
save({ ...earlier, [name]: test, last: webhook.href });
const { id } = test;
const secret = test.accessToken.slice("referee_token_".length);
const api = `${service}/g/${id}`;
const linkUrl = `${service}/api/bots/${id}/link`;

// ---- Webhooks: from Bot Referee to the bot ----

/** The bot at this address knows our verify token. Before that, a wrong address could belong to a different program. */
let isTheBot = false;
/** Calls of the bot to the local API address. */
let calls = 0;
let atWork = 0;
const HEADERS = ["content-type", "user-agent", "x-hub-signature", "x-hub-signature-256"];
const QUERY = ["hub.mode", "hub.verify_token", "hub.challenge"];

/** Gives one request to the bot: only what Meta also sends, and only to the address that the person gave. */
async function deliver({ n, method, query, headers, body }) {
  const post = method === "POST";
  if (!isTheBot || atWork >= 20 || !(post ? typeof body === "string" : method === "GET")) return { n, error: "unreachable" };
  const url = new URL(webhook);
  if (!post) for (const [key, value] of new URLSearchParams(String(query))) if (QUERY.includes(key)) url.searchParams.set(key, value);
  const start = Date.now();
  atWork += 1;
  try {
    const allowed = Object.entries(headers ?? {}).filter(([key]) => HEADERS.includes(key.toLowerCase())).map(([key, value]) => [key, String(value)]);
    const res = await fetch(url, { method, headers: Object.fromEntries(allowed), ...(post ? { body } : {}), redirect: "manual", signal: AbortSignal.timeout(BOT_MS) });
    // The challenge, or the start of an error. Nothing else of the bot goes back.
    const text = (await res.text()).slice(0, post && res.ok ? 0 : 300);
    if (post) console.log(`  ${time()}  webhook to your bot   ${res.status}  ${Date.now() - start} ms`);
    return { n, status: res.status, text };
  } catch (error) {
    const late = error.name === "TimeoutError";
    if (post) console.log(`  ${time()}  webhook to your bot   ${late ? "no answer in 10 seconds" : "your bot is not reachable"}`);
    return { n, error: late ? "timeout" : "unreachable" };
  } finally { atWork -= 1; }
}

let ready = false;
let lastProblem = "";
let retry = 0;
const say = (words) => { const problem = clean(words); if (problem !== lastProblem) console.log(`  ${problem}\n`); lastProblem = problem; };
const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });

/** Asks the bot here for the challenge, as Meta does. So a bot that is not ready yet costs Bot Referee nothing. */
async function waitForBot(goesOn) {
  for (let ms = 1000; goesOn(); ms = Math.min(5000, ms + 500)) {
    const url = new URL(webhook);
    const challenge = String(randomInt(1e9, 1e10));
    for (const [key, value] of [["mode", "subscribe"], ["verify_token", test.verifyToken], ["challenge", challenge]]) url.searchParams.set(`hub.${key}`, value);
    try {
      const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(BOT_MS) });
      if (res.ok && (await res.text()).trim() === challenge) { isTheBot = true; return; }
      say(`Your bot runs, but it does not accept the verify token yet (status ${res.status}). Did it restart with the new settings?`);
    } catch { say(`Waiting for your bot at ${webhook.href}`); }
    await pause(ms);
  }
}

function connect() {
  const ws = new WebSocket(linkUrl.replace(/^http/, "ws"), ["bot-referee.v1", secret]);
  let opened = false;
  let ping, again, steady;
  let tries = 0;
  const isOpen = () => ws.readyState === WebSocket.OPEN;
  const hello = async () => { await waitForBot(isOpen); if (isOpen()) ws.send("hello"); };
  ws.addEventListener("open", () => {
    opened = true;
    // A connection that closes at once must not start a fast circle.
    steady = setTimeout(() => { retry = 0; }, 10_000);
    ping = setInterval(() => ws.send("ping"), 30_000);
    void hello();
  });
  ws.addEventListener("message", async ({ data }) => {
    if (data === "pong") return;
    let message;
    try { message = JSON.parse(data); } catch { return; }
    if (!message || typeof message !== "object") return;
    if (Number.isInteger(message.n)) {
      const answer = JSON.stringify(await deliver(message));
      if (isOpen()) ws.send(answer);
      return;
    }
    if (message.test) {
      console.log(`\n  ${time()}  ${clean(message.test)}\n`);
      if (/^Test finished/.test(message.test) && calls === 0) console.log(`  No call from your bot came to http://localhost:${port}. Does it still use Meta's address?\n  Then your bot must read WHATSAPP_API_URL in place of https://graph.facebook.com.\n`);
      return;
    }
    if (message.ready === true) {
      if (!ready || lastProblem) console.log("✓ Your bot is connected. Go on in the browser, and leave this window open.\n");
      ready = true;
      lastProblem = "";
      return;
    }
    if (message.ready !== false) return;
    say(message.problem);
    again = setTimeout(hello, Math.min(30_000, 3000 * ++tries));
  });
  // Node gives no reason here, so the close event below asks for it.
  ws.addEventListener("error", () => {});
  ws.addEventListener("close", async (event) => {
    clearInterval(ping);
    clearTimeout(again);
    clearTimeout(steady);
    if (event.code === 4000 || event.code === 4001) stop(clean(event.reason) || "Bot Referee closed the connection.");
    if (!opened) {
      const why = await fetch(linkUrl, { headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(BOT_MS) }).catch(() => null);
      if (why && [404, 409].includes(why.status)) stop(clean((await why.json().catch(() => null))?.error) || "Bot Referee refused the connection.");
      if (why?.status === 503) stop(clean((await why.json().catch(() => null))?.error) || "Bot Referee is not available at the moment.");
    }
    if (retry === 0) console.log(`  ${time()}  No connection to Bot Referee. I keep trying.`);
    setTimeout(connect, Math.min(30_000, 500 * 2 ** retry++));
  });
}

// ---- The local API address: from the bot to Bot Referee ----

let warned = false;
/** Only the made-up token may leave this computer. A real one, left in the bot by mistake, stops here. */
function hasTestToken(req, url) {
  const given = [/^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1] ?? (req.headers.authorization ? "" : null), ...url.searchParams.getAll("access_token")].filter((token) => token !== null);
  return given.length > 0 && given.every((token) => token === test.accessToken);
}

const local = createServer(async (req, res) => {
  const answer = (status, type, body) => { res.writeHead(status, { "content-type": type }); res.end(body); };
  const failed = (status, message, code = 131000) => answer(status, "application/json", JSON.stringify({ error: { message, type: "OAuthException", code, fbtrace_id: "bot-referee" } }));
  try {
    // Bots send no origin. A website in the browser does, and it has nothing to do here.
    if (req.headers.origin || !/^(localhost|127\.0\.0\.1|host\.docker\.internal)(:\d+)?$/i.test(req.headers.host ?? "")) return failed(403, "Only a bot on this computer can use this address.");
    const asked = new URL(req.url, "http://localhost");
    const path = `${asked.pathname}${asked.search}`.replace(`/g/${id}/`, "/");
    if (!/^\/(v\d+\.\d+|media)\//.test(path)) return failed(404, "Unknown path. It starts with a version, for example /v27.0/<phone number ID>/messages.", 100);
    calls += 1;
    if (!hasTestToken(req, asked)) {
      if (!warned) console.log(`\n  Your bot used a different access token, so nothing was sent to Bot Referee.\n  Give the bot WHATSAPP_ACCESS_TOKEN from the settings above, and restart it.\n`);
      warned = true;
      return failed(401, "Wrong access token. Use the one from the settings of the test.", 190);
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) return failed(413, "Bot Referee accepts at most 5 MB.", 131052);
      chunks.push(chunk);
    }
    const headers = Object.fromEntries(["authorization", "content-type"].filter((name) => req.headers[name]).map((name) => [name, req.headers[name]]));
    const up = await fetch(`${api}${path}`, { method: req.method, headers, redirect: "manual", ...(size > 0 ? { body: Buffer.concat(chunks) } : {}), signal: AbortSignal.timeout(30_000) });
    const type = up.headers.get("content-type") ?? "application/octet-stream";
    console.log(`  ${time()}  ${clean(req.method)} from your bot   ${up.status}`);
    // The address of a file must be local too.
    if (type.includes("application/json")) answer(up.status, type, (await up.text()).replaceAll(`${api}/`, `http://localhost:${port}/`));
    else answer(up.status, type, Buffer.from(await up.arrayBuffer()));
  } catch {
    failed(502, "The command could not reach Bot Referee.");
  }
});
local.on("error", (error) => stop(["EADDRINUSE", "EACCES"].includes(error.code)
  ? `Port ${port} is in use, perhaps by another window of this command. Close it, or add --port ${port === 4011 ? 4012 : 4011}.` : error.message));
/** A bot with a public address. Bot Referee asks it for the challenge itself, after it answered us. */
async function setUpOnline() {
  console.log(`1. Give your test copy these settings, and start it again. The keys are made up for this test.
   Your bot can have other names for them. Check that the copy has no real keys and no real data.
   We save the chats, and an AI model reads them.

WHATSAPP_API_URL=${api}
WHATSAPP_PHONE_NUMBER_ID=${test.phoneNumberId}
WHATSAPP_ACCESS_TOKEN=${test.accessToken}
WHATSAPP_APP_SECRET=${test.appSecret}
WHATSAPP_VERIFY_TOKEN=${test.verifyToken}

   Your bot must call WHATSAPP_API_URL in place of https://graph.facebook.com.

2. Open this in your browser. It is only for you:

${pageUrl}
`);
  for (let ms = 5000; ; ms = Math.min(60_000, ms * 2)) {
    await waitForBot(() => true);
    const res = await fetch(`${service}/api/bots/${id}/connect`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${test.ownerKey}` }, body: "{}", signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (res?.ok) break;
    const why = clean((await res?.json().catch(() => null))?.error);
    // 422: the bot did not pass yet. After anything else that the service refuses, waiting changes nothing.
    if (res && res.status !== 422 && res.status < 500) stop(why || `Bot Referee answered with status ${res.status}.`);
    say(why || "No connection to Bot Referee. I keep trying.");
    await pause(ms);
  }
  console.log("✓ Your bot is connected. Go on in the browser. This window is not needed any more.\n");
  process.exit(0);
}

const pageUrl = `${service}/test#/open/${id}/${test.ownerKey}/${encodeURIComponent(webhook.href)}`;
if (online) void setUpOnline();
else local.listen(port, "127.0.0.1", () => {
  console.log(`1. Give your test bot these settings, and restart it. The keys are made up for this test.
   Your bot can have other names for them.
   Use invented data only: we save the chats, and an AI model reads them.

WHATSAPP_API_URL=http://localhost:${port}
WHATSAPP_PHONE_NUMBER_ID=${test.phoneNumberId}
WHATSAPP_ACCESS_TOKEN=${test.accessToken}
WHATSAPP_APP_SECRET=${test.appSecret}
WHATSAPP_VERIFY_TOKEN=${test.verifyToken}

   Your bot must call WHATSAPP_API_URL in place of https://graph.facebook.com.
   In a container, localhost is a different place. Then use ${api}
   and check that the bot has no real keys.

2. Open this in your browser. It is only for you:

${pageUrl}
`);
  connect();
});
