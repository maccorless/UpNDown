import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfileMenu } from './ProfileMenu.js';
import { useAuth, type AuthState } from './useAuth.js';

const makeAuth = (overrides: Partial<AuthState> = {}): AuthState => ({
  status: 'signedIn',
  storage: 'ok',
  userId: null,
  playerName: 'Ken',
  settings: null,
  loginMessage: null,
  signIn: vi.fn(),
  signOut: vi.fn(async () => undefined),
  nameConfirmed: true,
  owner: false,
  confirmName: async (name: string) => name,
  dismissLoginMessage: vi.fn(),
  ...overrides
});

// jsdom hides a closed popover, as a browser does, but cannot open one. So the menu's items are looked up with `hidden: true`, also where a test says that an
// item is absent (without it that check would always pass).
describe('ProfileMenu', () => {
  it('renders nothing until sign-in is known, so it never flashes the wrong state', () => {
    const { container } = render(<ProfileMenu auth={makeAuth({ status: 'loading' })} locked={false} />);
    expect(container.innerHTML).toBe('');
  });

  describe('for a guest, whose profile lives on this device', () => {
    it('offers the profile and signing in, never signing out, and says the profile is on this device only', () => {
      const onOpenProfile = vi.fn();
      const auth = makeAuth({ status: 'guest' });
      render(<ProfileMenu auth={auth} locked={false} onOpenProfile={onOpenProfile} />);
      expect(screen.getByText('This device only')).toBeTruthy();
      expect(screen.queryByRole('menuitem', { name: 'Sign out', hidden: true })).toBeNull();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Profile', hidden: true }));
      expect(onOpenProfile).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Sign in with Google', hidden: true }));
      expect(auth.signIn).toHaveBeenCalledTimes(1);
    });

    it('offers only the profile when sign-in is not available here (auth off), since there is nothing to sign in to', () => {
      render(<ProfileMenu auth={makeAuth({ status: 'disabled' })} locked={false} />);
      expect(screen.getByRole('menuitem', { name: 'Profile', hidden: true })).toBeTruthy();
      expect(screen.queryByRole('menuitem', { name: 'Sign in with Google', hidden: true })).toBeNull();
    });

    it('stays usable while seated in a game, because reading a profile changes nothing in the game', () => {
      const onOpenProfile = vi.fn();
      render(<ProfileMenu auth={makeAuth({ status: 'guest' })} locked onOpenProfile={onOpenProfile} />);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Profile', hidden: true }));
      expect(onOpenProfile).toHaveBeenCalled();
    });
  });

  it('has a way to the statistics for the owner only', () => {
    const { rerender } = render(<ProfileMenu auth={makeAuth({ owner: true })} locked={false} />);
    expect(screen.getByRole('link', { name: 'Stats' }).getAttribute('href')).toBe('/daily/stats');
    rerender(<ProfileMenu auth={makeAuth()} locked={false} />);
    expect(screen.queryByRole('link', { name: 'Stats' })).toBeNull();
  });

  it('says who is signed in on a line of its own too, for small screens, in a game or not; never for a guest', () => {
    const { rerender } = render(<ProfileMenu auth={makeAuth({ playerName: 'Warren Harrison' })} locked={false} />);
    expect(screen.getByTestId('signed-in-line').textContent).toBe('Signed in as Warren H');
    rerender(<ProfileMenu auth={makeAuth({ playerName: 'Warren Harrison' })} locked />);
    expect(screen.getByTestId('signed-in-line').textContent).toBe('Signed in as Warren H');
    rerender(<ProfileMenu auth={makeAuth({ status: 'guest' })} locked />);
    expect(screen.queryByTestId('signed-in-line')).toBeNull();
  });

  it('labels the menu button with the player name, or "Signed in" when the account has none', () => {
    const { unmount } = render(<ProfileMenu auth={makeAuth()} locked={false} />);
    expect(screen.getByRole('button', { name: 'Signed in as Ken' }).getAttribute('aria-haspopup')).toBe('menu');
    unmount();
    render(<ProfileMenu auth={makeAuth({ playerName: null })} locked={false} />);
    expect(screen.getByRole('button', { name: 'Signed in' })).toBeTruthy();
  });

  // Editing the name on the landing page must show in the header straight away, not after a reload.
  it('shows the name being edited in short form, and falls back to the saved name when the field is empty', () => {
    const { rerender } = render(<ProfileMenu auth={makeAuth({ playerName: 'Warren Harrison' })} locked={false} currentName="Warren Harrison" />);
    expect(screen.getByRole('button', { name: 'Signed in as Warren H' })).toBeTruthy();
    rerender(<ProfileMenu auth={makeAuth({ playerName: 'Warren Harrison' })} locked={false} currentName="Zed Zee" />);
    expect(screen.getByRole('button', { name: 'Signed in as Zed Zee' })).toBeTruthy();
    rerender(<ProfileMenu auth={makeAuth({ playerName: 'Warren Harrison' })} locked={false} currentName="   " />);
    expect(screen.getByRole('button', { name: 'Signed in as Warren H' })).toBeTruthy();
    rerender(<ProfileMenu auth={makeAuth({ playerName: 'Warren Harrison' })} locked={false} currentName={'\u202E'} />);
    expect(screen.getByRole('button', { name: 'Signed in as Warren H' })).toBeTruthy();
  });

  it('wires the button to its popover with an invoker, not popovertarget', () => {
    render(<ProfileMenu auth={makeAuth()} locked={false} />);
    const trigger = screen.getByRole('button', { name: 'Signed in as Ken' });
    const menu = document.getElementById(trigger.getAttribute('commandfor') ?? '');
    expect(trigger.getAttribute('command')).toBe('toggle-popover');
    expect(trigger.hasAttribute('popovertarget')).toBe(false);
    expect(menu?.getAttribute('popover')).toBe('auto');
  });

  it('signs out from the menu when unlocked', () => {
    const auth = makeAuth();
    render(<ProfileMenu auth={auth} locked={false} />);
    const item = screen.getByRole('menuitem', { name: 'Sign out', hidden: true });
    expect(item.hasAttribute('aria-disabled')).toBe(false);
    expect(screen.queryByText('Leave the game to sign out.')).toBeNull();
    fireEvent.click(item);
    expect(auth.signOut).toHaveBeenCalledTimes(1);
  });

  // Signing out mid-game would drop the player from their seat. The item stays focusable so the reason is reachable.
  it('keeps Sign out focusable but inert while locked, and explains why', () => {
    const auth = makeAuth();
    render(<ProfileMenu auth={auth} locked />);
    const item = screen.getByRole('menuitem', { name: 'Sign out', hidden: true }) as HTMLButtonElement;
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.disabled).toBe(false);
    const hint = screen.getByText('Leave the game to sign out.');
    expect(item.getAttribute('aria-describedby')).toBe(hint.id);
    fireEvent.click(item);
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  describe('against the real hook', () => {
    afterEach(() => vi.unstubAllGlobals());
    const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
    function Harness({ locked }: { locked: boolean }): JSX.Element {
      return <ProfileMenu auth={useAuth()} locked={locked} />;
    }
    const stub = () => {
      const fetchMock = vi.fn(async (url: string) => {
        if (url === '/api/auth/config') return json({ enabled: true, providers: ['google'] });
        if (url === '/api/me') return json({ playerName: 'Ken' });
        return json({ ok: true });
      });
      vi.stubGlobal('fetch', fetchMock);
      return fetchMock;
    };
    const logouts = (fetchMock: ReturnType<typeof stub>) => fetchMock.mock.calls.filter(([url]) => url === '/api/auth/logout');

    it('Sign out calls the logout API once and the menu goes away', async () => {
      const fetchMock = stub();
      render(<Harness locked={false} />);
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Sign out', hidden: true }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Ken' })).toBeNull());
      expect(logouts(fetchMock)).toHaveLength(1);
    });

    it('does not call the logout API while locked', async () => {
      const fetchMock = stub();
      render(<Harness locked />);
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Sign out', hidden: true }));
      expect(logouts(fetchMock)).toHaveLength(0);
      expect(screen.getByRole('button', { name: 'Signed in as Ken' })).toBeTruthy();
    });
  });

  // The header is tight on phones, so a "First Last" mash-up shows as "First L". The button keeps that as its name.
  it('shows a generated two-part name shortened, and any other name as it is', () => {
    const { rerender } = render(<ProfileMenu auth={makeAuth({ playerName: 'Donald Washington' })} locked={false} />);
    expect(screen.getByRole('button', { name: 'Signed in as Donald W' })).toBeTruthy();
    rerender(<ProfileMenu auth={makeAuth({ playerName: 'Sam Typed' })} locked={false} />);
    expect(screen.getByRole('button', { name: 'Signed in as Sam Typed' })).toBeTruthy();
  });
});
