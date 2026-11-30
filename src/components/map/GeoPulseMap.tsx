import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import { Box, Compass, Crosshair, Minus, Plus } from 'lucide-react';
import type {
  AvRunSnapshot,
  JunctionNode,
  RoadSegment,
  ThemeMode,
} from '../../types/domain';
import {
  JAIPUR_MAP_MAX_BOUNDS,
  buildAllStreetParticlesGeoJson,
  buildOsmTrafficLinesGeoJson,
  extractVisibleOsmRoads,
  type OsmStreetSegment,
} from './osmTrafficEngine';

if (typeof window !== 'undefined') {
  maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');
}

const OPENFREEMAP_TILEJSON = 'https://tiles.openfreemap.org/planet';
const OPENFREEMAP_GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

export interface AvMapLayerOptions {
  showTwoHopWindow: boolean;
  showCongestion: boolean;
  showBuildings3D: boolean;
  showFlowParticles: boolean;
  showAltRoute: boolean;
}

export const DEFAULT_AV_MAP_LAYERS: AvMapLayerOptions = {
  showTwoHopWindow: true,
  showCongestion: true,
  showBuildings3D: true,
  showFlowParticles: true,
  showAltRoute: true,
};

interface GeoPulseMapProps {
  snapshot: AvRunSnapshot;
  theme: ThemeMode;
  layers?: Partial<AvMapLayerOptions>;
  selectedRoadId?: string | null;
  selectedJunctionId?: string | null;
  onSelectRoad?: (road: RoadSegment) => void;
  onSelectJunction?: (junction: JunctionNode) => void;
  headingUp?: boolean;
  followVehicle?: boolean;
  cockpitMode?: boolean;
  overviewMode?: boolean;
  recenterTrigger?: number;
  className?: string;
  hideControls?: boolean;
}

function getCssToken(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

function roadColorExpression(tokens: {
  free: string;
  mod: string;
  heavy: string;
  closed: string;
  showCongestion: boolean;
}): maplibregl.ExpressionSpecification | string {
  if (!tokens.showCongestion) return tokens.free;
  return [
    'case',
    ['==', ['get', 'closed'], true],
    tokens.closed,
    ['>=', ['get', 'congestion'], 0.68],
    tokens.heavy,
    ['>=', ['get', 'congestion'], 0.42],
    tokens.mod,
    tokens.free,
  ];
}

function osmBuildingColorExpression(tokens: {
  block: string;
  cbd: string;
  landmark: string;
}): maplibregl.ExpressionSpecification {
  return [
    'interpolate',
    ['linear'],
    ['coalesce', ['get', 'render_height'], 11],
    8,
    tokens.block,
    24,
    tokens.cbd,
    48,
    tokens.landmark,
  ];
}

export const GeoPulseMap: React.FC<GeoPulseMapProps> = ({
  snapshot,
  theme,
  layers: layerOverrides,
  selectedRoadId,
  selectedJunctionId,
  onSelectRoad,
  onSelectJunction,
  headingUp = false,
  followVehicle = false,
  cockpitMode = false,
  overviewMode = false,
  recenterTrigger = 0,
  className = '',
  hideControls = false,
}) => {
  const layers = useMemo(() => ({ ...DEFAULT_AV_MAP_LAYERS, ...layerOverrides }), [layerOverrides]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const avMarkerRef = useRef<maplibregl.Marker | null>(null);
  const avPuckRef = useRef<HTMLDivElement | null>(null);
  const avRingRef = useRef<HTMLDivElement | null>(null);
  const lastGeoKeyRef = useRef<string>('');
  const [mapReady, setMapReady] = useState(false);
  const [webglFallback, setWebglFallback] = useState(false);
  const [is3D, setIs3D] = useState(layers.showBuildings3D);
  const [particleClock, setParticleClock] = useState(0);

  const osmStreetsRef = useRef<OsmStreetSegment[]>([]);
  const lastExtractKeyRef = useRef('');
  const extractTimerRef = useRef<number | null>(null);

  const onSelectRoadRef = useRef(onSelectRoad);
  const onSelectJunctionRef = useRef(onSelectJunction);
  onSelectRoadRef.current = onSelectRoad;
  onSelectJunctionRef.current = onSelectJunction;

  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const initialCenter = useMemo<[number, number]>(() => {
    const orig = snapshot.junctions.find((j) => j.id === snapshot.originJunctionId);
    const dest = snapshot.junctions.find((j) => j.id === snapshot.destinationJunctionId);
    if (orig && dest) {
      return [(orig.lng + dest.lng) / 2, (orig.lat + dest.lat) / 2];
    }
    return [75.804, 26.91];
  }, [snapshot.originJunctionId, snapshot.destinationJunctionId, snapshot.junctions]);

  // Smooth traffic particle animation clock
  useEffect(() => {
    if (!layers.showFlowParticles) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tickAnim = (now: number) => {
      if (now - lastTs >= 90) {
        lastTs = now;
        setParticleClock((c) => (c + 0.015) % 1000);
      }
      rafId = requestAnimationFrame(tickAnim);
    };
    rafId = requestAnimationFrame(tickAnim);
    return () => cancelAnimationFrame(rafId);
  }, [layers.showFlowParticles]);

  // Initialize MapLibre GL map once
  useEffect(() => {
    if (!containerRef.current || webglFallback) return;

    const bg = getCssToken('--gp-map-bg', '#070b11');
    const block = getCssToken('--gp-map-block', '#111826');
    const blockStroke = getCssToken('--gp-map-block-stroke', '#1c273b');
    const cbd = getCssToken('--gp-map-cbd', '#1a273c');
    const landmark = getCssToken('--gp-map-landmark', '#523b2a');
    const water = getCssToken('--gp-map-water', '#0c2c44');
    const park = getCssToken('--gp-map-park', '#0e241b');
    const localStreet = getCssToken('--gp-map-local-street', '#162133');
    const rail = getCssToken('--gp-map-rail', '#475569');
    const textPrimary = getCssToken('--gp-text-primary', '#eef2f7');
    const textMuted = getCssToken('--gp-text-muted', '#74859e');
    const free = getCssToken('--gp-map-road-free', '#2d4459');
    const mod = getCssToken('--gp-map-road-moderate', '#d97706');
    const heavy = getCssToken('--gp-map-road-heavy', '#dc2626');
    const closed = getCssToken('--gp-map-road-closed', '#7f1d1d');

    const emptyFc = { type: 'FeatureCollection' as const, features: [] };

    try {
      const style: maplibregl.StyleSpecification = {
        version: 8,
        glyphs: OPENFREEMAP_GLYPHS,
        sources: {
          openmaptiles: { type: 'vector', url: OPENFREEMAP_TILEJSON },
          osmTraffic: { type: 'geojson', data: emptyFc },
          roads: { type: 'geojson', data: emptyFc },
          closedRoads: { type: 'geojson', data: emptyFc },
          hop1Roads: { type: 'geojson', data: emptyFc },
          hop2Roads: { type: 'geojson', data: emptyFc },
          staleRoads: { type: 'geojson', data: emptyFc },
          suppressedRoads: { type: 'geojson', data: emptyFc },
          altRoute: { type: 'geojson', data: emptyFc },
          routeLive: { type: 'geojson', data: emptyFc },
          routeMl: { type: 'geojson', data: emptyFc },
          trail: { type: 'geojson', data: emptyFc },
          junctions: { type: 'geojson', data: emptyFc },
          flowParticles: { type: 'geojson', data: emptyFc },
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': bg } },
          {
            id: 'osm-park',
            type: 'fill',
            source: 'openmaptiles',
            'source-layer': 'park',
            paint: { 'fill-color': park, 'fill-opacity': 0.85 },
          },
          {
            id: 'osm-water',
            type: 'fill',
            source: 'openmaptiles',
            'source-layer': 'water',
            paint: { 'fill-color': water, 'fill-opacity': 0.94 },
          },
          {
            id: 'osm-roads-minor',
            type: 'line',
            source: 'openmaptiles',
            'source-layer': 'transportation',
            minzoom: 12.2,
            filter: ['in', 'class', 'minor', 'service', 'street', 'living_street'],
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': localStreet, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.7, 16, 3.2], 'line-opacity': 0.85 },
          },
          {
            id: 'osm-roads-tertiary',
            type: 'line',
            source: 'openmaptiles',
            'source-layer': 'transportation',
            minzoom: 11,
            filter: ['==', 'class', 'tertiary'],
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': localStreet, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.1, 15, 4.5], 'line-opacity': 0.92 },
          },
          {
            id: 'osm-roads-major',
            type: 'line',
            source: 'openmaptiles',
            'source-layer': 'transportation',
            filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary'],
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': blockStroke, 'line-width': ['interpolate', ['linear'], ['zoom'], 10.5, 1.4, 15, 7], 'line-opacity': 0.95 },
          },
          {
            id: 'osm-rail',
            type: 'line',
            source: 'openmaptiles',
            'source-layer': 'transportation',
            filter: ['==', 'class', 'rail'],
            paint: { 'line-color': rail, 'line-width': 1.2, 'line-dasharray': [4, 3], 'line-opacity': 0.6 },
          },
          {
            id: 'osm-traffic-lines',
            type: 'line',
            source: 'osmTraffic',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': roadColorExpression({ free, mod, heavy, closed, showCongestion: layers.showCongestion }),
              'line-width': ['case', ['==', ['get', 'tier'], 'major'], 2.4, ['==', ['get', 'tier'], 'tertiary'], 1.5, 1.0],
              'line-opacity': 0.45,
            },
          },
          {
            id: 'blocks-3d',
            type: 'fill-extrusion',
            source: 'openmaptiles',
            'source-layer': 'building',
            minzoom: 12.2,
            paint: {
              'fill-extrusion-color': osmBuildingColorExpression({ block, cbd, landmark }),
              'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 11],
              'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
              'fill-extrusion-opacity': 0.72,
            },
          },
          // Authoritative Jaipur directed road network (highways, arterials, heritage & local streets)
          {
            id: 'roads-base',
            type: 'line',
            source: 'roads',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': roadColorExpression({ free, mod, heavy, closed, showCongestion: layers.showCongestion }),
              'line-width': [
                'case',
                ['==', ['get', 'selected'], true],
                7,
                ['==', ['get', 'roadClass'], 'local'],
                2.2,
                ['==', ['get', 'roadClass'], 'highway'],
                4.6,
                3.6,
              ],
              'line-opacity': ['case', ['==', ['get', 'roadClass'], 'local'], 0.78, 0.92],
            },
          },
          // 2-Hop Live Window: Hop-2 branches (cyan dashed)
          {
            id: 'hop2-roads',
            type: 'line',
            source: 'hop2Roads',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': '#06b6d4',
              'line-width': 6.5,
              'line-dasharray': [2.2, 1.5],
              'line-opacity': 0.55,
            },
          },
          // 2-Hop Live Window: Hop-1 branches (emerald glow casing)
          {
            id: 'hop1-roads',
            type: 'line',
            source: 'hop1Roads',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': '#10b981',
              'line-width': 8.5,
              'line-opacity': 0.48,
            },
          },
          // Stale Fallback edges inside 2 hops (amber dotted)
          {
            id: 'stale-roads',
            type: 'line',
            source: 'staleRoads',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': '#f59e0b',
              'line-width': 6,
              'line-dasharray': [1, 1.6],
              'line-opacity': 0.92,
            },
          },
          // Suppressed Escape Edge (A -> B anti-oscillation)
          {
            id: 'suppressed-roads',
            type: 'line',
            source: 'suppressedRoads',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': '#ef4444',
              'line-width': 6,
              'line-dasharray': [1.5, 1.5],
              'line-opacity': 0.9,
            },
          },
          // Closed Roads
          {
            id: 'roads-closed',
            type: 'line',
            source: 'closedRoads',
            paint: {
              'line-color': '#ef4444',
              'line-width': 6.5,
              'line-dasharray': [1.2, 1.2],
              'line-opacity': 0.96,
            },
          },
          // Comparison / Alternative Route
          {
            id: 'alt-route-line',
            type: 'line',
            source: 'altRoute',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': '#f59e0b',
              'line-width': 4,
              'line-dasharray': [2.2, 1.8],
              'line-opacity': 0.78,
            },
          },
          // Active Route: ML Seasonal Model portion (>2 hops)
          {
            id: 'route-ml-glow',
            type: 'line',
            source: 'routeMl',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': '#6366f1', 'line-width': 13, 'line-opacity': 0.25 },
          },
          {
            id: 'route-ml-core',
            type: 'line',
            source: 'routeMl',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': '#38bdf8', 'line-width': 5.2, 'line-opacity': 0.98 },
          },
          // Active Route: Live 2-Hop portion
          {
            id: 'route-live-glow',
            type: 'line',
            source: 'routeLive',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': '#10b981', 'line-width': 14, 'line-opacity': 0.32 },
          },
          {
            id: 'route-live-core',
            type: 'line',
            source: 'routeLive',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': '#34d399', 'line-width': 6, 'line-opacity': 1 },
          },
          // Driven trail
          {
            id: 'vehicle-trail',
            type: 'line',
            source: 'trail',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': '#f8fafc', 'line-width': 3.2, 'line-opacity': 0.78 },
          },
          // Moving Traffic Particles
          {
            id: 'flow-particles',
            type: 'circle',
            source: 'flowParticles',
            paint: {
              'circle-radius': ['coalesce', ['get', 'size'], 2.2],
              'circle-color': ['get', 'color'],
              'circle-opacity': 0.85,
            },
          },
          // Junction Nodes
          {
            id: 'junction-circles',
            type: 'circle',
            source: 'junctions',
            paint: {
              'circle-radius': [
                'case',
                ['==', ['get', 'selected'], true],
                9,
                ['==', ['get', 'isEndpoint'], true],
                8,
                ['==', ['get', 'inWindow'], true],
                6.5,
                4.2,
              ],
              'circle-color': ['get', 'color'],
              'circle-stroke-width': ['case', ['==', ['get', 'inWindow'], true], 2.5, 1.5],
              'circle-stroke-color': '#090d14',
            },
          },
          {
            id: 'osm-road-labels',
            type: 'symbol',
            source: 'openmaptiles',
            'source-layer': 'transportation_name',
            minzoom: 12.8,
            layout: {
              'symbol-placement': 'line',
              'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
              'text-font': ['Noto Sans Regular'],
              'text-size': 10.5,
            },
            paint: {
              'text-color': textMuted,
              'text-halo-color': bg,
              'text-halo-width': 1.4,
            },
          },
          {
            id: 'osm-place-labels',
            type: 'symbol',
            source: 'openmaptiles',
            'source-layer': 'place',
            minzoom: 11,
            layout: {
              'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
              'text-font': ['Noto Sans Bold'],
              'text-size': 11.5,
            },
            paint: {
              'text-color': textPrimary,
              'text-halo-color': bg,
              'text-halo-width': 1.6,
            },
          },
        ],
      };

      const map = new maplibregl.Map({
        container: containerRef.current,
        style,
        center: initialCenter,
        zoom: cockpitMode ? 15.8 : 13.4,
        pitch: cockpitMode ? 62 : is3D ? 48 : 0,
        bearing: cockpitMode ? snapshot.vehicle.headingDeg : 0,
        maxBounds: JAIPUR_MAP_MAX_BOUNDS,
        minZoom: 11.0,
        maxZoom: 18.2,
        attributionControl: false,
      });

      const scheduleOsmExtract = (delayMs = 200) => {
        if (extractTimerRef.current !== null) window.clearTimeout(extractTimerRef.current);
        extractTimerRef.current = window.setTimeout(() => {
          extractTimerRef.current = null;
          if (!mapRef.current) return;
          const cur = snapshotRef.current;
          const c = map.getCenter();
          const z = map.getZoom();
          const key = `${c.lng.toFixed(3)},${c.lat.toFixed(3)},${z.toFixed(1)}`;
          if (key === lastExtractKeyRef.current && osmStreetsRef.current.length > 0) return;
          const extracted = extractVisibleOsmRoads(map, cur.roads, cur.config.demandMultiplier ?? 1, 650);
          if (extracted.length > 0) {
            osmStreetsRef.current = extracted;
            lastExtractKeyRef.current = key;
            const src = map.getSource('osmTraffic') as maplibregl.GeoJSONSource | undefined;
            src?.setData(
              buildOsmTrafficLinesGeoJson(extracted, cur.tick) as Parameters<maplibregl.GeoJSONSource['setData']>[0]
            );
          }
        }, delayMs);
      };

      map.on('load', () => {
        setMapReady(true);
        scheduleOsmExtract(120);
      });
      map.on('moveend', () => scheduleOsmExtract(220));
      map.on('error', () => {
        // Resilient to transient tile warnings
      });

      map.on('click', 'junction-circles', (e) => {
        const jId = e.features?.[0]?.properties?.id;
        if (!jId) return;
        const found = snapshotRef.current.junctions.find((j) => j.id === jId);
        if (found) onSelectJunctionRef.current?.(found);
      });

      map.on('click', 'roads-base', (e) => {
        const rId = e.features?.[0]?.properties?.id;
        if (!rId) return;
        const found = snapshotRef.current.roads.find((r) => r.id === rId);
        if (found) onSelectRoadRef.current?.(found);
      });

      map.on('mouseenter', 'roads-base', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'roads-base', () => {
        map.getCanvas().style.cursor = '';
      });
      map.on('mouseenter', 'junction-circles', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'junction-circles', () => {
        map.getCanvas().style.cursor = '';
      });

      mapRef.current = map;

      return () => {
        if (extractTimerRef.current !== null) window.clearTimeout(extractTimerRef.current);
        markersRef.current.forEach((m) => m.remove());
        markersRef.current = [];
        avMarkerRef.current?.remove();
        avMarkerRef.current = null;
        avPuckRef.current = null;
        avRingRef.current = null;
        lastGeoKeyRef.current = '';
        map.remove();
        mapRef.current = null;
        setMapReady(false);
      };
    } catch {
      setWebglFallback(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglFallback]);

  // Fit bounds when scenario changes (when not in cockpit follow mode)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || cockpitMode) return;
    const orig = snapshot.junctions.find((j) => j.id === snapshot.originJunctionId);
    const dest = snapshot.junctions.find((j) => j.id === snapshot.destinationJunctionId);
    if (orig && dest) {
      const bounds = new maplibregl.LngLatBounds([orig.lng, orig.lat], [orig.lng, orig.lat]);
      bounds.extend([dest.lng, dest.lat]);
      snapshot.vehicle.routeJunctionIds.forEach((jid) => {
        const j = snapshot.junctions.find((x) => x.id === jid);
        if (j) bounds.extend([j.lng, j.lat]);
      });
      map.fitBounds(bounds, { padding: 72, maxZoom: 14.3, duration: 550 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.runId, mapReady]);

  // Follow vehicle in cockpit / heading-up mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (overviewMode) {
      const orig = snapshot.junctions.find((j) => j.id === snapshot.originJunctionId);
      const dest = snapshot.junctions.find((j) => j.id === snapshot.destinationJunctionId);
      if (orig && dest) {
        const bounds = new maplibregl.LngLatBounds([orig.lng, orig.lat], [orig.lng, orig.lat]);
        bounds.extend([dest.lng, dest.lat]);
        map.fitBounds(bounds, { padding: 90, pitch: 25, bearing: 0, maxZoom: 14.2, duration: 500 });
      }
      return;
    }
    if (followVehicle || cockpitMode) {
      map.easeTo({
        center: [snapshot.vehicle.lng, snapshot.vehicle.lat],
        zoom: cockpitMode ? 16.0 : 14.8,
        pitch: cockpitMode ? 62 : is3D ? 52 : 0,
        bearing: headingUp ? snapshot.vehicle.headingDeg : 0,
        duration: 420,
      });
    }
  }, [
    snapshot.vehicle.lng,
    snapshot.vehicle.lat,
    snapshot.vehicle.headingDeg,
    followVehicle,
    cockpitMode,
    headingUp,
    overviewMode,
    recenterTrigger,
    is3D,
    mapReady,
    snapshot.junctions,
    snapshot.originJunctionId,
    snapshot.destinationJunctionId,
  ]);

  // Sync theme & visibility layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const bg = getCssToken('--gp-map-bg', '#070b11');
    const block = getCssToken('--gp-map-block', '#111826');
    const blockStroke = getCssToken('--gp-map-block-stroke', '#1c273b');
    const cbd = getCssToken('--gp-map-cbd', '#1a273c');
    const landmark = getCssToken('--gp-map-landmark', '#523b2a');
    const water = getCssToken('--gp-map-water', '#0c2c44');
    const park = getCssToken('--gp-map-park', '#0e241b');
    const localStreet = getCssToken('--gp-map-local-street', '#162133');
    const textPrimary = getCssToken('--gp-text-primary', '#eef2f7');
    const textMuted = getCssToken('--gp-text-muted', '#74859e');
    const free = getCssToken('--gp-map-road-free', '#2d4459');
    const mod = getCssToken('--gp-map-road-moderate', '#d97706');
    const heavy = getCssToken('--gp-map-road-heavy', '#dc2626');
    const closed = getCssToken('--gp-map-road-closed', '#7f1d1d');

    if (map.getLayer('bg')) map.setPaintProperty('bg', 'background-color', bg);
    if (map.getLayer('osm-water')) map.setPaintProperty('osm-water', 'fill-color', water);
    if (map.getLayer('osm-park')) map.setPaintProperty('osm-park', 'fill-color', park);
    if (map.getLayer('osm-roads-minor')) map.setPaintProperty('osm-roads-minor', 'line-color', localStreet);
    if (map.getLayer('osm-roads-tertiary')) map.setPaintProperty('osm-roads-tertiary', 'line-color', localStreet);
    if (map.getLayer('osm-roads-major')) map.setPaintProperty('osm-roads-major', 'line-color', blockStroke);
    if (map.getLayer('blocks-3d')) {
      map.setPaintProperty('blocks-3d', 'fill-extrusion-color', osmBuildingColorExpression({ block, cbd, landmark }));
      map.setLayoutProperty('blocks-3d', 'visibility', is3D ? 'visible' : 'none');
    }
    if (map.getLayer('roads-base')) {
      map.setPaintProperty(
        'roads-base',
        'line-color',
        roadColorExpression({ free, mod, heavy, closed, showCongestion: layers.showCongestion })
      );
    }
    if (map.getLayer('osm-road-labels')) {
      map.setPaintProperty('osm-road-labels', 'text-color', textMuted);
      map.setPaintProperty('osm-road-labels', 'text-halo-color', bg);
    }
    if (map.getLayer('osm-place-labels')) {
      map.setPaintProperty('osm-place-labels', 'text-color', textPrimary);
      map.setPaintProperty('osm-place-labels', 'text-halo-color', bg);
    }
    if (map.getLayer('hop1-roads')) {
      map.setLayoutProperty('hop1-roads', 'visibility', layers.showTwoHopWindow ? 'visible' : 'none');
    }
    if (map.getLayer('hop2-roads')) {
      map.setLayoutProperty('hop2-roads', 'visibility', layers.showTwoHopWindow ? 'visible' : 'none');
    }
    if (map.getLayer('stale-roads')) {
      map.setLayoutProperty('stale-roads', 'visibility', layers.showTwoHopWindow ? 'visible' : 'none');
    }
    if (map.getLayer('alt-route-line')) {
      map.setLayoutProperty('alt-route-line', 'visibility', layers.showAltRoute ? 'visible' : 'none');
    }
    if (map.getLayer('flow-particles')) {
      map.setLayoutProperty('flow-particles', 'visibility', layers.showFlowParticles ? 'visible' : 'none');
    }
    if (!cockpitMode) {
      map.easeTo({ pitch: is3D ? 48 : 0, duration: 280 });
    }
  }, [theme, is3D, layers, mapReady, cockpitMode]);

  // Push live snapshot geometry, 2-hop window, ML/Live route split, and HTML markers.
  // Fast path on mid-road ticks: only update AV marker position/heading & trail (avoids rebuilding 11 GeoJSON sources + DOM).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const setSrc = (id: string, data: unknown) => {
      const s = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      s?.setData(data as Parameters<maplibregl.GeoJSONSource['setData']>[0]);
    };

    // Always update live trail + persistent AV puck marker smoothly
    setSrc('trail', {
      type: 'FeatureCollection',
      features:
        snapshot.vehicle.trail.length > 1
          ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: snapshot.vehicle.trail } }]
          : [],
    });

    const ringColor =
      snapshot.status === 'STOPPED_BLOCKED'
        ? '#ef4444'
        : snapshot.status === 'BACKTRACKING'
        ? '#fbbf24'
        : '#38bdf8';
    const puckBg =
      snapshot.status === 'BACKTRACKING' ? '#d97706' : snapshot.status === 'STOPPED_BLOCKED' ? '#dc2626' : '#0284c7';

    if (!avMarkerRef.current) {
      const avEl = document.createElement('div');
      avEl.style.position = 'relative';
      avEl.style.width = cockpitMode ? '44px' : '34px';
      avEl.style.height = cockpitMode ? '44px' : '34px';
      avEl.style.display = 'flex';
      avEl.style.alignItems = 'center';
      avEl.style.justifyContent = 'center';

      const ring = document.createElement('div');
      ring.className = 'gp-vehicle-pulse';
      ring.style.position = 'absolute';
      ring.style.inset = '0';
      ring.style.borderRadius = '999px';
      ring.style.border = `2.5px solid ${ringColor}`;
      avEl.appendChild(ring);
      avRingRef.current = ring;

      const puck = document.createElement('div');
      puck.style.width = cockpitMode ? '32px' : '24px';
      puck.style.height = cockpitMode ? '32px' : '24px';
      puck.style.borderRadius = '999px';
      puck.style.backgroundColor = puckBg;
      puck.style.border = '2px solid #ffffff';
      puck.style.display = 'flex';
      puck.style.alignItems = 'center';
      puck.style.justifyContent = 'center';
      puck.style.transform = `rotate(${headingUp ? 0 : snapshot.vehicle.headingDeg}deg)`;
      puck.innerHTML =
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="white"><path d="M12 2L19 21L12 17L5 21L12 2Z"/></svg>';
      avEl.appendChild(puck);
      avPuckRef.current = puck;

      avMarkerRef.current = new maplibregl.Marker({ element: avEl })
        .setLngLat([snapshot.vehicle.lng, snapshot.vehicle.lat])
        .addTo(map);
    } else {
      avMarkerRef.current.setLngLat([snapshot.vehicle.lng, snapshot.vehicle.lat]);
      if (avRingRef.current) avRingRef.current.style.borderColor = ringColor;
      if (avPuckRef.current) {
        avPuckRef.current.style.backgroundColor = puckBg;
        avPuckRef.current.style.transform = `rotate(${headingUp ? 0 : snapshot.vehicle.headingDeg}deg)`;
      }
    }

    // Only rebuild heavy road/junction GeoJSON sources & badge markers when topology/decision/faults change
    const dec = snapshot.latestDecision;
    let anomalySig = 0;
    for (const r of snapshot.roads) {
      if (r.closed) anomalySig += 10007;
      else if (r.liveExtraDelaySec >= 40) anomalySig += r.liveExtraDelaySec;
      else if (r.edgeServerStale) anomalySig += 13;
    }
    const geoKey = [
      snapshot.runId,
      dec?.stepNumber ?? 0,
      snapshot.status,
      snapshot.vehicle.currentJunctionId,
      snapshot.vehicle.routeRoadIds.length,
      snapshot.suppressedEdges.length,
      anomalySig,
      selectedRoadId ?? '',
      selectedJunctionId ?? '',
    ].join('|');

    if (geoKey === lastGeoKeyRef.current) return;
    lastGeoKeyRef.current = geoKey;

    const hop1Set = new Set(dec?.twoHopWindow.hop1RoadIds ?? []);
    const hop2Set = new Set(dec?.twoHopWindow.hop2RoadIds ?? []);
    const windowJunctionSet = new Set(dec?.twoHopWindow.coveredJunctionIds ?? []);
    const suppressedSet = new Set(snapshot.suppressedEdges.map((s) => s.roadId));
    const routeSet = new Set(snapshot.vehicle.routeRoadIds);

    // Determine which route edges are inside fresh 2-hop live window vs ML seasonal model
    const routeLiveIds = new Set<string>();
    const routeMlIds = new Set<string>();
    const roadById = new Map(snapshot.roads.map((r) => [r.id, r]));
    for (const rid of snapshot.vehicle.routeRoadIds) {
      const r = roadById.get(rid);
      const inWindow = hop1Set.has(rid) || hop2Set.has(rid);
      const stale = r ? r.edgeServerStale || r.edgeServerAgeSec > snapshot.config.staleThresholdSec : false;
      if (inWindow && !stale) routeLiveIds.add(rid);
      else routeMlIds.add(rid);
    }

    const altDisplayIds =
      snapshot.vehicle.continueComparisonRoadIds.length > 0 && snapshot.status === 'BACKTRACKING'
        ? snapshot.vehicle.continueComparisonRoadIds
        : snapshot.vehicle.returnComparisonRoadIds.length > 0
        ? snapshot.vehicle.returnComparisonRoadIds
        : snapshot.vehicle.altRouteRoadIds;
    const altSet = new Set(altDisplayIds);

    const makeLines = (filterFn: (r: RoadSegment) => boolean) => ({
      type: 'FeatureCollection' as const,
      features: snapshot.roads.filter(filterFn).map((r) => ({
        type: 'Feature' as const,
        properties: {
          id: r.id,
          congestion: r.congestionRatio,
          closed: r.closed,
          selected: r.id === selectedRoadId,
          roadClass: r.roadClass,
        },
        geometry: { type: 'LineString' as const, coordinates: r.coordinates },
      })),
    });

    setSrc('roads', makeLines(() => true));
    setSrc('closedRoads', makeLines((r) => r.closed));
    setSrc('hop1Roads', makeLines((r) => hop1Set.has(r.id) && !r.closed && !r.edgeServerStale));
    setSrc('hop2Roads', makeLines((r) => hop2Set.has(r.id) && !r.closed && !r.edgeServerStale));
    setSrc(
      'staleRoads',
      makeLines(
        (r) =>
          (hop1Set.has(r.id) || hop2Set.has(r.id)) &&
          !r.closed &&
          (r.edgeServerStale || r.edgeServerAgeSec > snapshot.config.staleThresholdSec)
      )
    );
    setSrc('suppressedRoads', makeLines((r) => suppressedSet.has(r.id)));
    setSrc('routeLive', makeLines((r) => routeLiveIds.has(r.id)));
    setSrc('routeMl', makeLines((r) => routeMlIds.has(r.id)));
    setSrc('altRoute', makeLines((r) => altSet.has(r.id) && !routeSet.has(r.id)));

    setSrc('junctions', {
      type: 'FeatureCollection',
      features: snapshot.junctions.map((j) => {
        const isOrig = j.id === snapshot.originJunctionId;
        const isDest = j.id === snapshot.destinationJunctionId;
        const inWin = windowJunctionSet.has(j.id);
        let color = '#64748b';
        if (isDest) color = '#10b981';
        else if (isOrig) color = '#38bdf8';
        else if (j.id === snapshot.vehicle.currentJunctionId) color = '#fbbf24';
        else if (inWin) color = '#14b8a6';
        return {
          type: 'Feature',
          properties: {
            id: j.id,
            color,
            selected: j.id === selectedJunctionId,
            inWindow: inWin,
            isEndpoint: isOrig || isDest,
          },
          geometry: { type: 'Point', coordinates: [j.lng, j.lat] },
        };
      }),
    });

    // Rebuild concise HTML badge markers: S origin, T target, and active anomaly callouts
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    const addBadgeMarker = (lng: number, lat: number, text: string, bgColor: string, borderColor: string) => {
      const el = document.createElement('div');
      el.style.padding = '2px 7px';
      el.style.borderRadius = '6px';
      el.style.fontSize = '10px';
      el.style.fontWeight = '700';
      el.style.fontFamily = 'var(--gp-font-mono)';
      el.style.backgroundColor = bgColor;
      el.style.color = '#ffffff';
      el.style.border = `1px solid ${borderColor}`;
      el.style.boxShadow = '0 4px 12px rgba(0,0,0,0.45)';
      el.style.whiteSpace = 'nowrap';
      el.style.pointerEvents = 'none';
      el.textContent = text;
      const m = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -10] })
        .setLngLat([lng, lat])
        .addTo(map);
      markersRef.current.push(m);
    };

    const origJ = snapshot.junctions.find((j) => j.id === snapshot.originJunctionId);
    const destJ = snapshot.junctions.find((j) => j.id === snapshot.destinationJunctionId);
    if (origJ) addBadgeMarker(origJ.lng, origJ.lat, `S · ${origJ.name.split(' ')[0]}`, '#0369a1', '#7dd3fc');
    if (destJ) addBadgeMarker(destJ.lng, destJ.lat, `T · Target`, '#047857', '#6ee7b7');

    // Highlight roads with significant live anomalies (+40s or closed) inside or near corridor
    const labeledSpikes = new Set<string>();
    for (const r of snapshot.roads) {
      if ((r.liveExtraDelaySec >= 40 || r.closed) && !labeledSpikes.has(r.from) && r.coordinates.length >= 2) {
        const mid = r.coordinates[Math.floor(r.coordinates.length / 2)];
        const label = r.closed ? 'CLOSED' : `+${r.liveExtraDelaySec}s QUEUE`;
        addBadgeMarker(mid[0], mid[1], label, '#991b1b', '#fca5a5');
        labeledSpikes.add(r.from);
      }
    }
  }, [snapshot, selectedRoadId, selectedJunctionId, mapReady, cockpitMode, headingUp]);

  // Animate moving traffic particles
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !layers.showFlowParticles) return;
    const src = map.getSource('flowParticles') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const data = buildAllStreetParticlesGeoJson(
      osmStreetsRef.current,
      snapshotRef.current.roads,
      particleClock,
      snapshotRef.current.tick,
      { free: '#34d399', moderate: '#f59e0b', heavy: '#ef4444' },
      true
    );
    src.setData(data as Parameters<maplibregl.GeoJSONSource['setData']>[0]);
  }, [particleClock, mapReady, layers.showFlowParticles]);

  const handleZoom = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ zoom: map.getZoom() + delta, duration: 220 });
  };

  const handleFocusVehicle = () => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({
      center: [snapshot.vehicle.lng, snapshot.vehicle.lat],
      zoom: 15.2,
      pitch: is3D ? 52 : 0,
      duration: 450,
    });
  };

  if (webglFallback) {
    return (
      <div className={`flex items-center justify-center p-6 gp-surface ${className}`}>
        <p className="text-xs" style={{ color: 'var(--gp-text-secondary)' }}>
          WebGL map context unavailable in this browser. The step-by-step routing inspector remains fully active.
        </p>
      </div>
    );
  }

  return (
    <div className={`relative w-full h-full overflow-hidden ${className}`}>
      <div ref={containerRef} className="w-full h-full" />

      {/* Compact Legend Bar (Bottom-Left) */}
      {!hideControls && (
        <div
          className="absolute left-3 bottom-3 z-10 px-3 py-2 rounded-lg text-[11px] flex flex-wrap items-center gap-3 shadow-lg"
          style={{
            backgroundColor: 'var(--gp-bg-glass)',
            border: '1px solid var(--gp-border-subtle)',
            backdropFilter: 'blur(10px)',
            color: 'var(--gp-text-secondary)',
          }}
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-1 rounded-full" style={{ backgroundColor: '#10b981' }} />
            <span>Live 2-Hop</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-1 rounded-full" style={{ backgroundColor: '#38bdf8' }} />
            <span>ML Seasonal (&gt;2 Hops)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-1 rounded-full" style={{ backgroundColor: '#f59e0b' }} />
            <span>Stale / Alt Bypass</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-1 rounded-full" style={{ backgroundColor: '#ef4444' }} />
            <span>Closed / Suppressed</span>
          </span>
        </div>
      )}

      {/* Map Camera Controls (Bottom-Right) */}
      {!hideControls && (
        <div className="absolute right-3 bottom-3 z-10 flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => handleZoom(1)}
            className="w-9 h-9 rounded-lg flex items-center justify-center shadow-md cursor-pointer"
            style={{ backgroundColor: 'var(--gp-bg-surface)', border: '1px solid var(--gp-border-default)', color: 'var(--gp-text-primary)' }}
            title="Zoom in"
            aria-label="Zoom in"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => handleZoom(-1)}
            className="w-9 h-9 rounded-lg flex items-center justify-center shadow-md cursor-pointer"
            style={{ backgroundColor: 'var(--gp-bg-surface)', border: '1px solid var(--gp-border-default)', color: 'var(--gp-text-primary)' }}
            title="Zoom out"
            aria-label="Zoom out"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setIs3D((v) => !v)}
            className="w-9 h-9 rounded-lg flex items-center justify-center shadow-md cursor-pointer"
            style={{
              backgroundColor: is3D ? 'var(--gp-accent)' : 'var(--gp-bg-surface)',
              border: '1px solid var(--gp-border-default)',
              color: is3D ? 'var(--gp-text-inverse)' : 'var(--gp-text-primary)',
            }}
            title={is3D ? 'Switch to 2D Top-Down' : 'Switch to 3D Buildings'}
            aria-label="Toggle 3D buildings"
          >
            <Box className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleFocusVehicle}
            className="w-9 h-9 rounded-lg flex items-center justify-center shadow-md cursor-pointer"
            style={{ backgroundColor: 'var(--gp-bg-surface)', border: '1px solid var(--gp-border-default)', color: 'var(--gp-text-primary)' }}
            title="Focus Autonomous Vehicle"
            aria-label="Focus Autonomous Vehicle"
          >
            <Crosshair className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => mapRef.current?.easeTo({ bearing: 0, duration: 240 })}
            className="w-9 h-9 rounded-lg flex items-center justify-center shadow-md cursor-pointer"
            style={{ backgroundColor: 'var(--gp-bg-surface)', border: '1px solid var(--gp-border-default)', color: 'var(--gp-text-primary)' }}
            title="Reset North"
            aria-label="Reset map north"
          >
            <Compass className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
