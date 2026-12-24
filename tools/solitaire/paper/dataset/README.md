# UpNDown solitaire deals, solved with the draw order known

One million random deals of what we call the standard game (cards 2 to 99, hand of 7; the site's Hard level since 23 December 2026, when
its Normal level went to 8), and smaller sets with other decks and hands. For each
deal: whether it can be won by a player who knows the order of the draw pile, and one winning line if it can.

**Rules.** Two piles go up from 1, two go down from M + 1. A card goes on an up pile if it is higher than the top card or exactly
10 lower, and on a down pile if it is lower or exactly 10 higher. After each play the hand is filled up by one card from the draw
pile. The deal is won when every card has been played.

**What it does not say.** Every standard deal here can be won, but that does not prove that all standard deals can. A result says
nothing about how often a player who cannot see the draw pile wins.

**Later answers.** Six deals of the deck 2 to 99 are stored as undecided. Longer searches settled them afterwards. With a hand of six, seeds
1,000,001,522 and 1,000,008,765 can be won, and seeds 1,000,000,175, 1,000,000,934 and 1,000,003,196 cannot. With a hand of five, seed
1,000,000,345 cannot be won.

## Contents

| Path | What it is |
|---|---|
| `data/` | the deals, one file for each deck, hand and range of seeds (at most 100,000 deals a file) |
| `FORMAT.md` | the format, complete enough to write another reader |
| `upnd.py` | a reader and checker in Python 3.9 or later, with nothing to install |
| `SHA256SUMS` | checksums |
| `LICENSE-CC-BY-4.0.txt`, `LICENSE-MIT.txt` | the licence texts |

## Use

```sh
shasum -a 256 -c SHA256SUMS                                     # or: sha256sum -c SHA256SUMS
python3 upnd.py count data/*.xz                                 # results by deck and hand
python3 upnd.py check data/*.xz                                 # the same, replaying every line by the rules
python3 upnd.py show 1000000003 data/m99-h7-1000000000-*.xz     # one deal and its line
python3 upnd.py csv data/m59-h3-*.xz > m59-h3.csv
```

## Making it again

From the solver's source folder (`tools/solitaire/solver`, Rust, no dependencies):

```sh
cargo build --release
target/release/solitaire-solver run --hand 7 --max 99 --first 1000000000 --count 1000000 --shard 10000 --out ../data/standard-h7-m99
sh variants.sh target/release/solitaire-solver ../data/variants
python3 ../paper/pack.py
```

Deal i has seed 1,000,000,000 + i. The solver has no random part, and the first 2,000 records came out byte for byte the same
when made again. The seeds were not chosen by their results.

## Licence

Copyright (c) 2026 Ken Corless. The data, this README and `FORMAT.md` are under CC BY 4.0 (`LICENSE-CC-BY-4.0.txt`): use them for anything,
with credit to Ken Corless, a link to the licence, and a note of any changes. The reader `upnd.py` is under the MIT licence
(`LICENSE-MIT.txt`).

The dataset is given out as one archive, attached to a GitHub release: <https://github.com/maccorless/UpNDown/releases/tag/solitaire-deals-v1>. It
comes from the folder `tools/solitaire` of <https://github.com/maccorless/UpNDown>. These licences do not cover the rest of that
repository.
