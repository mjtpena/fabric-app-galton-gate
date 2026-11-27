/**
 * App configuration (JSX-free for tools/seed-fabric.mjs).
 */
import type { Persona } from '@x10/shared/identity';
import type { AppConfig } from '@x10/shared/runtime';

import { defs, type Schema } from './model';
import { seed } from './seed';

export const personas: Persona[] = [
  {
    sub: 'demo-lead-nina',
    name: 'Nina Alvarez',
    email: 'nina@meridian-goods.example',
    isAdmin: true,
    role: 'Fraud lead',
  },
  {
    sub: 'demo-reviewer-devon',
    name: 'Devon Brooks',
    email: 'devon@meridian-goods.example',
    isAdmin: false,
    role: 'Reviewer',
  },
  {
    sub: 'demo-reviewer-priya',
    name: 'Priya Nair',
    email: 'priya@meridian-goods.example',
    isAdmin: false,
    role: 'Reviewer',
  },
  {
    sub: 'demo-viewer-owen',
    name: 'Owen Grant',
    email: 'owen@meridian-goods.example',
    isAdmin: false,
    role: 'Viewer',
  },
];

export const config: AppConfig<Schema> = {
  appId: 'galton-gate',
  title: 'Galton Gate',
  tagline: 'Signal-scored order fraud review with expected-value triage and pick-wave priority',
  accent: 'crimson',
  // Custom 24x24 Galton board glyph: hopper funnel, staggered pegs, and twin gate rails
  logoPaths: [
    'M8 3h8l-2 4h-4L8 3z',
    'M12 10.5a0.75 0.75 0 1 0 0.001 0',
    'M9 13.5a0.75 0.75 0 1 0 0.001 0',
    'M15 13.5a0.75 0.75 0 1 0 0.001 0',
    'M6.5 16.5v4.5M17.5 16.5v4.5',
    'M4 21h16',
  ],
  defs,
  personas,
  seed,
  nav: [
    { to: '/', label: 'Drop zone', end: true },
    { to: '/bench', label: 'Review bench' },
    { to: '/gates', label: 'Gate keeper' },
    { to: '/pegboard', label: 'Pegboard' },
    { to: '/ledger', label: 'Ledger' },
    { to: '/about', label: 'About' },
  ],
};
