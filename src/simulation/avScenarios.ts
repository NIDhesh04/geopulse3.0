import type { AvScenarioDefinition, AvScenarioId } from '../types/domain.ts';

/* ==========================================================================
   GeoPulse Automated Vehicle Demonstration Scenarios (Real Jaipur 3D Graph)
   Ordered 1–6 to match the exact core AV routing & recovery matrix, plus
   threshold/staleness verification and Custom Source -> Target selection:
   1. Normal traffic                -> STAY
   2. Sudden congestion             -> SWITCH BRANCH
   3. Future congestion prediction  -> PREDICTIVE REROUTE
   4. Road closure                  -> REROUTE / NO ROUTE
   5. Controlled backtracking       -> BACKTRACK
   6. Congestion recovery           -> MEMORY + RE-EVALUATION
   7. Brief red-light delay         -> CONTINUE (threshold guard)
   8. Stale edge-server fallback    -> ML FALLBACK
   9. Custom Route (Pick Any S → T) -> INTERACTIVE
   ========================================================================== */

export const AV_SCENARIOS: AvScenarioDefinition[] = [
  {
    id: 'normal_traffic_stay',
    orderNumber: 1,
    expectedDecisionBadge: 'STAY',
    name: '1. Normal Traffic — STAY',
    shortLabel: '1. Normal → STAY',
    description:
      'AV departs Sodala (S) toward SMS Civic Hub (T) under steady weekday winter flow. Live 2-hop edge-server costs match the seasonal ML baseline closely, so Dijkstra stays locked on the planned optimal corridor without unnecessary reroutes or reversals.',
    learningGoal:
      'Baseline verification: live 2-hop telemetry agrees with the pretrained seasonal ML model → AV maintains its planned branch (STAY).',
    originJunctionId: 'J_SODALA',
    destinationJunctionId: 'J_SMS_HOSPITAL',
    destinationLabel: 'SMS Civic Hub (Target T)',
    startHour: 10,
    startMinute: 15,
    dayType: 'tuesday',
    season: 'winter',
    weather: 'clear',
    defaultBacktrackingEnabled: true,
    defaultMinSavingSec: 35,
    defaultStaleThresholdSec: 30,
    initialClosedRoadIds: [],
    initialStaleRoadIds: [],
    scriptedEvents: [],
    expectedOutcome:
      'AV travels smoothly S → T using live 2-hop + ML weights with 0 branch switches and 0 reversals (STAY).',
  },
  {
    id: 'sudden_congestion_switch',
    orderNumber: 2,
    expectedDecisionBadge: 'SWITCH BRANCH',
    name: '2. Sudden Congestion — SWITCH BRANCH',
    shortLabel: '2. Congestion → SWITCH',
    description:
      'AV departs Vaishali Nagar (S) toward SMS Civic Hub (T). As the AV arrives at Sodala, live edge servers report sudden severe congestion (+175s) on Ajmer Road ahead inside Hop-1/Hop-2. Because the AV has NOT entered the jammed edge yet, it switches branches via Hatwara Local Street / New Sanganer Road.',
    learningGoal:
      'Proves proactive branch switching inside the live 2-hop window — including using smaller local street connectors — before committing to a congested arterial.',
    originJunctionId: 'J_VAISHALI',
    destinationJunctionId: 'J_SMS_HOSPITAL',
    destinationLabel: 'SMS Civic Hub (Target T)',
    startHour: 9,
    startMinute: 10,
    dayType: 'tuesday',
    season: 'winter',
    weather: 'clear',
    defaultBacktrackingEnabled: true,
    defaultMinSavingSec: 35,
    defaultStaleThresholdSec: 30,
    initialClosedRoadIds: [],
    initialStaleRoadIds: [],
    scriptedEvents: [
      {
        triggerOnReachJunctionId: 'J_SODALA',
        roadIds: ['R_J_SODALA_J_CIVIL_LINES', 'R_J_CIVIL_LINES_J_GOVT_HOSTEL'],
        kind: 'SEVERE_QUEUE',
        extraDelaySec: 175,
        extraWaitSec: 25,
        reason: 'Live edge server detects sudden bottleneck (+175s) on Ajmer Rd ahead of Sodala inside Hop-1/Hop-2',
      },
    ],
    expectedOutcome:
      'At Sodala, live Hop-1 cost spikes above alternate branches; AV executes SWITCH BRANCH onto the Hatwara local street / Bais Godam bypass with 0 reversals.',
  },
  {
    id: 'future_congestion_predictive',
    orderNumber: 3,
    expectedDecisionBadge: 'PREDICTIVE REROUTE',
    name: '3. Future Congestion Prediction — PREDICTIVE REROUTE',
    shortLabel: '3. Future ML → PREDICTIVE',
    description:
      'AV departs Airport T2 (S) at 17:45 Weekday toward Badi Chaupar (T). Local roads within 2 hops are currently clear, but projected-time FIFO Dijkstra queries the pretrained seasonal ML model at future entry clocks (>2 hops ahead) where Tonk Road & MI Road build severe 18:00+ evening rush congestion, triggering a predictive reroute onto JLN Marg / Jawahar Nagar Bypass.',
    learningGoal:
      'Demonstrates why GeoPulse combines 2-hop live observations with projected-time ML predictions (>2 hops) to preempt future bottlenecks early.',
    originJunctionId: 'J_AIRPORT_T2',
    destinationJunctionId: 'J_BADI_CHP',
    destinationLabel: 'Badi Chaupar Heritage Hub (Target T)',
    startHour: 17,
    startMinute: 45,
    dayType: 'tuesday',
    season: 'monsoon',
    weather: 'scheduled_event',
    defaultBacktrackingEnabled: true,
    defaultMinSavingSec: 35,
    defaultStaleThresholdSec: 30,
    initialClosedRoadIds: [],
    initialStaleRoadIds: [],
    scriptedEvents: [
      {
        triggerOnReachJunctionId: 'J_JAWAHAR_CIR',
        roadIds: [
          'R_J_GOPALPURA_J_GANDHI_NGR',
          'R_J_GANDHI_NGR_J_LAL_KOTHI',
          'R_J_LAL_KOTHI_J_RAMBAGH',
          'R_J_RAMBAGH_J_NARAYAN_SGH',
        ],
        kind: 'FUTURE_SURGE_FORECAST',
        extraDelaySec: 130,
        extraWaitSec: 18,
        reason: 'Pretrained seasonal ML model projects 18:00+ evening rush + scheduled event surge along Tonk Road (>2 hops ahead)',
      },
    ],
    expectedOutcome:
      'While Hop-1/Hop-2 roads near Jawahar Circle are completely green, Dijkstra shifts preemptively onto the eastern JLN Marg / Raja Park corridor (PREDICTIVE REROUTE).',
  },
  {
    id: 'road_closure_reroute',
    orderNumber: 4,
    expectedDecisionBadge: 'REROUTE / NO ROUTE',
    name: '4. Road Closure — REROUTE / NO ROUTE',
    shortLabel: '4. Closure → REROUTE / NO ROUTE',
    description:
      'AV travels S → A → B (Govt. Hostel Circle). Upon reaching B, edge servers confirm ALL onward departures from B are CLOSED. With Backtracking OFF the AV halts safely (NO ROUTE); with Backtracking ON it executes a legal escape REROUTE back to A and finishes via Bais Godam.',
    learningGoal:
      'Confirms that edge-server closures remove edges (finite ML estimates can never override a closure) and shows NO ROUTE vs legal escape REROUTE.',
    originJunctionId: 'J_SODALA',
    destinationJunctionId: 'J_SMS_HOSPITAL',
    destinationLabel: 'SMS Civic Hub (Target T)',
    startHour: 18,
    startMinute: 15,
    dayType: 'tuesday',
    season: 'summer',
    weather: 'scheduled_event',
    defaultBacktrackingEnabled: true,
    defaultMinSavingSec: 35,
    defaultStaleThresholdSec: 30,
    initialClosedRoadIds: [],
    initialStaleRoadIds: [],
    scriptedEvents: [
      {
        triggerOnReachJunctionId: 'J_GOVT_HOSTEL',
        roadIds: [
          'R_J_GOVT_HOSTEL_J_STATUE_CIR',
          'R_J_GOVT_HOSTEL_J_PANCH_BATTI',
          'R_J_GOVT_HOSTEL_J_SINDHI_CAMP',
          'R_J_GOVT_HOSTEL_J_KHASA_KOTHI',
        ],
        kind: 'CLOSE_ROAD',
        reason: 'Edge server confirms full road closure on every onward departure ahead of Govt. Hostel Circle (B)',
      },
    ],
    expectedOutcome:
      'Backtracking OFF → NO ROUTE (AV halts safely at B). Backtracking ON → Mandatory legal return B→A and reroute via Bais Godam to Target T.',
  },
  {
    id: 'controlled_backtracking',
    orderNumber: 5,
    expectedDecisionBadge: 'BACKTRACK',
    name: '5. Controlled Backtracking — BACKTRACK',
    shortLabel: '5. Severe Queue → BACKTRACK',
    description:
      'AV departs Sodala (S) → Civil Lines (A) → Govt. Hostel (B) toward SMS Civic Hub (T). Upon reaching B, live edge servers detect a severe +205s queue spike across onward exits that ML did not foresee. GeoPulse compares Continue from B vs Return B→A + Bypass on the same frozen snapshot, executes BACKTRACK, and suppresses A→B.',
    learningGoal:
      'Core backtracking recovery: proves Return B→A + bypass beats Continue from B by >35s threshold while anti-oscillation guarantees 0 repeated reversals.',
    originJunctionId: 'J_SODALA',
    destinationJunctionId: 'J_SMS_HOSPITAL',
    destinationLabel: 'SMS Civic Hub (Target T)',
    startHour: 8,
    startMinute: 42,
    dayType: 'tuesday',
    season: 'monsoon',
    weather: 'rain',
    defaultBacktrackingEnabled: true,
    defaultMinSavingSec: 35,
    defaultStaleThresholdSec: 30,
    initialClosedRoadIds: [],
    initialStaleRoadIds: [],
    scriptedEvents: [
      {
        triggerOnReachJunctionId: 'J_GOVT_HOSTEL',
        roadIds: [
          'R_J_GOVT_HOSTEL_J_STATUE_CIR',
          'R_J_GOVT_HOSTEL_J_PANCH_BATTI',
          'R_J_GOVT_HOSTEL_J_SINDHI_CAMP',
          'R_J_GOVT_HOSTEL_J_KHASA_KOTHI',
        ],
        kind: 'SEVERE_QUEUE',
        extraDelaySec: 205,
        extraWaitSec: 30,
        reason: 'Live edge server detects severe multi-lane queue spike (+205s) on all onward exits ahead of Node B',
      },
    ],
    expectedOutcome:
      'With Backtracking ON: AV returns B→A (Govt. Hostel → Civil Lines), suppresses A→B, takes Civil Lines Inner Lane / Bais Godam bypass, saving ~140–170s with 0 oscillations.',
  },
  {
    id: 'congestion_recovery_memory',
    orderNumber: 6,
    expectedDecisionBadge: 'MEMORY + RE-EVALUATION',
    name: '6. Congestion Recovery — MEMORY + RE-EVALUATION',
    shortLabel: '6. Recovery → MEMORY + RE-EVAL',
    description:
      'AV enters Node B (Govt. Hostel), detects a severe queue, backtracks B→A, and stores A→B in anti-oscillation suppression memory. Moments later after returning to Civil Lines (A), live edge servers confirm the incident has cleared! GeoPulse re-evaluates its suppression memory against fresh live data and cleanly lifts the ban while completing the trip without oscillation.',
    learningGoal:
      'Demonstrates non-permanent anti-oscillation memory: suppressed edges stay remembered while congested, then are re-evaluated and restored once live recovery is verified.',
    originJunctionId: 'J_SODALA',
    destinationJunctionId: 'J_SMS_HOSPITAL',
    destinationLabel: 'SMS Civic Hub (Target T)',
    startHour: 9,
    startMinute: 30,
    dayType: 'tuesday',
    season: 'winter',
    weather: 'clear',
    defaultBacktrackingEnabled: true,
    defaultMinSavingSec: 35,
    defaultStaleThresholdSec: 30,
    initialClosedRoadIds: [],
    initialStaleRoadIds: [],
    scriptedEvents: [
      {
        triggerOnReachJunctionId: 'J_GOVT_HOSTEL',
        roadIds: [
          'R_J_GOVT_HOSTEL_J_STATUE_CIR',
          'R_J_GOVT_HOSTEL_J_PANCH_BATTI',
          'R_J_GOVT_HOSTEL_J_SINDHI_CAMP',
          'R_J_GOVT_HOSTEL_J_KHASA_KOTHI',
        ],
        kind: 'SEVERE_QUEUE',
        extraDelaySec: 200,
        extraWaitSec: 28,
        reason: 'Transient stall blocks onward exits at Govt. Hostel (B) — AV backtracks and writes A→B into suppression memory',
      },
      {
        triggerAtTick: 115,
        roadIds: [
          'R_J_GOVT_HOSTEL_J_STATUE_CIR',
          'R_J_GOVT_HOSTEL_J_PANCH_BATTI',
          'R_J_GOVT_HOSTEL_J_SINDHI_CAMP',
          'R_J_GOVT_HOSTEL_J_KHASA_KOTHI',
        ],
        kind: 'CLEAR_CONGESTION',
        reason: 'Edge servers confirm queue cleared at Govt. Hostel — GeoPulse triggers Memory Re-Evaluation and lifts stale suppression',
      },
    ],
    expectedOutcome:
      'Phase 1: Backtrack B→A & suppress A→B. Phase 2: Onward bypass starts; live recovery clears queue → MEMORY + RE-EVALUATION logs and lifts suppression cleanly.',
  },
  {
    id: 'brief_red_light_continue',
    orderNumber: 7,
    expectedDecisionBadge: 'CONTINUE (GUARD)',
    name: '7. Brief Red-Light Delay — Threshold Guard (STAY)',
    shortLabel: '7. Red Light → CONTINUE',
    description:
      'Same corridor S → A → B → T, but at Govt. Hostel (B) the edge server reports only a brief +26s red-signal queue delay. GeoPulse runs the backtracking check, sees saving < 35s threshold, and chooses CONTINUE.',
    learningGoal:
      'Proves the configurable minimum-saving threshold stops the AV from overreacting to ordinary traffic-signal waits.',
    originJunctionId: 'J_SODALA',
    destinationJunctionId: 'J_SMS_HOSPITAL',
    destinationLabel: 'SMS Civic Hub (Target T)',
    startHour: 8,
    startMinute: 42,
    dayType: 'tuesday',
    season: 'winter',
    weather: 'clear',
    defaultBacktrackingEnabled: true,
    defaultMinSavingSec: 35,
    defaultStaleThresholdSec: 30,
    initialClosedRoadIds: [],
    initialStaleRoadIds: [],
    scriptedEvents: [
      {
        triggerOnReachJunctionId: 'J_GOVT_HOSTEL',
        roadIds: ['R_J_GOVT_HOSTEL_J_STATUE_CIR', 'R_J_GOVT_HOSTEL_J_PANCH_BATTI'],
        kind: 'BRIEF_RED_LIGHT',
        extraDelaySec: 14,
        extraWaitSec: 12,
        reason: 'Brief red-signal queue delay observed at Govt. Hostel Circle (+26s total)',
      },
    ],
    expectedOutcome:
      'Recovery policy evaluates Return B→A vs Continue, finds Return is slower than continuing, and selects STAY / CONTINUE_FORWARD.',
  },
  {
    id: 'stale_edge_server_fallback',
    orderNumber: 8,
    expectedDecisionBadge: 'ML FALLBACK',
    name: '8. Monsoon 08:42 + Stale Edge-Server Fallback',
    shortLabel: '8. Stale → ML FALLBACK',
    description:
      'AV departs Vaishali Nagar (S) at 08:42 weekday during heavy monsoon. Two edge servers inside the 2-hop window publish stale readings (>30s old), falling back automatically to the pretrained seasonal ML model.',
    learningGoal:
      'Demonstrates the 4-case cost table: Live 2-hop, ML >2 hops, Stale fallback to ML (logged), and Closed exclusion.',
    originJunctionId: 'J_VAISHALI',
    destinationJunctionId: 'J_SMS_HOSPITAL',
    destinationLabel: 'SMS Civic Hub (Target T)',
    startHour: 8,
    startMinute: 42,
    dayType: 'tuesday',
    season: 'monsoon',
    weather: 'heavy_monsoon',
    defaultBacktrackingEnabled: true,
    defaultMinSavingSec: 35,
    defaultStaleThresholdSec: 30,
    initialClosedRoadIds: ['R_J_PANCH_BATTI_J_AJMERI_GATE'],
    initialStaleRoadIds: ['R_J_QUEENS_RD_J_SODALA', 'R_J_SODALA_J_CIVIL_LINES'],
    scriptedEvents: [],
    expectedOutcome:
      'Stale Hop-1/Hop-2 roads fall back cleanly to the Monsoon 08:42 ML seasonal model while fresh roads keep live telemetry.',
  },
  {
    id: 'custom_route',
    orderNumber: 9,
    expectedDecisionBadge: 'CUSTOM S → T',
    name: '9. Custom Route — Pick Any Source (S) & Target (T)',
    shortLabel: '9. Custom S → T',
    description:
      'Choose any two of Jaipur’s 67 junctions (arterials, highways, heritage gates, or smaller local streets) via dropdowns or clicking directly on the 3D map, and run the complete GeoPulse 2-hop live + seasonal ML + backtracking algorithm.',
    learningGoal:
      'Interactive live sandbox: test any origin-destination pair, inject congestion/closures on any street, and inspect every node decision.',
    originJunctionId: 'J_VAISHALI',
    destinationJunctionId: 'J_BADI_CHP',
    destinationLabel: 'Custom Target (T)',
    startHour: 9,
    startMinute: 0,
    dayType: 'tuesday',
    season: 'winter',
    weather: 'clear',
    defaultBacktrackingEnabled: true,
    defaultMinSavingSec: 35,
    defaultStaleThresholdSec: 30,
    initialClosedRoadIds: [],
    initialStaleRoadIds: [],
    scriptedEvents: [],
    expectedOutcome:
      'Computes live 2-hop + ML seasonal optimal route between your selected S and T across major roads and local streets.',
  },
];

export function getAvScenarioById(id: AvScenarioId): AvScenarioDefinition {
  return AV_SCENARIOS.find((s) => s.id === id) ?? AV_SCENARIOS[4]; // fallback to controlled_backtracking
}
