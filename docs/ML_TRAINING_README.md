# GeoPulse Jaipur — Synthetic Data & ML Training Pipeline

This document describes the synthetic Jaipur traffic data generation process, the decoupled machine learning architecture, the training methodology, validation results on unseen chronological dates, and how the trained model artifact integrates into the GeoPulse backend and frontend.

---

## 1. Overview & Motivation

GeoPulse's autonomous vehicle routing algorithm combines:
1. **Live 2-hop edge-server telemetry** near the vehicle, and
2. **Pretrained seasonal ML predictions** beyond 2 hops (and as an automatic fallback when an edge server is stale).

Previously, the app used hardcoded Bhubaneswar lookup curves and hash-based segment biases in `src/simulation/seasonalModel.ts`. This pipeline replaces those hardcoded tables with a reproducible, Jaipur-specific dataset and trained model artifact (`data/models/jaipur_seasonal_model.json`) served by the Express backend.

### Quick Commands
```bash
npm run ml:generate   # Generate synthetic Jaipur traffic & junction-wait CSVs
npm run ml:train      # Train both sub-models, evaluate on unseen dates, export JSON artifact
npm run ml:pipeline   # Run generation + training end-to-end (~2.6 seconds)
```

---

## 2. Synthetic Jaipur Dataset Generation

Implemented in [`scripts/ml/generateJaipurData.ts`](../scripts/ml/generateJaipurData.ts) using a deterministic seeded PRNG (`Mulberry32`, seed `20261127`) over the full Jaipur directed city graph (`buildJaipurCityNetwork()`):

| Property | Value |
| --- | --- |
| City Graph Coverage | **264 directed road segments**, **68 junctions** |
| Road Classes | `highway`, `arterial`, `heritage`, `local` |
| Calendar Span | **36 days** across 3 seasonal blocks (12 days each: `winter`, `summer`, `monsoon`) |
| Chronological Split | **24 train days** (first 8 days/season) / **12 unseen validation days** (last 4 days/season) |
| Road Traffic Dataset | `data/jaipur_synthetic_traffic.csv` — **228,096 total rows** (221,803 observed: 147,809 train / 73,994 val; 5,738 missing; 555 closures) |
| Junction Wait Dataset | `data/jaipur_synthetic_junction_waits.csv` — **58,752 rows** (39,168 train / 19,584 val across `LEFT`, `STRAIGHT`, `RIGHT`, `U_TURN`) |

### Data-Generating Physics
1. **Diurnal Speed-Ratio Curves:** Distinct 24-hour IST weekday and weekend speed-ratio curves for each of the 4 OSM road classes (`highway`, `arterial`, `heritage`, `local`), capturing morning (08:00–11:00) and evening (17:00–20:00) rush hours.
2. **Jaipur Spatial Congestion Hubs:** Proximity boost around 5 high-density Jaipur hubs (Pink City / Badi Chaupar, MI Road / Panch Batti, SMS / Rambagh, Sodala / Ajmer Road, Gopalpura / Tonk Road).
3. **Directional Tidal Flow:** +4% inbound morning load (`E`/`N`) and +4% outbound evening load (`W`/`S`).
4. **Seasonal & Weather Effects:**
   - Seasons: `winter` (1.00×), `summer` (1.07×), `monsoon` (1.25×)
   - Narrow-road monsoon waterlogging interaction: +8% on `heritage` and `local` roads during `monsoon`
   - Weather / Events: `clear` (1.00×), `rain` (1.15×), `heavy_monsoon` (1.33×), `scheduled_event` (1.21×)
5. **Observation Noise & Data Quality Flags:** Multiplicative log-normal noise ($\sigma = 0.042$), 2.5% missing sensor rows (`is_observed=false`, `is_missing=true`), and 0.25% transient road closures (`roadClosure=true`), matching the TomTom-style schema in `public/assets/aistudio/DATA_DICTIONARY_036bbf5f.md`.
6. **Decoupled Junction Movement-Wait Data:** Models Indian left-hand traffic turn asymmetry (`LEFT` easiest, `RIGHT` crosses opposing lanes, `U_TURN` requires turnaround gap), signal cycle length, directional queue length, peak arterial load, season/weather multipliers, and Gaussian noise ($\sigma = 1.1\text{s}$).

---

## 3. Model Architecture & Training Methodology

Implemented in [`scripts/ml/trainJaipurModel.ts`](../scripts/ml/trainJaipurModel.ts). Missing rows (`is_observed=false`) and closed roads (`roadClosure=true`) are filtered out prior to training so closures never corrupt finite travel-time estimates.

### Sub-Model 1: Road Traversal Time (Log-Linear L2-Regularized Multiplicative Model)

For a directed road segment $i$ of class $c(i)$ entered at hour $h$, day type $d$, season $s$, and weather $w$, we model the log slowdown ratio $y = \log(\text{travelTime} / \text{freeFlowSec})$ as an additive model:

$$\log\!\left(\frac{\hat{T}_{i}(h, d, s, w)}{T^{\text{ff}}_{i}}\right) = \alpha_{c(i), d, h} + \beta_{s} + \gamma_{w} + \delta \cdot \mathbb{I}(s=\text{monsoon} \land c(i)\in\{\text{heritage},\text{local}\}) + b_{i}$$

* **Optimization:** Fitted via **12-iteration alternating coordinate descent** on the training split (`147,809` observations).
* **Identifiability Anchors:** $\beta_{\text{winter}} = 0$, $\gamma_{\text{clear}} = 0$, and per-segment biases $b_i$ are zero-centered across all 264 segments.
* **Regularization:** L2 (Ridge) shrinkage ($\lambda_{\text{seg}} = 15.0$ on $b_i$, $\lambda_{\text{eff}} = 5.0$ on season/weather/interaction effects) prevents overfitting noisy segments.
* **Runtime Inference:** Exponentiated back to interpretable speed-ratio curves $r_{c,d}(h) = \exp(-\alpha_{c,d,h})$ (piecewise-linearly interpolated across continuous IST seconds) and multiplicative factors:

$$\hat{T}_{i}(t, d, s, w) = \max\!\Big(0.9\,T^{\text{ff}}_i,\; \frac{T^{\text{ff}}_i}{r_{c,d}(t)} \cdot M_s \cdot M_{\text{narrow}}(s, c) \cdot M_w \cdot B_i\Big)$$

* **FIFO Monotonicity Guarantee:** Piecewise-linear interpolation of smooth hourly curves ensures $\frac{d\hat{T}}{dt} \ge -1$ everywhere, so entering a road later never produces an earlier arrival time ($t_1 < t_2 \implies t_1 + \hat{T}(t_1) \le t_2 + \hat{T}(t_2)$), which is required for optimal Time-Dependent Dijkstra.

### Sub-Model 2: Decoupled Junction Movement-Wait Regression

To avoid double-counting intersection delay inside road traversal times, junction wait time is trained separately on `39,168` training observations using coordinate-descent least squares:

$$\hat{W}(j, m, t, d, s, w) = \Big(\theta_m \cdot \frac{\text{cycle}_j}{40} + \theta_q \cdot Q_{\text{axis}}(j) \cdot \big(0.7 + L_{\text{peak}}(t, d)\big)\Big) \cdot S^{\text{wait}}_s \cdot W^{\text{wait}}_w$$

where $L_{\text{peak}}(t, d) = \max(0.15, (1.05 - r_{\text{arterial}, d}(t)) \cdot 2.4)$ captures arterial peak congestion load, and $\theta_m$ learns the base wait for each maneuver $m \in \{\text{LEFT}, \text{STRAIGHT}, \text{RIGHT}, \text{U\_TURN}\}$.

---

## 4. Validation Results (Unseen Chronological Dates)

All metrics below are computed strictly on the **held-out chronological validation split** (last 4 days of each seasonal block — never seen during training).

### Sub-Model 1: Road Traversal Overall Metrics (`73,994` unseen observations)

| Metric | Validation Value |
| --- | --- |
| Speed-Ratio MAE | **0.0239** |
| Speed-Ratio RMSE | **0.0305** |
| Travel-Time MAPE | **3.48%** |
| Travel-Time MAE | **1.21 s** |
| Travel-Time $R^2$ | **0.9929** |
| Learned Segment Biases | **264 directed segments** |

### Per-Road-Class Validation Breakdown

| Road Class | Unseen Observations | Speed-Ratio MAE | Travel-Time MAPE |
| --- | ---: | ---: | ---: |
| `highway` | 14,562 | 0.0253 | 3.46% |
| `arterial` | 34,181 | 0.0236 | 3.48% |
| `heritage` | 5,052 | 0.0218 | 3.53% |
| `local` | 20,199 | 0.0237 | 3.49% |

### Parameter Recovery Check (Ground Truth vs. Learned)

| Parameter | Ground Truth | Learned | Error |
| --- | ---: | ---: | ---: |
| Season: `winter` | 1.0000 | 1.0000 | 0.0000 |
| Season: `summer` | 1.0700 | 1.0704 | +0.0004 |
| Season: `monsoon` | 1.2500 | 1.2506 | +0.0006 |
| Weather: `clear` | 1.0000 | 1.0000 | 0.0000 |
| Weather: `rain` | 1.1500 | 1.1493 | -0.0007 |
| Weather: `heavy_monsoon` | 1.3300 | 1.3295 | -0.0005 |
| Weather: `scheduled_event` | 1.2100 | 1.2086 | -0.0014 |

### Sub-Model 2: Junction Movement-Wait Metrics (`19,584` unseen observations)

| Metric / Parameter | Value |
| --- | --- |
| Validation MAE | **0.88 s** |
| Validation RMSE | **1.10 s** |
| Learned `LEFT` Base Wait | **3.507 s** |
| Learned `STRAIGHT` Base Wait | **7.096 s** |
| Learned `RIGHT` Base Wait | **11.496 s** |
| Learned `U_TURN` Base Wait | **9.893 s** |
| Learned Queue Weight ($\theta_q$) | **0.2599** |
| Learned Wait Season Multipliers | `winter: 1.000`, `summer: 1.0533`, `monsoon: 1.1925` |
| Learned Wait Weather Multipliers | `clear: 1.000`, `rain: 1.100`, `heavy_monsoon: 1.200`, `scheduled_event: 1.1503` |

---

## 5. Integration into the GeoPulse Application

1. **Artifact Loading (`src/simulation/seasonalModel.ts`):** Imports `data/models/jaipur_seasonal_model.json` directly for all 4 road classes, learned multipliers, 264 per-segment biases, and junction-wait weights.
2. **Backend API (`server.ts`):**
   - `GET /api/v1/model` — returns live `MODEL_METADATA` + learned season/weather multipliers.
   - `POST /api/v1/model/predict` — runs Sub-Model 1 (road traversal), Sub-Model 2 (all 4 turn maneuvers), and the 24-hour FIFO monotonicity check on the backend for any road segment and query context.
   - `POST /api/v1/model/verify-fifo` — standalone FIFO verification endpoint.
   - `GET /api/v1/scenarios` — serves scenario definitions from the backend.
3. **Frontend Integration (`ModelExplorerPage.tsx`, `AppContext.tsx`, `simulationClient.ts`):**
   - `ModelExplorerPage` fetches model metadata and interactive predictions exclusively via `/api/v1/model` and `/api/v1/model/predict` (no client-side ML execution).
   - `AppContext` hydrates scenarios from `/api/v1/scenarios` instead of hardcoding `AV_SCENARIOS` in the browser bundle.
   - All live AV routing, >2-hop Dijkstra costs, stale-server fallbacks, and A/B comparisons in `GeoPulseAvEngine` automatically use the trained Jaipur v2 model.
