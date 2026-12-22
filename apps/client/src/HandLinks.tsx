import { useLayoutEffect, useRef, useState } from 'react';
import type { Card } from '@upndown/shared-types';
import { LINK_COLORS } from './hand-links.js';

interface Arc { key: string; chain: number; d: string; ends: [number, number][] }

// Draws an arc above the hand from each linked card to the next one in its chain, in the chain's color. It sits inside the
// fan, finds the cards there by their test ids and measures them where they are laid out, so the arcs follow the fan however
// it is squeezed.
export function HandLinks({ chains }: { chains: readonly Card[][] }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [arcs, setArcs] = useState<Arc[]>([]);
  const signature = chains.map((chain) => chain.map((card) => card.id).join(',')).join('|');

  useLayoutEffect(() => {
    const fan = svgRef.current?.parentElement;
    const ids = signature ? signature.split('|').map((chain) => chain.split(',')) : [];
    if (!fan || ids.length === 0) {
      setArcs([]);
      return;
    }
    const measure = (): void => {
      const centre = (id: string): { x: number; y: number } | null => {
        const el = fan.querySelector<HTMLElement>(`[data-testid="hand-card-${id}"]`);
        return el ? { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop } : null;
      };
      const next: Arc[] = [];
      ids.forEach((chain, index) => {
        for (let i = 1; i < chain.length; i += 1) {
          const a = centre(chain[i - 1]!);
          const b = centre(chain[i]!);
          if (!a || !b) continue;
          const top = Math.min(a.y, b.y);
          const lift = Math.min(20, 10 + Math.abs(b.x - a.x) / 10);
          next.push({ key: `${chain[i - 1]}-${chain[i]}`, chain: index % LINK_COLORS, d: `M ${a.x} ${top} C ${a.x} ${top - lift}, ${b.x} ${top - lift}, ${b.x} ${top}`, ends: [[a.x, top], [b.x, top]] });
        }
      });
      setArcs(next);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(fan);
    return () => observer?.disconnect();
  }, [signature]);

  return (
    <svg ref={svgRef} className="hand-links" aria-hidden="true" data-testid="hand-links">
      {arcs.map((arc) => (
        <g key={arc.key}>
          <path className={`hand-link linked-${arc.chain}`} d={arc.d} />
          {(arc.ends ?? []).map(([x, y]) => <circle key={x} className={`hand-link-end linked-${arc.chain}`} cx={x} cy={y} r={4.5} />)}
        </g>
      ))}
    </svg>
  );
}
