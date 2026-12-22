"""Run: python3 -m unittest discover -s tools/last-ten-check -p 'test_*.py'"""
import os
import random
import sys
import unittest
from itertools import permutations, product

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import check  # noqa: E402

GOOD = ["1 76.44.39.65.32.84.82.40.62.22.72.7",
        "2 54.43.53.67.63.21.51.46.74.38.94.8",
        "3 62.86.41.63.58.83.68.53.90.31.98.51"]


def by_exhaustion(up, down, stacks):
    """Third opinion for small cases: try every order of the cards on every pile."""
    cards = [c for s in stacks for c in s]
    found = set()
    for order in permutations(cards):
        if any([c for c in order if c in s] != list(s) for s in stacks):
            continue
        for piles in product("UD", repeat=len(cards)):
            u, d, ok = [up], [down], True
            for card, pile in zip(order, piles):
                if pile == "U":
                    ok = card > u[-1] or card + 10 == u[-1]
                    u.append(card)
                else:
                    ok = card < d[-1] or card - 10 == d[-1]
                    d.append(card)
                if not ok:
                    break
            if ok:
                found.add((tuple(u[1:]), tuple(d[1:])))
    return found


class Solving(unittest.TestCase):
    def expect(self, up, down, stacks, answers):
        self.assertEqual(check.answers_by_play(up, down, stacks), set(answers))
        found = check.answers_by_assignment(up, down, stacks)
        self.assertEqual(len(found), len(answers))
        self.assertEqual(set(found), set(answers))

    def test_no_answer(self):
        # 41 is 9 below Up 50 and 11 above Down 30, so it fits neither.
        self.expect(50, 30, [(41,)], [])

    def test_one_card_that_fits_either_pile(self):
        self.expect(20, 60, [(40,)], [((40,), ()), ((), (40,))])

    def test_ten_back_on_up_only_when_exact(self):
        self.expect(50, 20, [(40,)], [((40,), ())])
        self.expect(50, 20, [(39,)], [])

    def test_ten_back_on_down_only_when_exact(self):
        self.expect(80, 50, [(60,)], [((), (60,))])
        self.expect(80, 50, [(61,)], [])

    def test_ten_forward_on_up_is_just_higher(self):
        self.expect(50, 20, [(60,)], [((60,), ())])

    def test_interleaving_does_not_make_a_new_answer(self):
        # 70 fits only Up, 30 fits only Down; either may be played first.
        self.expect(60, 40, [(70,), (30,)], [((70,), (30,))])

    def test_order_on_one_pile_does_make_a_new_answer(self):
        # Up 60: 70 then 80, or 80 then 70 (ten back). Neither fits Down 20.
        self.expect(60, 20, [(70,), (80,)], [((70, 80), ()), ((80, 70), ())])

    def test_stack_order_is_kept(self):
        self.expect(60, 20, [(80, 70)], [((80, 70), ())])
        self.expect(60, 20, [(80, 71)], [])

    def test_ring_of_waiting_cards(self):
        # Up must take 71 before 82; Down must take 29 before 18. Dealt as
        # (82, 29) and (18, 71): 71 waits on 18, 18 on 29, 29 on 82, 82 on 71.
        self.expect(60, 40, [(82, 29), (18, 71)], [])
        self.assertFalse(check.can_be_played((71, 82), (29, 18), [(82, 29), (18, 71)]))
        # Turned round, the same cards play.
        self.expect(60, 40, [(29, 82), (71, 18)], [((71, 82), (29, 18))])

    def test_many_answers(self):
        # Three neighbours between the piles, one stack: each may go either way.
        # Order 40,41,42. Down cannot take a higher one after a lower one, so
        # at most one goes on Down: 1 + 3 answers.
        self.expect(20, 60, [(40, 41, 42)], [
            ((40, 41, 42), ()), ((41, 42), (40,)), ((40, 42), (41,)), ((40, 41), (42,))])

    def test_small_random_puzzles_against_exhaustion(self):
        rng, seen = random.Random(5), set()
        for _ in range(300):
            v = rng.sample(range(2, 41), 7)
            stacks = [tuple(v[2:4]), tuple(v[4:6]), (v[6],)]
            answers = by_exhaustion(v[0], v[1], stacks)
            seen.add(min(len(answers), 2))
            self.expect(v[0], v[1], stacks, answers)
        self.assertEqual(seen, {0, 1, 2})

    def test_full_size_random_puzzles_agree(self):
        rng, totals = random.Random(10), []
        while len(totals) < 40:
            v = rng.sample(range(2, 100), 12)
            stacks = [tuple(v[2:6]), tuple(v[6:9]), tuple(v[9:])]
            # Start Up low and Down high so that a good share have answers.
            up, down = min(v[:2]) // 5 + 1, 100
            played = check.answers_by_play(up, down, stacks)
            self.expect(up, down, stacks, played)
            totals.append(len(played))
        self.assertIn(0, totals)
        self.assertGreater(max(totals), 1)


class Files(unittest.TestCase):
    def run_check(self, lines, **options):
        said = []
        ok = check.check("".join(l + "\n" for l in lines).encode(), out=said.append, **options)
        return ok, "\n".join(said)

    def test_real_samples_pass(self):
        ok, said = self.run_check(GOOD, method="both", sequence=True, expect=3)
        self.assertTrue(ok, said)
        self.assertIn("exactly one:     3", said)

    def test_rest_of_line_is_ignored(self):
        self.assertTrue(self.run_check([GOOD[0] + " 3 whatever"])[0])

    def test_bad_lines(self):
        for bad in ["", "1", "1 76.44.39", GOOD[0] + ".9", "x" + GOOD[0],
                    "1 1.44.39.65.32.84.82.40.62.22.72.7",
                    "1 176.44.39.65.32.84.82.40.62.22.72.7",
                    "1 76.44.39.65.32.84.82.40.62.22.72.76"]:
            ok, said = self.run_check([bad])
            self.assertFalse(ok, bad)
            self.assertIn("FAIL line 1", said)

    def test_wrong_number_of_answers_fails(self):
        for packed in ["50.30.41.42.43.44.45.46.47.48.49.39",    # nothing can start
                       "2.99.10.21.32.43.54.65.76.87.98.9"]:
            ok, said = self.run_check(["1 " + packed], method="both")
            self.assertFalse(ok)
            self.assertIn("expected exactly 1", said)

    def test_gap_and_duplicates(self):
        self.assertFalse(self.run_check([GOOD[0], GOOD[2]], sequence=True)[0])
        self.assertTrue(self.run_check([GOOD[0], GOOD[2]])[0])
        self.assertIn("same puzzle", self.run_check([GOOD[0], "2" + GOOD[0][1:]])[1])
        swapped = "2 76.44.39.65.32.84.22.72.7.82.40.62"  # 3-card stacks exchanged
        self.assertIn("same puzzle", self.run_check([GOOD[0], swapped])[1])

    def test_empty_and_short_files_fail(self):
        self.assertFalse(self.run_check([])[0])
        self.assertFalse(self.run_check(GOOD, expect=4)[0])

    def test_disagreement_fails(self):
        real = check.answers_by_assignment
        check.answers_by_assignment = lambda *a: []
        try:
            ok, said = self.run_check([GOOD[0]], method="both")
        finally:
            check.answers_by_assignment = real
        self.assertFalse(ok)
        self.assertIn("DISAGREE", said)


if __name__ == "__main__":
    unittest.main()
