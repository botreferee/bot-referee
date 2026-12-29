# bot-referee

Connects a WhatsApp bot on your own computer to [Bot Referee](https://botreferee.com), which tests it with AI customers.

```sh
npx bot-referee
```

It asks where your bot gets its webhooks, gives you made-up keys for the test, and a link to go on in the browser.
Leave the window open during the test. Use a copy of your bot, with invented data only: we save the chats, and an AI model reads them.

Your bot must call `http://localhost:4010` in place of `https://graph.facebook.com`. `--port` changes the number.

## What leaves your computer

- The messages that your bot sends in the test, and the files that it uploads, go to botreferee.com. An AI model on Cloudflare reads the chats. They are deleted 30 days after your last test, or at once when you delete them on the page or with `npx bot-referee --delete`. More: https://botreferee.com/privacy
- From the answers to webhooks, only the status goes back, and the start of the text if it is an error.
- A call with an access token that is not from the test is stopped on your computer, so a real token that is still in your bot goes nowhere. This works only for the localhost address.
- The address of your bot stays here. It is in the link that you open, after the `#`, which browsers don't send.

## What it does on your computer

- It sends requests only to the one address that you give, and only after your bot there has accepted the made-up verify token.
- It opens port 4010 for this computer only. Nothing becomes public.
- It keeps the made-up keys in `~/.bot-referee.json`, so the next start needs no new settings. `--new` makes new ones.

It needs Node.js 22 or newer, and installs nothing else. Not affiliated with WhatsApp or Meta.

## License and source

MIT. The whole program is one file, `bot-referee.js`, with no dependencies. `npm test` runs its tests, which need Node.js 22.18 or newer. The service at botreferee.com is separate and its code is not public.
