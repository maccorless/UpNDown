"""Groups done the short way give what each play gives as a position of its own."""
import sys, os; sys.path.insert(0, os.path.dirname(__file__)); sys.argv = ['x'] + sys.argv[1:]
from fit import *
net = Net.load(a.frm); G = load(glob.glob(a.grp + '/' + a.test_grp), GT, 20000); r = pick(G, torch.randperm(20000, device=dev)[:500])
with torch.no_grad():
    w = net.table()
    if a.rich: net.rows += torch.randn_like(net.rows) * 0.05; w = net.table()
    l, g, j, ok = grp_logits(net, w, r, False); c = r['card'].long()[g, j]; k = r['pile'].long()[g, j]; cards = r['cards'][g].clone(); ar = torch.arange(len(g), device=dev)
    cards[ar, c // 8] &= ~(1 << (c % 8)).to(torch.uint8); top = r['top'][g].clone(); top[ar, k] = c.to(torch.uint8)
    print('largest difference', float((pos_logits(net, w, dict(cards=cards, top=top), False) - l).abs().max()), 'of', len(g))
