import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AutoMarkChoices } from './AutoMarkChoices.js';

describe('AutoMarkChoices', () => {
  it('shows one box per level, ticked for the levels chosen', () => {
    render(<AutoMarkChoices levels={['love', 'really_love']} onChange={vi.fn()} />);
    expect((screen.getByRole('checkbox', { name: /Auto-mark Like/ }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('checkbox', { name: /Auto-mark Love/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: /Auto-mark Really love/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('reports the new set of levels when a box is ticked or unticked, in the fixed order', async () => {
    const onChange = vi.fn();
    render(<AutoMarkChoices levels={['really_love']} onChange={onChange} />);
    await userEvent.click(screen.getByRole('checkbox', { name: /Auto-mark Like/ }));
    expect(onChange).toHaveBeenLastCalledWith(['like', 'really_love']);
    await userEvent.click(screen.getByRole('checkbox', { name: /Auto-mark Really love/ }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('has a blue i beside each box that opens and closes the rule for that level', async () => {
    render(<AutoMarkChoices levels={[]} onChange={vi.fn()} />);
    const info = screen.getByRole('button', { name: 'How Auto-mark Really love works' });
    expect(info.textContent).toBe('i');
    expect(info.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText(/backward 10 for it/).hidden).toBe(true);
    await userEvent.click(info);
    expect(info.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/backward 10 for it/).hidden).toBe(false);
    await userEvent.click(info);
    expect(screen.getByText(/backward 10 for it/).hidden).toBe(true);
  });

  it('opens one rule at a time', async () => {
    render(<AutoMarkChoices levels={[]} onChange={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'How Auto-mark Like works' }));
    await userEvent.click(screen.getByRole('button', { name: 'How Auto-mark Love works' }));
    expect(screen.getByText(/within about 10 steps/).hidden).toBe(true);
    expect(screen.getByText(/within about 2 steps/).hidden).toBe(false);
  });
});
