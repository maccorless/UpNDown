"""Learns the value network on the GPU, from positions (.pos) and from groups (.grp: all the plays of one position with their values).
Same network and file format as src/net.rs. Nothing here sees more than which cards are held, unseen or gone, and the pile tops."""
import argparse, glob, os, time, subprocess, sys
import numpy as np, torch
import torch.nn.functional as F
A = argparse.ArgumentParser()
for n, d in dict(frm='', out='runs/x.net', d=64, h1=64, h2=32, nb=1, rich=0, chunks=20, np=1, ng=1, bs=6144, gs=1024, lr=5e-4, lr_rows=5e-4, end=0.03, flat=0.3, value=0.3, rank=1.0, beta=4.0,
                 seed=5, every=10, avg=0.0, wd=0.0, act='relu', opt='adam', pos='../brain/runs/pos', grp='runs/grp', test_pos='0079.pos', test_grp='001-0000.grp', pos_after='', mix_y=1, judge_only=0, rel=1, cap=0.0).items():
    A.add_argument('--' + n.replace('_', '-'), type=type(d), default=d)
a = A.parse_args(); dev = torch.device('mps'); torch.manual_seed(a.seed); rng = np.random.default_rng(a.seed)
torch.set_num_threads(1)
D, H1, H2, NB, HEADS = a.d, a.h1, a.h2, a.nb, 8
K = 18 if a.rich else 6; PER = 98 * K + 1; ROWS = 101 * PER; REL = 200 * K + 1; PAD = ROWS; HELP = 0.2

class Bag(torch.autograd.Function):
    """Sums of rows of w: flat row numbers, how many belong to each sum."""
    @staticmethod
    def forward(ctx, w, flat, count):
        off = torch.cumsum(count, 0) - count; ctx.save_for_backward(flat, count); ctx.n = w.shape[0]
        return F.embedding_bag(flat, w, off, mode='sum')
    @staticmethod
    def backward(ctx, g):
        flat, count = ctx.saved_tensors
        return torch.zeros(ctx.n, g.shape[1], device=g.device).index_add_(0, flat, torch.repeat_interleave(g, count, dim=0, output_size=flat.shape[0])), None, None

CARDS = torch.arange(2, 100, device=dev)
def codes(v):
    """[M,112] states -> [M,98] code of cards 2..99 (only meaningful where the card is still in the game)."""
    c = (v[:, 2:100] - 1).clamp(min=0) * 3 + v[:, 12:110]
    if a.rich: c = c * 3 + F.pad(v[:, 2:90], (10, 0))
    return c
def rows_of(v, t):
    m = v[:, 2:100] > 0; idx = t[:, None] * PER + (CARDS - 2) * K + codes(v)
    idx = torch.cat([idx, t[:, None] * PER + PER - 1], 1); m = torch.cat([m, torch.ones_like(m[:, :1])], 1)
    return idx[m], m.sum(1)
def full(w, v, t): return Bag.apply(w, *rows_of(v, t))
def one(v, t, c):
    """Row number of card c (tensor) in view v under top t, PAD where the card is gone or out of range."""
    ok = (c >= 2) & (c <= 99); cc = c.clamp(2, 99); g = lambda x: v.gather(1, x[:, None])[:, 0]
    own, up, dn = g(cc), g(cc + 10), torch.where(cc >= 12, g((cc - 10).clamp(min=0)), 0)
    k = (own - 1).clamp(min=0) * 3 + up
    if a.rich: k = k * 3 + dn
    return torch.where(ok & (own > 0), t * PER + (cc - 2) * K + k, PAD)

class Net:
    def __init__(s):
        r = lambda n, fan: (torch.rand(n, device=dev) - 0.5) * 2 * (2 / fan) ** 0.5 * 1.7
        s.rows = torch.zeros(ROWS, D, device=dev); s.rel = (torch.rand(REL, D, device=dev) - 0.5) * 0.1
        i = 4 * D; one = [r((H1, i), i), torch.zeros(H1, device=dev), r((H2, H1), H1), torch.zeros(H2, device=dev), r((HEADS, H2), H2 * 8), torch.zeros(HEADS, device=dev)]
        s.dense = [x[None].repeat(NB, *[1] * x.dim()) for x in one]; s.link()
    def link(s):
        t = torch.arange(101, device=dev)[:, None]; m = (torch.arange(2, 100, device=dev)[None, :, None] + 100 - t[:, :, None]) * K + torch.arange(K, device=dev)
        s.map = torch.cat([m.reshape(101, -1), torch.full((101, 1), REL - 1, device=dev)], 1).reshape(-1)
        s.params = [s.rows, s.rel] + s.dense
        for p in s.params: p.requires_grad_(True)
    def table(s): return torch.cat([s.rows + s.rel[s.map] if a.rel else s.rows, torch.zeros(1, D, device=dev)])
    def head(s, x, b):
        """Logits from four sums in reading order [M,4,D] and the stage of each."""
        x = x.relu().flatten(1); w1, b1, w2, b2, w3, b3 = s.dense; M = x.shape[0]
        def layer(x, w, bb):
            o = w.shape[1]; y = x @ w.reshape(NB * o, -1).T + bb.reshape(-1)
            return y if NB == 1 else y.view(M, NB, o)[torch.arange(M, device=dev), b]
        return layer(layer(layer(x, w1, b1).relu(), w2, b2).relu(), w3, b3)
    @staticmethod
    def load(path):
        b = np.fromfile(path, np.uint8); h = b[:16].view(np.uint32); nb = max(1, h[3] // 256); assert (h[0], h[1], h[2]) == (D, H1, H2), h
        x = torch.from_numpy(b[16:].view(np.float32).copy()); s = Net(); at = 0; dl = (4 * D * H1 + H1 + H1 * H2 + H2 + H2 * HEADS + HEADS) * int(nb)
        k = K if len(x) == ROWS * D + REL * D + dl else 6; per = 98 * k + 1
        def take(*sh):
            nonlocal at; n = int(np.prod(sh)); y = x[at:at + n].view(*sh); at += n; return y
        rows, rel = take(101, per, D), take(200 * k + 1, D)
        if k != K: up = lambda y, n: torch.cat([y[..., :-1, :].reshape(*y.shape[:-2], n, 6, 1, D).expand(*y.shape[:-2], n, 6, 3, D).reshape(*y.shape[:-2], n * 18, D), y[..., -1:, :]], -2); rows, rel = up(rows, 98), up(rel, 200)
        ds = [[take(H1, 4 * D), take(H1), take(H2, H1), take(H2), take(HEADS, H2), take(HEADS)] for _ in range(nb)]; assert at == len(x)
        while len(ds) < NB: ds.append(ds[0])
        s.rows = rows.reshape(ROWS, D).to(dev); s.rel = rel.to(dev); s.dense = [torch.stack([d[i] for d in ds]).to(dev) for i in range(6)]; s.link(); return s
    def save(s, path, vals=None):
        v = [p.detach().cpu().numpy() for p in (vals or s.params)]
        with open(path + '.tmp', 'wb') as f:
            f.write(np.array([D, H1, H2, HEADS + (256 * NB if NB > 1 else 0)], np.uint32).tobytes()); f.write(v[0].tobytes()); f.write(v[1].tobytes())
            for n in range(NB):
                for x in v[2:]: f.write(x[n].tobytes())
        os.replace(path + '.tmp', path)

BIT = torch.arange(8, device=dev, dtype=torch.uint8)
def states(raw):
    """[M,32] bytes of (hand, unseen) -> up and down views [2,M,112]."""
    b = ((raw[:, :, None] >> BIT) & 1).view(raw.shape[0], 2, 128); up = b[:, 0, :112].long() + 2 * b[:, 1, :112].long(); dn = torch.zeros_like(up); dn[:, :102] = up[:, :102].flip(1); return torch.stack([up, dn])
def seen(top): return torch.cat([top[..., :2], 101 - top[..., 2:]], -1)
def order(top):
    x = (top[:, 0] > top[:, 1]).long(); y = (top[:, 2] < top[:, 3]).long(); return torch.stack([x, 1 - x, 2 + y, 3 - y], 1)
def stage(left): return (left * NB // 99).clamp(max=NB - 1)
def flipped(o): return torch.where((torch.rand(o.shape[0], 1, device=dev) < 0.5), o[:, [2, 3, 0, 1]], o)
def read_order(x, o): return x.gather(1, o[:, :, None].expand(-1, -1, D))

def pos_logits(net, w, r, flip):
    v = states(r['cards']); top = r['top'].long(); M = top.shape[0]; t = seen(top)
    x = full(w, torch.cat([v[0], v[0], v[1], v[1]]), t.T.reshape(-1)).view(4, M, D).transpose(0, 1); o = order(top)
    return net.head(read_order(x, flipped(o) if flip else o), stage((v[0] > 0).sum(1)))
def grp_logits(net, w, r, flip):
    v = states(r['cards']); top = r['top'].long(); B = top.shape[0]; t = seen(top)
    ok = torch.arange(6, device=dev)[None] < r['n'].long()[:, None]; g, j = ok.nonzero(as_tuple=True); M = g.shape[0]
    c = r['card'].long()[g, j]; k = r['pile'].long()[g, j]; vc = torch.stack([c, 101 - c]); s = (k >= 2).long(); ar = torch.arange(M, device=dev)
    after = v[:, g].clone(); after[0, ar, vc[0]] = 0; after[1, ar, vc[1]] = 0
    # Rows that change in the piles the card was not played on: its own, and those of its neighbours ten away.
    neg, pos = [], []
    for p in range(4):
        q = p // 2; tt = t[g, p]; vv, aa = v[q][g], after[q]; near = [vc[q] - 10] + ([vc[q] + 10] if a.rich else [])
        neg.append(torch.stack([one(vv, tt, z) for z in [vc[q]] + near], 1)); pos.append(torch.stack([one(aa, tt, z) for z in near], 1))
    neg, pos = torch.stack(neg, 1), torch.stack(pos, 1); (f1, n1), (f2, n2) = rows_of(torch.cat([v[0], v[0], v[1], v[1]]), t.T.reshape(-1)), rows_of(after[s, ar], vc[s, ar])
    full_ = lambda x: torch.full((M * 4,), x.shape[2], device=dev, dtype=n1.dtype)
    z = Bag.apply(w, torch.cat([f1, f2, neg.reshape(-1), pos.reshape(-1)]), torch.cat([n1, n2, full_(neg), full_(pos)]))
    base, f, lose, gain = z.split([4 * B, M, 4 * M, 4 * M]); x = base.view(4, B, D).transpose(0, 1)[g] + gain.view(M, 4, D) - lose.view(M, 4, D)
    x = torch.where(F.one_hot(k, 4).bool()[:, :, None], f[:, None], x); nt = top[g].clone(); nt[ar, k] = c; o = order(nt)
    if flip: o = torch.where((torch.rand(B, 1, device=dev) < 0.5)[g], o[:, [2, 3, 0, 1]], o)
    return net.head(read_order(x, o), stage((after[0] > 0).sum(1))), g, j, ok

PT = np.dtype([('cards', 'u1', 32), ('top', 'u1', 4), ('y', 'f4', 8), ('z', 'u1', 12)]); GT = np.dtype([('cards', 'u1', 32), ('top', 'u1', 4), ('n', 'u1'), ('pick', 'u1'), ('card', 'u1', 6), ('pile', 'u1', 6), ('e', '<u2', (6, 8)), ('y', '<u2', 8), ('z', 'u1', 14)])
assert PT.itemsize == 80 and GT.itemsize == 176
def load(files, ty, most=None):
    if not files: return None
    x = np.concatenate([np.fromfile(f, ty)[:most] for f in files]); o = {}
    for k in ty.names:
        if k == 'z': continue
        y = x[k]; y = np.square(y.astype(np.float32) / 65535) if y.dtype == np.uint16 else y; o[k] = torch.from_numpy(np.ascontiguousarray(y)).to(dev)
    return o
def pick(d, i): return {k: x[i] for k, x in d.items()}
bce = lambda l, y: F.binary_cross_entropy_with_logits(l, y, reduction='none')
WH = torch.tensor([1.] + [HELP] * 7, device=dev)

def pos_loss(net, w, r): l = pos_logits(net, w, r, True); return (bce(l, r['y']) * WH).sum(1).mean(), bce(l[:, 0], r['y'][:, 0]).mean()
def grp_loss(net, w, r):
    l, g, j, ok = grp_logits(net, w, r, True); e = r['e'][g, j]; picked = r['pick'].long()[g] == j
    y = torch.where(picked[:, None], r['y'][g], e) if a.mix_y else e; wt = torch.where(picked, 1.0, a.value)
    v = ((bce(l, y) * WH).sum(1) * wt).sum()
    big = -1e9; lp = torch.full(ok.shape, big, device=dev).index_put((g, j), a.beta * F.logsigmoid(l[:, 0])); lt = torch.full(ok.shape, big, device=dev).index_put((g, j), a.beta * e[:, 0].clamp(min=1e-6).log())
    sp, st = lp.log_softmax(1), lt.log_softmax(1); kl = torch.where(ok, st.exp() * (st - sp), 0.).sum(1); rk = (kl * r['e'][:, :, 0].amax(1)).sum()
    return (v + a.rank * rk) / g.shape[0], rk / ok.shape[0]
@torch.no_grad()
def judge(net, tp, tg):
    w = net.table(); n = len(tp['top']); s = 0.
    for i in range(0, n, 8192): r = pick(tp, slice(i, i + 8192)); s += bce(pos_logits(net, w, r, False)[:, 0], r['y'][:, 0]).sum()
    m = len(tg['top']); ex = lost = came = 0.
    for i in range(0, m, 2048):
        r = pick(tg, slice(i, i + 2048)); l, g, j, ok = grp_logits(net, w, r, False); y = r['e'][g, j, 0]; yy = y.clamp(1e-7, 1 - 1e-6); x = bce(l[:, 0], y) - bce(torch.logit(yy), y)
        ex += torch.zeros(ok.shape[0], device=dev).index_add_(0, g, x / r['n'][g].float()).sum(); pk = r['pick'].long()[g] == j; came += (bce(l[:, 0], r['y'][g, 0]) * pk).sum(); p = l.sigmoid(); val = p[:, 0] + 0.01 * p[:, 1:].mean(1)
        b = torch.full(ok.shape, -1., device=dev).index_put((g, j), val).argmax(1); lost += (r['e'][:, :, 0].amax(1) - r['e'][torch.arange(len(b), device=dev), b, 0]).sum()
    return float(s) / n, float(ex) / m, float(lost) / m * 1e3, float(came) / m

def main():
    net = Net.load(a.frm) if a.frm else Net(); fs = lambda d, e, t: [f for f in sorted(glob.glob(d + '/*' + e)) if not f.endswith(t)]
    pf = [f for f in fs(a.pos, '.pos', a.test_pos) if os.path.basename(f) > a.pos_after]; gf = fs(a.grp, '.grp', a.test_grp)
    tp = load(glob.glob(a.pos + '/*' + a.test_pos), PT, 300_000); tg = load(glob.glob(a.grp + '/' + a.test_grp), GT, 150_000)
    print(' '.join(sys.argv[1:]), '| files', len(pf), len(gf), flush=True); print('0 pos %.5f plays %.5f lost %.3f fresh %.5f' % judge(net, tp, tg), flush=True)
    if a.judge_only: return
    rng.shuffle(pf); rng.shuffle(gf); m = [torch.zeros_like(p) for p in net.params]; v = [torch.zeros_like(p) for p in net.params]; t = 0; spent = 0.; avg = None; cnt = 0; tot = a.chunks
    for c in range(tot):
        P = load([pf[(c * a.np + i) % len(pf)] for i in range(a.np)], PT); G = load([gf[(c * a.ng + i) % len(gf)] for i in range(a.ng)], GT); t0 = time.time()
        jobs = []
        if P: n = len(P['top']); o = torch.randperm(n, device=dev); jobs += [(0, o[i:i + a.bs]) for i in range(0, n - a.bs + 1, a.bs)]
        if G: n = len(G['top']); o = torch.randperm(n, device=dev); jobs += [(1, o[i:i + a.gs]) for i in range(0, n - a.gs + 1, a.gs)]
        L = [torch.zeros((), device=dev), torch.zeros((), device=dev)]; N = [0, 0]
        for q, z in enumerate(rng.permutation(len(jobs))):
            f = (c + q / len(jobs)) / tot; cool = 1. if f < a.flat else a.end ** ((f - a.flat) / (1 - a.flat)); kind, i = jobs[z]
            w = net.table(); loss, show = (grp_loss if kind else pos_loss)(net, w, pick(G if kind else P, i)); loss.backward(); L[kind] += show.detach(); N[kind] += 1; t += 1
            with torch.no_grad():
                c1, c2 = 1 - 0.9 ** t, 1 - 0.999 ** t
                for h, p in enumerate(net.params):
                    lr = cool * (a.lr if h > 1 else a.lr_rows if h == 0 else a.lr_rows * 0.3); m[h].mul_(0.9).add_(p.grad, alpha=0.1); v[h].mul_(0.999).addcmul_(p.grad, p.grad, value=0.001)
                    p.addcdiv_(m[h] / c1, (v[h] / c2).sqrt_().add_(1e-8), value=-lr); p.grad = None
                    if a.wd and h < 2: p.mul_(1 - lr * a.wd)
                if a.avg and f > 1 - a.avg and q % 20 == 0:
                    cnt += 1
                    if avg is None: avg = [p.detach().clone() for p in net.params]
                    else:
                        for x, p in zip(avg, net.params): x.lerp_(p, 1 / cnt)
            if q % 50 == 49: torch.mps.synchronize()
        torch.mps.synchronize(); spent += time.time() - t0
        if c + 1 == tot or (c + 1) % a.every == 0:
            if c + 1 == tot and avg:
                print('last weights: pos %.5f plays %.5f lost %.3f fresh %.5f; averaged:' % judge(net, tp, tg), flush=True)
                with torch.no_grad():
                    for x, p in zip(avg, net.params): p.copy_(x)
            j = judge(net, tp, tg); net.save(a.out); print('%d learn %.4f %.4f | pos %.5f plays %.5f lost %.3f fresh %.5f | %.1fm %.1fGB' % (c + 1, float(L[0]) / max(1, N[0]), float(L[1]) / max(1, N[1]), *j, spent / 60, torch.mps.driver_allocated_memory() / 1e9), flush=True)
if __name__ == "__main__": main()
