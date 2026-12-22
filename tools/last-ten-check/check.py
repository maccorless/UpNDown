#!/usr/bin/env python3
"""Independent checker for the ten-card Up/Down puzzle.

Written from the rules alone, sharing no code with the project's own solver.
See README.md for the rules, the two methods and the options.
"""
import argparse
import hashlib
import multiprocessing
import re
import sys
from itertools import product

STACK_SIZES = (4, 3, 3)
LINE = re.compile(r"([1-9][0-9]*) ([1-9][0-9]?(?:\.[1-9][0-9]?){11})(?:[ \t].*)?")


# ---------------------------------------------------------------- method (a)
def answers_by_play(up, down, stacks):
    """Play forward, one card at a time, from the starting position.

    A position is the pair (cards laid on Up, cards laid on Down). Keeping the
    positions in a set merges plays that differ only in interleaving. Which
    cards are gone from each stack follows from the pair, so nothing is lost.
    """
    positions = {((), ())}
    for _ in range(sum(len(s) for s in stacks)):
        following = set()
        for on_up, on_down in positions:
            up_shows = on_up[-1] if on_up else up
            down_shows = on_down[-1] if on_down else down
            for stack in stacks:
                left = [c for c in stack if c not in on_up and c not in on_down]
                if not left:
                    continue
                card = left[0]
                if card > up_shows or card == up_shows - 10:
                    following.add((on_up + (card,), on_down))
                if card < down_shows or card == down_shows + 10:
                    following.add((on_up, on_down + (card,)))
        positions = following
    return positions


# ---------------------------------------------------------------- method (b)
def pile_orders(start, cards, step_ok):
    """Every order in which all of `cards` can go on one pile, ignoring stacks."""
    if not cards:
        return [()]
    orders = []
    for card in cards:
        if step_ok(start, card):
            rest = [c for c in cards if c != card]
            orders += [(card,) + tail for tail in pile_orders(card, rest, step_ok)]
    return orders


def can_be_played(on_up, on_down, stacks):
    """True unless the two pile orders and the stacks wait on each other in a ring.

    Each of the sequences says "this card before that one". Repeatedly take away
    a card with nothing left before it; a ring of waiting cards never goes.
    """
    must_come_first = {c: set() for s in stacks for c in s}
    for line in (on_up, on_down, *stacks):
        for earlier, later in zip(line, line[1:]):
            must_come_first[later].add(earlier)
    while must_come_first:
        free = {c for c, before in must_come_first.items() if not before}
        if not free:
            return False
        must_come_first = {c: before - free
                           for c, before in must_come_first.items() if c not in free}
    return True


def answers_by_assignment(up, down, stacks):
    """For each way to share the cards between the piles, test every order pair."""
    def up_ok(a, b):
        return b - a > 0 or a - b == 10

    def down_ok(a, b):
        return a - b > 0 or b - a == 10

    cards = [c for s in stacks for c in s]
    found = []
    for choice in product((True, False), repeat=len(cards)):
        for_up = [c for c, goes_up in zip(cards, choice) if goes_up]
        for_down = [c for c, goes_up in zip(cards, choice) if not goes_up]
        up_orders = pile_orders(up, for_up, up_ok)
        down_orders = pile_orders(down, for_down, down_ok)
        for pair in product(up_orders, down_orders):
            if can_be_played(*pair, stacks):
                found.append(pair)
    return found


# ------------------------------------------------------------- reading lines
def parse_line(line):
    """Return (number, up, down, stacks) or raise ValueError saying what is wrong."""
    match = LINE.fullmatch(line)
    if not match:
        raise ValueError("not '<number> <12 dot-separated integers from 2 to 99>'")
    values = [int(v) for v in match[2].split(".")]
    if any(not 2 <= v <= 99 for v in values):
        raise ValueError("a number is outside 2..99")
    if len(set(values)) != 12:
        raise ValueError("the 12 numbers are not all different")
    stacks, at = [], 2
    for size in STACK_SIZES:
        stacks.append(tuple(values[at:at + size]))
        at += size
    return int(match[1]), values[0], values[1], tuple(stacks)


def same_puzzle_key(up, down, stacks):
    """Equal for puzzles that differ only in which 3-card stack is written first."""
    return up, down, tuple(sorted(stacks))


def solve(job):
    """Worker: return (line number, answer count, one answer, problem or None)."""
    line_no, up, down, stacks, method = job
    if method == "assign":
        found = answers_by_assignment(up, down, stacks)
        return line_no, len(found), min(found, default=None), None
    played = answers_by_play(up, down, stacks)
    problem = None
    if method == "both":
        other = answers_by_assignment(up, down, stacks)
        if len(other) != len(set(other)) or set(other) != played:
            problem = f"METHODS DISAGREE: play {len(played)}, assign {len(other)}"
    return line_no, len(played), min(played, default=None), problem


def check(data, method="play", sequence=False, expect=None, jobs=1, show=False, out=print):
    """Check the bytes of a puzzle file. Returns True only if everything is right."""
    failures = []  # (line number, message)
    try:
        lines = data.decode("utf-8").split("\n")
    except UnicodeDecodeError as error:
        out(f"FAIL file is not UTF-8: {error}")
        return False
    if lines[-1] == "":
        lines.pop()
    lines = [line[:-1] if line.endswith("\r") else line for line in lines]

    work, first_number, first_puzzle = [], {}, {}
    for line_no, line in enumerate(lines, 1):
        try:
            number, up, down, stacks = parse_line(line)
        except ValueError as error:
            failures.append((line_no, str(error)))
            continue
        if sequence and number != line_no:
            failures.append((line_no, f"out of sequence: number {number}, expected {line_no}"))
        if first_number.setdefault(number, line_no) != line_no:
            failures.append((line_no, f"number {number} already used on line {first_number[number]}"))
        key = same_puzzle_key(up, down, stacks)
        if first_puzzle.setdefault(key, line_no) != line_no:
            failures.append((line_no, f"same puzzle as line {first_puzzle[key]}"))
        work.append((line_no, up, down, stacks, method))

    if not lines:
        failures.append((0, "no puzzles in the file"))
    if expect is not None and len(lines) != expect:
        failures.append((0, f"{len(lines)} lines, expected {expect}"))

    if jobs > 1 and len(work) > 1:
        with multiprocessing.Pool(jobs) as pool:
            results = list(pool.imap_unordered(solve, work, chunksize=4))
    else:
        results = [solve(job) for job in work]
    results.sort()

    for line_no, count, answer, problem in results:
        if problem:
            failures.append((line_no, problem))
        if count != 1:
            failures.append((line_no, f"{count} answers, expected exactly 1"))
        if show:
            text = "none" if answer is None else f"Up {answer[0]}  Down {answer[1]}"
            out(f"line {line_no}: {count} answer(s), first: {text}")

    for line_no, message in sorted(failures):
        where = f"line {line_no}: {message}: {lines[line_no - 1]!r}" if line_no else f"file: {message}"
        out(f"FAIL {where}")
    counts = [r[1] for r in results]
    names = {"play": "forward play", "assign": "assignment", "both": "both, compared"}
    out(f"lines read:      {len(lines)}")
    out(f"puzzles checked: {len(counts)} (method: {names[method]})")
    out(f"exactly one:     {counts.count(1)}")
    out(f"no answer:       {counts.count(0)}")
    out(f"more than one:   {sum(c > 1 for c in counts)}")
    out(f"SHA-256:         {hashlib.sha256(data).hexdigest()}")
    out("RESULT: " + (f"FAILED ({len(failures)} problems)" if failures else "PASSED"))
    return not failures


def main(argv=None):
    parser = argparse.ArgumentParser(description="Check that every puzzle has exactly one answer.")
    parser.add_argument("file", help="puzzle file, or - for standard input")
    which = parser.add_mutually_exclusive_group()
    which.add_argument("--both", dest="method", action="store_const", const="both",
                       help="run both methods and demand the same set of answers")
    which.add_argument("--assign", dest="method", action="store_const", const="assign",
                       help="run only the assignment method (default: forward play)")
    parser.add_argument("--sequence", action="store_true", help="numbers must run 1,2,3...")
    parser.add_argument("--expect", type=int, metavar="N", help="the file must hold N puzzles")
    parser.add_argument("--jobs", type=int, default=multiprocessing.cpu_count(), metavar="N")
    parser.add_argument("--show", action="store_true", help="print each count and one answer")
    args = parser.parse_args(argv)
    if args.file == "-":
        data = sys.stdin.buffer.read()
    else:
        with open(args.file, "rb") as handle:
            data = handle.read()
    ok = check(data, args.method or "play", args.sequence, args.expect, args.jobs, args.show)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
