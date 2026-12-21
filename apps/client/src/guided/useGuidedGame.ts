import { GUIDED_RUN_PREFIX } from '@upndown/profile';
import { useCallback, useState } from 'react';

// Whether the guided first game is still offered on the landing screen. It is offered once: starting it or saying
// "No thanks" ends the offer.
export const GUIDED_KEY = 'upndown.guided.v1';

const read = (): string | null => {
  try { return localStorage.getItem(GUIDED_KEY); } catch { return null; }
};
const write = (value: string): void => {
  try { localStorage.setItem(GUIDED_KEY, value); } catch { /* storage blocked: offered again next time */ }
};

export const isGuidedRun = (runId: string): boolean => runId.startsWith(GUIDED_RUN_PREFIX);

export function useGuidedGame(): { offered: boolean; start: () => string; dismiss: () => void } {
  const [offered, setOffered] = useState(() => read() === null);
  const start = useCallback(() => {
    write('started');
    setOffered(false);
    return `${GUIDED_RUN_PREFIX}${crypto.randomUUID()}`;
  }, []);
  const dismiss = useCallback(() => {
    write('dismissed');
    setOffered(false);
  }, []);
  return { offered, start, dismiss };
}
