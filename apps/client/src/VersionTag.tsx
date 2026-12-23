import { APP_VERSION } from './version.js';

// The version in the upper left corner of every screen, so anyone can say which one they are looking at.
export const VersionTag = (): JSX.Element => <aside className="version-tag" aria-label="Version" data-testid="version-tag">v{APP_VERSION}</aside>;
