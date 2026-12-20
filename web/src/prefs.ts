import { useCallback, useEffect, useState } from 'react';

/** Display preferences. Not secret, so they live in localStorage and also style the lock screen. */
export interface Prefs {
  theme: 'system' | 'darkroom' | 'daylight';
  size: number; // index into SIZES
  hidePreviews: boolean;
  statusWords: boolean;
  reduceMotion: boolean;
  plainColours: boolean;
}

export const SIZES = [
  { label: 'Small', scale: 90 },
  { label: 'Default', scale: 100 },
  { label: 'Large', scale: 120 },
  { label: 'Extra large', scale: 140 },
  { label: 'Largest', scale: 165 },
];

const KEY = 'obscura-display';
const DEFAULTS: Prefs = { theme: 'system', size: 1, hidePreviews: false, statusWords: true, reduceMotion: false, plainColours: false };

function load(): Prefs {
  try {
    const p = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>) };
    if (!SIZES[p.size]) p.size = DEFAULTS.size;
    return p;
  } catch {
    return DEFAULTS;
  }
}

export function usePrefs(): [Prefs, (change: Partial<Prefs>) => void] {
  const [prefs, setPrefs] = useState(load);

  useEffect(() => {
    const light = matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      const root = document.documentElement;
      root.dataset.theme = prefs.theme === 'system' ? (light.matches ? 'daylight' : 'darkroom') : prefs.theme;
      root.dataset.motion = prefs.reduceMotion ? 'reduce' : 'full';
      root.dataset.colours = prefs.plainColours ? 'plain' : 'key';
      root.style.fontSize = `${SIZES[prefs.size].scale}%`;
    };
    apply();
    light.addEventListener('change', apply);
    return () => light.removeEventListener('change', apply);
  }, [prefs]);

  const update = useCallback((change: Partial<Prefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...change };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* private mode: the choice lasts until the tab closes */
      }
      return next;
    });
  }, []);

  return [prefs, update];
}
