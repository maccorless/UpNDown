"""Two saved bench runs compared on the deals both played: python3 pairs.py a b"""
import sys, math
def read(f): return {int(v[0]): (int(v[1]) == 0, int(v[1]), float(v[2]) if len(v) > 2 else None) for v in (l.split() for l in open(f))}
def mean(x): n = len(x); m = sum(x) / n; return m, 1.96 * math.sqrt(sum((v - m) ** 2 for v in x) / n / n)
a, b = map(read, sys.argv[1:3]); k = sorted(a.keys() & b.keys()); n = len(k)
print("%d deals: %.2f%% -> %.2f%%, change %+.2f (+-%.2f)" % (n, *(100 * v for v in (mean([a[i][0] for i in k])[0], mean([b[i][0] for i in k])[0], *mean([b[i][0] - a[i][0] for i in k])))))
if all(x[i][2] is not None for x in (a, b) for i in k):
    f = lambda x, i: x[i][0] - x[i][2]
    print("  luck taken out: %.2f%% -> %.2f%%, change %+.2f (+-%.2f)" % tuple(100 * v for v in (mean([f(a, i) for i in k])[0], mean([f(b, i) for i in k])[0], *mean([f(b, i) - f(a, i) for i in k]))))
