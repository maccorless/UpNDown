#!/usr/bin/env python3
"""Reads the UpNDown solitaire dataset. Python 3.9 or later, nothing else needed. The format is in FORMAT.md.

  upnd.py count FILE...        results in each group of files with the same deck and hand
  upnd.py check FILE...        the same, and every recorded line is replayed by the rules
  upnd.py show SEED FILE...    one deal: its deck, its result and its line
  upnd.py csv FILE...          seed,hand,max,result,line on standard output (line: card@pile, space between)

FILE is a .upnd file, or one compressed with xz or gzip. As a module: records(), deck_of(), plays_of().
"""
import gzip
import lzma
import struct
import sys
from collections import namedtuple

RESULTS = ("undecided", "won", "unwinnable")
Record = namedtuple("Record", "seed hand max_card result moves")


def deck_of(seed, max_card):
    """The cards 2..max_card in the order they are drawn; the first `hand` of them are the opening hand."""
    mask, state = 0xFFFFFFFF, seed & 0xFFFFFFFF

    def word():  # mulberry32
        nonlocal state
        state = (state + 0x6D2B79F5) & mask
        x = (state ^ state >> 15) * (state | 1) & mask
        x ^= x + ((x ^ x >> 7) * (x | 61) & mask) & mask
        return x ^ x >> 14

    cards = list(range(2, max_card + 1))
    for last in range(len(cards) - 1, 0, -1):
        pick = word() * (last + 1) // 2**32
        cards[last], cards[pick] = cards[pick], cards[last]
    return cards


def records(path):
    opener = {"xz": lzma.open, "gz": gzip.open}.get(str(path).rsplit(".", 1)[-1], open)
    with opener(path, "rb") as f:
        data = f.read()
    magic, version, max_card, hand, moves, first, count = struct.unpack_from("<4s4B2I", data)
    size = 5 + moves
    if magic != b"UPND" or version != 1 or moves != max_card - 1 or len(data) != 16 + count * size:
        raise ValueError(f"{path}: not a complete version 1 file")
    for i in range(count):
        at = 16 + i * size
        seed, result = struct.unpack_from("<IB", data, at)
        if seed != first + i or result > 2:
            raise ValueError(f"{path}: record {i} is damaged")
        yield Record(seed, hand, max_card, RESULTS[result], data[at + 5:at + size])


def follow(deck, hand, max_card, plays):
    """Checks a list of (card, pile) by the rules. Raises ValueError unless it is legal and plays every card."""
    held, top = set(deck[:hand]), [1, 1, max_card + 1, max_card + 1]
    for n, (card, pile) in enumerate(plays):
        if card not in held:
            raise ValueError(f"play {n + 1}: {card} is not in the hand")
        step = card - top[pile] if pile < 2 else top[pile] - card
        if not (step > 0 or step == -10):
            raise ValueError(f"play {n + 1}: {card} does not go on {top[pile]}")
        top[pile] = card
        held.remove(card)
        held.update(deck[hand + n:hand + n + 1])
    if len(plays) != len(deck) or held:
        raise ValueError("cards are left")


def plays_of(record):
    """The recorded line as [(card, pile)], checked by the rules. Piles 0 and 1 go up, 2 and 3 go down."""
    deck, plays = deck_of(record.seed, record.max_card), []
    held = sorted(deck[:record.hand])
    for n, move in enumerate(record.moves):
        plays.append((held.pop(move >> 2), move & 3))
        held = sorted(held + deck[record.hand + n:record.hand + n + 1])
    follow(deck, record.hand, record.max_card, plays)
    return plays


def main(args):
    command, args = (args[0], args[1:]) if args else ("", [])
    if command == "show" and len(args) > 1:
        for path in args[1:]:
            for r in records(path):
                if r.seed == int(args[0]):
                    print(f"seed {r.seed}, cards 2 to {r.max_card}, hand {r.hand}: {r.result}")
                    print("deck", *deck_of(r.seed, r.max_card))
                    if r.result == "won":
                        print("line", *(f"{c}@{p}" for c, p in plays_of(r)))
                    return
        raise SystemExit("no such seed in these files")
    if command == "csv" and args:
        print("seed,hand,max,result,line")
        for path in args:
            for r in records(path):
                line = " ".join(f"{c}@{p}" for c, p in plays_of(r)) if r.result == "won" else ""
                print(f"{r.seed},{r.hand},{r.max_card},{r.result},{line}")
        return
    if command not in ("count", "check") or not args:
        raise SystemExit(__doc__)
    totals = {}
    for path in args:
        for r in records(path):
            t = totals.setdefault((r.max_card, r.hand), dict.fromkeys(RESULTS, 0))
            t[r.result] += 1
            if r.result != "won":
                if any(r.moves):
                    raise ValueError(f"{path}: seed {r.seed} has moves but no win")
            elif command == "check":
                plays_of(r)
    for (max_card, hand), t in sorted(totals.items()):
        print(f"cards 2 to {max_card}, hand {hand}: deals {sum(t.values())},", ", ".join(f"{k} {v}" for k, v in t.items()))
    if command == "check":
        print("every recorded line was replayed and wins")


if __name__ == "__main__":
    main(sys.argv[1:])
