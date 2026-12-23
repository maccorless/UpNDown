import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { APP_VERSION } from './version.js';
import { VersionTag } from './VersionTag.js';

afterEach(cleanup);
it('says which version this is', () => {
  render(<VersionTag />);
  expect(screen.getByTestId('version-tag').textContent).toBe(`v${APP_VERSION}`);
});
