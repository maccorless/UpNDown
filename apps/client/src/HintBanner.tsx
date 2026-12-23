import { useSyncExternalStore } from 'react';
import { robotDownload, watchRobotDownload } from './solo-robot.js';

// The hint in words and, under it, a notice while the solitaire robot's file is downloading. Both boxes are always present, so a screen reader announces a
// text when it appears. The percentage is kept from screen readers, which would read out every change. Plain divs: the end-to-end specs select role=status strictly.
export function HintBanner({ text }: { text: string }): JSX.Element {
  const download = useSyncExternalStore(watchRobotDownload, robotDownload);
  return (
    <div className="hint-stack">
      <div className="hint-banner" aria-live="polite" data-testid="hint-banner">{text}</div>
      <div className="hint-banner" aria-live="polite" data-testid="hint-download">
        {download ? <>Downloading hint model{download.percent === null ? null : <span aria-hidden="true"> {download.percent}%</span>}</> : null}
      </div>
    </div>
  );
}
