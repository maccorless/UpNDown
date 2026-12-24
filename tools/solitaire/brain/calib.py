#!/usr/bin/env python3
"""Shown chance of winning against real wins, from files written by bin/calib.rs: calib.py file [file...]
Margins are 95% and count games, not decisions (the decisions of one game share its result)."""
import sys, math, collections
G = {}
for f in sys.argv[1:]:
    for l in open(f):
        g, left, v, w = l.split(); G.setdefault((f, g), []).append((int(left), float(v), int(w)))
def row(name, pick):
    n = 0; per = []
    for g in G.values():
        x = [(v, w) for i, (l, v, w) in enumerate(g) if pick(i, l, v)]
        if x: n += len(x); per.append((len(x), sum(a for a, _ in x), sum(b for _, b in x)))
    if not n: return
    s, r = sum(p[1] for p in per) / n, sum(p[2] for p in per) / n
    m = lambda f, c: 196 * math.sqrt(sum((f(p) - c * p[0]) ** 2 for p in per)) / n
    print(f'{name:>16} {n:7d} decisions {len(per):5d} games | shown {100*s:5.1f} won {100*r:5.1f} (+-{m(lambda p: p[2], r):.1f}) | shown minus won {100*(s-r):+5.1f} (+-{m(lambda p: p[1]-p[2], s-r):.1f})')
print(len(G), 'games, won %.2f%%' % (100 * sum(g[0][2] for g in G.values()) / len(G)))
row('first play', lambda i, l, v: i == 0)
for b in range(10): row(f'shown {10*b}-{10*b+10}%', lambda i, l, v: b == min(9, int(v * 10)))
for a, b in ((81, 98), (61, 80), (41, 60), (21, 40), (11, 20), (1, 10)): row(f'{a}-{b} left', lambda i, l, v: a <= l <= b)
