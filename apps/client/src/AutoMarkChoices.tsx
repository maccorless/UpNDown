import { useState } from 'react';
import type { ReactionType } from '@upndown/shared-types';
import { normalizeAutoMarks } from './playerPrefs.js';

// Each box says which level the server marks for you while someone else is on turn. The blue "i" opens the rule for that level.
const CHOICES: Array<{ level: ReactionType; label: string; rule: string }> = [
  {
    level: 'like',
    label: 'Auto-mark Like',
    rule: 'Marks a pile Like when your best card for it is within about 10 steps of the pile\'s top card (on the default 2 to 99 deck). While someone else is on turn, the marks update after every play.'
  },
  {
    level: 'love',
    label: 'Auto-mark Love',
    rule: 'Marks a pile Love when your best card for it is within about 2 steps of the pile\'s top card (on the default 2 to 99 deck). While someone else is on turn, the marks update after every play.'
  },
  {
    level: 'really_love',
    label: 'Auto-mark Really love',
    rule: 'Marks a pile Really love (🔥) when you hold a backward 10 for it: a card exactly 10 below an ascending pile\'s top, or 10 above a descending pile\'s top. Other players are told when this happens.'
  }
];

interface AutoMarkChoicesProps {
  levels: readonly ReactionType[];
  onChange: (levels: ReactionType[]) => void;
}

export function AutoMarkChoices({ levels, onChange }: AutoMarkChoicesProps): JSX.Element {
  const [openRule, setOpenRule] = useState<ReactionType | null>(null);
  const chosen = normalizeAutoMarks(levels);
  return (
    <fieldset className="auto-mark-choices">
      <legend className="sw-label">Auto-mark piles</legend>
      {CHOICES.map(({ level, label, rule }) => {
        const id = `settings-auto-mark-${level}`;
        const ruleId = `${id}-rule`;
        const expanded = openRule === level;
        return (
          <div className="auto-mark-choice" key={level}>
            <div className="auto-mark-row">
              <label htmlFor={id} className="auto-mark-label">
                <input
                  id={id}
                  type="checkbox"
                  checked={chosen.includes(level)}
                  onChange={(e) => onChange(normalizeAutoMarks(e.target.checked ? [...chosen, level] : chosen.filter((l) => l !== level)))}
                />
                <span>{label}</span>
              </label>
              <button
                type="button"
                className="auto-mark-info"
                aria-label={`How ${label} works`}
                aria-expanded={expanded}
                aria-controls={ruleId}
                onClick={() => setOpenRule(expanded ? null : level)}
              >
                i
              </button>
            </div>
            <p id={ruleId} className="auto-mark-rule" hidden={!expanded}>{rule}</p>
          </div>
        );
      })}
    </fieldset>
  );
}
