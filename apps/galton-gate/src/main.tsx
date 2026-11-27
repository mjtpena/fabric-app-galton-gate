import { BookOpen, ClipboardCheck, Columns3, ReceiptText, SlidersHorizontal, Sparkles } from 'lucide-react';

import { mountApp } from '@x10/shared/runtime';

import { App } from './App';
import { config } from './app.config';
import './index.css';

const ICONS = [
  <Sparkles key="drop" size={16} />,
  <ClipboardCheck key="bench" size={16} />,
  <Columns3 key="gates" size={16} />,
  <SlidersHorizontal key="pegs" size={16} />,
  <ReceiptText key="ledger" size={16} />,
  <BookOpen key="about" size={16} />,
];

const nav = config.nav.map((item, idx) => ({ ...item, icon: ICONS[idx] }));

mountApp({ ...config, nav }, <App />);
