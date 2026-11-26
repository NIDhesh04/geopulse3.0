import React from 'react';
import { Moon, Sun, Zap } from 'lucide-react';
import type { CostSource, ThemeMode } from '../../types/domain';

export const ThemeSegmentedControl: React.FC<{
  value: ThemeMode;
  onChange: (mode: ThemeMode) => void;
  compact?: boolean;
}> = ({ value, onChange, compact = false }) => {
  const options: { id: ThemeMode; label: string; icon: React.ReactNode }[] = [
    { id: 'dark', label: 'Dark', icon: <Moon className="w-3.5 h-3.5" /> },
    { id: 'light', label: 'Light', icon: <Sun className="w-3.5 h-3.5" /> },
    { id: 'cab-night', label: compact ? 'OLED' : 'Cab Night', icon: <Zap className="w-3.5 h-3.5" /> },
  ];

  return (
    <div
      role="group"
      aria-label="Theme selection"
      className="inline-flex items-center p-0.5 rounded-lg"
      style={{
        backgroundColor: 'var(--gp-bg-canvas)',
        border: '1px solid var(--gp-border-default)',
      }}
    >
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            aria-pressed={active}
            className={`inline-flex items-center gap-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1 text-xs'
            }`}
            style={
              active
                ? { backgroundColor: 'var(--gp-accent)', color: 'var(--gp-text-inverse)' }
                : { color: 'var(--gp-text-secondary)' }
            }
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
};

export function formatCostSourceLabel(source: CostSource): { text: string; color: string } {
  switch (source) {
    case 'LIVE_EDGE_SERVER':
      return { text: 'Live 2-Hop', color: 'var(--gp-success)' };
    case 'ML_SEASONAL_MODEL':
      return { text: 'ML Seasonal', color: 'var(--gp-accent)' };
    case 'ML_FALLBACK_STALE':
      return { text: 'ML Fallback (Stale)', color: 'var(--gp-warning)' };
    case 'EXCLUDED_CLOSED':
      return { text: 'Closed', color: 'var(--gp-danger)' };
    case 'EXCLUDED_SUPPRESSED':
      return { text: 'Suppressed (A→B)', color: 'var(--gp-danger)' };
    case 'EXCLUDED_PROHIBITED':
      return { text: 'Prohibited', color: 'var(--gp-danger)' };
  }
}
