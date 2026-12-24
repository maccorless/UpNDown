#!/usr/bin/env python3
"""Standalone reader and checker for the solitaire dataset (format in README.md). Python 3.9+, no other packages.

  check.py FILE...          replay every line in the files by the rules, and count the results
  check.py --show SEED FILE print one deal and its line

Shares no code with the solver: the shuffle, the format and the rules are written again here.
"""
import struct
import sys

M = 0xFFFFFFFF


def deal(seed, max_card):
    """Card values in draw order, as the game's seeded shuffle gives them (mulberry32, Fisher-Yates from the end)."""
    deck = list(range(2, max_card + 1))
    for i in range(len(deck) - 1, 0, -1):
        seed = (seed + 0x6D2B79F5) & M
        t = seed
        t = ((t ^ (t >> 15)) * (t | 1)) & M
        t ^= (t + (((t ^ (t >> 7)) * (t | 61)) & M)) & M
        j = ((t ^ (t >> 14)) * (i + 1)) >> 32
        deck[i], deck[j] = deck[j], deck[i]
    return deck


def read(path):
    """Yields (seed, status, moves, max_card, hand). Status: 0 undecided, 1 won, 2 unwinnable."""
    with open(path, "rb") as f:
        head = f.read(16)
        magic, version, max_card, hand, n, first, count = struct.unpack("<4sBBBBII", head)
        if magic != b"UPND" or version != 1 or n != max_card - 1:
            raise ValueError(f"{path}: not a version 1 file")
        for i in range(count):
            record = f.read(5 + n)
            if len(record) != 5 + n:
                raise ValueError(f"{path}: cut short")
            seed, status = struct.unpack_from("<IB", record)
            if seed != first + i or status > 2:
                raise ValueError(f"{path}: bad record {i}")
            yield seed, status, record[5:], max_card, hand
        if f.read(1):
            raise ValueError(f"{path}: extra bytes")


def replay(seed, moves, max_card, hand):
    """Plays the line and returns [(card, pile, top before)]. Raises ValueError if any play breaks the rules."""
    deck = deal(seed, max_card)
    held, drawn = sorted(deck[:hand]), hand
    tops = [1, 1, max_card + 1, max_card + 1]  # piles 0 and 1 go up, 2 and 3 go down
    plays = []
    for move in moves:
        slot, pile = move >> 2, move & 3
        if slot >= len(held):
            raise ValueError(f"seed {seed}: no card {slot} in hand")
        card, top = held.pop(slot), tops[pile]
        legal = (card > top or card == top - 10) if pile < 2 else (card < top or card == top + 10)
        if not legal:
            raise ValueError(f"seed {seed}: {card} cannot go on {top}")
        plays.append((card, pile, top))
        tops[pile] = card
        if drawn < len(deck):
            held.append(deck[drawn])
            held.sort()
            drawn += 1
    if held or drawn < len(deck):
        raise ValueError(f"seed {seed}: cards left")
    return plays


def main(args):
    names = ["undecided", "won", "unwinnable"]
    if args[:1] == ["--show"] and len(args) == 3:
        for seed, status, moves, max_card, hand in read(args[2]):
            if seed == int(args[1]):
                print("deck", *deal(seed, max_card))
                print(names[status])
                if status == 1:
                    for card, pile, top in replay(seed, moves, max_card, hand):
                        print(f"{card} on pile {pile} (top {top})")
                return
        raise SystemExit("no such seed in this file")
    if not args:
        raise SystemExit(__doc__)
    totals = [0, 0, 0]
    for path in args:
        for seed, status, moves, max_card, hand in read(path):
            totals[status] += 1
            if status == 1:
                replay(seed, moves, max_card, hand)
            elif any(moves):
                raise ValueError(f"seed {seed}: moves without a win")
    print(f"files {len(args)}; every won line replays:", ", ".join(f"{n} {t}" for n, t in zip(names, totals)))


main(sys.argv[1:])
