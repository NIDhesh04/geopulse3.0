import React, { useEffect } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { SimulatorPage } from './pages/SimulatorPage';
import { CockpitPage } from './pages/CockpitPage';
import { CompareLabPage } from './pages/CompareLabPage';
import { ModelExplorerPage } from './pages/ModelExplorerPage';
import { AlgoVisualizerPage } from './pages/AlgoVisualizerPage';

const AppRouter: React.FC = () => {
  const { route, togglePlay, step1s, stepToNextJunction, cycleTheme } = useApp();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        void step1s();
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        void stepToNextJunction();
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        cycleTheme();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, step1s, stepToNextJunction, cycleTheme]);

  if (route === '/cockpit') return <CockpitPage />;
  if (route === '/compare') return <CompareLabPage />;
  if (route === '/model') return <ModelExplorerPage />;
  if (route === '/algo') return <AlgoVisualizerPage />;
  return <SimulatorPage />;
};

export function App() {
  return (
    <AppProvider>
      <AppRouter />
    </AppProvider>
  );
}

export default App;
