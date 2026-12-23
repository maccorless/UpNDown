import { z } from 'zod';

// What to say about an error. A message that fails its schema carries one error for every part that is wrong, and whoever sent it decides how many that is.
// So the list itself is never passed on: the player gets one sentence, and the log the first few.

const FIRST = 3;
const LONGEST = 120;
const cut = (text: string): string => (text.length > LONGEST ? `${text.slice(0, LONGEST)}...` : text);

// Only the parts that a player types or picks. For anything else the player cannot do more than try again.
const SENTENCES: Record<string, string> = {
  gameId: 'That game ID is not valid. A game ID has 6 letters or numbers.',
  playerName: 'That name cannot be used. A name has 1 to 32 characters.',
  settings: 'These settings cannot be used. Check the cards, the hand size and the number of players.',
  inviteToken: 'That invitation link is not valid. Ask the host for a new one.'
};

// For the player. Errors from the game's own rules are written for them already.
export function playerMessage(err: unknown, fallback: string): string {
  if (err instanceof z.ZodError) return SENTENCES[String(err.issues[0]?.path[0])] ?? fallback;
  return err instanceof Error ? err.message : fallback;
}

// For the log.
export function logMessage(err: unknown, fallback: string): string {
  if (!(err instanceof z.ZodError)) return err instanceof Error ? err.message : fallback;
  const { issues } = err;
  const first = issues.slice(0, FIRST).map((issue) => cut(`${issue.path.join('.') || 'message'}: ${issue.message}`));
  return `${first.join('; ')}${issues.length > FIRST ? `; and ${issues.length - FIRST} more` : ''}`;
}
