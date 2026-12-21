Created: 28-Nov-2026 19:43 CET

# Window experiment protocol (solitaire, normal settings)

Status: draft for review. Script: `packages/engine/tools/window-experiment.ts`. Commit at writing: 23651b4; the script was committed in a69226f. Not yet run.
Models: `hint.json` sha256 prefix f8ef749c72d8d63d; `robot.json` prefix 9100cf9d9c471ac4.

## 1. Question

Does starting a backward-10 window improve the official score of a solitaire game? Does committing to the full window sequence add anything beyond the opener?

## 2. Setting (one only)

Solitaire table `s3-solo-99-h7`: cards 2 to 99, hand 7, one player, auto-refill. This is the setting of the original traces (initiate.ts used LO 2, HI 99, HS 7).

Deployed continuation: `hint.json` (Tier A). It reads the screen only: the hand, pile tops, and the draw pile's count. Its input was checked to be unchanged when the hidden draw values change (`checks`, first check).

Stronger continuation (section 7): the solitaire search teacher (`searchPolicy`), which samples hidden cards itself and never reads the draw pile.

## 3. Window eligibility, opener, sequence (as in initiate.ts)

- **Eligible** at a state when an ascending pile has top T and the hand holds L with T < L, L+10 in hand, L+10 <= 99, and a card w with L < w < L+10 in hand. Piles are checked in id order, cards in hand order; the first match fixes L.
- **Opener**: the smallest window card in hand, played on the eligible pile.
- **Forced sequence** (branch C): repeat "play the smallest hand card w with top < w < L+10" (cards drawn into the window are played too), then play L+10, then play L as a backward 10. Stop when no window card is left.
- **Interruption**: the engine rejects a play, or L+10 or L is missing. The forcing stops, the state is handed to the continuation, and the branch is marked interrupted. Interrupted deals stay in the analysis.

## 4. Branches and matching

Each deal is played by the deployed policy until the first eligible state (the fork). Three branches then start from the same fork state, with the same deal and the same continuation:

- **A**: the continuation's own first move, then the continuation.
- **B**: the opener, then the continuation.
- **C**: the forced sequence, then the continuation.

The draw order is fixed by the deal, so all branches see the same draws for the same plays.

## 5. Scoring and measures

Official score per game (`scoreGame`, src/simulate.ts): win 100; loss 91 minus cards in hands minus twice the cards in the draw pile.

Primary measure: paired per-deal change, B minus A and C minus A, over all fresh deals. Deals without an eligible state contribute zero. Also reported: the same change among eligible deals only; trigger frequency (share of deals with a fork); win rate in each branch; and the number of interruptions.

## 6. Pilot, deal count and cap

Pilot run (deployed continuation, 40 deals, seeds 20,000,000 to 20,000,039): 33 s. Every deal triggered (40 of 40).

| Measure | Pilot value |
|---|---|
| Opener minus A | mean -9.58, 95% -15.30 to -3.85, sd 18.5 |
| Full sequence minus A | mean -7.15, 95% -12.95 to -1.35, sd 18.7 |
| Win rate A / B / C | 17.5% / 7.5% / 10.0% |
| Interruptions | 0 |
| A's first move was a window card | 4 of 40 |

Sample size: with sd about 18.5 per deal, detecting a 0.5 point change at 80% power and 5% two-sided needs about 10,700 deals. At about 0.8 s per deal, that is about 2.4 hours. Plan: 12,000 deals in four shards (`--first` offsets 0, 3,000, 6,000, 9,000), with a cap of 12,000. The search continuation has not been timed yet; its pilot must run before its deal count is set.

## 7. Stronger continuation

Validation (seeds 5,000,000 onward, whole games from the deal, paired with the hint):

| Candidate | Validation deals | Candidate minus hint (95%) | Candidate mean | Hint mean |
|---|---|---|---|---|
| Search teacher, 8 worlds (`searchPolicy`) | 40 | -68.3 (-75.7 to -60.9) | 5.2 | 73.4 |
| `a6` end-mix123, Tier A (exported to JSON) | 60 | -12.0 (-16.7 to -7.3) | 60.2 | 72.2 |

Neither candidate beats the hint, so no stronger continuation is available. The fresh stronger run is not done. The search wrapper also needs a check before it is used again: in the sample game it made 33 plays and then lost with 58 cards still in the draw pile, so the wrapper or its use of the base strategy is suspect. The earlier P1 search gain may come from a different use of the search.

## 8. Minimum worthwhile gain and interpretation rule (fixed before fresh results)

- Minimum worthwhile gain: **0.5 official points per deal**, over all deals (proposed; Ken to confirm).
- Opener helps: the 95% lower bound of (B minus A) over all deals is above +0.5.
- Opener hurts: the 95% upper bound is below -0.5.
- No worthwhile effect: the whole interval lies within -0.5 to +0.5.
- Otherwise: inconclusive. Run to the cap, then report as inconclusive.
- Full sequence adds value: the same rule applied to (C minus B).
- The interval is the deal-level paired 95% interval: mean plus or minus 1.96 times sd divided by the square root of n.

## 9. What each outcome would justify

- Opener helps under the deployed continuation: a claim about this setting and this policy only. It does not justify a robot change.
- Full sequence helps beyond the opener: the same, for committing to the sequence.
- Reversal under the stronger continuation (the effect flips sign or disappears): the deployed-policy result is about that policy, not about the window itself.
- Opener hurts under both: the network's first-move choice is right in this setting.

## 10. Reproduction

1. `npx tsx tools/window-experiment.ts checks` must print five PASS lines. The checks are the draw-pile independence of the Tier A input, the hand-built window sequence, the official loss score, and an exact solver line replayed through the engine.
2. `npx tsx tools/window-experiment.ts run --deals 12000 --first 0 --out results-0.json` (and the other shards). Record the commit and the model checksums above.
3. Branch traces are in the output file, per deal: fork step, L, A's first move, the three scores, the wins, and the interruption reason.

Exact endgame check: `solveSolitaire` on a small deck (the `checks` solver line) gives the perfect-information score, and its line replays to the same score through the engine.

Reproduction of the original disagreement: `tools/…` is not in the repo. The scratch script `initiate.ts` (seed 7, 150 deals, robot network) reproduces `init-split150.out` exactly. That run uses the robot network, which reads played cards (section 11), so it is not a clean reproduction of the deployed hint continuation.

## 11. Known issues

1. **Played-card input is card counting, not a leak (resolved).** `playedValues` (src/belief.ts) takes the played set as every value not in a hand and not in the draw pile. In a random-play check (300 games, 3,837 plays) it matched a record built from the plays alone on every step, so the input is the same as a record. In solitaire no one else holds unseen cards, so the unseen cards are the draw pile, and a player who tracks every play knows the same set. This is allowed under the rule that a seat may track played cards but may not tell a draw-pile card from another player's hand. The multiplayer case is untested, and there unseen cards can sit in another hand, which the network cannot tell apart from the draw pile. No engine change is needed, and the Tier B numbers, including the claim that played cards are worth 3 to 4 points, are not inflated by this input. That claim still needs a clean measurement.
2. **The original window line did not check legality.** `initiate.ts` played window cards without checking that they were above the pile top, so a drawn card below the top could be played illegally. The new script uses `playCard`, which rejects such plays. The original numbers may include some of these illegal plays.
3. **Original measure.** The earlier comparisons counted cards left (hand plus draw) without the official weighting of the draw pile. This experiment uses the official score.

## 12. Evidence gaps (kept separate)

- The deployed robot and hint networks' overall gains have no test-set number in the repo. The experiment does not establish them.
- The claim that the networks are near their limit is not supported. The stronger continuation, if available, is the first test of it.
