#!/usr/bin/env python3
"""Packs ../data into dataset/data: shards joined (at most 100,000 deals a file), compressed with xz, with SHA256SUMS.

  pack.py          writes what is missing or has grown, reads every packed file back and compares it, then lists the sums
Only complete runs of consecutive seeds are joined, so it can be run while the solver is still making more.
"""
import glob
import hashlib
import lzma
import os
import struct

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "dataset", "data")
LIMIT = 100_000
HEAD = "<4s4B2I"

cells = {}
for path in glob.glob(os.path.join(HERE, "..", "data", "standard-h7-m99", "*.upnd")) + glob.glob(os.path.join(HERE, "..", "data", "variants", "*.upnd")):
    with open(path, "rb") as f:
        magic, version, top, hand, moves, first, count = struct.unpack(HEAD, f.read(16))
    cells.setdefault((top, hand), []).append((first, count, path))

os.makedirs(OUT, exist_ok=True)
wanted = set()
for (top, hand), shards in sorted(cells.items()):
    groups = []
    for first, count, path in sorted(shards):
        if groups and first == groups[-1][0] + groups[-1][1] and groups[-1][1] + count <= LIMIT:
            groups[-1][1] += count
            groups[-1][2].append(path)
        else:
            groups.append([first, count, [path]])
    for first, count, paths in groups:
        name = f"m{top}-h{hand}-{first}-{count}.upnd.xz"
        wanted.add(name)
        body = b"".join(open(p, "rb").read()[16:] for p in paths)
        plain = struct.pack(HEAD, b"UPND", 1, top, hand, top - 1, first, count) + body
        target = os.path.join(OUT, name)
        if not os.path.exists(target):
            with open(target + ".part", "wb") as f:
                f.write(lzma.compress(plain, preset=6))
            os.rename(target + ".part", target)
        with lzma.open(target) as f:
            if f.read() != plain:
                raise SystemExit(f"{name} does not hold the data it should")

for old in set(os.listdir(OUT)) - wanted:
    if old.endswith((".upnd.xz", ".part")):
        os.remove(os.path.join(OUT, old))

names = [f"data/{n}" for n in sorted(wanted)] + ["upnd.py", "FORMAT.md", "README.md", "LICENSE-CC-BY-4.0.txt", "LICENSE-MIT.txt"]
root = os.path.join(HERE, "dataset")
with open(os.path.join(root, "SHA256SUMS"), "w") as f:
    for n in names:
        with open(os.path.join(root, n), "rb") as g:
            f.write(f"{hashlib.sha256(g.read()).hexdigest()}  {n}\n")
size = sum(os.path.getsize(os.path.join(root, n)) for n in names)
print(f"{len(wanted)} data files, {size / 1e6:.1f} MB in all")
