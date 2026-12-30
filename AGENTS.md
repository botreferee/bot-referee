# For coding agents

This repository is the command `npx bot-referee`. It connects a test copy of a WhatsApp bot to [botreferee.com](https://botreferee.com), which tests it with AI customers. The copy can run on someone's own computer, or have a public https address. The service itself is not in this repository.

## If you want to test a bot with it

You don't need to clone this repository. Next to the bot, run:

```sh
npx bot-referee http://localhost:3000/webhook
```

- Give the address where the bot gets its webhooks. Without it, the command asks a question, and outside an interactive terminal it stops.
- Start the command in the background and read its output. For a bot on this computer, it must run until the test ends. For a public https address, it sets up the bot and ends when the bot is connected.
- Never give it the address of the bot that real customers use. With the test settings, a bot can't answer on WhatsApp.
- It prints five settings. Put them in a test copy of the bot, under the names that the bot uses, and restart the bot. Don't change the settings of a bot that serves real customers.
- The bot must read its API address from `WHATSAPP_API_URL`. If `https://graph.facebook.com` is fixed in the code, use it only as the default.
- It prints a link. The person opens it in a browser, says what the bot does and starts the test. The link holds a private key: give it only to that person, and never commit or publish it.
- Use invented data only. The service saves the chats, and an AI model reads them.
- Don't run `--delete` unless the person asks. It deletes all tests of this computer.

## If you want to change this code

- `bot-referee.js` is the whole program. It has no build step and no dependencies when it runs. Keep it that way.
- `test/command.test.ts` starts the real command between a harmful server and a careless bot.

```sh
npm ci
npm test    # needs Node.js 22.18 or newer
```

These rules protect the person who runs the command. Don't weaken them:

- It sends requests only to the service and to the one bot address that the person gave. The bot gets webhooks only after it accepted the made-up verify token.
- It gives the bot's address to the service only if it is a public https address, and not with `--local`.
- It listens on `127.0.0.1` only.
- It stops a call that has an access token from outside the test, so a real token that is still in the bot doesn't leave the computer.
- It removes control characters from outside text before it prints it.
- The file with the keys, `~/.bot-referee.json`, is readable only by its owner.

If you change what leaves the computer, or an option, change `README.md` too. Use plain words. Don't publish to npm.
