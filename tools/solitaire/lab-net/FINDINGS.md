# Better value network: findings

Terms: "alone" = the network picks the play, no look-ahead. "lost" = winning chance given away per decision when the network alone
chooses among the (up to six) plays of a set-aside position, against v3's own values one draw ahead (x 0.001; about 83 decisions a game).
"fresh" = loss on 150,000 set-aside positions from games no network has learned from. "plays" = excess loss on all their plays.
("pos", in runs/log.txt, is measured on 0079.pos, which v3 itself was trained on: it flatters v3 and networks started from it.
"lost" and "plays" also lean towards v3, which made the labels. Games won are the judge.)

## 1. Keep every play of a position, not only the one made

Today's data keeps only the play that was made. The look-ahead already works out the value of the other plays too, so `src/groups.rs`
keeps up to six per position, and training also learns to tell them apart (a ranking loss). All runs start from v3's weights, 12 rounds,
the same number of rounds each, about 5 minutes on the GPU.

| run | what | fresh | plays | lost | alone, 20,000 deals |
|---|---|---|---|---|---|
| v3 | start | 0.35697 | 0.00168 | 1.070 | 12.95% +-0.47 (other deals than the rest) |
| a-today | control: today's design and data | 0.35804 | 0.00251 | 1.078 | 13.13% +-0.47 |
| b-plays | all plays + ranking loss | 0.35743 | 0.00185 | 1.080 | 12.48% +-0.46 |
| c-nb8 | b + 8 sets of small layers by stage | 0.35739 | 0.00180 | 1.058 | 13.17% +-0.47 |
| d-rich | b + row also depends on the card ten below | - | 0.00184 | 1.083 | not played |
| e-norank | all plays, no ranking loss | - | 0.00162 | 1.157 | 11.04% +-0.43 |

**Recording all plays did not help on these terms.** Eight sets of small layers only bring b back level with the control. Without the
ranking loss the extra plays do clear harm. Caution: starting from v3 and stopping after 12 rounds favours designs close to v3 and may be too
short for new inputs to pay off. Also, every run ended with a worse "fresh" loss than v3 started with, so these steps were too large for a
network already trained.

## 2. What limits us: inputs, size or targets? UNFINISHED

Only the learning-rate trial was run: today's design from scratch, 4 rounds (13 million positions, and 1.3 million groups where marked), one run each,
judged by loss only. No games were played with these networks. v3 is there for scale: it had far more training.

| run | step for rows | batch (positions / groups) | groups | GPU minutes | fresh | plays | lost |
|---|---|---|---|---|---|---|---|
| s-r1 | 0.001 | 6144 / 1024 | yes | 2.5 | 0.36259 | 0.00786 | 3.657 |
| s-r3 | 0.003 | 6144 / 1024 | yes | 2.3 | 0.36101 | 0.00583 | 3.227 |
| s-r3small | 0.003 | 2048 / 340 | yes | 4.4 | 0.35972 | 0.00431 | 2.598 |
| s-r3nog | 0.003 | 6144 / - | no | 1.4 | 0.36239 | 0.00813 | 3.373 |
| v3 | | | | | 0.35697 | 0.00168 | 1.070 |

Larger steps and smaller batches learned more from the same data (the small batches took twice as long). The run with groups beat the
one without, but it also had more data and more time, so this does not show that groups are the better use of either.

**Never run:** the comparison itself (today's design, rich codes, twice the width, all with a full cool-down). So whether inputs, size or
targets are the limit is still open. Rich codes and twice the width work in `gpu/fit.py`, `src/net.rs` and `src/bin/alone.rs`;
`quick.rs` supports neither, so neither can be played with look-ahead yet.

## 3. Labels two draws ahead. NOT STARTED

`gen` can make them (`--two 3,0.5,99,3,0.5,2 --leaf 8`; it compiles, but has never been run with these settings). No labels were made.

## Stopped

Work stopped on 22 December 2026: solitaire is finished with brain/runs/v4.net. Nothing here is recommended for merging. No network from this folder was
shown to beat today's, and none was compared with v4 or played one draw ahead.
Speed of `gpu/fit.py`, sizes 64/64/32 (3.9 million weights), GPU shared with nothing of ours, file loading not counted: about 160,000 positions a second at batch
6144; roughly 25,000 groups (140,000 plays) a second at batch 1024 groups.
