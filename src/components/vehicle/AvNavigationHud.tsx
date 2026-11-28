import React from 'react';
import {
  AlertOctagon,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CornerUpLeft,
  Eye,
  EyeOff,
  Flag,
} from 'lucide-react';
import type { AvRunSnapshot } from '../../types/domain';

export interface AvNavigationHudProps {
  snapshot: AvRunSnapshot;
  compact?: boolean;
  hudMinimal?: boolean;
  onToggleHudMinimal?: () => void;
}

export const AvNavigationHud: React.FC<AvNavigationHudProps> = ({
  snapshot,
  compact = false,
  hudMinimal = false,
  onToggleHudMinimal,
}) => {
  const veh = snapshot.vehicle;
  const dec = snapshot.latestDecision;
  const isBlocked = snapshot.status === 'STOPPED_BLOCKED';
  const isBacktracking = snapshot.status === 'BACKTRACKING';
  const isArrived = snapshot.status === 'COMPLETED' || veh.nextManeuver.type === 'ARRIVE';

  const ManeuverIcon =
    isBlocked || veh.nextManeuver.type === 'STOPPED'
      ? AlertOctagon
      : veh.nextManeuver.type === 'U_TURN' || isBacktracking
      ? CornerUpLeft
      : veh.nextManeuver.type === 'LEFT'
      ? ArrowLeft
      : veh.nextManeuver.type === 'RIGHT'
      ? ArrowRight
      : isArrived
      ? Flag
      : ArrowUp;

  const actionLabel = isBlocked
    ? 'Stopped — No legal route'
    : isBacktracking
    ? 'Backtracking return (B → A)'
    : veh.nextManeuver.type === 'U_TURN'
    ? 'Legal turnaround'
    : veh.nextManeuver.type === 'LEFT'
    ? 'Turn left'
    : veh.nextManeuver.type === 'RIGHT'
    ? 'Turn right'
    : isArrived
    ? 'Arrived at Target T'
    : 'Continue straight';

  const iconBg = isBlocked
    ? '#991b1b'
    : isBacktracking
    ? '#b45309'
    : '#0369a1';

  const currentJunction = snapshot.junctions.find((j) => j.id === veh.currentJunctionId);

  return (
    <section
      aria-label="Autonomous Vehicle Navigation HUD"
      className={`pointer-events-auto w-full ${compact ? 'max-w-xl' : 'max-w-2xl'} mx-auto`}
    >
      <div
        className="rounded-xl overflow-hidden shadow-xl"
        style={{
          backgroundColor: isBlocked
            ? 'rgba(127, 29, 29, 0.94)'
            : isBacktracking
            ? 'rgba(120, 53, 15, 0.94)'
            : 'rgba(9, 13, 20, 0.92)',
          color: '#f8fafc',
          border: isBlocked
            ? '1px solid rgba(254, 202, 202, 0.45)'
            : isBacktracking
            ? '1px solid rgba(251, 191, 36, 0.55)'
            : '1px solid rgba(148, 163, 184, 0.25)',
          backdropFilter: 'blur(12px)',
        }}
      >
        {/* Main Maneuver + ETA Row */}
        <div className="px-3 py-2.5 sm:px-4 sm:py-3 flex items-center justify-between gap-2.5 sm:gap-4">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <div
              className="w-9 h-9 sm:w-11 sm:h-11 rounded-lg flex items-center justify-center shrink-0"
              style={{ backgroundColor: iconBg }}
            >
              <ManeuverIcon className="w-5 h-5 sm:w-6 sm:h-6 text-white" strokeWidth={2.4} />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-1.5 sm:gap-2 flex-wrap">
                <span className="text-base sm:text-xl font-bold gp-tabular leading-none text-white">
                  {isBlocked
                    ? 'HALT'
                    : isArrived
                    ? '0 m'
                    : `${veh.nextManeuver.distanceMeters} m`}
                </span>
                <span
                  className="text-[11px] sm:text-xs font-medium"
                  style={{
                    color: isBlocked ? '#fecaca' : isBacktracking ? '#fde68a' : '#7dd3fc',
                  }}
                >
                  {actionLabel}
                </span>
              </div>
              <p className="text-xs sm:text-sm font-semibold truncate mt-0.5 text-white">
                {veh.nextManeuver.streetName}
              </p>
            </div>
          </div>

          <div
            className="flex items-center gap-2.5 sm:gap-4 pl-2.5 sm:pl-4 border-l shrink-0 gp-tabular"
            style={{ borderColor: 'rgba(148, 163, 184, 0.22)' }}
          >
            <div>
              <p className="text-[10px] sm:text-[11px]" style={{ color: '#94a3b8' }}>
                ETA
              </p>
              <p
                className="text-base sm:text-xl font-bold leading-none mt-0.5"
                style={{
                  color: isBlocked ? '#fca5a5' : isBacktracking ? '#fbbf24' : '#34d399',
                }}
              >
                {isArrived ? 'Done' : `${veh.etaSec}s`}
              </p>
            </div>
            <div>
              <p className="text-[10px] sm:text-[11px]" style={{ color: '#94a3b8' }}>
                Dist
              </p>
              <p className="text-xs sm:text-base font-bold leading-none mt-0.5 text-white">
                {(veh.remainingMeters / 1000).toFixed(2)} km
              </p>
              <p className="text-[10px] sm:text-[11px] mt-0.5" style={{ color: '#cbd5e1' }}>
                {veh.speedKmh} km/h
              </p>
            </div>
          </div>
        </div>

        {/* Clean Unboxed Telemetry & Algorithm Source Strip */}
        <div
          className="px-3 sm:px-4 py-1.5 sm:py-2 flex items-center justify-between gap-2 sm:gap-3 text-[11px] sm:text-xs border-t"
          style={{
            backgroundColor: 'rgba(6, 10, 17, 0.72)',
            borderColor: 'rgba(148, 163, 184, 0.16)',
            color: '#cbd5e1',
          }}
        >
          <div className="flex items-center gap-2 min-w-0 truncate gp-tabular">
            <span className="truncate font-medium text-white">
              At {currentJunction?.name ?? veh.currentJunctionId}
            </span>
            <span aria-hidden="true" style={{ color: '#64748b' }}>·</span>
            <span>{snapshot.clockStr}</span>
            <span aria-hidden="true" style={{ color: '#64748b' }}>·</span>
            <span className="truncate">
              Route: {dec?.liveSegmentCountOnRoute ?? 0} live + {dec?.mlSegmentCountOnRoute ?? 0} ML
              {(dec?.fallbackSegmentCountOnRoute ?? 0) > 0
                ? ` + ${dec?.fallbackSegmentCountOnRoute} fallback`
                : ''}
            </span>
          </div>

          {onToggleHudMinimal && (
            <button
              type="button"
              onClick={onToggleHudMinimal}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)', color: '#e2e8f0' }}
            >
              {hudMinimal ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{hudMinimal ? 'Show Controls' : 'HUD Focus'}</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
};
