/**
 * Key patterns: a picture derived from an account ID.
 *
 * An ID is the base32 hash of an identity key, so every character carries 5 bits:
 * 2 for the shape, 2 for its rotation, 1 for its colour. Nine characters fill a
 * 3x3 grid and the tenth picks the contact's colour. It is a recognition aid, not
 * a security check: lookalikes can be searched for, safety numbers cannot.
 */
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
export const COLOURS = ['yellow', 'sky', 'pink', 'green', 'violet', 'lime'] as const;
export type Colour = (typeof COLOURS)[number];
export type Shape = 'quarter' | 'triangle' | 'circle' | 'bar';
const SHAPES: Shape[] = ['quarter', 'triangle', 'circle', 'bar'];

export interface Cell {
  shape: Shape;
  rotation: 0 | 90 | 180 | 270;
  alt: boolean;
}

const bits = (c: string | undefined) => Math.max(0, ALPHABET.indexOf(c ?? 'a'));

export function patternFor(id: string): { cells: Cell[]; colour: Colour } {
  const cells = Array.from({ length: 9 }, (_, i): Cell => {
    const v = bits(id[i]);
    return { shape: SHAPES[v & 3], rotation: (((v >> 2) & 3) * 90) as Cell['rotation'], alt: v >> 4 === 1 };
  });
  return { cells, colour: COLOURS[bits(id[9]) % COLOURS.length] };
}
