# UpNDown Daily

UpNDown Daily is a daily card puzzle that plays inside a Reddit post. It takes about two minutes, it needs no luck, and every puzzle has exactly one answer.

**Who it is for:** anyone who likes a short daily puzzle, and communities that want one new thing to solve and talk about each day.

## How to play

There are two piles, Up and Down, and ten cards in three stacks. All cards are face up. Play all ten.

- Only the front card of each stack can move.
- **Up** takes a higher card. **Down** takes a lower one.
- Either pile also takes a card exactly 10 back: on Up, 47 can go on 57.
- **Take back** undoes a card, **Start over** undoes all of them, and **Check** takes back every card since the first wrong turn.

Puzzles are easiest on Monday and hardest on Sunday. A new one starts each day at midnight in Chicago.

## What the app does in a subreddit

- **Posts one puzzle a day**, from the app's own account, shortly after midnight in Chicago. Each post keeps its own puzzle, so older ones can still be played.
- **Pins one comment** on that post for results.
- **Shows how everyone did** after a player finishes: how many have solved it, and how long they took. It shows no names.
- **Comment my result** is a separate button. Only when a player presses it, the app replies to the pinned comment from that player's account, with their time and ten coloured squares that give nothing away. It does this once per puzzle at most. Nothing depends on it, and players can delete the comment like any other.
- **Share your result** opens Reddit's share sheet with a link to the post.

Logged-out visitors can play too. Their game is not saved.

## For moderators

1. Install the app. It puts up today's puzzle at once and then one each day. There is nothing to set.
2. To open today's post, or make it again if it was removed, use **UpNDown Daily: put up today's puzzle** in the subreddit's menu.
3. To stop the daily posts, uninstall the app.

The app needs to be able to post, comment and pin its own comment.

## What is stored

Everything is stored in Reddit's own storage for this app (Redis), separately for each subreddit.

| What | Kept |
| --- | --- |
| For a logged-in player, under their Reddit user ID: results, an unfinished game, whether each puzzle was started, shared or commented on | Deleted 30 days after their last visit |
| For each puzzle: the ID of its post and pinned comment | While the app is installed |
| For each puzzle: totals only, such as how many started and finished, and how many fell in each group of times. No user IDs | While the app is installed |

The app does not store usernames. It does not read posts, comments or profiles.

## Permissions

- **Redis:** the storage above.
- **Media:** uploads a picture of a sample board with the day's number, which the app draws itself, for link previews.
- **Reddit, including commenting as the user:** the daily post, the pinned comment, and **Comment my result**.

**Fetch domains: none.** The app contacts no other service. It has no ads, payments or AI.
