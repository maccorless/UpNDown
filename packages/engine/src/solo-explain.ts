import { SOLO_EXACT_AT, type SoloChoice, type SoloView } from './solo-brain.js';

// Up to three sentences for the solitaire robot's choice. The robot cannot say why it likes a play, so nothing here claims to: each sentence is either a fact
// about the play that a player can check (from the table, the hand and the cards already played) or the robot's own estimate, which is what it chose by.

const up = (pile: number): boolean => pile < 2;
const back = (card: number, top: number, pile: number): boolean => (up(pile) ? card === top - 10 : card === top + 10);
const fits = (card: number, top: number, pile: number): boolean => back(card, top, pile) || (up(pile) ? card > top : card < top);
const steps = (n: number): string => `${n} step${n === 1 ? '' : 's'}`;
const pileWord = (pile: number, top: number): string => `${up(pile) ? 'up' : 'down'} pile showing ${top}`;
// The robot's worth has a little added for getting far, so the smallest numbers are not told apart, and only an exact answer may say never or always.
const percent = (value: number): string => (value < 0.02 ? 'under 2%' : `about ${Math.min(99, Math.round(value * 100))}%`);

// The robot's worths put plays in the right order but are not the share of games it wins: too low with a hand of 8, too high with 7, most of all early in a
// game. These numbers turn a worth into that share: start + slope x the worth's log-odds + deck x (cards left / 98), as log-odds. Fitted to 5,000 (hand of 8)
// and 1,500 (hand of 7) games of the robot's own, for the network in models/solo-brain.bin: a new network needs new numbers.
const SHARE: Record<number, { start: number; slope: number; deck: number }> = {
  7: { start: -0.0375, slope: 1.0438, deck: -0.5054 },
  8: { start: 0.3421, slope: 1.065, deck: 0.4246 }
};

// A worth as the chance of winning to show a player. Exact worths, and hands of any other size, are left as they are. It never changes which play is better.
export function soloWinChance(view: SoloView, worth: number): number {
  const fit = SHARE[view.hand.length];
  if (!fit || view.unseen.length <= SOLO_EXACT_AT) return worth;
  const w = Math.min(0.995, Math.max(0.005, worth));
  const odds = fit.start + fit.slope * Math.log(w / (1 - w)) + (fit.deck * (view.hand.length + view.unseen.length)) / 98;
  return 1 / (1 + Math.exp(-odds));
}

export function explainSoloChoice(view: SoloView, ranked: readonly SoloChoice[]): string[] {
  const best = ranked[0];
  if (!best) return [];
  const { card, pile, value } = best;
  const chance = (worth: number): string => percent(soloWinChance(view, worth));
  const top = view.tops[pile]!;
  const rest = view.hand.filter((c) => c !== card);
  const tops = view.tops.map((t, k) => (k === pile ? card : t));
  const backward = back(card, top, pile);
  // Two piles of a kind with the same top are the same play.
  const samePlay = (c: number, k: number): boolean => c === card && up(k) === up(pile) && view.tops[k] === top;
  const others = view.hand.flatMap((c) => view.tops.flatMap((t, k) => (fits(c, t, k) && !samePlay(c, k) ? [{ card: c, pile: k, top: t, steps: back(c, t, k) ? null : Math.abs(c - t) }] : [])));
  const reasons: string[] = [];

  let compared: SoloChoice | undefined;
  if (backward) reasons.push('A backward 10: it sets that pile back by 10 for free.');
  else if (others.length === 0) reasons.push('It is the only play you have.');
  else {
    const size = Math.abs(card - top);
    const small = others.reduce<(typeof others)[number] | null>((a, b) => (b.steps !== null && (a === null || b.steps < a.steps!) ? b : a), null);
    if (!small || small.steps! >= size) reasons.push(`The smallest move you have (${steps(size)}).`);
    else {
      compared = ranked.find((r) => r.card === small.card && up(r.pile) === up(small.pile) && view.tops[r.pile] === small.top);
      const rated = compared && chance(compared.value) !== chance(value) ? `puts at ${chance(compared.value)}` : 'rates lower';
      reasons.push(`A bigger step (${steps(size)}) than your smallest (${steps(small.steps!)}, the ${small.card} on the ${pileWord(small.pile, small.top)}), which the robot ${rated}.`);
    }
  }

  const next = up(pile) ? card - 10 : card + 10;
  const pair = rest.filter((c) => rest.includes(c + 10) && tops.some((t, k) => (up(k) ? t < c + 10 : t > c))).sort((a, b) => a - b)[0];
  const second = ranked[1];
  if (rest.includes(next)) reasons.push(`Your ${next} can then go on that pile as a backward 10.`);
  else if (view.unseen.includes(next)) reasons.push(`The ${next} is still to come, and would be a backward 10 there.`);
  else if (pair !== undefined) reasons.push(`It keeps your ${pair} and ${pair + 10}, which are ten apart.`);
  else if (!backward && ![...rest, ...view.unseen].some((c) => (up(pile) ? c > top && c < card : c < top && c > card))) reasons.push('It passes over no card you hold or have still to draw.');
  else if (second && second !== compared && value >= 0.02 && second.value >= 0.95 * value) reasons.push(`Close call: the ${second.card} on the ${pileWord(second.pile, view.tops[second.pile]!)} is nearly as good.`);

  const exact = view.unseen.length <= SOLO_EXACT_AT;
  if (exact && value >= 1) reasons.push('Played well from here, the game is won whatever order the last cards come in.');
  else if (exact && value < 0.001) reasons.push('The game can no longer be won; the robot expects this play to get you furthest.');
  else reasons.push(`The robot puts your chance of winning after it at ${chance(value)}.`);
  return reasons;
}
