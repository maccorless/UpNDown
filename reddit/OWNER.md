# Putting UpNDown Daily on Reddit

For the owner. `README.md` is the page Reddit's reviewers and moderators read.

## Once

1. Install Node 24.18 or later: Reddit's tool asks for it.
2. In this folder: `npm ci`
3. `npx devvit login`, and sign in with the Reddit account that will own the app. It must have accepted Reddit's developer terms at developers.reddit.com.
4. Make a **public** subreddit for the game. Reddit asks for one that is not a test subreddit, and link previews only work on public ones.
5. The name. The first upload finds that the app does not exist yet and opens Reddit's page to create it. Ask there for the name `upndown-daily`. It becomes the app's Reddit account, so it must be free: 3 to 20 lower-case letters, digits and hyphens. The tool writes the name you got into `devvit.json`; commit that.

## Every version

The puzzles are locked in this public repository. The key is the one the site's server has in `LAST_TEN_KEY`. Put it in the shell for these commands, never in a file here:

```bash
export LAST_TEN_KEY='...'
npm test
npm run typecheck
npm run release        # must print the last puzzle's date, about ten years from now
npx devvit upload      # builds again and uploads a private version
```

Without the key the release stops, on purpose: the app would run out of puzzles within weeks. To try it without the key, use `LAST_TEN_SHORT=yes npx devvit upload`. Never publish that one.

## Try it

`npx devvit playtest r/<your test subreddit>` installs it and shows its log. Check on a phone and on a computer:

- The post fits its frame in the feed, the feed scrolls past it, and **Play** opens the game full size.
- An unfinished game is still there after closing and opening it.
- **Share your result** links to the post, and someone who opens that link sees "A friend solved this".
- **Comment my result** replies under the pinned comment. Before approval this works as yourself only for you; for other players the comment comes from the app's account.
- It works logged out.
- The next post appears by 00:05 in Chicago, or 01:05 at the latest.

## Publish

1. `npx devvit publish` sends it for review. Reddit says most reviews take 1 to 2 working days, and a first one about a week. Every later version must be sent too.
2. When it is approved, install it in the subreddit: `npx devvit install r/<your subreddit>`. The first post goes up at once.
3. To let any moderator install it, publish with `npx devvit publish --public`.

After that, consider Reddit's [featuring request](https://developers.reddit.com/docs/guides/launch/feature-guide) (it is also how games qualify for Developer Funds) and its push-notification beta, which is for games that already have players.

## Rules to keep

- Never mention or link to the same game anywhere outside Reddit, in text or pictures. Reddit rejects apps for that. The build fails if the site's address is in it.
- Never comment for a player without their pressing the button, and keep that button separate from everything else.
- The post in the feed must never scroll.
- Never upload the `generated` folder anywhere or commit it: it holds the coming puzzles.

## Look at it without Reddit

`npm run build`, then `npm run preview`, then open <http://localhost:4600/?as=ann>. `npm run shots` plays it through in a browser and saves pictures in `preview/shots`.
