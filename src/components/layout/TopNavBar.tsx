import React from 'react';
import { useApp } from '../../context/AppContext';

const NAV_LINKS = [
  { path: '/', label: 'Live Simulator' },
  { path: '/cockpit', label: '3D Cockpit' },
  { path: '/compare', label: 'A/B Compare' },
  { path: '/model', label: 'ML Model' },
];

export const TopNavBar: React.FC = () => {
  const { route, navigate } = useApp();

  return (
    <header
      className="sticky top-0 z-30 h-14 px-6 border-b gp-divider flex items-center justify-between gap-8"
      style={{ backgroundColor: 'var(--gp-bg-surface)' }}
    >
      {/* Zone 1: Single text wordmark */}
      <a
        href="#/"
        onClick={(e) => {
          e.preventDefault();
          navigate('/');
        }}
        className="text-base font-bold tracking-tight whitespace-nowrap shrink-0"
        style={{ color: 'var(--gp-text-primary)', fontFamily: 'var(--gp-font-display)' }}
      >
        GeoPulse
      </a>

      {/* Zone 2: Clean single-line text navigation links */}
      <nav
        className="flex items-center gap-6 text-sm font-medium overflow-x-auto"
        aria-label="Primary navigation"
      >
        {NAV_LINKS.map((item) => {
          const active = route === item.path;
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => navigate(item.path)}
              className="whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer hover:underline underline-offset-4"
              style={{
                color: active ? 'var(--gp-accent)' : 'var(--gp-text-secondary)',
                fontWeight: active ? 600 : 500,
              }}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: 1 primary action */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={() => navigate(route === '/compare' ? '/' : '/compare')}
          className="gp-btn-primary px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 min-h-[36px]"
        >
          {route === '/compare' ? 'Open Simulator' : 'Run A/B Demo'}
        </button>
      </div>
    </header>
  );
};
