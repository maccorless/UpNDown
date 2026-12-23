# UpNDown Daily for other sites

Two ways to put the daily puzzle on a page.

## 1. Embed it (free, with our name under it)

```html
<script src="https://upndown.cloud/daily/embed.js" async></script>
```

It puts the puzzle where the script stands and sets its height by itself. `data-target="#id"` puts it in another element; `data-max-width="480"` keeps it narrow.

## 2. Take the feed (for partners, to show it in your own design)

```bash
curl -H "Authorization: Bearer <your key>" https://upndown.cloud/feed/daily.json
```

You get the last 7 days, today and the next 14 days, so a page can be prepared or printed ahead. Fetch it once a day; it answers `304` when nothing changed. Please do not show a puzzle before its `date` begins in Chicago (America/Chicago). Without a key the same address gives a free sample: up to seven puzzles, each at least a week old.

Keep the key on your server. The feed describes its own fields and the rules, under `fields` and `rules`.

There is no answer in the feed, because none is needed: every puzzle has exactly one answer, so a player who has placed all ten cards by the rules has found it.

## For us: adding a partner

1. Make a key: `openssl rand -hex 24`.
2. Add `name:key` to `LAST_TEN_FEED_KEYS` on the server (comma between partners).
3. Send the key to the partner privately. Taking `name:key` out again ends their access.
4. The log line `last_ten.feed` shows who is fetching.
