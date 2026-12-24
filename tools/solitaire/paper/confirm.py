#!/usr/bin/env python3
"""Asks the second solver (../checker/check) about deals the first one settled, one process, one thread.

  confirm.py standard [N] [SAMPLE_SEED]   a random sample of the million; the second solver must find its own win
  confirm.py unwinnable HAND:MAX...       every deal recorded unwinnable in ../data/variants; full search, no beam
  confirm.py plain HAND:MAX...            the same with exact duplicates as the only thing left out (no pruning rule)
  confirm.py lines [N] [SAMPLE_SEED]      a random sample of the million's lines as text, for replay.ts
  confirm.py report                       counts from the results kept in results/

Answers are appended to results/*.csv as they come (seed,hand,max,first solver,second solver,positions), so a stopped run goes on.
"""
import collections
import glob
import os
import random
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "dataset"))
from upnd import deck_of, follow, plays_of, records  # noqa: E402

CHECK = os.path.join(HERE, "..", "checker", "check")
DATA = os.path.join(HERE, "..", "data")


def ask(todo, out, options, lines=False):
    """todo: [(seed, hand, max, claim)] of one hand and deck. Returns the seeds left undecided."""
    if not todo:
        return []
    _, hand, top, _ = todo[0]
    decks = [deck_of(t[0], top) for t in todo]
    p = subprocess.Popen([CHECK, "--lo", "2", "--hi", str(top), "--hand", str(hand), "--mem", "1400", *options],
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    undecided = []
    with open(out, "a") as f:
        for t, deck in zip(todo, decks):
            p.stdin.write(" ".join(map(str, deck)) + "\n")
            p.stdin.flush()
            words = p.stdout.readline().split()
            answer = words[0]
            if answer == "undecided" and lines:
                undecided.append(t)
                continue
            if answer == "won" and lines:
                line = [tuple(map(int, x.split("@"))) for x in words[-1].removeprefix("line=").split(",")]
                follow(deck, hand, top, line)
            f.write(f"{t[0]},{hand},{top},{t[3]},{answer},{words[2].removeprefix('nodes=')}\n")
            f.flush()
            if answer not in (t[3], "undecided"):
                print("DISAGREEMENT", t, " ".join(words), flush=True)
    p.stdin.close()
    if p.wait():
        raise SystemExit("the checker failed")
    return undecided


def done(path):
    return {tuple(map(int, l.split(",")[:3])) for l in open(path)} if os.path.exists(path) else set()


def standard(n, sample_seed):
    out = os.path.join(HERE, "results", "standard.csv")
    seeds = sorted(random.Random(sample_seed).sample(range(1_000_000_000, 1_001_000_000), n))
    claim = {}
    for path in glob.glob(os.path.join(DATA, "standard-h7-m99", "*.upnd")):
        claim.update((r.seed, r.result) for r in records(path))
    seen = done(out)
    todo = [(s, 7, 99, claim[s]) for s in seeds if (s, 7, 99) not in seen]
    for width in (300, 3000, 30000, 300000):
        left = ask(todo, out, ["--mode", "pruned", "--beam", str(width), "--beam-only"], lines=True)
        print(f"beam {width}: asked {len(todo)}, undecided {len(left)}", flush=True)
        todo = left


def lines(n, sample_seed):
    wanted = set(random.Random(sample_seed).sample(range(1_000_000_000, 1_001_000_000), n))
    print("seed,hand,max,result,line")
    for path in sorted(glob.glob(os.path.join(DATA, "standard-h7-m99", "*.upnd"))):
        for r in records(path):
            if r.seed in wanted:
                print(f"{r.seed},{r.hand},{r.max_card},{r.result}," + " ".join(f"{c}@{p}" for c, p in plays_of(r)))


def unwinnable(cells, plain):
    out = os.path.join(HERE, "results", "plain.csv" if plain else "unwinnable.csv")
    seen = done(out)
    for cell in cells:
        hand, top = map(int, cell.split(":"))
        todo = [(r.seed, hand, top, r.result) for path in sorted(glob.glob(os.path.join(DATA, "variants", f"h{hand}-m{top}-*.upnd")))
                for r in records(path) if r.result == "unwinnable" and (r.seed, hand, top) not in seen]
        ask(todo, out, ["--mode", "plain" if plain else "pruned", "--disk", "0"])
        print(f"hand {hand}, 2 to {top}: asked {len(todo)}", flush=True)


def report():
    for path in [os.path.join(HERE, "results", f"{name}.csv") for name in ("standard", "unwinnable", "plain")]:
        count = collections.Counter(tuple(map(int, l.split(",")[2:0:-1])) + tuple(l.split(",")[3:5]) for l in open(path))
        print(os.path.basename(path))
        for (top, hand, first, second), n in sorted(count.items()):
            print(f"  2 to {top}, hand {hand}: first solver {first}, second solver {second}: {n}")


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["standard"]:
        standard(int(a[1]) if len(a) > 1 else 3000, int(a[2]) if len(a) > 2 else 20261222)
    elif a[:1] in (["unwinnable"], ["plain"]) and len(a) > 1:
        unwinnable(a[1:], a[0] == "plain")
    elif a[:1] == ["lines"]:
        lines(int(a[1]) if len(a) > 1 else 2500, int(a[2]) if len(a) > 2 else 20261223)
    elif a == ["report"]:
        report()
    else:
        raise SystemExit(__doc__)
