import { Navigate, Route, Routes } from 'react-router-dom';

import { AppShell } from '@x10/shared/runtime';

import { AboutPage } from './pages/AboutPage';
import { GateKeeperPage } from './pages/GateKeeperPage';
import { HomePage } from './pages/HomePage';
import { LedgerPage } from './pages/LedgerPage';
import { PegboardPage } from './pages/PegboardPage';
import { ReviewBenchPage } from './pages/ReviewBenchPage';

export function App() {
  return (
    <Routes>
      <Route path="/" element={<AppShell immersive><HomePage /></AppShell>} />
      <Route path="/bench" element={<AppShell><ReviewBenchPage /></AppShell>} />
      <Route path="/bench/:orderId" element={<AppShell><ReviewBenchPage /></AppShell>} />
      <Route path="/gates" element={<AppShell><GateKeeperPage /></AppShell>} />
      <Route path="/pegboard" element={<AppShell><PegboardPage /></AppShell>} />
      <Route path="/ledger" element={<AppShell><LedgerPage /></AppShell>} />
      <Route path="/about" element={<AppShell><AboutPage /></AppShell>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
