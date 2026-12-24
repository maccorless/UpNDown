# One million deals of UpNDown solitaire, all winnable when the draw order is known

Ken Corless

24 December 2026

## Abstract

UpNDown solitaire is played with the cards 2 to 99, a hand of seven and four piles, two going up and two going down. A card that
is exactly ten the wrong way may also be played. We ask how often a deal can be won by a player who knows the order of the draw
pile. We solved 1,000,000 random deals by computer. All were won, and every winning line was replayed by separate programs. So,
with 95% confidence, fewer than 3.0 in a million random deals are unwinnable. This does not show that every deal can be won. With
smaller hands the picture changes: with a hand of six, 3 of 10,000 deals are unwinnable, and with a hand of three only 2 of 10,000
can be won. We give exact counts for 28 combinations of deck and hand, describe the search and why its shortcuts are safe, and
confirm the results with a second solver. The same million lines also win under the solo rules of *The Game* by Steffen Benndorf, with
its hand of eight. Without knowing the order, a program that learned by playing won 34.56% of 10,000 deals kept sealed for one final
test (95% interval 33.63% to 35.50%).

## 1. The rules

The deck holds the cards 2 to M once each. The player holds h cards. In this paper the *standard game* has M = 99 and h = 7. Seven was
the site's normal hand when this work was done. Since 23 December 2026 the site deals eight cards at its Normal level and seven at its
Hard level; a deal that can be won with seven can also be won with eight (Section 3). Two piles go up and start at 1. Two piles go
down and start at M + 1. The player puts one card at a time from the hand on a pile:

- on an up pile, a card higher than the top card, or exactly 10 lower;
- on a down pile, a card lower than the top card, or exactly 10 higher.

The two "exactly 10" plays are called backward tens. After each play the hand is filled up with the next card of the draw pile,
while there is one. The deal is won when all cards have been played, and lost when no card in the hand can be played.

In the real game the draw pile is face down. Here we assume that its order is known. In work on Klondike this is called
"thoughtful" solitaire [1, 3]. The share of deals that can be won in this sense is an upper limit on what any player can reach.

**Relation to The Game.** *The Game* by Steffen Benndorf (Nürnberger-Spielkarten-Verlag) has the same deck, the same four piles and
the same backward ten [7]. Its solo player holds eight cards, plays at least two in a turn, and fills up the hand only at the end of
the turn. Two facts link the games when the order is known:

- A line that wins The Game solo with hand h wins UpNDown with hand h, because UpNDown never deals a card later.
- A line that wins UpNDown with hand h - 1 wins The Game solo with hand h, played two cards a turn. In UpNDown with hand h - 1 the
  n-th card played is one of the first n + h - 2 cards. In The Game, just before the n-th play, n + h - 1 cards have been dealt if n
  is odd and n + h - 2 if n is even.

## 2. Method

**Deals.** Deal i has seed 1,000,000,000 + i, for i from 0 to 999,999. The seed drives a 32-bit generator (mulberry32) and a
Fisher-Yates shuffle, the same code as in the game itself. The seeds were fixed in advance and none was left out. Other decks and
hands use the first seeds of the same range.

**Search.** The solver, written in Rust, works in layers. Layer n holds the positions that can be reached with n plays. A position is
the set R of cards not yet played and the four top cards. Whatever was played, exactly the first min(n + h, N) cards of the deck of
N = M - 1 have been dealt after n plays, so within a layer R also fixes the hand. Each layer is expanded into the next. Equal
positions are kept once. For fixed hand size and number of piles the number of positions grows only as a power of the deck size, as
Ku and Rudoy observed for The Game [6]; it is still far too large to list in full for the standard game.

If a layer grows beyond a set width, only the most promising positions are kept, by a hand-made score, and the pass is marked as
cut. The widths tried in turn start at 16 and end at 100,000 to 1,500,000, depending on the experiment. There are three answers:

- **Won.** Layer N is reached. The line is read back.
- **Unwinnable.** A layer is empty in a pass that was never cut.
- **Undecided.** Every pass was cut and none reached a win.

An empty layer in a pass that was cut proves nothing and is never counted as unwinnable. The score can therefore make the solver slow
or undecided, but not wrong.

## 3. Why the shortcuts are safe

Four rules leave out positions or plays. A mistake in one of them could make a winnable deal look unwinnable. It could not produce a
false win, because each line is replayed. The million wins therefore do not depend on this section; the unwinnable counts do.

Write P(t) for the cards of R that can go on a pile with top t. The basic fact is this. Let positions x and y have the same R and the
same draw pile, and pair their piles, up with up and down with down. If every P(pile of y) is contained in P(its partner in x), then x
can be won if y can. Whatever y plays, x plays the same card on the partner. Those two tops are then equal, and the other pairs keep the
relation because R only gets smaller.

1. **Dead card.** For the up piles, collect every card that could ever be played on them if no card were used up: all of R above the
   lower top, any card of R ten below a top reached in this way, all of R above that, and so on. Do the same for the down piles. Real
   play can reach no more. If a card of R is in neither set, it can never be played, and the position is lost.
2. **Dominance.** If two positions in a layer have the same R and one is at least as good as the other in the sense above, the other
   is dropped.
3. **Free play.** Let v be a card in the hand with v - 10 and v + 10 both already played or not in the deck. Suppose that no pile
   other than p has a top that would make v a backward ten there, and that every other card that fits on p still fits after v is played
   on it. Then only the play of v on p is searched. *Proof.* Take a winning line. Play v on p first, then follow the line without v.
   Every other card is played no earlier than before, so it has been dealt. Until the line plays v, our p accepts every card that the
   line's p accepts. When the line plays v on a pile with top x, our pile still shows x. If v went in the pile's direction, the cards
   that fit on v fit on x too, as v's own backward ten is gone. If it was a backward ten, x is v + 10 or v - 10. That card is not in R, so x was showing from the start,
   and by assumption the pile was p. Nothing has been played on it since, so the two positions are the same.
4. **No passing over a loose card.** A card b in the hand is loose if b - 10 and b + 10 are not in R and no top makes b a backward
   ten. A play in the pile's direction that puts c on a pile with b between the top and c is not searched. *Proof.* If a line starting
   with c wins, then so does b, then c on the same pile, then the rest without b, by the argument of rule 3. The play of b is itself
   left out only when another loose card lies nearer the top, so the play of the nearest one always stays.

Rules 1, 3 and 4 drop only what is lost or has a kept equal. Rule 2 keeps something at least as good. So if a layer holds a
winnable position, the next layer does too.

**Hand size.** A line is legal with hand h if the n-th card played is one of the first n + h - 1 cards. So a deal won with hand h is won
with every larger hand, and a deal unwinnable with hand h is unwinnable with every smaller one.

## 4. Verification

**Lines.** All 1,000,000 lines were replayed by the solver's own replay code, which is separate from the search, and by a checker in
Python that shares no code with it (shuffle, file format and rules written again). A random sample of 2,500 lines (sample seed
20261223), and another of 2,000, were played through the engine of the real game, which made the deck from the seed itself. All ended
as wins. The lines of the other decks and hands were replayed by a third reader, the one that comes with the dataset.

**Second solver.** A second solver was written separately in C, with its own search, position format and score. It was given only the
deck.

- *Standard deals.* On a random sample of 3,000 of the million (sample seed 20261222) it found its own win for all 3,000, 2,992 of
  them with at most 300 positions a layer and the other 8 with at most 3,000. Its lines were replayed too.
- *Unwinnable deals.* It was asked about every deal that the first solver calls unwinnable, with nothing cut. It has two modes. The
  *pruned* mode uses its own versions of rules 1 and 2, but not 3 and 4. The *plain* mode uses none of the four rules: it only merges
  equal positions. The two solvers therefore share the ideas of rules 1 and 2 in pruned mode, and nothing but the rules of the game in
  plain mode.

  All 81,868 deals recorded as unwinnable in the dataset were confirmed, and none was left unsettled. In plain mode it confirmed 63,696 of
  them: all with hands 1 and 2, all with hand 3 on the deck 2 to 59, and the first 2,013 with hand 3 on the deck 2 to 99. The other 18,172
  (hand 3 on the larger decks, hands 4 and 5) were confirmed in pruned mode only.

No deal was found on which the two solvers disagree.

**Small decks.** Both solvers had also been compared with an exact solver that is part of the game's engine, on small decks where all
results occur, without a difference. We ran these comparisons again: 1,350 deals for the first solver and 400 for the second.

**Nesting.** A deal won with one hand must not be unwinnable with a larger one. Among 323,622 such pairs in the data there was no
clash.

## 5. Results

**The standard game.** 1,000,000 deals, 1,000,000 won, none unwinnable, none undecided. If a share p of all deals were unwinnable,
the chance of seeing none in n deals would be (1 - p)^n. Setting this to 0.05 gives the exact one-sided 95% upper bound

p < 1 - 0.05^(1/1,000,000) = 0.0000029957, that is 2.9957 in a million, or one deal in about 333,800.

The rule of three gives 3/n = 3 in a million. The bound is about shuffles drawn at random; it treats the generator's shuffles as such.

**This does not show that every deal can be won.** There are 98! (about 10^154) orders of the deck. The result leaves room for a very large
number of unwinnable ones. We have not found one, and we have not proved that none exists.

**The Game.** By Section 1, each of the 1,000,000 deals can also be won under the solo rules of The Game with its hand of eight when
the order is known. We checked this directly: all 1,000,000 lines were replayed under those rules, two cards a turn.

**Other decks and hands.** Intervals are two-sided 95% Clopper-Pearson intervals. Undecided deals are counted as neither won nor lost;
the interval treats them as lost at its lower end and as won at its upper end. Where a row lists several hands, the counts are for
each of them.

| Cards | Hand | Deals | Won | Proven unwinnable | Undecided | Winnable, 95% interval |
|---|---|---|---|---|---|---|
| 2 to 29 | 1 | 10,000 | 6,807 | 3,193 | 0 | 67.14% to 68.99% |
| 2 to 29 | 2, 3, 9 | 10,000 | 10,000 | 0 | 0 | 99.96% to 100.00% |
| 2 to 59 | 1 | 10,000 | 0 | 10,000 | 0 | 0.00% to 0.04% |
| 2 to 59 | 2 | 10,000 | 1,596 | 8,404 | 0 | 15.24% to 16.70% |
| 2 to 59 | 3 | 10,000 | 9,913 | 87 | 0 | 98.92% to 99.31% |
| 2 to 59 | 4, 5, 8 | 10,000 | 10,000 | 0 | 0 | 99.96% to 100.00% |
| 2 to 79 | 1 | 10,000 | 0 | 10,000 | 0 | 0.00% to 0.04% |
| 2 to 79 | 2 | 10,000 | 1 | 9,999 | 0 | 0.00025% to 0.06% |
| 2 to 79 | 3 | 10,000 | 1,326 | 8,674 | 0 | 12.60% to 13.95% |
| 2 to 79 | 4 | 10,000 | 9,515 | 485 | 0 | 94.71% to 95.57% |
| 2 to 79 | 5, 6, 7, 9 | 10,000 | 10,000 | 0 | 0 | 99.96% to 100.00% |
| 2 to 99 | 1, 2 | 10,000 | 0 | 10,000 | 0 | 0.00% to 0.04% |
| 2 to 99 | 3 | 10,000 | 2 | 9,998 | 0 | 0.00242% to 0.08% |
| 2 to 99 | 4 | 1,000 | 68 | 932 | 0 | 5.31% to 8.55% |
| 2 to 99 | 5 (b) | 500 | 403 | 96 | 1 | 76.85% to 84.17% |
| 2 to 99 | 6 (a) | 10,000 | 9,995 | 0 | 5 | 99.88% to 100.00% |
| 2 to 99 | 7 | 1,000,000 | 1,000,000 | 0 | 0 | 99.99963% to 100.00% |
| 2 to 99 | 8, 9, 11 | 10,000 | 10,000 | 0 | 0 | 99.96% to 100.00% |

(a) The dataset's search left five deals open. Longer searches settled them later: two won, three unwinnable. See below.
(b) The one open deal, seed 1,000,000,345, was settled later: both solvers searched it without cutting a layer, and it is unwinnable.
That makes 403 won and 97 unwinnable in 500 (76.85% to 83.98%).

The change from almost never to almost always takes only two or three more cards in the hand. With the
standard deck, 2 of 10,000 deals can be won with a hand of three, 68 of 1,000 with four, 403 of 500 with five, and nearly all
with six.

**Hand of six.** With one card less than standard, unwinnable deals do turn up. The first solver left five of 10,000 deals open at its
largest width, so we searched these further. Two can be won (seeds 1,000,001,522 and 1,000,008,765): the second solver found the
lines, and both were replayed in the game's engine. Three are unwinnable (seeds 1,000,000,175, 1,000,000,934 and
1,000,003,196): both solvers searched them without cutting a layer, the second in pruned mode. That makes 9,997 won and 3 unwinnable in 10,000 (95% interval for
the winnable share: 99.91% to 99.99382%). All three can be won with seven cards. So it would be no surprise if unwinnable deals with a hand
of seven exist and are only much rarer.

**Smallest winning hand.** The same seeds were used for each hand size, so the smallest hand that wins a deal can be read off.

- 2 to 29, 10,000 deals, hands 1, 2, 3, 9 run: hand 1: 6,807, hand 2: 3,193
- 2 to 59, 10,000 deals, hands 1, 2, 3, 4, 5, 8 run: hand 2: 1,596, hand 3: 8,317, hand 4: 87
- 2 to 79, 10,000 deals, hands 1, 2, 3, 4, 5, 6, 7, 9 run: hand 2: 1, hand 3: 1,325, hand 4: 8,189, hand 5: 485
- 2 to 99, 500 deals, hands 1 to 9 and 11 run: hand 4: 37, hand 5: 366, hand 6: 96, hand 7: 1

The last list uses the later answers for two deals: seed 1,000,000,345 (hand 6) and seed 1,000,000,175 (hand 7).

## 6. A player who cannot see the draw pile

We also built a program that plays the standard game without knowing the order of the draw pile.

**What it knows.** The four pile tops, its hand, and the set of cards it has not seen yet. A person who remembers every card played knows
the same. It is never given the order.

**Network.** A small neural network judges a position just after a play and before the next card is drawn. It gives the chance of winning,
and the chances of ending with at most 1, 3, 6, 12, 20, 35 and 55 cards left.

**Training.** The network learned only from games it played against the deck itself, on random deals. The learning target for a position
mixes how the game ended with the average, over cards that could come next, of the best reply. The solver of Section 2 and the solved
deals were not used in training. The last stage was 160 rounds of 30,000 games, about four hours on a desktop computer.

**Look-ahead.** Before each play the program looks up to three draws ahead. It first takes the six best plays by the network and averages
the best reply over every unseen card, all being equally likely. The leading plays, at most three, are then looked at two and three
draws ahead: again over every unseen card for the first draw, unless a play falls clearly behind sooner, but only over a spread-out
sample of the unseen cards for the later draws, and only for the most promising replies. With two or fewer cards in the draw pile it works out
the chance of winning exactly.

**Results on development deals.** All players had the same 1,000 deals, through the engine of the real game. The versions differ both in the
network and in how far they look ahead. Intervals are 95% Wilson intervals.

| Player | Draws looked ahead | Won of 1,000 | 95% interval |
|---|---|---|---|
| Written strategy (fixed rules) | | 47 (4.7%) | 3.6% to 6.2% |
| The site's older hint | | 89 (8.9%) | 7.3% to 10.8% |
| Version 1 | 1 | 140 (14.0%) | 12.0% to 16.3% |
| Version 2 | 1 | 204 (20.4%) | 18.0% to 23.0% |
| Version 3 | 2 | 273 (27.3%) | 24.6% to 30.1% |
| Version 4, Rust program | 3 | 350 (35.0%) | 32.1% to 38.0% |
| Version 4, TypeScript program, as on the site | 3 | 349 (34.9%) | 32.0% to 37.9% |

The two programs of version 4 are meant to play alike; one won and the other lost on 15 of the 1,000 deals.

The gain from looking ahead shows when the network stays the same. With the network of version 4 alone the program won 16.6% of 10,000
other development deals. On another 2,000 it won 629 (31.5%) looking two draws ahead and 682 (34.1%) looking three ahead. The final version
looks three ahead.

Looking five draws ahead is probably a little better, but this is not proven. On 2,000 of the deals used for choosing the
settings, both playing the same ones, five ahead won 710 (35.5%) and three ahead 666 (33.3%): a gain of 2.2 points, ±2.0 at 95% confidence. With the luck of the
draw taken out, by an estimate of how much better or worse than average each drawn card was, the gain was 1.0 point, ±1.25. It takes a
little over twice the computing time, and it was never checked on deals that had no part in the tuning.

**Test for hidden information.** 2,000 mid-game positions were shown to each program of version 4 six times: twice as they were, and four times
with the draw pile in another order. In 12,000 questions to each program, no move changed. Two controls that cheat on purpose, one that
looks at the next card and one that passes on the order of the draw pile, were both caught.

The program for the site took 63 thousandths of a second a move on average in its run on the 1,000 development deals, on a desktop
computer that was doing other work too.

Development deals guided the choice of version and settings, so the figures above may be a little too high. The final test avoids this.

**Final test.** 10,000 deals were shuffled with cryptographic random numbers and sealed before version 1 was tested. They were used once,
for version 4 as on the site, the site's older hint and the written strategy. All three played all 10,000 deals, without a fault.

| Player | Won of 10,000 | Share | 95% interval (Wilson) |
|---|---|---|---|
| Version 4, TypeScript program, as on the site | 3,456 | 34.56% | 33.63% to 35.50% |
| The site's older hint | 878 | 8.78% | 8.24% to 9.35% |
| Written strategy (fixed rules) | 465 | 4.65% | 4.25% to 5.08% |

Deal by deal, version 4 and the hint both won 602 deals, only version 4 won 2,854, only the hint won 276, and neither won 6,268. The
difference is 25.78 points (95% interval 24.81 to 26.75). Against the written strategy it is 29.91 points (28.95 to 30.87).

The computer went to sleep during this test, so some moves show up to 15 minutes of clock time. We therefore give no times from it.
The players have no clock of their own, so the sleep did not change their moves. The test program counts an answer that comes too late as a
fault, and there were none. The site adds two limits that the test
leaves out: the program stops looking further after 1.5 seconds, and the older hint answers if nothing has come after 4 seconds. In the run on
1,000 development deals the slowest move took 1.03 seconds.

Section 5 suggests that nearly all these deals can be won when the order is known. The gap between that and the figures here comes from
not knowing the order and from imperfect play. Our data do not separate the two.

## 7. Limits

- Sections 2 to 5 assume that the order of the draw pile is known. Their results are not win rates for people.
- Section 6 measures one program, not the best possible play. We did not compare it with human players.
- The million deals give a bound on a rate, not a proof about all deals.
- The shuffle uses a 32-bit seed, so it can make at most 2^32 of the 98! orders.
- "Unwinnable" rests on the arguments in Section 3, on two programs, and on both being run without error. We have no machine-checked proof.
- Some combinations of deck and hand were run on fewer deals, and some were not run at all, as the table shows.
- The game's optional rules (wild cards, other minimum cards) were not studied.

## 8. Related work

Blake and Gent [1] estimate the winnability of many patience games with one general solver. For Klondike with all cards known they
report 81.945% ± 0.084%, at 95% confidence. Earlier, Yan, Diaconis, Rusmevichientong and Van Roy [3] introduced a rollout method for
thoughtful Klondike that wins about twice as often as an expert, and Bjarnason, Tadepalli and Fern [4] showed that between 82% and
91.44% of deals have a solution. As in this paper, the gap between the two figures is the share of deals left unresolved.

FreeCell, where all cards are face up from the start, is closest to our result. Fish [2] reports that Pringle ran a solver over about 8.6
billion numbered deals, and that 102,075 of them are impossible, about one in 84,000. Of the first million numbered deals of the
Microsoft series, eight are impossible [5]. FreeCell shows why a sample without failures must not be read as "always": unwinnable deals
exist there, but they are rare.

For The Game, Ku and Rudoy [6] study the decision problem with the order known. They show that it can be decided in polynomial time when
the hand size and the number of piles are constant, and that generalized versions are NP-complete. They give no count of winnable
deals. A web page by the GitHub user nikoletta13 [8] asks whether some order of The Game makes a win impossible, and leaves the
question open. We found no published result on the share of winnable deals, for The Game or for UpNDown solitaire. Our search was an
ordinary web search, not a systematic review.

## 9. Data and code

The dataset gives each deal's seed, result and winning line, with a description of the format, a reader in Python and checksums. The
commands that make it again from the seeds are in its README. The code and
this paper are in the folder `tools/solitaire` of the UpNDown repository, <https://github.com/maccorless/UpNDown>. The dataset is one
archive, attached to a release of that repository: <https://github.com/maccorless/UpNDown/releases/tag/solitaire-deals-v1>.

The data and this paper are under the licence CC BY 4.0. The code in that folder and the trained solitaire networks are under the MIT
licence, including the network that ships with the game, `packages/engine/models/solo-brain.bin`. These licences do not cover the rest
of the repository.

## References

All were opened and read, in whole or in the part cited, on 22 December 2026.

1. C. Blake, I. P. Gent. The Winnability of Klondike Solitaire and Many Other Patience Games. *Journal of Artificial Intelligence
   Research* 85, article 21, 2026. <https://jair.org/index.php/jair/article/view/17167>, <https://arxiv.org/abs/1906.12314>
2. S. Fish. Report: The solvability statistics of the Freecell Pro 4-Freecells Deals. 2016, updated 2018.
   <https://fc-solve.shlomifish.org/charts/fc-pro--4fc-deals-solvability--report/>
3. X. Yan, P. Diaconis, P. Rusmevichientong, B. Van Roy. Solitaire: Man Versus Machine. *Advances in Neural Information Processing
   Systems 17*, 2004 (abstract read).
   <https://papers.nips.cc/paper_files/paper/2004/hash/48c3ec5c3a93a9e294a8a6392ccedeb4-Abstract.html>
4. R. Bjarnason, P. Tadepalli, A. Fern. Searching Solitaire in Real Time. *ICGA Journal*, September 2007.
   <https://web.engr.oregonstate.edu/~afern/papers/solitaire.pdf>
5. Solitaire Laboratory. FreeCell FAQ. <https://solitairelaboratory.com/fcfaq.html>
6. J. S. Ku, M. Rudoy. Complexity of Benndorf's "The Game". Undated manuscript.
   <https://scripts.mit.edu/~jasonku/pdf/THEGAME_JCDCGGG.pdf> (read in the Internet Archive's copy)
7. Nürnberger-Spielkarten-Verlag. The Game, rules (in German).
   <https://cdn.shopify.com/s/files/1/0009/5698/9500/files/the-game-deutsch.pdf>
8. nikoletta13. This Is Also A Game: Are we ever bound to lose the game? 2023. <https://nikoletta13.github.io/thisisalsoagame>
