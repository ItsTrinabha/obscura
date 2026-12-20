import { memo } from 'react';
import { Cell, patternFor } from '../pattern';

function shape(c: Cell) {
  if (c.shape === 'quarter') return <path d="M0 0h20A20 20 0 0 1 0 20z" />;
  if (c.shape === 'triangle') return <path d="M0 0h20L0 20z" />;
  if (c.shape === 'circle') return <circle cx="10" cy="10" r="10" />;
  return <rect width="20" height="10" />;
}

/** `lit` draws the full-colour print; otherwise a one-colour negative on dark film. */
export const KeyPattern = memo(function KeyPattern(props: { id: string; lit?: boolean; label?: string }) {
  const { cells, colour } = patternFor(props.id);
  return (
    <svg
      className={`key-pattern c-${colour} ${props.lit ? 'lit' : ''}`}
      viewBox="0 0 60 60"
      preserveAspectRatio="xMidYMid slice"
      {...(props.label ? { role: 'img', 'aria-label': props.label } : { 'aria-hidden': true })}
    >
      {cells.map((c, i) => (
        <g key={i} className={c.alt ? 'b' : 'a'} transform={`translate(${(i % 3) * 20} ${Math.floor(i / 3) * 20}) rotate(${c.rotation} 10 10)`}>
          {shape(c)}
        </g>
      ))}
    </svg>
  );
});

export const colourClass = (id: string) => `c-${patternFor(id).colour}`;

/** The row of film perforations used as a divider. */
export const Perforations = () => <div className="perfs" aria-hidden="true" />;
