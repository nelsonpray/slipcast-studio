import { useCallback, useEffect, useState } from 'react';

export type StudioTheme = 'light' | 'dark';

const STORAGE_KEY = 'slipcast-studio-theme';
let grainInstalled = false;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a lightweight, cached 128×128 monochrome paper/clay grain PNG data URI
 * and stores it in `--studio-grain-url` on `:root`. Avoids live SVG feTurbulence filters.
 */
export function installStaticGrainTile(): void {
  if (grainInstalled || typeof document === 'undefined') return;
  grainInstalled = true;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const img = ctx.createImageData(size, size);
  const data = img.data;
  const rand = mulberry32(20261225);

  for (let i = 0; i < size * size; i++) {
    const r = rand();
    // Subtle organic fiber + mineral speck distribution centered on neutral mid-gray
    let v = 128 + (r - 0.5) * 90;
    if (r > 0.985) v = 35; // occasional dark clay speck
    else if (r < 0.015) v = 225; // occasional warm paper fleck
    const clamped = Math.max(0, Math.min(255, Math.round(v)));
    const idx = i * 4;
    data[idx] = clamped;
    data[idx + 1] = clamped;
    data[idx + 2] = clamped;
    data[idx + 3] = 255;
  }

  ctx.putImageData(img, 0, 0);
  const dataUrl = canvas.toDataURL('image/png');
  document.documentElement.style.setProperty('--studio-grain-url', `url("${dataUrl}")`);
}

function readInitialTheme(): StudioTheme {
  if (typeof window === 'undefined') return 'light';
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // Ignore storage access errors
  }
  return 'light';
}

export function applyStudioThemeToDom(theme: StudioTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
}

export function useStudioTheme() {
  const [theme, setThemeState] = useState<StudioTheme>(() => {
    const initial = readInitialTheme();
    applyStudioThemeToDom(initial);
    return initial;
  });

  useEffect(() => {
    installStaticGrainTile();
    applyStudioThemeToDom(theme);
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Ignore storage access errors
    }
  }, [theme]);

  const setTheme = useCallback((next: StudioTheme) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  return { theme, setTheme, toggleTheme };
}
