# Independent puzzle checker

Counts the answers to each ten-card puzzle and fails unless every one has exactly one.
Written from the rules alone in a different language, without looking at the project's solver.
Keep it that way: do not import from it, port to it, or "sync" the two. Python 3, no packages.

    python3 tools/last-ten-check/check.py FILE --both --sequence --expect 3800
    python3 -m unittest discover -s tools/last-ten-check -p 'test_*.py'

`FILE` may be `-` for standard input. Exit code 0 means everything passed; any failing line is listed.

- `--both` runs both methods and demands the same set of answers. The default is (a) only; `--assign` is (b) only.
- `--sequence` numbers must run 1, 2, 3... `--expect N` the file must hold N puzzles (catches a cut-off file).
- `--jobs N` processes to use (default: all cores). `--show` prints each count and one answer.

## Input

One puzzle per line: `<number> <packed> <anything, ignored>`. Packed is 12 different dot-separated
integers in 2..99: Up start, Down start, then stacks of 4, 3 and 3 cards, front card first.
Blank lines fail. Two puzzles that differ only in which 3-card stack comes first count as duplicates.

## Rules used

A card goes on Up if higher than the number showing or exactly 10 lower; on Down if lower or exactly
10 higher. Only the front of a stack can be played, and all ten must go. Two solutions are the same
answer when each pile gets the same cards in the same order, however the two piles are interleaved.

## Methods

- (a) Play forward from the start, keeping the set of (cards on Up, cards on Down) positions reached.
- (b) For each of the 1,024 ways to share the cards between the piles, list each pile's legal orders
  on its own, then keep the pairs that can be played without cards waiting on each other in a ring.
