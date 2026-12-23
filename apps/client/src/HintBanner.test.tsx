import { buildDeck, createStartedGameState } from '@upndown/engine';
import { normalSolitaireSettings } from '@upndown/shared-types';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RobotAnswer } from './solo-robot.js';

const state = createStartedGameState({ gameId: 'S', hostId: 's', players: [{ id: 's', name: 'Me' }], settings: normalSolitaireSettings, isSolitaire: true, deck: buildDeck(normalSolitaireSettings) });

describe('the notice while the hint model downloads', () => {
  let say: (answer: RobotAnswer) => void = () => {};
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.stubGlobal('Worker', class {
      onmessage: ((e: { data: RobotAnswer }) => void) | null = null;
      constructor() { say = (data) => act(() => { this.onmessage?.({ data }); }); }
      postMessage(): void {}
      terminate(): void {}
    });
    const { HintBanner } = await import('./HintBanner.js');
    const { soloRobotHint } = await import('./solo-robot.js');
    render(<HintBanner text="" />);
    void soloRobotHint(state);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const notice = (): HTMLElement => screen.getByTestId('hint-download');

  it('says nothing until the worker reports a download, then shows how far it is, and goes when it is done', () => {
    expect(notice().textContent).toBe('');
    say({ downloading: { percent: 12 } });
    expect(notice().textContent).toBe('Downloading hint model 12%');
    expect(notice().getAttribute('aria-live')).toBe('polite');
    expect(notice().querySelector('[aria-hidden="true"]')!.textContent).toBe(' 12%');
    say({ downloading: { percent: null } });
    expect(notice().textContent).toBe('Downloading hint model');
    say({ downloading: null });
    expect(notice().textContent).toBe('');
  });

  it('goes when the download fails', () => {
    say({ downloading: { percent: 40 } });
    say({ failed: true });
    expect(notice().textContent).toBe('');
  });

  it('stays while the file is still coming, after the wait for the hint is over', async () => {
    say({ downloading: { percent: 40 } });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(notice().textContent).toBe('Downloading hint model 40%');
  });
});
