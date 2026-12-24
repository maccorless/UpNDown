#!/usr/bin/env python3
"""Replays every line of the million under the solo rules of The Game: hand of 8, exactly two cards a turn, the hand filled up
only at the end of the turn, one card a turn enough once the draw pile is empty. Same deck, same order of play."""
import glob
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "dataset"))
from upnd import deck_of, plays_of, records  # noqa: E402

won = 0
for path in sorted(glob.glob(os.path.join(HERE, "..", "data", "standard-h7-m99", "*.upnd"))):
    for r in records(path):
        deck, plays = deck_of(r.seed, r.max_card), plays_of(r)  # plays_of has checked every placing on a pile
        hand, drawn = set(deck[:8]), 8
        for n in range(0, len(plays), 2):
            hand -= {c for c, _ in plays[n:n + 2] if c in hand or sys.exit(f"seed {r.seed}: {c} is not in the hand")}
            hand |= set(deck[drawn:drawn + 2])
            drawn += 2
        if hand:
            sys.exit(f"seed {r.seed}: cards left")
        won += 1
print(f"lines that also win under the solo rules of The Game with a hand of 8: {won}")
