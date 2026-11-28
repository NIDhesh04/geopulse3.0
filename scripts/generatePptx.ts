import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import PptxGenJS from 'pptxgenjs';

/* ==========================================================================
   GeoPulse Jaipur — 15-Slide Widescreen (16:9) Presentation Generator
   Generates docs/GeoPulse_Jaipur_Presentation.pptx with custom vector DSA
   diagrams, native charts, clean typography, and embedded speaker notes.
   ========================================================================== */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../docs/GeoPulse_Jaipur_Presentation.pptx');

// Theme palette (GeoPulse Dark Slate + Emerald Live + Sky ML + Amber Backtrack)
const C = {
  bg: '090D14',
  surface: '111827',
  elevated: '182235',
  border: '26334A',
  text: 'F8FAFC',
  muted: '94A3B8',
  soft: 'CBD5E1',
  emerald: '10B981',
  emeraldBg: '0B2E26',
  sky: '38BDF8',
  skyBg: '0C283B',
  cyan: '06B6D4',
  amber: 'F59E0B',
  amberBg: '33220A',
  red: 'EF4444',
  redBg: '361318',
  purple: 'A78BFA',
  white: 'FFFFFF',
};

const FONT = 'Segoe UI';
const MONO = 'Consolas';

function addChrome(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  sectionTag: string,
  title: string,
  slideNum: number,
  totalSlides = 15
) {
  slide.background = { color: C.bg };

  // Subtle top accent bar
  slide.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: 13.333,
    h: 0.06,
    fill: { color: C.sky },
    line: { color: C.sky, width: 0 },
  });

  // Section pill
  slide.addText(sectionTag.toUpperCase(), {
    x: 0.6,
    y: 0.25,
    w: 5.5,
    h: 0.28,
    fontFace: FONT,
    fontSize: 10,
    bold: true,
    color: C.sky,
    charSpacing: 1.4,
  });

  // Slide Title
  slide.addText(title, {
    x: 0.6,
    y: 0.52,
    w: 12.1,
    h: 0.55,
    fontFace: FONT,
    fontSize: 24,
    bold: true,
    color: C.text,
  });

  // Thin divider line under header
  slide.addShape(pptx.ShapeType.line, {
    x: 0.6,
    y: 1.12,
    w: 12.13,
    h: 0,
    line: { color: C.border, width: 1 },
  });

  // Footer
  slide.addText('GeoPulse Jaipur · Autonomous Vehicle Routing & Controlled Backtracking', {
    x: 0.6,
    y: 7.12,
    w: 9.5,
    h: 0.28,
    fontFace: FONT,
    fontSize: 9,
    color: C.muted,
  });
  slide.addText(`${slideNum} / ${totalSlides}`, {
    x: 11.4,
    y: 7.12,
    w: 1.33,
    h: 0.28,
    fontFace: MONO,
    fontSize: 9.5,
    bold: true,
    color: C.muted,
    align: 'right',
  });
}

function addCard(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  x: number,
  y: number,
  w: number,
  h: number,
  opts?: { fill?: string; border?: string; accentTop?: string }
) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x,
    y,
    w,
    h,
    rectRadius: 0.08,
    fill: { color: opts?.fill ?? C.surface },
    line: { color: opts?.border ?? C.border, width: 1.2 },
  });
  if (opts?.accentTop) {
    slide.addShape(pptx.ShapeType.rect, {
      x: x + 0.08,
      y,
      w: w - 0.16,
      h: 0.05,
      fill: { color: opts.accentTop },
      line: { color: opts.accentTop, width: 0 },
    });
  }
}

function addNode(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  cx: number,
  cy: number,
  label: string,
  sub: string,
  color: string,
  r = 0.28
) {
  slide.addShape(pptx.ShapeType.ellipse, {
    x: cx - r,
    y: cy - r,
    w: r * 2,
    h: r * 2,
    fill: { color },
    line: { color: C.white, width: 1.5 },
  });
  slide.addText(label, {
    x: cx - r,
    y: cy - r,
    w: r * 2,
    h: r * 2,
    fontFace: FONT,
    fontSize: 13,
    bold: true,
    color: C.white,
    align: 'center',
    valign: 'middle',
  });
  if (sub) {
    slide.addText(sub, {
      x: cx - 0.72,
      y: cy + r + 0.04,
      w: 1.44,
      h: 0.26,
      fontFace: FONT,
      fontSize: 8.5,
      color: C.soft,
      align: 'center',
    });
  }
}

async function buildDeck() {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in
  pptx.author = 'NIDhesh04';
  pptx.title = 'GeoPulse Jaipur — Autonomous Vehicle Routing & Controlled Backtracking';
  pptx.subject = 'Autonomous Vehicle Routing, 2-Hop Live Telemetry, 7-Day Seasonal ML, Controlled Backtracking';

  // =========================================================================
  // SLIDE 1: TITLE SLIDE
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: C.bg };

    // Left accent bar
    s.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 0.18,
      h: 7.5,
      fill: { color: C.emerald },
      line: { color: C.emerald, width: 0 },
    });

    // Decorative glowing rings (top-right subtle radar aesthetic)
    s.addShape(pptx.ShapeType.ellipse, {
      x: 8.9,
      y: 0.7,
      w: 3.8,
      h: 3.8,
      fill: { color: C.skyBg, transparency: 55 },
      line: { color: C.sky, width: 1.2, dashType: 'dash' },
    });
    s.addShape(pptx.ShapeType.ellipse, {
      x: 9.65,
      y: 1.45,
      w: 2.3,
      h: 2.3,
      fill: { color: C.emeraldBg, transparency: 35 },
      line: { color: C.emerald, width: 1.8 },
    });
    s.addText('2-HOP LIVE\n+ 7-DAY ML', {
      x: 9.65,
      y: 2.18,
      w: 2.3,
      h: 0.85,
      fontFace: MONO,
      fontSize: 12,
      bold: true,
      color: C.emerald,
      align: 'center',
      valign: 'middle',
    });

    // Badge
    addCard(pptx, s, 0.85, 1.15, 4.35, 0.42, { fill: C.skyBg, border: C.sky });
    s.addText('AUTONOMOUS VEHICLE ROUTING ENGINE', {
      x: 0.85,
      y: 1.15,
      w: 4.35,
      h: 0.42,
      fontFace: FONT,
      fontSize: 11,
      bold: true,
      color: C.sky,
      align: 'center',
      valign: 'middle',
      charSpacing: 1.2,
    });

    s.addText('GeoPulse Jaipur', {
      x: 0.85,
      y: 1.78,
      w: 8.2,
      h: 1.0,
      fontFace: FONT,
      fontSize: 48,
      bold: true,
      color: C.text,
    });

    s.addText(
      'Autonomous Vehicle Routing with 2-Hop Live Telemetry,\n7-Day Seasonal ML & Loop-Free Controlled Backtracking',
      {
        x: 0.85,
        y: 2.82,
        w: 8.4,
        h: 1.1,
        fontFace: FONT,
        fontSize: 20,
        color: C.soft,
        lineSpacingMultiple: 1.25,
      }
    );

    s.addText(
      'Deterministic, explainable street-level routing across Jaipur’s real 21,937-street OpenStreetMap network',
      {
        x: 0.85,
        y: 4.05,
        w: 8.4,
        h: 0.45,
        fontFace: FONT,
        fontSize: 13.5,
        color: C.muted,
      }
    );

    // 4 Bottom Stat Pills
    const stats = [
      { v: '10,156', l: 'OSM Intersections', col: C.sky },
      { v: '21,937', l: 'Directed Streets', col: C.emerald },
      { v: '5.25%', l: 'Unseen-Date MAPE', col: C.amber },
      { v: '305s', l: 'Saved in A/B Test', col: C.emerald },
    ];
    stats.forEach((st, idx) => {
      const bx = 0.85 + idx * 3.0;
      addCard(pptx, s, bx, 5.25, 2.75, 1.2, { fill: C.surface, border: C.border, accentTop: st.col });
      s.addText(st.v, {
        x: bx + 0.18,
        y: 5.42,
        w: 2.4,
        h: 0.52,
        fontFace: MONO,
        fontSize: 26,
        bold: true,
        color: st.col,
      });
      s.addText(st.l, {
        x: bx + 0.18,
        y: 5.96,
        w: 2.4,
        h: 0.35,
        fontFace: FONT,
        fontSize: 11.5,
        color: C.soft,
      });
    });

    s.addNotes(
      'Good morning everyone. Today we are presenting GeoPulse Jaipur — an autonomous vehicle routing and recovery system built over Jaipur’s real street network. It combines live 2-hop road telemetry, a 7-day seasonal ML forecasting model, and a loop-free controlled backtracking algorithm, all deployed live as a full-stack 3D web application.'
    );
  }

  // =========================================================================
  // SLIDE 2: PROBLEM STATEMENT (ZERO COMPARISONS — 4 DEMONSTRABLE CHALLENGES)
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '01 · Problem Statement', 'Core Challenges in Autonomous Urban Routing', 2);

    const pillars = [
      {
        num: '01',
        title: 'Live Local Volatility vs. Future Traffic',
        body: 'Sudden queues, road closures, and sensor dropouts happen right ahead of the vehicle, while downstream corridors shift hour-by-hour across days of the week, seasons, and weather.',
        demo: 'Live Demo: Scenario 3 (Predictive Reroute) & Scenario 8 (Stale Fallback)',
        col: C.emerald,
      },
      {
        num: '02',
        title: 'Street-Level & Turn-Level Realism',
        body: 'Urban routing must include smaller neighborhood streets alongside arterials, and account for turn-specific legality and signal waits (LEFT vs. STRAIGHT vs. RIGHT vs. U-TURN) without double-counting.',
        demo: 'Live Demo: 21,937-Street Jaipur OSM Map & ML Model Explorer',
        col: C.sky,
      },
      {
        num: '03',
        title: 'Mid-Trip Recovery Without Loops',
        body: 'Once committed to a corridor where a sudden severe jam or closure appears ahead, the vehicle needs a principled rule to continue or legally backtrack — without red-light overreactions or U-turn ping-ponging.',
        demo: 'Live Demo: Scenarios 4, 5, 6, 7 & A/B Compare Lab',
        col: C.amber,
      },
      {
        num: '04',
        title: 'Full Decision Explainability',
        body: 'Every autonomous routing choice must be deterministic and inspectable at each intersection — showing which weights came from live telemetry vs. ML and why each turn or reversal was chosen.',
        demo: 'Live Demo: Per-Node Decision Dissection Drawer',
        col: C.purple,
      },
    ];

    pillars.forEach((p, i) => {
      const colIdx = i % 2;
      const rowIdx = Math.floor(i / 2);
      const x = 0.6 + colIdx * 6.2;
      const y = 1.42 + rowIdx * 2.45;
      addCard(pptx, s, x, y, 5.93, 2.22, { fill: C.surface, border: C.border, accentTop: p.col });
      s.addText(`${p.num}  ${p.title}`, {
        x: x + 0.25,
        y: y + 0.18,
        w: 5.45,
        h: 0.4,
        fontFace: FONT,
        fontSize: 15.5,
        bold: true,
        color: p.col,
      });
      s.addText(p.body, {
        x: x + 0.25,
        y: y + 0.62,
        w: 5.45,
        h: 1.05,
        fontFace: FONT,
        fontSize: 12,
        color: C.soft,
        lineSpacingMultiple: 1.2,
      });
      s.addText(p.demo, {
        x: x + 0.25,
        y: y + 1.76,
        w: 5.45,
        h: 0.3,
        fontFace: MONO,
        fontSize: 9.5,
        color: C.muted,
      });
    });

    // Bottom objective banner
    addCard(pptx, s, 0.6, 6.38, 12.13, 0.58, { fill: C.skyBg, border: C.sky });
    s.addText(
      'Objective: Build a deterministic, explainable routing engine over Jaipur’s full street graph unifying 2-hop live telemetry, 7-day seasonal ML, and loop-free backtracking.',
      {
        x: 0.85,
        y: 6.44,
        w: 11.65,
        h: 0.45,
        fontFace: FONT,
        fontSize: 12.5,
        bold: true,
        color: C.text,
        valign: 'middle',
      }
    );

    s.addNotes(
      'Our project focuses on four concrete engineering problems in autonomous urban routing — and every single one is live and demonstrable in our app: combining local live sensors with future ML forecasts, routing down to real neighborhood streets and turn-specific signal waits, recovering safely from sudden blockages without red-light overreactions or U-turn loops, and making every decision 100% explainable.'
    );
  }

  // =========================================================================
  // SLIDE 3: REAL-WORLD JAIPUR OSM STREET NETWORK
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '02 · City Street Graph', 'Jaipur Full OpenStreetMap Directed Street Network', 3);

    const kpis = [
      { v: '10,156', l: 'Real OSM Intersections', sub: '54 canonical Jaipur landmarks bound', col: C.sky },
      { v: '21,937', l: 'Directed Street Segments', sub: 'Strongly connected · real one-way rules', col: C.emerald },
      { v: '660', l: 'Real Named Jaipur Streets', sub: 'MI Rd, Tonk Rd, Lajpat Marg & lanes', col: C.amber },
      { v: '~600', l: 'Corridor-Streamed Nodes', sub: 'Full 22k search in backend · 60 FPS UI', col: C.purple },
    ];
    kpis.forEach((k, i) => {
      const x = 0.6 + i * 3.1;
      addCard(pptx, s, x, 1.4, 2.88, 1.55, { fill: C.surface, border: C.border, accentTop: k.col });
      s.addText(k.v, { x: x + 0.18, y: 1.55, w: 2.52, h: 0.52, fontFace: MONO, fontSize: 28, bold: true, color: k.col });
      s.addText(k.l, { x: x + 0.18, y: 2.1, w: 2.52, h: 0.3, fontFace: FONT, fontSize: 12, bold: true, color: C.text });
      s.addText(k.sub, { x: x + 0.18, y: 2.42, w: 2.52, h: 0.42, fontFace: FONT, fontSize: 9.8, color: C.muted });
    });

    // Left Card: 4 Road Classes
    addCard(pptx, s, 0.6, 3.25, 6.1, 3.6, { fill: C.surface, border: C.border });
    s.addText('All 4 Road Classes Included in Routing & ML', {
      x: 0.85,
      y: 3.45,
      w: 5.6,
      h: 0.38,
      fontFace: FONT,
      fontSize: 15,
      bold: true,
      color: C.text,
    });
    const classes = [
      { name: 'Highway', desc: 'Motorway & Trunk corridors (60–70 km/h) · Ring / Bypass routes', col: C.sky },
      { name: 'Arterial', desc: 'Primary, Secondary & Tertiary roads (35–48 km/h) · MI Rd, Tonk Rd, JLN Marg', col: C.emerald },
      { name: 'Heritage', desc: 'Walled Pink City Chowkri roads · Higher congestion & monsoon sensitivity', col: C.amber },
      { name: 'Local Streets', desc: 'Minor neighborhood lanes & roundabouts (26 km/h) · Real urban escape routes!', col: C.purple },
    ];
    classes.forEach((cl, i) => {
      const cy = 3.98 + i * 0.68;
      s.addShape(pptx.ShapeType.rect, { x: 0.85, y: cy + 0.08, w: 0.12, h: 0.42, fill: { color: cl.col }, line: { color: cl.col, width: 0 } });
      s.addText(cl.name, { x: 1.1, y: cy, w: 1.5, h: 0.3, fontFace: FONT, fontSize: 12.5, bold: true, color: cl.col });
      s.addText(cl.desc, { x: 1.1, y: cy + 0.27, w: 5.35, h: 0.34, fontFace: FONT, fontSize: 10.5, color: C.soft });
    });

    // Right Card: Engineering Highlights
    addCard(pptx, s, 7.0, 3.25, 5.73, 3.6, { fill: C.elevated, border: C.sky });
    s.addText('Why Smaller Streets + Smart Streaming Matter', {
      x: 7.25,
      y: 3.45,
      w: 5.25,
      h: 0.38,
      fontFace: FONT,
      fontSize: 15,
      bold: true,
      color: C.sky,
    });
    s.addText(
      [
        { text: 'Real Street Polylines, Zero Straight-Line Cuts:\n', options: { bold: true, color: C.text } },
        { text: 'Exact Haversine distances and real OSM roundabout/street geometry extracted from z14 OpenFreeMap vector tiles.\n\n', options: { color: C.soft } },
        { text: 'Neighborhood Bypass Capability:\n', options: { bold: true, color: C.text } },
        { text: 'When major arterials jam or close, the AV legally routes through real side-streets (e.g., 11+ local streets on cross-city corridors).\n\n', options: { color: C.soft } },
        { text: 'Corridor-Scoped Projection (~150 KB Snapshots):\n', options: { bold: true, color: C.text } },
        { text: 'Backend keeps all 21,937 edges in memory for routing, while streaming only the active route + 2-hop window + nearby streets to the 3D map.', options: { color: C.soft } },
      ],
      { x: 7.25, y: 3.98, w: 5.25, h: 2.7, fontFace: FONT, fontSize: 11.5, lineSpacingMultiple: 1.18 }
    );

    s.addNotes(
      'Rather than routing on a toy grid or only major highways, we extracted Jaipur’s full OpenStreetMap street graph — over 10,000 intersections and 21,900 directed streets, including minor neighborhood lanes and roundabouts. The backend searches the entire 21,937-street graph in memory and streams only the active corridor to the browser so the 3D map stays smooth.'
    );
  }

  // =========================================================================
  // SLIDE 4 (A1): TURN-AWARE STATE SPACE & DECOUPLED COSTS
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '03 · Algorithm Step 1', 'Turn-Aware State Space & Decoupled Move Costs', 4);

    // Left explanation card
    addCard(pptx, s, 0.6, 1.4, 6.2, 5.45, { fill: C.surface, border: C.border });
    s.addText('Why Node-Only Dijkstra Is Not Enough', {
      x: 0.85,
      y: 1.62,
      w: 5.7,
      h: 0.38,
      fontFace: FONT,
      fontSize: 16,
      bold: true,
      color: C.text,
    });
    s.addText(
      'Standard Dijkstra only asks: "Which intersection am I at?"\nGeoPulse asks: "Which intersection am I at, AND which road did I enter from?"',
      { x: 0.85, y: 2.08, w: 5.7, h: 0.78, fontFace: FONT, fontSize: 12.5, color: C.soft, lineSpacingMultiple: 1.25 }
    );

    // State Box
    addCard(pptx, s, 0.85, 2.98, 5.7, 0.75, { fill: C.skyBg, border: C.sky });
    s.addText('Routing State  =  ( Current Junction ,  Incoming Road )', {
      x: 0.85,
      y: 2.98,
      w: 5.7,
      h: 0.75,
      fontFace: MONO,
      fontSize: 13.5,
      bold: true,
      color: C.sky,
      align: 'center',
      valign: 'middle',
    });

    s.addText(
      [
        { text: '1. Exact Turn Maneuver & Legality:\n', options: { bold: true, color: C.emerald } },
        { text: 'Comparing incoming heading vs. outgoing heading classifies every move as LEFT, STRAIGHT, RIGHT, or U-TURN.\n\n', options: { color: C.soft } },
        { text: '2. Left-Hand Traffic Signal Asymmetry (India):\n', options: { bold: true, color: C.amber } },
        { text: 'Free-left turns clear quickly, while right turns cross opposing traffic and U-turns require a turnaround gap.\n\n', options: { color: C.soft } },
        { text: '3. Zero Double-Counting (Decoupled Costs):\n', options: { bold: true, color: C.sky } },
        { text: 'Move Cost = JunctionWait(junction, turn) + RoadTime(outgoing road)', options: { fontFace: MONO, color: C.text, bold: true } },
      ],
      { x: 0.85, y: 3.92, w: 5.7, h: 2.75, fontFace: FONT, fontSize: 11.8, lineSpacingMultiple: 1.2 }
    );

    // Right Visual: 4-Way Turn Intersection Diagram
    addCard(pptx, s, 7.1, 1.4, 5.63, 5.45, { fill: C.elevated, border: C.border });
    s.addText('Visual: Turn-Specific Signal Waits at a Junction', {
      x: 7.35,
      y: 1.62,
      w: 5.15,
      h: 0.36,
      fontFace: FONT,
      fontSize: 14,
      bold: true,
      color: C.text,
    });

    // Road cross background
    const cx = 9.9;
    const cy = 4.1;
    s.addShape(pptx.ShapeType.rect, { x: cx - 0.35, y: 2.25, w: 0.7, h: 3.7, fill: { color: '1E293B' }, line: { color: C.border, width: 1 } });
    s.addShape(pptx.ShapeType.rect, { x: 7.75, y: cy - 0.35, w: 4.3, h: 0.7, fill: { color: '1E293B' }, line: { color: C.border, width: 1 } });

    // Center junction circle
    addNode(pptx, s, cx, cy, 'u', '', C.sky, 0.32);

    // Incoming arrow from South
    s.addShape(pptx.ShapeType.upArrow, { x: cx - 0.14, y: cy + 0.55, w: 0.28, h: 0.95, fill: { color: C.white }, line: { color: C.white, width: 0 } });
    s.addText('Incoming\nRoad', { x: cx + 0.28, y: cy + 0.85, w: 1.1, h: 0.45, fontFace: FONT, fontSize: 9.5, bold: true, color: C.white });

    // STRAIGHT (North)
    s.addShape(pptx.ShapeType.upArrow, { x: cx - 0.14, y: 2.35, w: 0.28, h: 1.1, fill: { color: C.sky }, line: { color: C.sky, width: 0 } });
    addCard(pptx, s, cx + 0.45, 2.3, 1.65, 0.55, { fill: C.skyBg, border: C.sky });
    s.addText('STRAIGHT\n~6.2s wait', { x: cx + 0.45, y: 2.3, w: 1.65, h: 0.55, fontFace: MONO, fontSize: 10, bold: true, color: C.sky, align: 'center', valign: 'middle' });

    // LEFT (West — fast in India LHT)
    s.addShape(pptx.ShapeType.leftArrow, { x: 8.1, y: cy - 0.14, w: 1.15, h: 0.28, fill: { color: C.emerald }, line: { color: C.emerald, width: 0 } });
    addCard(pptx, s, 7.35, cy - 1.15, 1.65, 0.62, { fill: C.emeraldBg, border: C.emerald });
    s.addText('LEFT (Fast)\n~1.7s wait', { x: 7.35, y: cy - 1.15, w: 1.65, h: 0.62, fontFace: MONO, fontSize: 10, bold: true, color: C.emerald, align: 'center', valign: 'middle' });

    // RIGHT (East — crosses opposing traffic)
    s.addShape(pptx.ShapeType.rightArrow, { x: cx + 0.6, y: cy - 0.14, w: 1.15, h: 0.28, fill: { color: C.red }, line: { color: C.red, width: 0 } });
    addCard(pptx, s, 10.65, cy - 1.15, 1.85, 0.62, { fill: C.redBg, border: C.red });
    s.addText('RIGHT (Crosses)\n~10.5s wait', { x: 10.65, y: cy - 1.15, w: 1.85, h: 0.62, fontFace: MONO, fontSize: 10, bold: true, color: C.red, align: 'center', valign: 'middle' });

    // U-TURN badge (Bottom-Left)
    addCard(pptx, s, 7.35, cy + 0.85, 1.85, 0.62, { fill: C.amberBg, border: C.amber });
    s.addText('U-TURN (Backtrack)\n~9.1s wait', { x: 7.35, y: cy + 0.85, w: 1.85, h: 0.62, fontFace: MONO, fontSize: 10, bold: true, color: C.amber, align: 'center', valign: 'middle' });

    s.addText('Learned directly from Jaipur intersection turn-wait data (Sub-Model 2)', {
      x: 7.35,
      y: 6.3,
      w: 5.15,
      h: 0.35,
      fontFace: FONT,
      fontSize: 10,
      color: C.muted,
      align: 'center',
    });

    s.addNotes(
      'Let’s walk through the algorithm step by step like a DSA trace. First, instead of tracking only which intersection the car is at, each state in our graph is a pair: the current junction and the road we entered from. That lets us know the exact turn — left, straight, right, or U-turn — and add the signal waiting time separately from the road driving time so intersection delay is never double-counted.'
    );
  }

  // =========================================================================
  // SLIDE 5 (A2): FROZEN 2-HOP LIVE WINDOW + 4-RULE COST TABLE
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '04 · Algorithm Step 2', 'Frozen 2-Hop Live Window & 4-Rule Cost Selection', 5);

    // Left Visual: Concentric Radar Diagram
    addCard(pptx, s, 0.6, 1.4, 5.2, 5.45, { fill: C.surface, border: C.border });
    s.addText('Concentric Lookahead Around Vehicle', {
      x: 0.8,
      y: 1.58,
      w: 4.8,
      h: 0.36,
      fontFace: FONT,
      fontSize: 14,
      bold: true,
      color: C.text,
      align: 'center',
    });

    const rx = 3.2;
    const ry = 3.85;
    // Outer ring (>2 hops ML)
    s.addShape(pptx.ShapeType.ellipse, { x: rx - 2.0, y: ry - 1.75, w: 4.0, h: 3.5, fill: { color: C.skyBg }, line: { color: C.sky, width: 1.5, dashType: 'dash' } });
    s.addText('BEYOND 2 HOPS → 7-Day Seasonal ML', { x: rx - 1.8, y: ry - 1.62, w: 3.6, h: 0.3, fontFace: FONT, fontSize: 9.5, bold: true, color: C.sky, align: 'center' });

    // Middle ring (Hop 2 Live)
    s.addShape(pptx.ShapeType.ellipse, { x: rx - 1.38, y: ry - 1.2, w: 2.76, h: 2.4, fill: { color: '0D333B' }, line: { color: C.cyan, width: 1.8 } });
    s.addText('HOP 2 → Live Telemetry', { x: rx - 1.25, y: ry - 1.08, w: 2.5, h: 0.28, fontFace: FONT, fontSize: 9.5, bold: true, color: C.cyan, align: 'center' });

    // Inner ring (Hop 1 Live)
    s.addShape(pptx.ShapeType.ellipse, { x: rx - 0.78, y: ry - 0.68, w: 1.56, h: 1.36, fill: { color: C.emeraldBg }, line: { color: C.emerald, width: 2.2 } });
    s.addText('HOP 1\nLive', { x: rx - 0.7, y: ry - 0.6, w: 1.4, h: 0.45, fontFace: FONT, fontSize: 9.5, bold: true, color: C.emerald, align: 'center' });

    // AV center dot
    addNode(pptx, s, rx, ry + 0.14, 'AV', '', C.sky, 0.24);

    // Macro 2-Hop callout
    addCard(pptx, s, 0.85, 5.75, 4.7, 0.9, { fill: C.elevated, border: C.emerald });
    s.addText('Macro 2-Hop Horizon (≥800 m / hop ≈ 1.6 km):', { x: 1.0, y: 5.83, w: 4.4, h: 0.28, fontFace: FONT, fontSize: 10.5, bold: true, color: C.emerald });
    s.addText('Bridges short residential side-streets inside each hop so dense local grids never shrink live lookahead.', { x: 1.0, y: 6.1, w: 4.4, h: 0.48, fontFace: FONT, fontSize: 9.8, color: C.soft });

    // Right: Strict 4-Rule Cost Priority Table
    addCard(pptx, s, 6.05, 1.4, 6.68, 5.45, { fill: C.surface, border: C.border });
    s.addText('Strict 4-Rule Edge Cost Policy (Frozen Snapshot)', {
      x: 6.3,
      y: 1.6,
      w: 6.2,
      h: 0.36,
      fontFace: FONT,
      fontSize: 15,
      bold: true,
      color: C.text,
    });
    s.addText(
      'At every decision junction, we freeze one consistent 2-hop snapshot so every candidate route is compared fairly on identical data:',
      { x: 6.3, y: 1.98, w: 6.2, h: 0.55, fontFace: FONT, fontSize: 11, color: C.soft }
    );

    const rows: PptxGenJS.TableRow[] = [
      [
        { text: 'Edge Condition', options: { bold: true, color: C.text, fill: { color: C.elevated } } },
        { text: 'Cost Used', options: { bold: true, color: C.text, fill: { color: C.elevated } } },
        { text: 'Guarantee', options: { bold: true, color: C.text, fill: { color: C.elevated } } },
      ],
      [
        { text: '1. Confirmed Closed', options: { bold: true, color: C.red } },
        { text: '∞ (Excluded)', options: { fontFace: MONO, bold: true, color: C.red } },
        { text: 'ML can NEVER override a closure', options: { color: C.soft } },
      ],
      [
        { text: '2. In Suppression Memory', options: { bold: true, color: C.red } },
        { text: '∞ (Excluded)', options: { fontFace: MONO, bold: true, color: C.red } },
        { text: 'Blocks U-turn ping-pong loops', options: { color: C.soft } },
      ],
      [
        { text: '3. Inside 2 Hops & Fresh', options: { bold: true, color: C.emerald } },
        { text: 'Live Sensor Time', options: { fontFace: MONO, bold: true, color: C.emerald } },
        { text: 'Instant reaction to live jams', options: { color: C.soft } },
      ],
      [
        { text: '4. Stale Sensor OR >2 Hops', options: { bold: true, color: C.sky } },
        { text: '7-Day ML (future clock)', options: { fontFace: MONO, bold: true, color: C.sky } },
        { text: 'Per-edge fallback; healthy links stay live', options: { color: C.soft } },
      ],
    ];

    s.addTable(rows, {
      x: 6.3,
      y: 2.65,
      w: 6.2,
      colW: [2.1, 1.85, 2.25],
      rowH: [0.46, 0.72, 0.72, 0.72, 0.82],
      fontFace: FONT,
      fontSize: 10.8,
      border: { pt: 1, color: C.border },
      fill: { color: C.bg },
      valign: 'middle',
      margin: [0.06, 0.08, 0.06, 0.08],
    });

    s.addText('Note: The same 4-case rule applies independently to both Road Time and Junction Turn Wait.', {
      x: 6.3,
      y: 6.28,
      w: 6.2,
      h: 0.35,
      fontFace: FONT,
      fontSize: 10,
      italic: true,
      color: C.muted,
    });

    s.addNotes(
      'Next, where does each road’s cost come from? At every junction, we freeze a 2-hop window around the car. Roads inside 2 fresh hops use live edge-server data; roads beyond 2 hops use our 7-day ML model at the exact future arrival time. If a single sensor goes stale, only that road falls back to ML. And a confirmed closed road is always infinity — ML can never override a closure.'
    );
  }

  // =========================================================================
  // SLIDE 6 (A3): HYBRID TIME-DEPENDENT DIJKSTRA & FIFO OPTIMALITY
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '05 · Algorithm Step 3', 'Hybrid 2-Hop Live + ML Time-Dependent Dijkstra', 6);

    // Top Formula 1 Banner (Full-Route Objective)
    addCard(pptx, s, 0.6, 1.38, 12.13, 1.48, { fill: C.skyBg, border: C.sky });
    s.addText('FORMULA 1 — HYBRID ROUTE OBJECTIVE (WHAT DIJKSTRA MINIMIZES)', {
      x: 0.85,
      y: 1.48,
      w: 11.6,
      h: 0.28,
      fontFace: FONT,
      fontSize: 10,
      bold: true,
      color: C.sky,
      charSpacing: 1,
    });
    s.addText(
      'TotalRouteCost(Path)  =   Sum of LiveCost(e) [First 2 Hops]   +   Sum of ML_Cost(e, entry_time) [Beyond 2 Hops]\nBestRoute  =  Path with Minimum TotalRouteCost',
      {
        x: 0.85,
        y: 1.82,
        w: 11.6,
        h: 0.88,
        fontFace: MONO,
        fontSize: 14,
        bold: true,
        color: C.text,
        lineSpacingMultiple: 1.3,
      }
    );

    // Left Card: Min-Heap Dijkstra Steps & Relaxation
    addCard(pptx, s, 0.6, 3.12, 6.45, 3.75, { fill: C.surface, border: C.border, accentTop: C.emerald });
    s.addText('Binary Min-Heap Execution (O((V + E) log V))', {
      x: 0.85,
      y: 3.3,
      w: 6.0,
      h: 0.36,
      fontFace: FONT,
      fontSize: 15,
      bold: true,
      color: C.emerald,
    });

    addCard(pptx, s, 0.85, 3.74, 5.95, 0.62, { fill: C.bg, border: C.emerald });
    s.addText('Arrival(v) = Arrival(u) + JunctionWait(u, turn) + RoadTime(u → v, entry_time)', {
      x: 0.95,
      y: 3.74,
      w: 5.75,
      h: 0.62,
      fontFace: MONO,
      fontSize: 10.5,
      bold: true,
      color: C.emerald,
      align: 'center',
      valign: 'middle',
    });

    s.addText(
      [
        { text: '1. Initialize: ', options: { bold: true, color: C.text } },
        { text: 'Push (Current Junction, Incoming Road, Arrival = 0) into Binary Min-Heap.\n', options: { color: C.soft } },
        { text: '2. Pop Earliest: ', options: { bold: true, color: C.text } },
        { text: 'Pop state with smallest Arrival time. Stop immediately if Junction == Target T.\n', options: { color: C.soft } },
        { text: '3. Relax Legal Edges: ', options: { bold: true, color: C.text } },
        { text: 'Skip closed, suppressed, and mid-search U-turns. Pick Live or ML cost via the 4-Rule Table.\n', options: { color: C.soft } },
        { text: '4. Fast City Scale: ', options: { bold: true, color: C.text } },
        { text: 'Solves all 10,156 intersections & 21,937 streets in milliseconds.', options: { color: C.soft } },
      ],
      { x: 0.85, y: 4.5, w: 5.95, h: 2.2, fontFace: FONT, fontSize: 11.5, lineSpacingMultiple: 1.25 }
    );

    // Right Card: Formula 2 — FIFO Optimality Guarantee
    addCard(pptx, s, 7.3, 3.12, 5.43, 3.75, { fill: C.surface, border: C.border, accentTop: C.sky });
    s.addText('FORMULA 2 — FIFO OPTIMALITY RULE', {
      x: 7.55,
      y: 3.3,
      w: 4.95,
      h: 0.36,
      fontFace: FONT,
      fontSize: 14,
      bold: true,
      color: C.sky,
    });

    addCard(pptx, s, 7.55, 3.78, 4.93, 0.72, { fill: C.bg, border: C.sky });
    s.addText('If  t1 < t2   ⇒   t1 + RoadTime(t1)  ≤  t2 + RoadTime(t2)', {
      x: 7.65,
      y: 3.78,
      w: 4.73,
      h: 0.72,
      fontFace: MONO,
      fontSize: 11.5,
      bold: true,
      color: C.text,
      align: 'center',
      valign: 'middle',
    });

    s.addText(
      [
        { text: 'In Plain English:\n', options: { bold: true, color: C.emerald } },
        { text: '"Leaving a road later can never make you arrive earlier."\n\n', options: { bold: true, color: C.text } },
        { text: 'Why It Matters:\n', options: { bold: true, color: C.sky } },
        { text: 'In time-dependent graphs, Dijkstra stays mathematically optimal if and only if road costs satisfy FIFO. Our smoothly interpolated hourly ML curves are 100% FIFO-verified across every Jaipur road.', options: { color: C.soft } },
      ],
      { x: 7.55, y: 4.68, w: 4.93, h: 2.0, fontFace: FONT, fontSize: 11.5, lineSpacingMultiple: 1.22 }
    );

    s.addNotes(
      'Here is the core Dijkstra cost function. The total cost of any path is the sum of live sensor costs for the first 2 hops plus ML predicted costs for every road beyond 2 hops, queried at the projected arrival time. Using a Binary Min-Heap, we search all 21,937 streets in milliseconds. And because our ML curves satisfy the FIFO rule — leaving later never arrives earlier — Dijkstra remains mathematically optimal.'
    );
  }

  // =========================================================================
  // SLIDE 7 (A4): DSA VISUAL DRY RUN — PART 1 (NORMAL -> SUDDEN JAM)
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '06 · DSA Visual Dry Run (Part 1)', 'Step-by-Step Trace: Normal Flow → Sudden Live Jam at Node B', 7);

    // Helper to draw the 6-node Jaipur subgraph
    const drawMiniGraph = (ox: number, oy: number, state: 'normal' | 'jam') => {
      const pts = {
        S: [ox + 0.6, oy + 1.35],
        A: [ox + 1.85, oy + 1.35],
        B: [ox + 3.15, oy + 0.75],
        C: [ox + 4.45, oy + 0.75],
        D: [ox + 3.15, oy + 2.35],
        T: [ox + 5.35, oy + 1.55],
      };

      const drawEdge = (p1: number[], p2: number[], color: string, width: number, label: string, lxOff = 0, lyOff = -0.24, dash?: 'dash') => {
        s.addShape(pptx.ShapeType.line, {
          x: Math.min(p1[0], p2[0]),
          y: Math.min(p1[1], p2[1]),
          w: Math.max(0.01, Math.abs(p2[0] - p1[0])),
          h: Math.max(0.01, Math.abs(p2[1] - p1[1])),
          flipH: p2[0] < p1[0],
          flipV: p2[1] < p1[1],
          line: { color, width, dashType: dash, endArrowType: 'triangle' },
        });
        const mx = (p1[0] + p2[0]) / 2 + lxOff;
        const my = (p1[1] + p2[1]) / 2 + lyOff;
        s.addText(label, {
          x: mx - 0.55,
          y: my,
          w: 1.1,
          h: 0.25,
          fontFace: MONO,
          fontSize: 9,
          bold: true,
          color,
          align: 'center',
        });
      };

      // Draw edges
      drawEdge(pts.S, pts.A, C.soft, 2.2, '42s', 0, -0.26);
      drawEdge(pts.A, pts.B, state === 'normal' ? C.emerald : C.soft, 2.8, '48s', -0.15, -0.32);
      drawEdge(
        pts.B,
        pts.C,
        state === 'normal' ? C.sky : C.red,
        state === 'jam' ? 3.5 : 2.6,
        state === 'normal' ? '55s (ML)' : '260s (+205s!)',
        0,
        -0.3
      );
      drawEdge(pts.C, pts.T, C.sky, 2.2, '60s (ML)', 0.25, -0.25);
      drawEdge(pts.A, pts.D, C.muted, 1.8, '78s', -0.25, 0.08, 'dash');
      drawEdge(pts.D, pts.T, C.muted, 1.8, '115s (ML)', 0.2, 0.1, 'dash');

      // Draw nodes
      addNode(pptx, s, pts.S[0], pts.S[1], 'S', 'Sodala', C.sky, 0.25);
      addNode(pptx, s, pts.A[0], pts.A[1], 'A', 'Civil Lines', state === 'normal' ? C.emerald : C.sky, 0.25);
      addNode(pptx, s, pts.B[0], pts.B[1], 'B', 'Govt Hostel', state === 'jam' ? C.amber : '475569', 0.25);
      addNode(pptx, s, pts.C[0], pts.C[1], 'C', 'Statue Cir', '475569', 0.25);
      addNode(pptx, s, pts.D[0], pts.D[1], 'D', 'Bais Godam', '475569', 0.25);
      addNode(pptx, s, pts.T[0], pts.T[1], 'T', 'SMS Hub', C.emerald, 0.25);

      // AV marker badge
      const avPt = state === 'normal' ? pts.A : pts.B;
      s.addText('▼ AV HERE', {
        x: avPt[0] - 0.55,
        y: avPt[1] - 0.58,
        w: 1.1,
        h: 0.24,
        fontFace: FONT,
        fontSize: 8.5,
        bold: true,
        color: C.amber,
        align: 'center',
      });
    };

    // Left Panel: Step 1 (Normal Flow -> STAY)
    addCard(pptx, s, 0.6, 1.4, 5.95, 5.45, { fill: C.surface, border: C.emerald, accentTop: C.emerald });
    s.addText('Step 1: At S (t = 0s) & Node A (t = 42s) → STAY', {
      x: 0.8,
      y: 1.56,
      w: 5.55,
      h: 0.35,
      fontFace: FONT,
      fontSize: 14,
      bold: true,
      color: C.emerald,
    });
    drawMiniGraph(0.65, 2.05, 'normal');

    addCard(pptx, s, 0.85, 5.15, 5.45, 1.48, { fill: C.bg, border: C.border });
    s.addText(
      '• Path 1 (S → A → B → C → T): 42 + 48 + 55 + 60 = 205s  ✓ Fastest\n• Path 2 (S → A → D → T): 42 + 78 + 115 = 235s  (30s slower)\n• Live Hop-1 (A → B) is green and matches ML.\n• Decision at A: STAY on planned corridor (0 unnecessary reroutes).',
      { x: 1.0, y: 5.23, w: 5.15, h: 1.32, fontFace: FONT, fontSize: 10.8, color: C.soft, lineSpacingMultiple: 1.22 }
    );

    // Right Panel: Step 2 (Sudden Jam at Node B)
    addCard(pptx, s, 6.78, 1.4, 5.95, 5.45, { fill: C.surface, border: C.red, accentTop: C.red });
    s.addText('Step 2: Arrival at Node B (t = 90s) → LIVE JAM!', {
      x: 6.98,
      y: 1.56,
      w: 5.55,
      h: 0.35,
      fontFace: FONT,
      fontSize: 14,
      bold: true,
      color: C.red,
    });
    drawMiniGraph(6.83, 2.05, 'jam');

    addCard(pptx, s, 7.03, 5.15, 5.45, 1.48, { fill: C.redBg, border: C.red });
    s.addText(
      '• Upon arriving at B, live edge server detects a sudden severe queue:\n  B → C jumps from 55s (ML) to 260s (Live) → +205s surge!\n• Vehicle is already committed at Node B.\n• Triggers Controlled Backtracking Check on the same frozen snapshot!',
      { x: 7.18, y: 5.23, w: 5.15, h: 1.32, fontFace: FONT, fontSize: 10.8, color: C.text, lineSpacingMultiple: 1.22 }
    );

    s.addNotes(
      'Let’s trace a concrete example on a 6-node Jaipur corridor. At S and A, live traffic matches our ML prediction, so the car chooses S → A → B → C → T at 205 seconds and stays on plan. But the moment it arrives at B, live sensors report a sudden 205-second jam on B → C. Now the car is trapped at B — should it push through the jam or turn back to A?'
    );
  }

  // =========================================================================
  // SLIDE 8 (A5): BACKTRACKING COMPARISON & ADAPTIVE THRESHOLD
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '07 · DSA Visual Dry Run (Part 2)', 'Controlled Backtracking Math & Adaptive Threshold Rule', 8);

    // Option 1 Card (Continue)
    addCard(pptx, s, 0.6, 1.42, 5.9, 2.42, { fill: C.surface, border: C.red, accentTop: C.red });
    s.addText('Option 1 — Continue Forward from B  (B → C → T)', {
      x: 0.85,
      y: 1.6,
      w: 5.4,
      h: 0.36,
      fontFace: FONT,
      fontSize: 14.5,
      bold: true,
      color: C.red,
    });
    s.addText('320 seconds', {
      x: 0.85,
      y: 2.02,
      w: 3.2,
      h: 0.55,
      fontFace: MONO,
      fontSize: 28,
      bold: true,
      color: C.text,
    });
    s.addText('260s (live jammed B → C)  +  60s (ML C → T)  =  320s\nExcludes immediate reverse edge B → A.', {
      x: 0.85,
      y: 2.65,
      w: 5.4,
      h: 0.95,
      fontFace: FONT,
      fontSize: 11.5,
      color: C.soft,
      lineSpacingMultiple: 1.25,
    });

    // Option 2 Card (Return + Bypass — Winner)
    addCard(pptx, s, 6.83, 1.42, 5.9, 2.42, { fill: C.emeraldBg, border: C.emerald, accentTop: C.emerald });
    s.addText('Option 2 — Return B → A + Bypass  (B → A → D → T)  ✓ WINNER', {
      x: 7.08,
      y: 1.6,
      w: 5.45,
      h: 0.36,
      fontFace: FONT,
      fontSize: 14,
      bold: true,
      color: C.emerald,
    });
    s.addText('252 seconds', {
      x: 7.08,
      y: 2.02,
      w: 3.2,
      h: 0.55,
      fontFace: MONO,
      fontSize: 28,
      bold: true,
      color: C.emerald,
    });
    s.addText('11s (U-turn wait)  +  48s (return B → A)  +  193s (bypass A → D → T)\nFormula 3:  TimeSaved = ContinueETA − ReturnETA = 320 − 252 = +68s', {
      x: 7.08,
      y: 2.65,
      w: 5.45,
      h: 0.95,
      fontFace: FONT,
      fontSize: 11.5,
      color: C.text,
      lineSpacingMultiple: 1.25,
    });

    // Bottom Hero Box: Formula 4 — Adaptive Backtracking Threshold
    addCard(pptx, s, 0.6, 4.12, 12.13, 2.75, { fill: C.surface, border: C.amber, accentTop: C.amber });
    s.addText('FORMULA 4 — DEFENSIBLE ADAPTIVE BACKTRACKING THRESHOLD (NO ARBITRARY CONSTANT!)', {
      x: 0.85,
      y: 4.28,
      w: 11.6,
      h: 0.32,
      fontFace: FONT,
      fontSize: 11,
      bold: true,
      color: C.amber,
      charSpacing: 0.8,
    });

    addCard(pptx, s, 0.85, 4.68, 11.63, 0.72, { fill: C.bg, border: C.amber });
    s.addText(
      'Threshold  =  max( SignalCycle(B),  8% × ContinueETA )     |     Backtrack if:  Blocked (∞)  OR  TimeSaved ≥ Threshold',
      {
        x: 0.95,
        y: 4.68,
        w: 11.43,
        h: 0.72,
        fontFace: MONO,
        fontSize: 12.5,
        bold: true,
        color: C.text,
        align: 'center',
        valign: 'middle',
      }
    );

    // Two explanation columns inside Formula 4 card
    s.addText(
      [
        { text: '1. Signal-Cycle Floor (SignalCycle(B) ≈ 44s):\n', options: { bold: true, color: C.sky } },
        { text: 'Proves a normal red-light wait (+26s) can NEVER trick the car into making an unnecessary U-turn.', options: { color: C.soft } },
      ],
      { x: 0.85, y: 5.55, w: 5.6, h: 1.15, fontFace: FONT, fontSize: 11.5, lineSpacingMultiple: 1.2 }
    );
    s.addText(
      [
        { text: '2. Proportional Scaling (8% × ContinueETA):\n', options: { bold: true, color: C.emerald } },
        { text: 'Scales fairly with trip length. Here: max(44s, 26s) = 44s. Since +68s ≥ 44s → Execute BACKTRACK (B → A)!', options: { color: C.soft } },
      ],
      { x: 6.75, y: 5.55, w: 5.7, h: 1.15, fontFace: FONT, fontSize: 11.5, lineSpacingMultiple: 1.2 }
    );

    s.addNotes(
      'At Node B, we compare pushing forward — 320 seconds — against legally turning back to A and taking the bypass — 252 seconds, saving 68 seconds. Instead of an arbitrary hardcoded threshold like 35 seconds, our adaptive threshold requires savings to beat both one full traffic-light cycle at that junction and 8% of the remaining trip. Here 68 seconds beats the 44-second threshold, so the car backtracks.'
    );
  }

  // =========================================================================
  // SLIDE 9 (A6): ANTI-OSCILLATION MEMORY & 7-DECISION POLICY
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '08 · Algorithm Step 6', 'Anti-Oscillation Memory & Complete 7-Decision Policy', 9);

    // Left Card: Anti-Oscillation Loop Prevention
    addCard(pptx, s, 0.6, 1.4, 5.45, 5.45, { fill: C.surface, border: C.border, accentTop: C.amber });
    s.addText('How We Guarantee Zero U-Turn Loops', {
      x: 0.85,
      y: 1.6,
      w: 5.0,
      h: 0.36,
      fontFace: FONT,
      fontSize: 15,
      bold: true,
      color: C.amber,
    });

    // Simple visual lock diagram
    const ax = 1.65;
    const ay = 2.95;
    const bx = 4.65;
    const by = 2.45;
    const dx = 4.65;
    const dy = 3.75;

    // Locked edge A -> B
    s.addShape(pptx.ShapeType.line, { x: ax, y: by, w: bx - ax, h: ay - by, flipV: true, line: { color: C.red, width: 2.8, dashType: 'dash' } });
    addCard(pptx, s, 2.55, 2.28, 1.35, 0.4, { fill: C.redBg, border: C.red });
    s.addText('LOCKED (∞)', { x: 2.55, y: 2.28, w: 1.35, h: 0.4, fontFace: MONO, fontSize: 9.5, bold: true, color: C.red, align: 'center', valign: 'middle' });

    // Green bypass edge A -> D
    s.addShape(pptx.ShapeType.line, { x: ax, y: ay, w: dx - ax, h: dy - ay, line: { color: C.emerald, width: 3.2, endArrowType: 'triangle' } });
    s.addText('Bypass Taken ✓', { x: 2.65, y: 3.45, w: 1.5, h: 0.28, fontFace: FONT, fontSize: 10, bold: true, color: C.emerald });

    addNode(pptx, s, ax, ay, 'A', 'AV Back at A', C.emerald, 0.27);
    addNode(pptx, s, bx, by, 'B', 'Escaped Node', C.red, 0.25);
    addNode(pptx, s, dx, dy, 'D', 'Bypass → T', C.sky, 0.25);

    s.addText(
      [
        { text: '1. Lock on Escape: ', options: { bold: true, color: C.red } },
        { text: 'When backtracking B → A, edge A → B is added to Suppression Memory (cost = ∞).\n\n', options: { color: C.soft } },
        { text: '2. Clean Bypass: ', options: { bold: true, color: C.emerald } },
        { text: 'At Node A, Dijkstra ignores A → B and commits smoothly to A → D → T → 0 repeated reversals.\n\n', options: { color: C.soft } },
        { text: '3. Non-Permanent Recovery: ', options: { bold: true, color: C.sky } },
        { text: 'Once fresh live sensors confirm A → B has cleared, MEMORY_REEVALUATION unlocks it cleanly.', options: { color: C.soft } },
      ],
      { x: 0.85, y: 4.35, w: 4.95, h: 2.35, fontFace: FONT, fontSize: 11, lineSpacingMultiple: 1.18 }
    );

    // Right Card: Complete 7-Decision Policy
    addCard(pptx, s, 6.3, 1.4, 6.43, 5.45, { fill: C.surface, border: C.border, accentTop: C.sky });
    s.addText('Complete 7-Decision Autonomous Policy', {
      x: 6.55,
      y: 1.6,
      w: 5.95,
      h: 0.36,
      fontFace: FONT,
      fontSize: 15,
      bold: true,
      color: C.sky,
    });

    const decisions = [
      { tag: 'STAY', col: C.emerald, desc: 'Live 2-hop agrees with ML baseline; stay on planned route.' },
      { tag: 'SWITCH_BRANCH', col: C.sky, desc: 'Jam spotted ahead before entering; divert via local street / branch.' },
      { tag: 'PREDICTIVE_REROUTE', col: C.purple, desc: 'Local roads green, but ML forecasts rush-hour jam >2 hops ahead.' },
      { tag: 'REROUTE', col: C.sky, desc: 'Onward edge confirmed closed; switch to another open forward exit.' },
      { tag: 'BACKTRACK', col: C.amber, desc: 'Trapped at Node B; Return B → A beats Continue by ≥ Adaptive Threshold.' },
      { tag: 'NO_ROUTE', col: C.red, desc: 'All onward exits closed & return illegal/disabled → safe halt.' },
      { tag: 'MEMORY_REEVAL', col: C.emerald, desc: 'Previously jammed road recovers on fresh live data → lift lock.' },
    ];

    decisions.forEach((d, idx) => {
      const y = 2.08 + idx * 0.66;
      addCard(pptx, s, 6.55, y, 2.05, 0.52, { fill: C.bg, border: d.col });
      s.addText(d.tag, { x: 6.55, y, w: 2.05, h: 0.52, fontFace: MONO, fontSize: 9.2, bold: true, color: d.col, align: 'center', valign: 'middle' });
      s.addText(d.desc, { x: 8.75, y, w: 3.78, h: 0.52, fontFace: FONT, fontSize: 10.5, color: C.soft, valign: 'middle' });
    });

    s.addNotes(
      'A natural question is: once the car goes back from B to A, won’t it get stuck looping back and forth? No — the moment it backtracks, it puts a temporary lock on A → B in suppression memory, forcing it cleanly onto the bypass with zero oscillations. And when live sensors later confirm the jam has cleared, it automatically unlocks A → B.'
    );
  }

  // =========================================================================
  // SLIDE 10: ML PIPELINE (PART 1) — DATASET, FEATURES & PREPROCESSING
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '09 · ML Pipeline (Part 1)', 'Jaipur Congestion Dataset, Features & Preprocessing', 10);

    // Top 4-Stage Pipeline Flow
    const stages = [
      { n: '1. Dataset', t: '544,320 road rows\n67,200 wait rows\n63 days · 7 days/wk', col: C.sky },
      { n: '2. Cleaning', t: 'Drop is_missing rows\nFilter roadClosure=true\nZero fake interpolation', col: C.red },
      { n: '3. Features', t: 'Road class · 7-day DOW\nIST hour · Season/Weather\nSegment & turn features', col: C.emerald },
      { n: '4. Split', t: 'Strict chronological\n2 wks/season train\n1 unseen wk/season val', col: C.amber },
    ];
    stages.forEach((st, i) => {
      const x = 0.6 + i * 3.1;
      addCard(pptx, s, x, 1.4, 2.82, 1.62, { fill: C.surface, border: st.col, accentTop: st.col });
      s.addText(st.n, { x: x + 0.16, y: 1.54, w: 2.5, h: 0.32, fontFace: FONT, fontSize: 13, bold: true, color: st.col });
      s.addText(st.t, { x: x + 0.16, y: 1.9, w: 2.5, h: 1.0, fontFace: FONT, fontSize: 10.5, color: C.soft, lineSpacingMultiple: 1.25 });
      if (i < 3) {
        s.addShape(pptx.ShapeType.rightArrow, { x: x + 2.86, y: 2.08, w: 0.2, h: 0.24, fill: { color: C.muted }, line: { color: C.muted, width: 0 } });
      }
    });

    // Bottom Left: Raw TomTom Schema
    addCard(pptx, s, 0.6, 3.28, 5.95, 3.58, { fill: C.surface, border: C.border });
    s.addText('Jaipur TomTom-Format Dataset Columns', {
      x: 0.85,
      y: 3.46,
      w: 5.45,
      h: 0.36,
      fontFace: FONT,
      fontSize: 14.5,
      bold: true,
      color: C.sky,
    });
    s.addText(
      [
        { text: 'Road Congestion Table (544,320 hourly rows):\n', options: { bold: true, color: C.text } },
        { text: 'segment_id, road_name, road_class, length_m, freeFlowSpeed, freeFlowTravelTime, date, hour_ist, day_type (Mon–Sun), season, weather, currentSpeed, currentTravelTime, speed_ratio, confidence, is_observed, is_missing, roadClosure\n\n', options: { fontFace: MONO, fontSize: 9.8, color: C.soft } },
        { text: 'Junction Turn-Wait Table (67,200 rows):\n', options: { bold: true, color: C.text } },
        { text: 'junction_id, district, cycle_length_sec, axis_queue, maneuver (LEFT/STRAIGHT/RIGHT/U_TURN), hour_ist, day_type, season, weather, wait_sec', options: { fontFace: MONO, fontSize: 9.8, color: C.soft } },
      ],
      { x: 0.85, y: 3.92, w: 5.45, h: 2.8, fontFace: FONT, fontSize: 11, lineSpacingMultiple: 1.25 }
    );

    // Bottom Right: Engineered Features & Preprocessing Decisions
    addCard(pptx, s, 6.8, 3.28, 5.93, 3.58, { fill: C.surface, border: C.border });
    s.addText('Key Feature Engineering & Cleaning Choices', {
      x: 7.05,
      y: 3.46,
      w: 5.45,
      h: 0.36,
      fontFace: FONT,
      fontSize: 14.5,
      bold: true,
      color: C.emerald,
    });
    s.addText(
      [
        { text: '• Full 7-Day Weekly Profiles: ', options: { bold: true, color: C.text } },
        { text: 'Models Monday morning surge, Friday evening rush, Saturday markets & Sunday free-flow distinctly.\n', options: { color: C.soft } },
        { text: '• Missing-Value Discipline: ', options: { bold: true, color: C.text } },
        { text: 'Explicit is_observed / is_missing flags — gaps are excluded rather than faked with interpolation.\n', options: { color: C.soft } },
        { text: '• Closure Isolation: ', options: { bold: true, color: C.text } },
        { text: 'roadClosure = true rows are filtered out so closures never corrupt finite travel-time curves.\n', options: { color: C.soft } },
        { text: '• Log Slowdown Target: ', options: { bold: true, color: C.text } },
        { text: 'Predicting log(actualTime / freeFlowTime) keeps travel times positive and combines weather/season effects cleanly.', options: { color: C.soft } },
      ],
      { x: 7.05, y: 3.92, w: 5.45, h: 2.8, fontFace: FONT, fontSize: 11.2, lineSpacingMultiple: 1.24 }
    );

    s.addNotes(
      'Now let’s look at our ML pipeline. We use hourly TomTom-format congestion observations across Jaipur covering all 7 days of the week, 3 seasons, and 4 weather regimes. During preprocessing, we explicitly drop missing sensor rows instead of faking interpolations, filter out road closures, and split strictly chronologically — training on earlier weeks and validating on unseen future weeks to prevent data leakage.'
    );
  }

  // =========================================================================
  // SLIDE 11: ML PIPELINE (PART 2) — MODEL, OPTIMIZATION & VALIDATION RESULTS
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '10 · ML Pipeline (Part 2)', 'Decoupled Models, Optimized Parameters & Validation Results', 11);

    // Left: Model Choice + Optimized Parameters + Results Table
    addCard(pptx, s, 0.6, 1.4, 6.75, 5.45, { fill: C.surface, border: C.border });
    s.addText('Two Decoupled Models (Why Not a Black-Box NN?)', {
      x: 0.85,
      y: 1.56,
      w: 6.25,
      h: 0.35,
      fontFace: FONT,
      fontSize: 14.5,
      bold: true,
      color: C.sky,
    });
    s.addText(
      [
        { text: '• Sub-Model 1 (Road Traversal): ', options: { bold: true, color: C.emerald } },
        { text: 'L2-Regularized (Ridge) Log-Linear Additive Model (12-iter coordinate descent).\n', options: { color: C.soft } },
        { text: '• Sub-Model 2 (Junction Wait): ', options: { bold: true, color: C.amber } },
        { text: 'Decoupled Regularized Regression on turn maneuver + cycle + queue.\n', options: { color: C.soft } },
        { text: '• Why? ', options: { bold: true, color: C.text } },
        { text: 'Microsecond inference inside Dijkstra, 100% FIFO-verified smoothness, and full interpretability.\n', options: { color: C.soft } },
        { text: '• Optimized Parameters: ', options: { bold: true, color: C.text } },
        { text: '672 hourly curves (4 classes × 7 days × 24 hrs), season/weather multipliers, L2-shrunk per-segment biases, and 4 maneuver wait bases.', options: { color: C.soft } },
      ],
      { x: 0.85, y: 1.98, w: 6.25, h: 2.32, fontFace: FONT, fontSize: 11, lineSpacingMultiple: 1.22 }
    );

    const valRows: PptxGenJS.TableRow[] = [
      [
        { text: 'Model', options: { bold: true, color: C.text, fill: { color: C.elevated } } },
        { text: 'Unseen Val Rows', options: { bold: true, color: C.text, fill: { color: C.elevated } } },
        { text: 'Held-Out Metrics', options: { bold: true, color: C.text, fill: { color: C.elevated } } },
      ],
      [
        { text: 'Sub-Model 1\nRoad Traversal', options: { bold: true, color: C.emerald } },
        { text: '176,516', options: { fontFace: MONO, bold: true, color: C.text, align: 'center' } },
        { text: 'Speed-Ratio MAE: 0.0382 · RMSE: 0.0531\nTravel-Time MAPE: 5.25% · MAE: 0.72s · R² = 0.9813', options: { color: C.soft } },
      ],
      [
        { text: 'Sub-Model 2\nJunction Wait', options: { bold: true, color: C.amber } },
        { text: '19,200', options: { fontFace: MONO, bold: true, color: C.text, align: 'center' } },
        { text: 'Wait-Time MAE: 1.44s · RMSE: 1.83s\nL: 1.7s · S: 6.2s · U: 9.1s · R: 10.5s', options: { color: C.soft } },
      ],
    ];
    s.addTable(valRows, {
      x: 0.85,
      y: 4.42,
      w: 6.25,
      colW: [1.55, 1.35, 3.35],
      rowH: [0.42, 0.88, 0.82],
      fontFace: FONT,
      fontSize: 10,
      border: { pt: 1, color: C.border },
      fill: { color: C.bg },
      valign: 'middle',
      margin: [0.05, 0.07, 0.05, 0.07],
    });

    // Right: Native 24-Hour Travel-Time Profile Chart (Friday vs Sunday)
    addCard(pptx, s, 7.6, 1.4, 5.13, 5.45, { fill: C.surface, border: C.border });
    s.addText('7-Day Learned Profile: Friday vs. Sunday (IST)', {
      x: 7.8,
      y: 1.56,
      w: 4.75,
      h: 0.35,
      fontFace: FONT,
      fontSize: 13.5,
      bold: true,
      color: C.text,
    });

    const hours = ['00', '03', '06', '08', '09', '12', '15', '17', '18', '19', '21', '23'];
    const friSec = [21.0, 20.8, 22.1, 27.4, 30.2, 26.8, 26.1, 31.5, 34.7, 35.4, 27.6, 22.0];
    const sunSec = [20.9, 20.7, 21.0, 21.4, 21.2, 23.6, 23.9, 25.8, 27.2, 27.6, 24.0, 21.5];

    s.addChart(
      pptx.ChartType.line,
      [
        { name: 'Friday (Monsoon/Rain)', labels: hours, values: friSec },
        { name: 'Sunday (Winter/Clear)', labels: hours, values: sunSec },
      ],
      {
        x: 7.75,
        y: 2.05,
        w: 4.82,
        h: 3.7,
        chartColors: [C.amber, C.sky],
        lineSize: 2.5,
        lineSmooth: true,
        showLegend: true,
        legendPos: 'b',
        legendColor: C.soft,
        legendFontSize: 9.5,
        catAxisLabelColor: C.muted,
        catAxisLabelFontSize: 9,
        valAxisLabelColor: C.muted,
        valAxisLabelFontSize: 9,
        valAxisMinVal: 18,
        valAxisMaxVal: 38,
        valGridLine: { color: C.border, style: 'dash' },
        catGridLine: { style: 'none' },
        plotArea: { fill: { color: C.bg } },
      }
    );

    addCard(pptx, s, 7.85, 5.95, 4.63, 0.65, { fill: C.emeraldBg, border: C.emerald });
    s.addText('✓ FIFO Verified Across 100% of Jaipur Roads', {
      x: 7.85,
      y: 5.95,
      w: 4.63,
      h: 0.65,
      fontFace: FONT,
      fontSize: 11,
      bold: true,
      color: C.emerald,
      align: 'center',
      valign: 'middle',
    });

    s.addNotes(
      'We deliberately chose an L2-regularized log-linear model for road traversal and a separate regression model for junction turn waits — rather than a black-box neural network — because Dijkstra queries the model thousands of times per route, needs guaranteed FIFO smoothness, and must stay interpretable. On over 176,000 unseen chronological observations, Sub-Model 1 achieves 5.25% travel-time MAPE and 0.98 R², and Sub-Model 2 predicts turn waits within 1.44 seconds.'
    );
  }

  // =========================================================================
  // SLIDE 12: SYSTEM ARCHITECTURE, TECH STACK & DUAL-MODE LIVE DATA
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '11 · System Architecture', 'Unified Stack & Dual-Mode Live Data Ingestion', 12);

    // 3 Architecture Columns
    // Column 1: Dual-Mode Live Data
    addCard(pptx, s, 0.6, 1.42, 3.85, 5.4, { fill: C.surface, border: C.emerald, accentTop: C.emerald });
    s.addText('1. Dual-Mode Live Inputs', { x: 0.8, y: 1.6, w: 3.45, h: 0.35, fontFace: FONT, fontSize: 14, bold: true, color: C.emerald });
    s.addText(
      [
        { text: 'Production Ingestion APIs:\n', options: { bold: true, color: C.text } },
        { text: '• POST /api/v1/telemetry/edge-updates\n  Live road speeds, delays, closures & timestamps (TomTom / HERE / RSUs).\n\n', options: { color: C.soft } },
        { text: '• POST /api/v1/telemetry/vehicle-gps\n  Live GPS pings snapped onto Jaipur’s OSM graph.\n\n', options: { color: C.soft } },
        { text: 'Controlled Fault Simulator:\n', options: { bold: true, color: C.amber } },
        { text: '• 9 scripted scenarios + click-any-road live spikes/closures feeding the exact same routing engine for safe demos.', options: { color: C.soft } },
      ],
      { x: 0.8, y: 2.08, w: 3.45, h: 4.5, fontFace: FONT, fontSize: 10.8, lineSpacingMultiple: 1.2 }
    );

    s.addShape(pptx.ShapeType.rightArrow, { x: 4.52, y: 3.9, w: 0.28, h: 0.35, fill: { color: C.sky }, line: { color: C.sky, width: 0 } });

    // Column 2: Express Backend + SQLite + OSM + ML
    addCard(pptx, s, 4.86, 1.42, 3.85, 5.4, { fill: C.surface, border: C.sky, accentTop: C.sky });
    s.addText('2. Authoritative Backend', { x: 5.06, y: 1.6, w: 3.45, h: 0.35, fontFace: FONT, fontSize: 14, bold: true, color: C.sky });
    s.addText(
      [
        { text: 'Node.js 22 + Express + TypeScript\n\n', options: { bold: true, color: C.text } },
        { text: '• 10,156-Node / 21,937-Street OSM Graph\n', options: { color: C.soft } },
        { text: '• Binary Min-Heap FIFO Dijkstra & Backtracking Engine\n', options: { color: C.soft } },
        { text: '• Trained 7-Day ML Model Artifact\n  (/api/v1/model & /model/predict)\n', options: { color: C.soft } },
        { text: '• Real-Time SSE Streaming & Multi-Vehicle Fleet API (/api/v1/fleet)\n\n', options: { color: C.soft } },
        { text: 'SQLite Persistence (node:sqlite):\n', options: { bold: true, color: C.emerald } },
        { text: '• Persists runs, A/B comparisons & telemetry logs across restarts.\n• Packaged in Docker → Live on Render.', options: { color: C.soft } },
      ],
      { x: 5.06, y: 2.08, w: 3.45, h: 4.5, fontFace: FONT, fontSize: 10.8, lineSpacingMultiple: 1.2 }
    );

    s.addShape(pptx.ShapeType.rightArrow, { x: 8.78, y: 3.9, w: 0.28, h: 0.35, fill: { color: C.sky }, line: { color: C.sky, width: 0 } });

    // Column 3: Frontend
    addCard(pptx, s, 9.12, 1.42, 3.61, 5.4, { fill: C.surface, border: C.purple, accentTop: C.purple });
    s.addText('3. 3D Web Frontend', { x: 9.32, y: 1.6, w: 3.2, h: 0.35, fontFace: FONT, fontSize: 14, bold: true, color: C.purple });
    s.addText(
      [
        { text: 'React 19 + TypeScript + Vite 8 + Tailwind CSS\n\n', options: { bold: true, color: C.text } },
        { text: '• MapLibre GL 3D:\n  OpenFreeMap 3D buildings + corridor traffic visualization.\n\n', options: { color: C.soft } },
        { text: '• Web Speech API:\n  Turn-by-turn cockpit audio cues.\n\n', options: { color: C.soft } },
        { text: '• 4 Unified Views:\n  1. Live Simulator & Dissection\n  2. 3D Heading-Up Cockpit\n  3. A/B Policy Compare Lab\n  4. 7-Day ML Model Explorer', options: { color: C.soft } },
      ],
      { x: 9.32, y: 2.08, w: 3.2, h: 4.5, fontFace: FONT, fontSize: 10.8, lineSpacingMultiple: 1.2 }
    );

    s.addNotes(
      'If you’re wondering whether our live data comes from a real traffic API or a simulator — it supports both. We built real REST ingestion endpoints for live edge-server road updates and vehicle GPS pings, AND a deterministic fault-injection simulator that feeds the exact same routing engine so we can safely test road closures, stale sensors, and severe jams on demand. Everything runs inside one Dockerized Node 22 server with SQLite persistence on Render.'
    );
  }

  // =========================================================================
  // SLIDE 13: EXPERIMENTAL RESULTS — A/B POLICY BENCHMARK & 9 SCENARIOS
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '12 · Experimental Results', 'A/B Backtracking Benchmark & 9-Scenario Verification', 13);

    // Left: Native Bar Chart + KPI Callouts
    addCard(pptx, s, 0.6, 1.4, 5.85, 5.45, { fill: C.surface, border: C.border });
    s.addText('Live A/B Test on 21,937-Street Jaipur Graph', {
      x: 0.85,
      y: 1.56,
      w: 5.35,
      h: 0.35,
      fontFace: FONT,
      fontSize: 14,
      bold: true,
      color: C.text,
    });
    s.addText('Controlled Backtracking · Monsoon · 8% Adaptive Hysteresis', {
      x: 0.85,
      y: 1.9,
      w: 5.35,
      h: 0.28,
      fontFace: FONT,
      fontSize: 10.5,
      color: C.muted,
    });

    s.addChart(
      pptx.ChartType.bar,
      [
        {
          name: 'Actual Arrival Time (seconds)',
          labels: ['Baseline\n(Backtracking OFF)', 'GeoPulse\n(Backtracking ON)'],
          values: [1263, 958],
        },
      ],
      {
        x: 0.8,
        y: 2.28,
        w: 5.4,
        h: 2.75,
        barDir: 'col',
        chartColors: [C.amber, C.emerald],
        showLegend: false,
        showValue: true,
        dataLabelColor: C.text,
        dataLabelFontBold: true,
        dataLabelFontSize: 13,
        catAxisLabelColor: C.soft,
        catAxisLabelFontSize: 10.5,
        valAxisLabelColor: C.muted,
        valAxisLabelFontSize: 9.5,
        valAxisMinVal: 0,
        valAxisMaxVal: 1450,
        valGridLine: { color: C.border, style: 'dash' },
        plotArea: { fill: { color: C.bg } },
      }
    );

    // 3 mini KPI boxes under chart
    const abKpis = [
      { v: '+305s', l: 'Time Saved', col: C.emerald },
      { v: '24.1%', l: 'Faster Arrival', col: C.sky },
      { v: '0', l: 'Repeated Loops', col: C.emerald },
    ];
    abKpis.forEach((k, i) => {
      const bx = 0.85 + i * 1.82;
      addCard(pptx, s, bx, 5.32, 1.68, 1.25, { fill: C.bg, border: k.col });
      s.addText(k.v, { x: bx, y: 5.48, w: 1.68, h: 0.5, fontFace: MONO, fontSize: 21, bold: true, color: k.col, align: 'center' });
      s.addText(k.l, { x: bx, y: 6.02, w: 1.68, h: 0.35, fontFace: FONT, fontSize: 10, color: C.soft, align: 'center' });
    });

    // Right: 9-Scenario Matrix
    addCard(pptx, s, 6.7, 1.4, 6.03, 5.45, { fill: C.surface, border: C.border, accentTop: C.emerald });
    s.addText('All 9 Verified Scenarios in Live Simulator', {
      x: 6.95,
      y: 1.58,
      w: 5.55,
      h: 0.36,
      fontFace: FONT,
      fontSize: 14.5,
      bold: true,
      color: C.emerald,
    });

    const scList = [
      '1. Normal Traffic → STAY (0 unnecessary reroutes)',
      '2. Sudden Congestion Ahead → SWITCH_BRANCH (uses local street bypass)',
      '3. Future Rush Hour (>2 Hops) → PREDICTIVE_REROUTE via 7-day ML',
      '4. Full Road Closure → Baseline halts; GeoPulse rescues trip',
      '5. Severe Queue at Node B → BACKTRACK + suppress A→B (305s saved)',
      '6. Congestion Recovery → MEMORY_REEVALUATION unlocks edge cleanly',
      '7. Brief Red Light (+26s) → Signal-cycle guard chooses CONTINUE',
      '8. Stale Edge Server → Independent ML_FALLBACK on stale road only',
      '9. Custom Route (S → T) → Pick any two Jaipur intersections live',
    ];
    s.addText(scList.join('\n'), {
      x: 6.95,
      y: 2.08,
      w: 5.55,
      h: 4.55,
      fontFace: FONT,
      fontSize: 11.2,
      color: C.soft,
      lineSpacingMultiple: 1.38,
    });

    s.addNotes(
      'To prove the value of controlled backtracking objectively, our A/B Compare Lab runs the exact same Jaipur trip and live jam twice — once with backtracking off and once on. On the full 10,156-node street graph, backtracking cut arrival time from 1,263 seconds down to 958 seconds — saving over 5 minutes with zero oscillation loops. And in the brief red-light test, our signal-cycle guard triggered zero false U-turns.'
    );
  }

  // =========================================================================
  // SLIDE 14: LIVE DEPLOYED APP WALKTHROUGH
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '13 · Live Application', 'Interactive Deployed System Walkthrough (4 Modules)', 14);

    const mods = [
      {
        title: '1. Live Simulator & Decision Dissection Drawer',
        col: C.sky,
        points:
          '• Step 1 second at a time or jump junction-to-junction.\n• Click "Detailed Dissection" to inspect the full 6-stage reasoning, candidate branches, live vs. ML weights, and backtracking equation at every visited intersection.',
      },
      {
        title: '2. Click-Any-Road Live Fault Injection',
        col: C.red,
        points:
          '• Click any of Jaipur’s real streets on the 3D map to spike congestion, mark an edge server stale, or close the road live.\n• Watch the AV immediately recompute routes and divert through neighborhood streets.',
      },
      {
        title: '3. 3D Heading-Up Cockpit + Voice Audio Cues',
        col: C.emerald,
        points:
          '• Full-bleed 3D chase camera over Jaipur buildings with real-time navigation HUD.\n• Integrated Web Speech API announces turn maneuvers, backtracking alerts, and arrival/halts live.',
      },
      {
        title: '4. 7-Day ML Explorer & A/B Compare Lab',
        col: C.amber,
        points:
          '• Query any of Jaipur’s 21,937 streets by day of week (Mon–Sun), time, season, and weather via backend API.\n• Run side-by-side A/B recovery benchmarks and jump straight into live inspection.',
      },
    ];

    mods.forEach((m, i) => {
      const colIdx = i % 2;
      const rowIdx = Math.floor(i / 2);
      const x = 0.6 + colIdx * 6.2;
      const y = 1.45 + rowIdx * 2.68;
      addCard(pptx, s, x, y, 5.93, 2.42, { fill: C.surface, border: C.border, accentTop: m.col });
      s.addText(m.title, { x: x + 0.25, y: y + 0.22, w: 5.45, h: 0.38, fontFace: FONT, fontSize: 15, bold: true, color: m.col });
      s.addText(m.points, {
        x: x + 0.25,
        y: y + 0.72,
        w: 5.45,
        h: 1.5,
        fontFace: FONT,
        fontSize: 12,
        color: C.soft,
        lineSpacingMultiple: 1.3,
      });
    });

    s.addNotes(
      'Here is a quick tour of our deployed application. We have four integrated views: the Live Simulator with a full Per-Node Decision Dissection Drawer, click-any-road live fault injection, a 3D Heading-Up Cockpit with voice navigation cues, and the interactive 7-Day ML Model Explorer.'
    );
  }

  // =========================================================================
  // SLIDE 15: CONCLUSION & FUTURE SCOPE
  // =========================================================================
  {
    const s = pptx.addSlide();
    addChrome(pptx, s, '14 · Conclusion & Roadmap', 'Summary of Contributions & Future Scope', 15);

    // Left: Delivered Today
    addCard(pptx, s, 0.6, 1.45, 5.9, 4.7, { fill: C.emeraldBg, border: C.emerald, accentTop: C.emerald });
    s.addText('Delivered Today', { x: 0.85, y: 1.65, w: 5.4, h: 0.4, fontFace: FONT, fontSize: 17, bold: true, color: C.emerald });
    s.addText(
      [
        { text: '✓ City-Scale Real OSM Graph:\n', options: { bold: true, color: C.text } },
        { text: '10,156 intersections & 21,937 directed Jaipur streets including minor neighborhood streets & turn-aware waits.\n\n', options: { color: C.soft } },
        { text: '✓ Hybrid 2-Hop Live + 7-Day ML Dijkstra:\n', options: { bold: true, color: C.text } },
        { text: 'Minimizes Live (First 2 Hops) + ML (Beyond 2 Hops) with FIFO-verified optimality (5.25% MAPE, 0.98 R²).\n\n', options: { color: C.soft } },
        { text: '✓ Defensible Loop-Free Backtracking:\n', options: { bold: true, color: C.text } },
        { text: 'Adaptive max(SignalCycle, 8% × ETA) threshold + Anti-Oscillation Memory (305s saved, 0 loops).\n\n', options: { color: C.soft } },
        { text: '✓ Production Cloud Deployment:\n', options: { bold: true, color: C.text } },
        { text: 'Unified Node 22 + Express + React/MapLibre 3D + SQLite + live Edge/GPS APIs in Docker on Render.', options: { color: C.soft } },
      ],
      { x: 0.85, y: 2.15, w: 5.4, h: 3.85, fontFace: FONT, fontSize: 11.2, lineSpacingMultiple: 1.18 }
    );

    // Right: Future Scope
    addCard(pptx, s, 6.83, 1.45, 5.9, 4.7, { fill: C.surface, border: C.sky, accentTop: C.sky });
    s.addText('Future Scope', { x: 7.08, y: 1.65, w: 5.4, h: 0.4, fontFace: FONT, fontSize: 17, bold: true, color: C.sky });
    s.addText(
      [
        { text: '→ Live External Traffic Feed Binding:\n', options: { bold: true, color: C.text } },
        { text: 'Connect POST /api/v1/telemetry/edge-updates directly to streaming TomTom / HERE Traffic APIs and V2X Roadside Units.\n\n', options: { color: C.soft } },
        { text: '→ Coordinated Multi-AV Fleet Routing:\n', options: { bold: true, color: C.text } },
        { text: 'Share planned corridors across /api/v1/fleet so hundreds of autonomous vehicles do not simultaneously overload the same local bypass.\n\n', options: { color: C.soft } },
        { text: '→ V2I Adaptive Signal Coordination:\n', options: { bold: true, color: C.text } },
        { text: 'Exchange predicted arrival times with smart traffic controllers to smooth intersection queues dynamically.', options: { color: C.soft } },
      ],
      { x: 7.08, y: 2.15, w: 5.4, h: 3.85, fontFace: FONT, fontSize: 11.5, lineSpacingMultiple: 1.24 }
    );

    // Thank you bar
    addCard(pptx, s, 0.6, 6.35, 12.13, 0.58, { fill: C.elevated, border: C.border });
    s.addText('Thank You — Questions & Live Demo  |  github.com/NIDhesh04/geopulse3.0', {
      x: 0.6,
      y: 6.35,
      w: 12.13,
      h: 0.58,
      fontFace: FONT,
      fontSize: 14,
      bold: true,
      color: C.text,
      align: 'center',
      valign: 'middle',
    });

    s.addNotes(
      'To wrap up: GeoPulse delivers an end-to-end, explainable autonomous routing engine on Jaipur’s full 21,937-street network — combining 2-hop live telemetry, a 7-day FIFO-verified ML model, and loop-free adaptive backtracking. Because the live ingestion APIs and fleet architecture are already built, connecting live external traffic feeds and multi-vehicle coordination is a direct next step. Thank you — we’re happy to take questions and run a live demo!'
    );
  }

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  await pptx.writeFile({ fileName: OUT_PATH });
  const sizeKb = Math.round(fs.statSync(OUT_PATH).size / 1024);
  console.log(`Successfully generated 15-slide deck -> ${OUT_PATH} (${sizeKb} KB)`);
}

buildDeck().catch((err) => {
  console.error('Failed to generate PPTX:', err);
  process.exit(1);
});
