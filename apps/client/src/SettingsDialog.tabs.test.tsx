import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { defaultMultiplayerSettings, defaultSolitaireSettings, type GameSettings } from '@upndown/shared-types';
import { describe, expect, it, vi } from 'vitest';
import { SettingsDialog } from './SettingsDialog.js';

function open(settings: GameSettings, { mode = 'multiplayer', editable = true }: { mode?: 'solitaire' | 'multiplayer'; editable?: boolean } = {}) {
  const fns = { onChange: vi.fn(), onSave: vi.fn(), onClose: vi.fn(), onToggleSounds: vi.fn(), onToggleArrows: vi.fn(), onChangeAutoMarks: vi.fn() };
  const { unmount } = render(<SettingsDialog mode={mode} open settings={settings} editable={editable} validationError={null} {...fns} enableSounds showArrows autoMarks={[]} />);
  return { ...fns, unmount };
}
const mineTab = () => screen.getByRole('tab', { name: /My settings/ });

describe('settings are split by who they affect', () => {
  it('opens on the game rules, and says they apply to everyone at the table', () => {
    open(defaultMultiplayerSettings);
    expect(screen.getByRole('tab', { name: /Game rules/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').textContent).toContain('apply to everyone at the table');
  });

  it('keeps the player settings on their own tab, and says they are only for you and apply at once', async () => {
    open(defaultMultiplayerSettings);
    expect(screen.queryByRole('switch', { name: /Sound effects/ })).toBeNull();
    await userEvent.click(mineTab());
    expect(screen.getByRole('tabpanel').textContent).toContain('Only you see and hear these');
    for (const name of [/Sound effects/, /Pile arrows/]) expect(screen.getByRole('switch', { name })).toBeTruthy();
    for (const name of [/Auto-mark Like/, /Auto-mark Love/, /Auto-mark Really love/]) expect(screen.getByRole('checkbox', { name })).toBeTruthy();
  });

  it('moves between the tabs with the arrow keys, as tabs do', async () => {
    open(defaultMultiplayerSettings);
    screen.getByRole('tab', { name: /Game rules/ }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(mineTab().getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(mineTab());
  });

  it('pile arrows are not a game rule any more: the host cannot force them on or off for others', () => {
    open(defaultMultiplayerSettings);
    expect(screen.queryByRole('switch', { name: /Pile arrows/ })).toBeNull();
  });

  it('lets anyone change their own settings even when the game rules are locked, because they are not the table\'s to lock', async () => {
    const fns = open(defaultMultiplayerSettings, { editable: false });
    expect(screen.getByText('View only')).toBeTruthy();
    await userEvent.click(mineTab());
    await userEvent.click(screen.getByRole('checkbox', { name: /Auto-mark Really love/ }));
    expect(fns.onChangeAutoMarks).toHaveBeenCalledWith(['really_love']);
    await userEvent.click(screen.getByRole('switch', { name: /Pile arrows/ }));
    expect(fns.onToggleArrows).toHaveBeenCalledWith(false);
    await userEvent.click(screen.getByRole('switch', { name: /Sound effects/ }));
    expect(fns.onToggleSounds).toHaveBeenCalledWith(false);
  });

  it('has no auto-mark in solitaire, where nobody can react to you', async () => {
    open({ ...defaultSolitaireSettings }, { mode: 'solitaire' });
    await userEvent.click(mineTab());
    expect(screen.queryByRole('checkbox', { name: /Auto-mark/ })).toBeNull();
    expect(screen.getByRole('switch', { name: /Pile arrows/ })).toBeTruthy();
  });

  it('says My settings save as you go, and offers Save there only when the game rules have changes', async () => {
    open(defaultMultiplayerSettings);
    expect(screen.getByRole('button', { name: 'Save game rules' })).toBeTruthy();
    await userEvent.click(mineTab());
    expect(screen.queryByRole('button', { name: 'Save game rules' })).toBeNull();
    expect(screen.getByText('Your settings are saved as you change them.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
  });

  it('warns on the other tab when game rules have unsaved changes, so closing is never a surprise', async () => {
    const settings = defaultMultiplayerSettings;
    const { rerender } = render(<SettingsDialog mode="multiplayer" open settings={settings} editable validationError={null} onClose={vi.fn()} onChange={vi.fn()} enableSounds onToggleSounds={vi.fn()} showArrows onToggleArrows={vi.fn()} autoMarks={[]} onChangeAutoMarks={vi.fn()} />);
    rerender(<SettingsDialog mode="multiplayer" open settings={{ ...settings, privateGame: true }} editable validationError={null} onClose={vi.fn()} onChange={vi.fn()} enableSounds onToggleSounds={vi.fn()} showArrows onToggleArrows={vi.fn()} autoMarks={[]} onChangeAutoMarks={vi.fn()} />);
    await userEvent.click(mineTab());
    expect(screen.getByText(/game rules have unsaved changes/)).toBeTruthy();
    // The rule changes can be saved from this tab too, and the other button says plainly what it throws away.
    expect(screen.getByRole('button', { name: 'Save game rules' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Discard rule changes' })).toBeTruthy();
  });
});

describe('game rules, learned in order', () => {
  it('shows what each difficulty means in numbers, computed from the preset and not typed in', () => {
    open(defaultMultiplayerSettings);
    expect(screen.getByRole('radio', { name: /Trivial.*28 cards, hand of 9, play 1/ })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Hard.*98 cards, hand of 6, play 3/ })).toBeTruthy();
  });

  it('applies a whole level when one is picked', async () => {
    const { onChange } = open(defaultMultiplayerSettings);
    await userEvent.click(screen.getByRole('radio', { name: /Easy/ }));
    expect(onChange.mock.lastCall![0]).toMatchObject({ minCardValue: 2, maxCardValue: 59, handSize: 8, minCardsPerTurn: 1, autoRefillHand: true });
  });

  it('keeps the fine-tuning folded for a standard level but open for a custom one, where the numbers are the point', () => {
    const { unmount } = render(<SettingsDialog mode="multiplayer" open settings={defaultMultiplayerSettings} editable validationError={null} onClose={vi.fn()} onChange={vi.fn()} enableSounds onToggleSounds={vi.fn()} showArrows onToggleArrows={vi.fn()} autoMarks={[]} onChangeAutoMarks={vi.fn()} />);
    expect(document.querySelector('details.settings-adv')!.hasAttribute('open')).toBe(false);
    unmount();
    open({ ...defaultMultiplayerSettings, handSize: 10 });
    expect(document.querySelector('details.settings-adv')!.hasAttribute('open')).toBe(true);
  });

  it('shows the cheats in the open, as a section of their own', () => {
    open(defaultMultiplayerSettings);
    expect(screen.getByRole('heading', { name: 'Cheats' })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'Hint' })).toBeTruthy();
  });

  it('shows the key for every cheat at a table, so the shortcut can be found from Settings', () => {
    open(defaultMultiplayerSettings);
    const keys = { lookup: 'Ctrl/Cmd-P', monty: 'Ctrl/Cmd-Shift-M', hint: 'Ctrl/Cmd-Shift-H', skip: 'Ctrl/Cmd-S', trade: 'Ctrl/Cmd-Shift-X' };
    for (const [kind, key] of Object.entries(keys)) {
      expect(document.getElementById(`settings-cheat-${kind}-hint`)?.textContent, kind).toContain(key);
    }
  });

  it('asks who can play only at a table', () => {
    open(defaultMultiplayerSettings);
    expect(screen.getByRole('heading', { name: 'Who can play?' })).toBeTruthy();
  });

  it('leaves out that section, and the per-turn count, in solitaire', () => {
    open({ ...defaultSolitaireSettings }, { mode: 'solitaire' });
    expect(screen.queryByRole('heading', { name: 'Who can play?' })).toBeNull();
    expect(screen.getByRole('radio', { name: /Normal.*98 cards, hand of 8$/ })).toBeTruthy();
  });

  it('gives solitaire a hand of 8 at Normal and 7 at Hard, and a table 7 and 6', async () => {
    const pick = async (mode: 'solitaire' | 'multiplayer', name: RegExp) => {
      const { onChange, unmount } = open(mode === 'solitaire' ? { ...defaultSolitaireSettings } : defaultMultiplayerSettings, { mode });
      await userEvent.click(screen.getByRole('radio', { name }));
      unmount();
      return onChange.mock.lastCall?.[0];
    };
    expect(await pick('solitaire', /Normal/)).toMatchObject({ maxCardValue: 99, handSize: 8 });
    expect(await pick('solitaire', /Hard/)).toMatchObject({ maxCardValue: 99, handSize: 7, minCardsPerTurn: 2 });
    expect(await pick('multiplayer', /Hard/)).toMatchObject({ maxCardValue: 99, handSize: 6, minCardsPerTurn: 3 });
    open(defaultMultiplayerSettings);
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Normal.*98 cards, hand of 7, play 2/ }).checked).toBe(true);
  });

  it.each([[8, 'Normal'], [7, 'Hard'], [6, 'Custom']])('names saved solitaire settings with a hand of %i %s, and leaves them alone', (handSize, level) => {
    const { onChange } = open({ ...defaultSolitaireSettings, maxCardValue: 99, handSize, minCardsPerTurn: 2 }, { mode: 'solitaire' });
    const chosen = screen.getAllByRole<HTMLInputElement>('radio').filter((r) => r.name === 'settings-preset' && r.checked).map((r) => r.value);
    expect(chosen).toEqual(level === 'Custom' ? [] : [level.toLowerCase()]);
    expect(document.getElementById('settings-summary')!.textContent).toContain(`${level}: 98-card deck (2 to 99), hand of ${handSize}`);
    expect(onChange).not.toHaveBeenCalled();
  });
});
