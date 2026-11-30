import React from 'react';
import { useApp } from '../../context/AppContext';

const NAV_LINKS = [
  { path: '/', label: 'Live Simulator', mobileLabel: 'Simulator' },
  { path: '/cockpit', label: '3D Cockpit', mobileLabel: 'Cockpit' },
  { path: '/compare', label: 'A/B Compare', mobileLabel: 'Compare' },
  { path: '/model', label: 'ML Model', mobileLabel: 'ML Model' },
  { path: '/algo', label: 'Algo Lab', mobileLabel: 'Algo Lab' },
];

export const TopNavBar: React.FC = () => {
  const { route, navigate } = useApp();

  return (
    <header
      className="sticky top-0 z-30 border-b gp-divider shrink-0"
      style={{ backgroundColor: 'var(--gp-bg-surface)' }}
    >
      {/* Main row: Wordmark + Desktop Nav + Primary Action */}
      <div className="h-12 md:h-14 px-3 sm:px-6 flex items-center justify-between gap-3 md:gap-8">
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

        {/* Zone 2 (Desktop): Clean single-line text navigation links */}
        <nav
          className="hidden md:flex items-center gap-6 text-sm font-medium"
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
            className="gp-btn-primary px-3 sm:px-4 py-1.5 sm:py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 min-h-[32px] sm:min-h-[36px]"
          >
            {route === '/compare' ? 'Open Simulator' : 'Run A/B Demo'}
          </button>
        </div>
      </div>

      {/* Mobile Nav Row: All 5 pages always visible & tappable without clipping */}
      <nav
        className="md:hidden grid grid-cols-5 gap-1 px-2 py-1.5 border-t gp-divider"
        aria-label="Mobile navigation"
      >
        {NAV_LINKS.map((item) => {
          const active = route === item.path;
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => navigate(item.path)}
              className="py-1.5 px-1 rounded-md text-xs text-center whitespace-nowrap truncate transition-colors cursor-pointer"
              style={{
                color: active ? 'var(--gp-accent)' : 'var(--gp-text-secondary)',
                backgroundColor: active ? 'var(--gp-accent-soft, rgba(56, 189, 248, 0.12))' : 'transparent',
                fontWeight: active ? 600 : 500,
              }}
            >
              {item.mobileLabel}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
