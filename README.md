# GeoPulse Jaipur — Autonomous Vehicle Routing & Backtracking Simulator

Full-stack 3D autonomous vehicle routing, live 2-hop edge-server telemetry, 7-day BPR/Webster seasonal ML forecasting, and controlled backtracking recovery simulator over Jaipur's real OpenStreetMap street network (**10,156 intersections · 21,937 directed streets · 660 named streets**).

---

## Key Capabilities
- **Full OSM Street-Level Graph (`10,156` nodes / `21,937` directed edges):** Routes across highways, arterials, heritage corridors, and minor neighborhood streets/roundabouts with a Binary Min-Heap Time-Dependent FIFO Dijkstra solver.
- **7-Day Physics-Trained Seasonal ML Model (`v3`):** Decoupled Road Traversal (HCM rainfall-capacity + BPR congestion curve) and Junction Movement-Wait (Webster's uniform + overflow intersection delay) models trained across all 7 days of the week (`Monday`–`Sunday`). See [`docs/ML_TRAINING_README.md`](docs/ML_TRAINING_README.md).
- **Adaptive Backtracking & Anti-Oscillation:** Replaces fixed thresholds with $\Delta_{\min} = \max(C_{\text{signal}}, \alpha \cdot \text{ETA}_{\text{continue}})$ and suppression memory.
- **SQLite Persistence & Live Telemetry APIs:** Built-in `node:sqlite` (`data/geopulse.db`) persists runs, A/B comparisons, and edge/GPS telemetry logs across restarts.
- **3D Cockpit + Audio Cues + A/B Policy Lab:** MapLibre GL 3D buildings, Web Speech API turn-by-turn audio cues, and deterministic A/B recovery comparisons.

---

## Run Locally

**Prerequisites:** Node.js **22+** (required for built-in `node:sqlite`). No external API keys are required.

```bash
# 1. Install dependencies
npm install

# 2. (Optional) Regenerate synthetic Jaipur data & retrain the 7-day ML model
npm run ml:pipeline

# 3. Development mode (Express + Vite HMR)
npm run dev

# 4. Production build & start
npm run build
npm start
```

Open **http://localhost:3000**.

---

## Deployment

### Option 1: Docker (Any Cloud / VPS / Cloud Run / Fly.io)
```bash
docker build -t geopulse-jaipur .
docker run -p 3000:3000 -v geopulse_data:/app/data geopulse-jaipur
```

### Option 2: Render (One-Click Blueprint)
Push this repository to GitHub and create a new **Blueprint** on Render — it automatically reads [`render.yaml`](render.yaml), builds the production Vite bundle, mounts a persistent disk at `/var/data` for SQLite (`GEOPULSE_DB_PATH=/var/data/geopulse.db`), and monitors `/api/v1/health`.

### Option 3: Railway / Node Host
- **Build Command:** `npm ci && npm run build`
- **Start Command:** `npm start`
- **Environment Variables:** `NODE_ENV=production`, `PORT=3000` (optional: `GEOPULSE_DB_PATH=/path/to/geopulse.db`)

---

## Core Backend API Endpoints
| Endpoint | Description |
| --- | --- |
| `GET /api/v1/health` | Health check + live SQLite persistence stats |
| `GET /api/v1/network` | Full Jaipur OSM street graph metadata & nodes/edges |
| `GET /api/v1/scenarios` | 9 AV routing & backtracking demonstration scenarios |
| `GET /api/v1/model` | Trained 7-day BPR/Webster model metadata & learned multipliers |
| `POST /api/v1/model/predict` | Live road traversal, 4-maneuver junction waits & 24h FIFO check |
| `GET /api/v1/runs`, `POST /api/v1/runs`, `DELETE /api/v1/runs/:runId` | Create, list, and manage persisted AV simulation runs |
| `GET /api/v1/fleet` | Active multi-vehicle fleet state |
| `POST /api/v1/compare` & `GET /api/v1/comparisons` | Deterministic A/B recovery comparison & persisted history |
| `POST /api/v1/telemetry/edge-updates` | Ingest live edge-server road speeds, delays, and closures |
| `POST /api/v1/telemetry/vehicle-gps` | Ingest live vehicle GPS pings (`lat`, `lng`, `headingDeg`, `speedKmh`) |
| `GET /api/v1/runs/:runId/stream` | Real-time Server-Sent Events (SSE) snapshot stream |
