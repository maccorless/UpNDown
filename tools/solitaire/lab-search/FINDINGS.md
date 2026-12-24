# Look-ahead findings

The network is fixed in every comparison. Times are CPU seconds a game on one thread of a busy M4 (they vary up to 2 times with the
core used). Intervals are 95%. "Luck out" is the win rate with the luck of the draw taken out (see Measuring).

## Best settings

| `--look` | draws ahead | s a game | v3.net | v4.net |
|---|---|---|---|---|
| `quick` | 1 | 0.02 | 22.1% +-1.3 (4,000; older build) | 25.6% +-0.4 (40,000 other deals) |
| `two` | 2 | 0.10 | 27.9% +-1.4 (4,000) | not run |
| `three` | 3 | 0.5 | 32.9% +-1.5 (4,000) | 33.3% +-1.7, luck out 35.3% +-0.9 (3,000) |
| `five` | 5 | 1.1 | not run in this form | 35.5% +-2.1, luck out 35.8% +-1.1 (2,000) |

`three` against `five`, v4.net, the same 2,000 tuning deals (seeds from 650,000,000): 666 wins against 710 (187 won only by `three`, 231 only
by `five`). Wins +2.2 (+-2.0); luck out +1.0 (+-1.25). The steadier figure does not rule out no gain, so `five` is promising, not proven.
Untouched deals (`--first 500000`): only `three`, first 800 deals: 34.0% +-3.3, luck out 33.8% +-1.6. `five` was never run there.

**Status, 22 December 2026: tuning stopped at Ken's decision; no confirmation run.** Best at most 0.5 s: `three`. Best measured under 10 s: `five`.

Options in full (`brain/` runs both as it stands; its `bench` and `robot` take these flags, not `--look three`):
- `three`: `--two 3,0.5,99,3,0.5,2,0,0,2 --three 3,0.6,99,3,0.5,2,2,0.7 --leaf 8 --mid 12`
- `five`: `--two 3,0.5,99,3,0.5,2,0,0,1 --three 3,0.6,99,3,0.5,2,1,0.7,1 --four 0,0.6,99,3,0.5,2,1,0.7,1 --five 3,0.6,99,3,0.5,2,2,0.7 --leaf 8 --mid 12`

Only convenience is missing from `brain/`: `Look::named` (search.rs, args.rs), saving every 100 deals (bench.rs), `bin/luck.rs`, `bin/regret.rs`.
Do not copy selfplay.rs or bin/train.rs from here: the ones in `brain/` are newer.

## What made the difference

1. `src/quick.rs`: rows as 16-bit whole numbers (sums are exact however they are reached), small layers in half precision, only the
   7% of places above zero are added. Sums are carried from turn to turn.
2. Replies are ranked once before the draw; the best 3 (and any card 10 from the drawn one) are tried for each drawn card.
   1 and 2: training games 47.2 -> 7.6 ms (width 4), same win rate (175 and 174 of 2,000).
3. `leaf`: in deeper looks the last draw is averaged over about 8 evenly spread unseen cards. 3 times cheaper, no loss seen
   (-0.45 +-1.35 on 2,000 deals, v1.net).
4. A deeper look only corrects the look one draw ahead, card by card, on the same draws for every play, and a play is dropped
   once it is 2 standard errors behind. The first draws must be spread evenly: going from the lowest card up biased the choice (fixed).

## What did not help

- Averaging the network with its mirror image: -0.1 (3,000 deals, v3.net), 1.4 times the time. Also nothing on v1.net.
- Alpha 0.001 or 0.03 instead of 0.01; exact endgames from 4 unseen cards instead of 2: within 0.2 of the base, 3,000 deals each.
- More plays, replies and draws at three draws ahead: +0.25 (+-1.2) for 4 times the time.
- Four draws ahead with thin sampling: -0.35 (+-1.8) for 4 times the time of three.
- The 15 s budget: no setting has been shown to beat `five`. A full four-draw look (about 15 s) and an eight-draw chain (about 4 s)
  were started and stopped unfinished; their partial counts say nothing either way.
- Not tried: full rollouts to the end of the game with the bare network; 16-bit whole numbers in the small layers.

## Measuring

`bench` prints wins, and wins minus luck: for each card drawn, how much better the search thought it than the average unseen card.
It averages zero whatever the player does (checked: +0.28 +-0.45 and -0.16 +-0.44 over 40,000 deals from two shuffles, `bin/luck.rs`)
and makes the interval about 1.8 times narrower. It is worked out after the play is chosen and no player sees it.
One block of 30,000 deals (seeds from 651,000,000) had luck +0.94 (+-0.52), and the 3,000 tuning deals about -2.0 (+-1.5) with v4.net:
compare settings on the same deals, and do not read much into raw win rates from a single block.
`regret` compares choices with a stored deeper look; good for finding wasteful settings, but it cannot see what the deeper look misses.

## For a game where other hands are hidden too

Measured here, likely to carry over:
- Spend on the first draws, not the last: about 8 evenly spread cards at the last draw did as well as all of them.
- Compare plays on the same draws, and use a deeper look only to correct a full shallow one.
- Three draws ahead took most of the gain; much more work per look added little. The network matters about as
  much: v1 to v3 added about 8 points at two draws; one to three draws added about 11 with v3.
- Wins minus luck needs about a third of the deals. With several hands, let the referee work out the luck: given all hands, the next
  card is equally likely to be any card in the draw pile. Players must never see that figure.

Not tested, reasoning only:
- An unseen card may be in another hand, and what others play or skip is evidence, so unseen cards stop being equally likely.
- Do not solve each guessed deal as if its hands were known and average the answers: that credits a player with choosing
  differently in positions they cannot tell apart. One choice must serve all the hands that fit what they know.
- Model the other players' plays from their own knowledge only.
- Keep the test in tests/hidden.rs, extended: change hidden hands and the draw order, and the plays must not change.
