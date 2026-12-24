#!/usr/bin/env python3
"""Writes results/tables.md from the data: winnability by deck and hand, smallest winning hand, and the nesting check."""
import collections
import glob
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "dataset"))
from upnd import records  # noqa: E402


def tail(k, n, p):
    """P(X >= k) for a binomial X."""
    if k <= 0:
        return 1.0
    if p <= 0:
        return 0.0
    if p >= 1:
        return 1.0
    a, b, c = math.lgamma(n + 1), math.log(p), math.log1p(-p)
    return min(1.0, math.fsum(math.exp(a - math.lgamma(i + 1) - math.lgamma(n - i + 1) + i * b + (n - i) * c) for i in range(k, n + 1)))


def solve(f):
    """The p in 0..1 where the rising function f crosses 0."""
    lo, hi = 0.0, 1.0
    for _ in range(60):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if f(mid) < 0 else (lo, mid)
    return lo


def interval(won, lost, open_):
    """Clopper-Pearson at 95%, two-sided. Undecided deals count as lost for the lower end and as won for the upper end."""
    n = won + lost + open_
    top = won + open_
    low = 0.0 if won == 0 else 0.025 ** (1 / n) if won == n else solve(lambda p: tail(won, n, p) - 0.025)
    high = 1.0 if top == n else 1 - 0.025 ** (1 / n) if top == 0 else solve(lambda p: tail(top + 1, n, p) - 0.975)
    return low, high


def percent(x, up):
    """Rounded outwards, so the printed interval is never narrower than the real one."""
    places = 5 if 0 < x < 0.0001 or 0.9999 < x < 1 else 2
    scale = 10 ** (places + 2)
    return f"{(math.ceil if up else math.floor)(x * scale - (1e-9 if up else -1e-9)) / scale * 100:.{places}f}%"


cells = collections.defaultdict(dict)
for path in glob.glob(os.path.join(HERE, "..", "data", "variants", "*.upnd")) + glob.glob(os.path.join(HERE, "..", "data", "standard-h7-m99", "*.upnd")):
    for r in records(path):
        cells[r.max_card, r.hand][r.seed] = r.result

out = ["| Cards | Hand | Deals | Won | Proven unwinnable | Undecided | Winnable, 95% interval |", "|---|---|---|---|---|---|---|"]
for (top, hand), deals in sorted(cells.items()):
    c = collections.Counter(deals.values())
    low, high = interval(c["won"], c["unwinnable"], c["undecided"])
    out.append(f"| 2 to {top} | {hand} | {len(deals):,} | {c['won']:,} | {c['unwinnable']:,} | {c['undecided']:,} | {percent(low, False)} to {percent(high, True)} |")

out += ["", "Smallest hand that wins (5 to 6 means one of these), over the deals that every hand size listed was run on:", ""]
clashes = pairs = 0
for top in sorted({t for t, _ in cells}):
    hands = sorted(h for t, h in cells if t == top)
    for small in hands:
        for large in hands:
            if small < large:
                for seed, result in cells[top, small].items():
                    if result == "won" and seed in cells[top, large]:
                        pairs += 1
                        clashes += cells[top, large][seed] == "unwinnable"
    used = [h for h in hands if len(cells[top, h]) >= 500]  # a smaller cell would shrink the comparison to its few deals
    common = set.intersection(*(set(cells[top, h]) for h in used))
    smallest = collections.Counter()
    for seed in common:
        won = [h for h in used if cells[top, h][seed] == "won"]
        lost = [h for h in used if cells[top, h][seed] == "unwinnable"]
        # The smallest winning hand lies above every unwinnable one and is at most the first won one.
        low, high = max(lost, default=0) + 1, min(won, default=None)
        smallest["not settled" if high is None else f"{high}" if low == high else f"{low} to {high}"] += 1
    out.append(f"- 2 to {top}, {len(common):,} deals, hands {', '.join(map(str, used))} run: "
               + ", ".join(f"hand {k}: {v:,}" for k, v in sorted(smallest.items())))
out += ["", f"Nesting check: a deal won with one hand must not be unwinnable with a larger one. Pairs looked at {pairs:,}, clashes {clashes}."]
text = "\n".join(out) + "\n"
with open(os.path.join(HERE, "results", "tables.md"), "w") as f:
    f.write(text)
print(text)
