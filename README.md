# bot-referee

Connects a test copy of your WhatsApp bot to [Bot Referee](https://botreferee.com), which tests it with AI customers.

```sh
npx bot-referee
```

It asks where the test copy of your bot gets its webhooks, gives you made-up keys for the test, and a link to go on in the browser.

- **A bot on your computer:** give its local address, such as `http://localhost:3000/webhook`. You need no tunnel.
- **A test copy that is already online:** give its public `https://` address. The command sets it up and ends, and Bot Referee then talks to it directly. Never use the bot that your customers use: with the test settings, it can't answer on WhatsApp.

## A bot on your computer

Leave the window open during the test. Use a copy of your bot, with invented data only: we save the chats, and an AI model reads them.

Your bot must call `http://localhost:4010` in place of `https://graph.facebook.com`. `--port` changes the number.

## What leaves your computer

- The messages that your bot sends in the test, and the files that it uploads, go to botreferee.com. An AI model on Cloudflare reads the chats. They are deleted 30 days after your last test, or at once when you delete them on the page or with `npx bot-referee --delete`. More: https://botreferee.com/privacy
- From the answers to webhooks, only the status goes back, and the start of the text if it is an error.
- A call with an access token that is not from the test is stopped on your computer, so a real token that is still in your bot goes nowhere. This works only for the localhost address.
- A public `https://` address of your test copy, because Bot Referee calls it. A local address stays here: it is only in the link that you open, after the `#`, which browsers don't send.

## What it does on your computer

- It sends requests only to the one address that you give, and only after your bot there has accepted the made-up verify token.
- For a bot on your computer, it opens port 4010 for this computer only. Nothing becomes public. `--local` does the same for a bot at an https address that only your computer can reach.
- It keeps the made-up keys in `~/.bot-referee.json`, so the next start needs no new settings. `--new` makes new ones.

It needs Node.js 22 or newer, and installs nothing else. Not affiliated with WhatsApp or Meta.

## License and source

MIT. The whole program is one file, `bot-referee.js`, with no dependencies. `npm test` runs its tests, which need Node.js 22.18 or newer. The service at botreferee.com is separate and its code is not public.
