import { dailyDayNumber, dailyDealSettings, type Card } from '@upndown/shared-types';
import { buildDeck } from './init.js';
import { seededRandom, shuffleWith } from './simulate.js';

// Mixed into the day's number, so day 0's deal is not seed 0's deal used elsewhere.
const DAILY_SALT = 0x5eed_da11;

// The day's deck, shuffled from its date: everyone who plays the day gets this order.
export function dailyDeck(date: string): Card[] {
  const day = dailyDayNumber(date);
  if (day === null) throw new Error(`Not a date: ${date}`);
  return shuffleWith(buildDeck(dailyDealSettings), seededRandom((DAILY_SALT ^ Math.imul(day + 1, 0x9e3779b1)) >>> 0));
}
