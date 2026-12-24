// The checking solver for UpNDown solitaire with the draw order known. It is deliberately separate from the main solver.
//
// The rules (packages/engine/src): cards lo..hi, four piles, two ascending from lo-1 and two descending from hi+1. A card goes on
// an ascending pile when it is higher than the top or exactly 10 lower, and on a descending pile when it is lower or exactly 10
// higher. Every play is followed by one refill from the front of the draw pile. The game is won when every card is played.
//
// The search is a sweep, one layer per card played. Layer k holds every distinct position reachable by playing k cards. After k
// plays the cards dealt so far are always the first min(k + H, N) of the deck, so a position is exactly (hand, tops). It is
// stored whole in 128 bits, never as a hash, and duplicates are removed by sorting and comparing the whole key.
//   Layer N not empty: won.  A layer empty before N, with nothing ever left out: unwinnable.  Anything else: undecided.
//
// Mode "plain" leaves out nothing but exact duplicates (and the order within each pair of like piles, which are interchangeable).
//
// Mode "pruned" also uses two rules. U is the set of cards not yet played (hand and draw pile).
//  1. Dead card. Let m be the lowest top an ascending pile with top t could ever show if every card of U could be played on it at
//     any time. This allows more than the real game does. m starts at t and falls while U holds m-10, or holds both y and y+10 with
//     m-10 < y < m (go up to y+10, then back to y). When neither holds, no lower top can be reached: a step down goes from r >= m
//     to r-10, and r is m, or a card of U above m, or t itself, whose step was tried first; each case is excluded. A card can only
//     go on the pile if it can become its top, so a card below m never can. Likewise M for the descending piles. If a card of U is below m of
//     both ascending piles and above M of both descending piles, it can never be played, so the position cannot be won.
//  2. Dominance. Take two positions of one layer with the same hand (so the same U). An ascending top x is as good as y when
//     x = y, or x < y and either y-10 is not in U or x < y-10. Any card that goes on y then goes on x: a card above y is above x,
//     and the card y-10, if there is one, is above x. After it both tops are equal. The relation stays true as U shrinks. The
//     same holds, mirrored, for descending tops. If every top of P is as good as its partner in Q, P can copy any winning
//     line of Q play by play, so Q can be left out while P is kept. The relation is transitive and only equal positions
//     dominate each other, so every position left out is dominated by one that is kept.
//
// A beam (--beam W) keeps only the W most promising positions of a layer. It is only for finding wins: once it has
// left anything out, the answer can be "won" (with a line, checked move by move) or "undecided", never "unwinnable".
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <unistd.h>

typedef unsigned __int128 u128;
typedef uint32_t u32;
typedef uint64_t u64;

// Card values are stored less lo-1: cards 1..N, ascending base 0, descending base N+1.
// Key: hand bitmap (bit v = card v) above 28 bits of tops: asc low, asc high, desc low, desc high.
#define TOPBITS 28
#define BIT(v) ((u128)1 << (v))
#define MAXN 99
typedef struct { int a[2], d[2]; } Tops;

static int H = 7, LO = 2, HI = 99, N, pruned = 0;
static int deck[MAXN];
static u128 *arena; static size_t arenaCap;
static u64 diskCap = (u64)4 << 30;

static void die(const char *m) { fprintf(stderr, "check: %s\n", m); exit(2); }

static u128 pack(u128 hand, Tops t) {
  if (t.a[0] > t.a[1]) { int x = t.a[0]; t.a[0] = t.a[1]; t.a[1] = x; }
  if (t.d[0] > t.d[1]) { int x = t.d[0]; t.d[0] = t.d[1]; t.d[1] = x; }
  return hand << TOPBITS | (u128)((u32)t.a[0] << 21 | (u32)t.a[1] << 14 | (u32)t.d[0] << 7 | (u32)t.d[1]);
}
static Tops topsOf(u128 s) {
  u32 b = (u32)s;
  return (Tops){{(int)(b >> 21 & 127), (int)(b >> 14 & 127)}, {(int)(b >> 7 & 127), (int)(b & 127)}};
}
static u128 handOf(u128 s) { return s >> TOPBITS; }
static int lowest(u128 m) { u64 l = (u64)m; return l ? __builtin_ctzll(l) : 64 + __builtin_ctzll((u64)(m >> 64)); }

static int okAsc(int c, int top) { return c > top || c == top - 10; }
static int okDesc(int c, int top) { return c < top || c == top + 10; }

// ---------- pruning rules (mode "pruned" only) ----------
static int has(u128 U, int v) { return v >= 1 && v <= N && (U >> v & 1); }
static int lowestAsc(int t, u128 U) {
  int m = t;
  for (;;) {
    if (has(U, m - 10)) { m -= 10; continue; }
    int y = m - 9;
    while (y < m && !(has(U, y) && has(U, y + 10))) y++;
    if (y >= m) return m;
    m = y;
  }
}
static int highestDesc(int t, u128 U) {
  int m = t;
  for (;;) {
    if (has(U, m + 10)) { m += 10; continue; }
    int y = m + 9;
    while (y > m && !(has(U, y) && has(U, y - 10))) y--;
    if (y <= m) return m;
    m = y;
  }
}
static int hasDeadCard(Tops t, u128 U) {
  int m = lowestAsc(t.a[0], U), m2 = lowestAsc(t.a[1], U), M = highestDesc(t.d[0], U), M2 = highestDesc(t.d[1], U);
  if (m2 < m) m = m2;
  if (M2 > M) M = M2;
  for (int c = M + 1; c < m; c++) if (has(U, c)) return 1;
  return 0;
}
static int ascAsGood(int x, int y, u128 U) { return x == y || (x < y && (!has(U, y - 10) || x < y - 10)); }
static int descAsGood(int x, int y, u128 U) { return x == y || (x > y && (!has(U, y + 10) || x > y + 10)); }
static int dominates(Tops p, Tops q, u128 U) {
  return ((ascAsGood(p.a[0], q.a[0], U) && ascAsGood(p.a[1], q.a[1], U)) || (ascAsGood(p.a[0], q.a[1], U) && ascAsGood(p.a[1], q.a[0], U)))
      && ((descAsGood(p.d[0], q.d[0], U) && descAsGood(p.d[1], q.d[1], U)) || (descAsGood(p.d[0], q.d[1], U) && descAsGood(p.d[1], q.d[0], U)));
}

// ---------- sorting ----------
static u64 rngState = 88172645463325252ull;
static u64 rnd(void) { rngState ^= rngState << 13; rngState ^= rngState >> 7; rngState ^= rngState << 17; return rngState; }
static void sortKeys(u128 *x, size_t n) {
  while (n > 24) {
    u128 p = x[rnd() % n];
    size_t i = 0, j = n - 1;
    for (;;) {
      while (x[i] < p) i++;
      while (x[j] > p) j--;
      if (i >= j) break;
      u128 t = x[i]; x[i] = x[j]; x[j] = t; i++; j--;
    }
    // x[0..i) <= p <= x[i..n)
    if (i == 0) i = 1;
    if (i < n - i) { sortKeys(x, i); x += i; n -= i; } else { sortKeys(x + i, n - i); n = i; }
  }
  for (size_t i = 1; i < n; i++) { u128 v = x[i]; size_t j = i; while (j && x[j - 1] > v) { x[j] = x[j - 1]; j--; } x[j] = v; }
}

// Sorts, removes exact duplicates and, in pruned mode, dominated positions. Returns how many are left.
static size_t compact(u128 *x, size_t n, u128 undrawn) {
  if (!n) return 0;
  sortKeys(x, n);
  size_t out = 1;
  for (size_t i = 1; i < n; i++) if (x[i] != x[out - 1]) x[out++] = x[i];
  if (!pruned) return out;
  n = out; out = 0;
  for (size_t i = 0; i < n;) {
    size_t e = i + 1;
    while (e < n && handOf(x[e]) == handOf(x[i])) e++;
    u128 U = handOf(x[i]) | undrawn;
    size_t start = out;
    for (size_t j = i; j < e; j++) {
      u128 s = x[j]; Tops t = topsOf(s);
      int gone = 0;
      for (size_t k = start; k < out && !gone; k++) gone = dominates(topsOf(x[k]), t, U);
      if (gone) continue;
      size_t w = start;
      for (size_t k = start; k < out; k++) if (!dominates(t, topsOf(x[k]), U)) x[w++] = x[k];
      x[w++] = s; out = w;
    }
    i = e;
  }
  return out;
}

// ---------- beam ----------
// Lower is better: how far the piles have moved, less ten for each backward 10 a pile could still take.
static int cost(u128 s, u128 undrawn) {
  Tops t = topsOf(s); u128 h = handOf(s), U = h | undrawn;
  int c = 4 * (t.a[0] + t.a[1] + 2 * (N + 1) - t.d[0] - t.d[1]);
  for (int i = 0; i < 2; i++) {
    c -= has(h, t.a[i] - 10) ? 30 : has(U, t.a[i] - 10) ? 10 : 0;
    c -= has(h, t.d[i] + 10) ? 30 : has(U, t.d[i] + 10) ? 10 : 0;
  }
  // Cards in hand that make a pair 10 apart can be played as a pair on either kind of pile.
  c -= 12 * (__builtin_popcountll((u64)(h & h >> 10)) + __builtin_popcountll((u64)((h & h >> 10) >> 64)));
  // Cards that no longer fit in the open gap of either kind of pile.
  for (u128 r = h; r; r &= r - 1) { int v = lowest(r); if (v < t.a[0] && v > t.d[1]) c += 40; }
  return c + 2000;
}
static size_t keepBest(u128 *x, size_t n, size_t width, u128 undrawn) {
  static size_t count[4096];
  memset(count, 0, sizeof count);
  for (size_t i = 0; i < n; i++) { int c = cost(x[i], undrawn); count[c < 0 ? 0 : c > 4095 ? 4095 : c]++; }
  size_t sum = 0; int limit = 0;
  while (limit < 4096 && sum + count[limit] <= width) sum += count[limit++];
  size_t atLimit = width - sum, out = 0;
  for (size_t i = 0; i < n; i++) {
    int c = cost(x[i], undrawn); c = c < 0 ? 0 : c > 4095 ? 4095 : c;
    if (c < limit || (c == limit && atLimit && atLimit--)) x[out++] = x[i];
  }
  return out;
}

// ---------- the sweep ----------
enum { UNDECIDED, WON, UNWINNABLE };
typedef struct { int answer, reached; u64 nodes, peak; int hasLine; int card[MAXN], pile[MAXN]; } Result;

static u128 dealtAfter(int k) { u128 m = 0; for (int i = 0; i < k + H && i < N; i++) m |= BIT(deck[i]); return m; }

// Works back from the winning position through the saved layers, then replays the line forwards with the rules.
static int findLine(FILE *f, const u64 *at, const u64 *size, u128 goal, Result *r) {
  static u128 buf[1 << 14];
  u128 path[MAXN + 1]; path[N] = goal;
  for (int k = N - 1; k >= 0; k--) {
    u128 target = path[k + 1], next = k + H < N ? BIT(deck[k + H]) : 0;
    int found = 0;
    if (fseeko(f, (off_t)(at[k] * 16), SEEK_SET)) return 0;
    for (u64 left = size[k]; left && !found;) {
      size_t n = left < (1 << 14) ? left : (1 << 14);
      if (fread(buf, 16, n, f) != n) return 0;
      left -= n;
      for (size_t i = 0; i < n && !found; i++) {
        u128 h = handOf(buf[i]), want = handOf(target) & ~next, gone = h & ~want;
        if ((want & ~h) || !gone || (gone & (gone - 1))) continue;
        int c = lowest(gone);
        for (int p = 0; p < 4 && !found; p++) {
          Tops t = topsOf(buf[i]); int *top = p < 2 ? &t.a[p] : &t.d[p - 2];
          if (!(p < 2 ? okAsc(c, *top) : okDesc(c, *top))) continue;
          *top = c;
          if (pack((h & ~BIT(c)) | next, t) == target) { found = 1; path[k] = buf[i]; r->card[k] = c; }
        }
      }
    }
    if (!found) die("internal: a position has no parent in the layer before it");
  }
  int top[4] = {0, 0, N + 1, N + 1}; u128 hand = dealtAfter(0);
  for (int k = 0; k < N; k++) {
    int c = r->card[k], ok = 0;
    if (!(hand >> c & 1)) die("internal: the line plays a card that is not in hand");
    hand &= ~BIT(c); if (k + H < N) hand |= BIT(deck[k + H]);
    for (int p = 0; p < 4 && !ok; p++) {
      if (!(p < 2 ? okAsc(c, top[p]) : okDesc(c, top[p]))) continue;
      int old = top[p]; top[p] = c;
      if (pack(hand, (Tops){{top[0], top[1]}, {top[2], top[3]}}) == path[k + 1]) { ok = 1; r->pile[k] = p; } else top[p] = old;
    }
    if (!ok) die("internal: the line breaks the rules");
  }
  if (hand) die("internal: the line leaves cards");
  return 1;
}

static int verbose = 0;
static Result sweep(size_t width) {
  Result r = {0};
  int leftOut = 0;                       // set when the beam drops anything: "unwinnable" is then impossible
  u64 at[MAXN + 1], size[MAXN + 1], written = 0;
  FILE *f = diskCap ? tmpfile() : NULL;  // unlinked at once, so it goes when the process does
  u128 *cur = arena; size_t n = 1;
  cur[0] = pack(dealtAfter(0), (Tops){{0, 0}, {N + 1, N + 1}});
  for (int k = 0;; k++) {
    // Here cur[0..n) is layer k.
    r.nodes += n; r.reached = k; if (n > r.peak) r.peak = n;
    if (verbose) fprintf(stderr, "layer %d: %zu\n", k, n);
    if (k == N) { r.answer = WON; break; }
    if (f) {
      if ((written + n) * 16 > diskCap || fwrite(cur, 16, n, f) != n) { fclose(f); f = NULL; }
      else { at[k] = written; size[k] = n; written += n; }
    }
    u128 *nxt = cur + n; size_t cap = arenaCap - n, m = 0;
    u128 refill = k + H < N ? BIT(deck[k + H]) : 0, undrawn = 0;
    for (int i = k + 1 + H; i < N; i++) undrawn |= BIT(deck[i]);
    for (size_t i = 0; i < n; i++) {
      if (cap - m < 4 * MAXN) {
        m = compact(nxt, m, undrawn);
        // Nearly full even without duplicates: stop. The answer stays undecided.
        if (m > cap - cap / 8 || cap - m < 4 * MAXN) { if (f) fclose(f); r.answer = UNDECIDED; return r; }
      }
      u128 hand = handOf(cur[i]);
      Tops t = topsOf(cur[i]);
      for (u128 rest = hand; rest; rest &= rest - 1) {
        int c = lowest(rest);
        u128 h2 = (hand & ~BIT(c)) | refill;
        for (int p = 0; p < 4; p++) {
          Tops t2 = t;
          if (p < 2) { if (!okAsc(c, t.a[p])) continue; t2.a[p] = c; }
          else { if (!okDesc(c, t.d[p - 2])) continue; t2.d[p - 2] = c; }
          if (pruned && hasDeadCard(t2, h2 | undrawn)) continue;
          nxt[m++] = pack(h2, t2);
        }
      }
    }
    m = compact(nxt, m, undrawn);
    if (width && m > width) { m = keepBest(nxt, m, width, undrawn); leftOut = 1; }
    if (!m) { r.answer = leftOut ? UNDECIDED : UNWINNABLE; break; }
    memmove(cur, nxt, m * 16); n = m;
  }
  if (r.answer == WON && f) r.hasLine = findLine(f, at, size, cur[0], &r);
  if (f) fclose(f);
  return r;
}

// ---------- deals from seeds: seededRandom, buildDeck and shuffleWith of packages/engine ----------
static u32 seedState;
static double seeded(void) {
  seedState += 0x6d2b79f5u;
  u32 t = seedState;
  t = (t ^ t >> 15) * (t | 1u);
  t ^= t + (t ^ t >> 7) * (t | 61u);
  return (double)(t ^ t >> 14) / 4294967296.0;
}
static void printDeal(u32 seed) {
  int d[MAXN];
  seedState = seed;
  for (int i = 0; i < N; i++) d[i] = LO + i;
  for (int i = N - 1; i > 0; i--) { int j = (int)(seeded() * (i + 1)), x = d[i]; d[i] = d[j]; d[j] = x; }
  for (int i = 0; i < N; i++) printf("%d%c", d[i], i + 1 < N ? ' ' : '\n');
}

static void readDeal(char *line) {
  u128 seen = 0; int n = 0;
  for (char *p = strtok(line, " \t\r\n"); p; p = strtok(NULL, " \t\r\n")) {
    char *end; long v = strtol(p, &end, 10);
    if (*end || v < LO || v > HI) die("a card is not a number from --lo to --hi");
    int c = (int)v - LO + 1;
    if (seen >> c & 1) die("a card appears twice in a deal");
    seen |= BIT(c); deck[n++] = c;
  }
  if (n != N) die("a deal does not hold every card from --lo to --hi");
}

int main(int argc, char **argv) {
  long mem = 1900, beam = 0, first = -1, count = 0; int only = 0;
  for (int i = 1; i < argc; i++) {
    const char *o = argv[i];
    if (!strcmp(o, "--verbose")) { verbose = 1; continue; }
    if (!strcmp(o, "--beam-only")) { only = 1; continue; }
    if (i + 1 >= argc) die("usage: check --hand H --lo L --hi U [--mode plain|pruned] [--beam W [--beam-only]] [--mem MB] [--disk MB] [--verbose] < deals\n"
                           "       check --lo L --hi U --seed FIRST --count N");
    char *v = argv[++i];
    if (!strcmp(o, "--hand")) H = atoi(v);
    else if (!strcmp(o, "--lo")) LO = atoi(v);
    else if (!strcmp(o, "--hi")) HI = atoi(v);
    else if (!strcmp(o, "--mode")) { pruned = !strcmp(v, "pruned"); if (!pruned && strcmp(v, "plain")) die("--mode is plain or pruned"); }
    else if (!strcmp(o, "--beam")) beam = atol(v);
    else if (!strcmp(o, "--mem")) mem = atol(v);
    else if (!strcmp(o, "--disk")) diskCap = (u64)atol(v) << 20;
    else if (!strcmp(o, "--seed")) { first = atol(v); if (!count) count = 1; }
    else if (!strcmp(o, "--count")) count = atol(v);
    else die("unknown option");
  }
  N = HI - LO + 1;
  if (LO < 1 || N < 1 || N > MAXN) die("the deck must hold 1 to 99 cards");
  if (first >= 0) { for (long i = 0; i < count; i++) printDeal((u32)(first + i)); return 0; }
  if (H < 1 || H > N) die("the hand does not fit the deck");
  if (only && beam < 1) die("--beam-only needs --beam");
  if (mem < 1) die("--mem is in megabytes, at least 1");
  arenaCap = (size_t)mem * 1048576 / 16;
  arena = mmap(NULL, arenaCap * 16, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
  if (arena == MAP_FAILED) die("cannot reserve the memory");

  static char line[1 << 16];
  while (fgets(line, sizeof line, stdin)) {
    if (line[strspn(line, " \t\r\n")] == 0) continue;
    readDeal(line);
    Result r = {0}; const char *by = "beam"; u64 beamNodes = 0;
    if (beam) { r = sweep((size_t)beam); beamNodes = r.nodes; }
    if (r.answer == UNDECIDED && !only) { r = sweep(0); by = pruned ? "pruned" : "plain"; }
    printf("%s by=%s nodes=%llu beamnodes=%llu peak=%llu played=%d", (const char *[]){"undecided", "won", "unwinnable"}[r.answer], by,
           (unsigned long long)r.nodes, (unsigned long long)beamNodes, (unsigned long long)r.peak, r.reached);
    if (r.answer == WON) {
      printf(" line=");
      if (!r.hasLine) printf("none");  // the layers outgrew --disk
      else for (int k = 0; k < N; k++) printf("%s%d@%d", k ? "," : "", r.card[k] + LO - 1, r.pile[k]);
    }
    putchar('\n'); fflush(stdout);
  }
  return 0;
}
