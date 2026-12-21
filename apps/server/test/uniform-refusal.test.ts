import { describe, expect, it } from 'vitest';
import { defaultMultiplayerSettings } from '@upndown/shared-types';
import { GameManager } from '../src/game-manager.js';

// A guesser who is not seated in a game must get the same answer whether the game exists or not.
describe('refusals to someone not at the table', () => {
  it('look the same for a real game and a game that does not exist', () => {
    const manager = new GameManager();
    const created = manager.createGame('host', { playerName: 'Ann', settings: defaultMultiplayerSettings });
    const gameId = created.gameId;
    const real = (): unknown => manager.startGame('outsider', gameId);
    const missing = (): unknown => manager.startGame('outsider', 'ZZZZZZ');
    let realMessage = '';
    let missingMessage = '';
    try { real(); } catch (err) { realMessage = (err as Error).message; }
    try { missing(); } catch (err) { missingMessage = (err as Error).message; }
    expect(realMessage).toContain('This game is not available');
    expect(realMessage).toBe(missingMessage);
  });
});
