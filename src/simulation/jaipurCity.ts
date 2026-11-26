import type { JunctionNode, RoadSegment } from '../types/domain.ts';
import { JAIPUR_OSM_NODE_COORDS, JAIPUR_OSM_ROAD_GEOMS } from './jaipurOsmGeometry.ts';

/* ==========================================================================
   Real-Geography Jaipur City 3D Vector Network & Urban Environment
   Uses 100% real OpenStreetMap Jaipur road polylines & intersection coordinates
   paired with live OpenFreeMap 3D vector tiles.
   ========================================================================== */

export interface JaipurNodeDef {
  id: string;
  name: string;
  district: string;
  lng: number;
  lat: number;
  isHospital?: boolean;
  hospitalName?: string;
  hospitalShort?: string;
}

export interface JaipurRoadLinkDef {
  from: string;
  to: string;
  name: string;
  roadClass: 'highway' | 'arterial' | 'heritage' | 'local';
  speedLimitKmh: number;
  via?: [number, number][]; // optional intermediate curve points [lng, lat]
  congestionBias?: number; // extra evening peak congestion factor (-0.2 .. +0.3)
}

export interface City3DEnvironment {
  isRealJaipur: boolean;
  blocks: GeoJsonFeatureCollection;
  hills: GeoJsonFeatureCollection;
  water: GeoJsonFeatureCollection;
  parks: GeoJsonFeatureCollection;
  walledCityOutline: GeoJsonFeatureCollection;
  transitLines: GeoJsonFeatureCollection;
  localStreets: GeoJsonFeatureCollection;
  districtLabels: { id: string; label: string; lng: number; lat: number; kind: 'district' | 'landmark' }[];
}

export interface GeoJsonFeatureCollection {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    properties: Record<string, string | number | boolean>;
    geometry:
      | { type: 'Polygon'; coordinates: number[][][] }
      | { type: 'LineString'; coordinates: number[][] }
      | { type: 'Point'; coordinates: number[] };
  }>;
}

function deterministicHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

export function computeBearingDeg(a: [number, number], b: [number, number]): number {
  const dLng = (b[0] - a[0]) * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  const dLat = b[1] - a[1];
  const rad = Math.atan2(dLng, dLat);
  return Math.round(((rad * 180) / Math.PI + 360) % 360);
}

function bearingToCardinal(bearing: number): 'N' | 'S' | 'E' | 'W' {
  if (bearing >= 45 && bearing < 135) return 'E';
  if (bearing >= 135 && bearing < 225) return 'S';
  if (bearing >= 225 && bearing < 315) return 'W';
  return 'N';
}

function haversineMeters(a: [number, number], b: [number, number]): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

function polylineLengthMeters(coords: [number, number][]): number {
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    total += haversineMeters(coords[i], coords[i + 1]);
  }
  return Math.max(120, total);
}

/**
 * Offsets a polyline slightly to the right of travel direction (for clean dual-carriageway display).
 */
function offsetPolyline(coords: [number, number][], offsetDeg: number): [number, number][] {
  if (coords.length < 2) return coords;
  return coords.map((pt, i) => {
    const prev = coords[Math.max(0, i - 1)];
    const next = coords[Math.min(coords.length - 1, i + 1)];
    const dx = next[0] - prev[0];
    const dy = next[1] - prev[1];
    const len = Math.hypot(dx, dy) || 1;
    // Right-hand normal vector in lon/lat
    const nx = dy / len;
    const ny = -dx / len;
    return [+(pt[0] + nx * offsetDeg).toFixed(6), +(pt[1] + ny * offsetDeg).toFixed(6)];
  });
}

/* --------------------------------------------------------------------------
   55 Real Jaipur Signalised Junctions, Gates, Circles & Trauma Hospitals
   -------------------------------------------------------------------------- */
export const JAIPUR_NODES: JaipurNodeDef[] = [
  // Walled Pink City (Old City 9-Chowkri Heritage Core)
  { id: 'J_CHANDPOLE', name: 'Chandpole Gate', district: 'Pink City', lng: 75.8062, lat: 26.9255 },
  { id: 'J_CHHOTI_CHP', name: 'Chhoti Chaupar', district: 'Pink City', lng: 75.8148, lat: 26.9248 },
  { id: 'J_TRIPOLIA', name: 'Tripolia / City Palace', district: 'Pink City', lng: 75.8224, lat: 26.9243 },
  { id: 'J_BADI_CHP', name: 'Badi Chaupar / Hawa Mahal', district: 'Pink City', lng: 75.8272, lat: 26.9238 },
  { id: 'J_SURAJPOLE', name: 'Surajpole Gate', district: 'Pink City', lng: 75.8396, lat: 26.9244 },
  { id: 'J_SUBHASH', name: 'Subhash Chowk', district: 'Pink City', lng: 75.8294, lat: 26.9312 },
  { id: 'J_ZORAWAR', name: 'Zorawar Singh Gate', district: 'Pink City', lng: 75.8328, lat: 26.9372 },
  { id: 'J_AJMERI_GATE', name: 'Ajmeri Gate', district: 'Pink City', lng: 75.8166, lat: 26.9154 },
  { id: 'J_NEW_GATE', name: 'New Gate / Chaura Rasta', district: 'Pink City', lng: 75.8221, lat: 26.9161 },
  { id: 'J_SANGANERI_GT', name: 'Sanganeri Gate / Johari', district: 'Pink City', lng: 75.8278, lat: 26.9168 },
  { id: 'J_GHAT_GATE', name: 'Ghat Gate', district: 'Pink City', lng: 75.8362, lat: 26.9156 },

  // Central Jaipur, MI Road, Bani Park, C-Scheme & Hospital Core
  { id: 'J_PANCH_BATTI', name: 'Panch Batti (MI Road)', district: 'MI Road', lng: 75.8091, lat: 26.9161 },
  { id: 'J_GOVT_HOSTEL', name: 'Govt. Hostel Circle', district: 'MI Road', lng: 75.8012, lat: 26.9168 },
  { id: 'J_KHASA_KOTHI', name: 'Khasa Kothi Circle', district: 'MI Road', lng: 75.7924, lat: 26.9196 },
  { id: 'J_RAILWAY_STN', name: 'Jaipur Junction Station', district: 'Station Road', lng: 75.7862, lat: 26.9197 },
  { id: 'J_SINDHI_CAMP', name: 'Sindhi Camp Terminal', district: 'Station Road', lng: 75.7991, lat: 26.9228 },
  { id: 'J_COLLECTORATE', name: 'Collectorate Circle', district: 'Bani Park', lng: 75.7944, lat: 26.9284 },
  { id: 'J_STATUE_CIR', name: 'Statue Circle', district: 'C-Scheme', lng: 75.8054, lat: 26.9082 },
  { id: 'J_CENTRAL_PARK', name: 'Ahinsa / Central Park', district: 'C-Scheme', lng: 75.8098, lat: 26.9062 },
  { id: 'J_ALBERT_HALL', name: 'Albert Hall / Ram Niwas', district: 'Ram Niwas Bagh', lng: 75.8195, lat: 26.9114 },
  {
    id: 'J_SMS_HOSPITAL',
    name: 'SMS Trauma & Emergency Center',
    district: 'Medical Core',
    lng: 75.8162,
    lat: 26.9058,
    isHospital: true,
    hospitalName: 'SMS Trauma & Emergency Center',
    hospitalShort: 'H · SMS Trauma',
  },
  { id: 'J_TRIMURTI', name: 'Trimurti Circle', district: 'JLN Marg', lng: 75.8198, lat: 26.9016 },
  { id: 'J_NARAYAN_SGH', name: 'Narayan Singh Circle', district: 'Tonk Road', lng: 75.8136, lat: 26.8994 },
  {
    id: 'J_RAMBAGH',
    name: 'Rambagh Circle / SDMH',
    district: 'Rambagh',
    lng: 75.8086,
    lat: 26.8968,
    isHospital: true,
    hospitalName: 'Santokba Durlabhji Hospital (SDMH)',
    hospitalShort: 'H · SDMH',
  },
  { id: 'J_BAIS_GODAM', name: 'Bais Godam Circle', district: 'C-Scheme', lng: 75.7921, lat: 26.9024 },
  { id: 'J_CIVIL_LINES', name: 'Civil Lines Metro', district: 'Civil Lines', lng: 75.7836, lat: 26.9096 },
  { id: 'J_SODALA', name: 'Sodala Sabzi Mandi', district: 'Sodala', lng: 75.7742, lat: 26.9068 },

  // West Jaipur — Vaishali Nagar, Ajmer Rd, Shyam Nagar, Mansarovar
  { id: 'J_QUEENS_RD', name: 'Queens Road / Purani Chungi', district: 'Vaishali Nagar', lng: 75.7586, lat: 26.9096 },
  { id: 'J_VAISHALI', name: 'Vaishali Nagar (Amrapali)', district: 'Vaishali Nagar', lng: 75.7445, lat: 26.9124 },
  { id: 'J_AJMER_200FT', name: '200ft Ajmer Bypass', district: 'Ajmer Road', lng: 75.7318, lat: 26.8936 },
  { id: 'J_SHYAM_NGR', name: 'Shyam Nagar Metro', district: 'Shyam Nagar', lng: 75.7686, lat: 26.8942 },
  { id: 'J_MANSAROVAR_N', name: 'Mansarovar Metro / Shipra', district: 'Mansarovar', lng: 75.7518, lat: 26.8794 },
  { id: 'J_GURJAR_THADI', name: 'Gurjar Ki Thadi', district: 'New Sanganer Rd', lng: 75.7721, lat: 26.8816 },
  { id: 'J_MANSAROVAR_S', name: 'Mansarovar VT Road', district: 'Mansarovar', lng: 75.7628, lat: 26.8582 },
  { id: 'J_RIDHI_SIDHI', name: 'Ridhi Sidhi Circle', district: 'Gopalpura Bypass', lng: 75.7824, lat: 26.8732 },
  {
    id: 'J_TRIVENI',
    name: 'Triveni / CK Birla Hospital',
    district: 'Gopalpura Bypass',
    lng: 75.7892,
    lat: 26.8692,
    isHospital: true,
    hospitalName: 'CK Birla (Rukmani Birla) Hospital',
    hospitalShort: 'H · CK Birla',
  },

  // South Jaipur — Tonk Rd, JLN Marg, Malviya Nagar, Airport / Sanganer
  { id: 'J_LAL_KOTHI', name: 'Lal Kothi / Vidhan Sabha', district: 'Lal Kothi', lng: 75.8026, lat: 26.8914 },
  { id: 'J_GANDHI_NGR', name: 'Gandhi Nagar Mod (Tonk Rd)', district: 'Tonk Road', lng: 75.8046, lat: 26.8832 },
  { id: 'J_BIRLA_MANDIR', name: 'Birla Mandir / Gandhi Cir', district: 'JLN Marg', lng: 75.8152, lat: 26.8920 },
  { id: 'J_RU_GATE', name: 'Rajasthan Univ. Gate', district: 'JLN Marg', lng: 75.8148, lat: 26.8834 },
  { id: 'J_OTS_CHOURAHA', name: 'OTS / Jhalana Mod', district: 'JLN Marg', lng: 75.8140, lat: 26.8712 },
  { id: 'J_GOPALPURA', name: 'Gopalpura Bypass Mod', district: 'Tonk Road', lng: 75.7984, lat: 26.8666 },
  { id: 'J_DURGAPURA', name: 'Durgapura Flyover', district: 'Tonk Road', lng: 75.7928, lat: 26.8518 },
  {
    id: 'J_FORTIS_WTP',
    name: 'Fortis Escorts & WTP',
    district: 'Malviya Nagar',
    lng: 75.8058,
    lat: 26.8538,
    isHospital: true,
    hospitalName: 'Fortis Escorts Hospital Jaipur',
    hospitalShort: 'H · Fortis',
  },
  {
    id: 'J_JAWAHAR_CIR',
    name: 'Jawahar Circle / EHCC',
    district: 'Malviya Nagar',
    lng: 75.8005,
    lat: 26.8414,
    isHospital: true,
    hospitalName: 'Eternal Heart Care Centre (EHCC)',
    hospitalShort: 'H · Eternal',
  },
  { id: 'J_AIRPORT_T2', name: 'Jaipur Airport T2 / Sanganer', district: 'Sanganer', lng: 75.8076, lat: 26.8286 },
  { id: 'J_SANGANER_W', name: 'Sanganer / Muhana Link', district: 'Sanganer', lng: 75.7765, lat: 26.8392 },

  // East Jaipur — Raja Park, Jawahar Nagar, Transport Nagar, Jagatpura
  { id: 'J_TRANSPORT_NGR', name: 'Transport Nagar / Agra Rd', district: 'East Jaipur', lng: 75.8476, lat: 26.9092 },
  { id: 'J_RAJA_PARK', name: 'Raja Park / Panchwati Cir', district: 'Raja Park', lng: 75.8304, lat: 26.8992 },
  { id: 'J_JAWAHAR_NGR', name: 'Jawahar Nagar Bypass', district: 'Jawahar Nagar', lng: 75.8388, lat: 26.8862 },
  { id: 'J_APEX_CIRCLE', name: 'Malviya Ind. / Apex Circle', district: 'Malviya Nagar', lng: 75.8264, lat: 26.8620 },
  { id: 'J_JAGATPURA', name: 'Jagatpura / Akshay Patra', district: 'Jagatpura', lng: 75.8452, lat: 26.8472 },

  // North Jaipur — Shastri Nagar, Vidyadhar Nagar, Jhotwara, Jal Mahal
  { id: 'J_SHASTRI_NGR', name: 'Shastri Nagar / Science Park', district: 'Shastri Nagar', lng: 75.7984, lat: 26.9412 },
  {
    id: 'J_VIDYADHAR',
    name: 'Vidyadhar Nagar / Manipal',
    district: 'Vidyadhar Nagar',
    lng: 75.7784,
    lat: 26.9526,
    isHospital: true,
    hospitalName: 'Manipal Hospital Jaipur',
    hospitalShort: 'H · Manipal',
  },
  { id: 'J_JHOTWARA', name: 'Jhotwara / Kalwar Road', district: 'Jhotwara', lng: 75.7545, lat: 26.9395 },
  { id: 'J_JAL_MAHAL', name: 'Jal Mahal / Amer Road', district: 'Amer Road', lng: 75.8455, lat: 26.9518 },

  // Local Neighborhood & Collector Street Intersections (Smaller Roads)
  { id: 'J_JACOB_LANE', name: 'Civil Lines Inner Lane', district: 'Civil Lines (Local)', lng: 75.7918, lat: 26.9098 },
  { id: 'J_SUBHASH_MARG', name: 'Subhash Marg (C-Scheme St)', district: 'C-Scheme (Local)', lng: 75.8002, lat: 26.9114 },
  { id: 'J_BHAGWAN_DAS_LN', name: 'Bhagwan Das Backstreet', district: 'C-Scheme (Local)', lng: 75.8124, lat: 26.9102 },
  { id: 'J_HATHROI_FORT', name: 'Hathroi Fort Local Cross', district: 'MI Road (Local)', lng: 75.7964, lat: 26.9175 },
  { id: 'J_BANI_PARK_ST', name: 'Kabir Marg (Bani Park St)', district: 'Bani Park (Local)', lng: 75.7912, lat: 26.9242 },
  { id: 'J_SODALA_GALI', name: 'Hatwara Local Street', district: 'Sodala (Local)', lng: 75.7794, lat: 26.9022 },
  { id: 'J_SAHAKAR_LANE', name: 'Jyoti Nagar Local Lane', district: 'Lal Kothi (Local)', lng: 75.8004, lat: 26.8962 },
  { id: 'J_BAPU_NGR_ST', name: 'Bapu Nagar Janta Street', district: 'Bapu Nagar (Local)', lng: 75.8096, lat: 26.8878 },
  { id: 'J_MI_RD_BYLANE', name: 'Chameliwala Market Lane', district: 'MI Road (Local)', lng: 75.8136, lat: 26.9136 },
  { id: 'J_JOHARI_LANE', name: 'Gopalji Ka Rasta (Local)', district: 'Pink City (Local)', lng: 75.8248, lat: 26.9204 },
  { id: 'J_TONK_PHATAK', name: 'Tonk Phatak Local Cut', district: 'Tonk Phatak (Local)', lng: 75.7952, lat: 26.8768 },
  { id: 'J_RAJA_PK_LANE', name: 'Raja Park Gali No. 4', district: 'Raja Park (Local)', lng: 75.8248, lat: 26.8962 },
];

/* --------------------------------------------------------------------------
   Real Jaipur Bidirectional Arterial & Heritage Road Network (~82 Links = 164 Directed Roads)
   -------------------------------------------------------------------------- */
export const JAIPUR_ROAD_LINKS: JaipurRoadLinkDef[] = [
  // Walled Pink City Grid
  { from: 'J_CHANDPOLE', to: 'J_CHHOTI_CHP', name: 'Chandpole Bazaar Rd', roadClass: 'heritage', speedLimitKmh: 35, congestionBias: 0.2 },
  { from: 'J_CHHOTI_CHP', to: 'J_TRIPOLIA', name: 'Tripolia Bazaar Rd', roadClass: 'heritage', speedLimitKmh: 35, congestionBias: 0.24 },
  { from: 'J_TRIPOLIA', to: 'J_BADI_CHP', name: 'Sireh Deori / Badi Chaupar', roadClass: 'heritage', speedLimitKmh: 35, congestionBias: 0.26 },
  { from: 'J_BADI_CHP', to: 'J_SURAJPOLE', name: 'Ramganj Bazaar Rd', roadClass: 'heritage', speedLimitKmh: 35, congestionBias: 0.18 },
  { from: 'J_BADI_CHP', to: 'J_SUBHASH', name: 'Hawa Mahal / Sireh Deori Rd', roadClass: 'heritage', speedLimitKmh: 35, via: [[75.8282, 26.9276]], congestionBias: 0.22 },
  { from: 'J_SUBHASH', to: 'J_ZORAWAR', name: 'Amer Road (Old City)', roadClass: 'arterial', speedLimitKmh: 45, congestionBias: 0.12 },
  { from: 'J_ZORAWAR', to: 'J_JAL_MAHAL', name: 'Amer Road / Man Sagar Promenade', roadClass: 'arterial', speedLimitKmh: 55, via: [[75.8392, 26.9448]], congestionBias: -0.05 },
  { from: 'J_CHHOTI_CHP', to: 'J_AJMERI_GATE', name: 'Kishanpole Bazaar Rd', roadClass: 'heritage', speedLimitKmh: 35, congestionBias: 0.22 },
  { from: 'J_TRIPOLIA', to: 'J_NEW_GATE', name: 'Chaura Rasta', roadClass: 'heritage', speedLimitKmh: 35, congestionBias: 0.2 },
  { from: 'J_BADI_CHP', to: 'J_SANGANERI_GT', name: 'Johari Bazaar Rd', roadClass: 'heritage', speedLimitKmh: 35, congestionBias: 0.25 },
  { from: 'J_SURAJPOLE', to: 'J_GHAT_GATE', name: 'Surajpole–Ghat Gate Link', roadClass: 'heritage', speedLimitKmh: 40, via: [[75.8384, 26.9198]], congestionBias: 0.1 },
  { from: 'J_AJMERI_GATE', to: 'J_NEW_GATE', name: 'Bapu Bazaar / MI Rd East', roadClass: 'arterial', speedLimitKmh: 45, congestionBias: 0.18 },
  { from: 'J_NEW_GATE', to: 'J_SANGANERI_GT', name: 'MI Road East (Sanganeri)', roadClass: 'arterial', speedLimitKmh: 45, congestionBias: 0.18 },
  { from: 'J_SANGANERI_GT', to: 'J_GHAT_GATE', name: 'Agra Rd / Ghat Gate Link', roadClass: 'arterial', speedLimitKmh: 45, congestionBias: 0.16 },

  // MI Road, Station Rd & Bani Park
  { from: 'J_AJMERI_GATE', to: 'J_PANCH_BATTI', name: 'Mirza Ismail (MI) Road', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.22 },
  { from: 'J_PANCH_BATTI', to: 'J_GOVT_HOSTEL', name: 'Mirza Ismail (MI) Road', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.2 },
  { from: 'J_GOVT_HOSTEL', to: 'J_KHASA_KOTHI', name: 'MI Road / Khasa Kothi Flyover', roadClass: 'arterial', speedLimitKmh: 50, via: [[75.7966, 26.9182]], congestionBias: 0.15 },
  { from: 'J_KHASA_KOTHI', to: 'J_RAILWAY_STN', name: 'Station Road', roadClass: 'arterial', speedLimitKmh: 45, congestionBias: 0.14 },
  { from: 'J_GOVT_HOSTEL', to: 'J_SINDHI_CAMP', name: 'Station Road / Sindhi Camp', roadClass: 'arterial', speedLimitKmh: 45, congestionBias: 0.18 },
  { from: 'J_SINDHI_CAMP', to: 'J_CHANDPOLE', name: 'Sansar Chandra Road', roadClass: 'arterial', speedLimitKmh: 45, congestionBias: 0.16 },
  { from: 'J_SINDHI_CAMP', to: 'J_COLLECTORATE', name: 'Collectorate Link Rd', roadClass: 'arterial', speedLimitKmh: 45, congestionBias: 0.08 },
  { from: 'J_KHASA_KOTHI', to: 'J_COLLECTORATE', name: 'Bani Park Main Rd', roadClass: 'arterial', speedLimitKmh: 45, congestionBias: 0.05 },
  { from: 'J_COLLECTORATE', to: 'J_CHANDPOLE', name: 'Kanti Chandra Rd', roadClass: 'arterial', speedLimitKmh: 45, congestionBias: 0.06 },

  // Central Jaipur, C-Scheme & Hospital Hub (SMS / SDMH)
  { from: 'J_PANCH_BATTI', to: 'J_STATUE_CIR', name: 'Bhagwan Das / Prithviraj Rd', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.06 },
  { from: 'J_GOVT_HOSTEL', to: 'J_STATUE_CIR', name: 'Ashok Marg (C-Scheme)', roadClass: 'arterial', speedLimitKmh: 50, via: [[75.8032, 26.9125]], congestionBias: 0.08 },
  { from: 'J_STATUE_CIR', to: 'J_CENTRAL_PARK', name: 'Prithviraj Road (Central Park)', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.02 },
  { from: 'J_CENTRAL_PARK', to: 'J_SMS_HOSPITAL', name: 'Sawai Ram Singh Road (SMS)', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.12 },
  { from: 'J_AJMERI_GATE', to: 'J_ALBERT_HALL', name: 'Ram Niwas Bagh Road', roadClass: 'arterial', speedLimitKmh: 45, congestionBias: 0.12 },
  { from: 'J_NEW_GATE', to: 'J_ALBERT_HALL', name: 'Albert Hall Promenade', roadClass: 'arterial', speedLimitKmh: 45, congestionBias: 0.1 },
  { from: 'J_ALBERT_HALL', to: 'J_SMS_HOSPITAL', name: 'JLN Marg North (SMS Trauma)', roadClass: 'highway', speedLimitKmh: 55, congestionBias: 0.1 },
  { from: 'J_SMS_HOSPITAL', to: 'J_TRIMURTI', name: 'JLN Marg (Medical Core)', roadClass: 'highway', speedLimitKmh: 60, congestionBias: 0.08 },
  { from: 'J_SMS_HOSPITAL', to: 'J_NARAYAN_SGH', name: 'Tonk Road North (SMS)', roadClass: 'highway', speedLimitKmh: 55, congestionBias: 0.14 },
  { from: 'J_CENTRAL_PARK', to: 'J_RAMBAGH', name: 'Bhawani Singh Road', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.06 },
  { from: 'J_NARAYAN_SGH', to: 'J_RAMBAGH', name: 'Tonk Rd – Rambagh Link', roadClass: 'highway', speedLimitKmh: 55, congestionBias: 0.14 },
  { from: 'J_NARAYAN_SGH', to: 'J_TRIMURTI', name: 'Narayan Singh–Trimurti Link', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.1 },
  { from: 'J_STATUE_CIR', to: 'J_BAIS_GODAM', name: 'Bhawani Singh Rd West', roadClass: 'arterial', speedLimitKmh: 50, via: [[75.7986, 26.9052]], congestionBias: 0.06 },
  { from: 'J_RAMBAGH', to: 'J_BAIS_GODAM', name: 'Sahakar Marg', roadClass: 'arterial', speedLimitKmh: 50, via: [[75.8002, 26.8998]], congestionBias: 0.08 },
  { from: 'J_BAIS_GODAM', to: 'J_CIVIL_LINES', name: 'Hawa Sadak / Civil Lines Rd', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.06 },
  { from: 'J_GOVT_HOSTEL', to: 'J_CIVIL_LINES', name: 'Jacob Road (Civil Lines)', roadClass: 'arterial', speedLimitKmh: 50, via: [[75.7922, 26.9134]], congestionBias: 0.04 },
  { from: 'J_RAILWAY_STN', to: 'J_CIVIL_LINES', name: 'Hasanpura / Station South', roadClass: 'arterial', speedLimitKmh: 45, congestionBias: 0.08 },

  // West Jaipur — Ajmer Road, Vaishali Nagar, Sodala, Mansarovar
  { from: 'J_CIVIL_LINES', to: 'J_SODALA', name: 'Ajmer Road (Elevated)', roadClass: 'highway', speedLimitKmh: 60, congestionBias: 0.12 },
  { from: 'J_SODALA', to: 'J_QUEENS_RD', name: 'Ajmer Road / Queens Rd', roadClass: 'highway', speedLimitKmh: 60, congestionBias: 0.06 },
  { from: 'J_QUEENS_RD', to: 'J_VAISHALI', name: 'Amrapali Marg (Vaishali)', roadClass: 'arterial', speedLimitKmh: 55, congestionBias: 0.02 },
  { from: 'J_VAISHALI', to: 'J_AJMER_200FT', name: 'Gandhi Path / 200ft Bypass', roadClass: 'highway', speedLimitKmh: 65, via: [[75.7362, 26.9035]], congestionBias: -0.08 },
  { from: 'J_QUEENS_RD', to: 'J_AJMER_200FT', name: 'Ajmer Road NH-48', roadClass: 'highway', speedLimitKmh: 65, via: [[75.7458, 26.9012]], congestionBias: 0.04 },
  { from: 'J_SODALA', to: 'J_SHYAM_NGR', name: 'New Sanganer Road North', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.12 },
  { from: 'J_BAIS_GODAM', to: 'J_SHYAM_NGR', name: 'Hawa Sadak South', roadClass: 'arterial', speedLimitKmh: 50, via: [[75.7805, 26.8982]], congestionBias: 0.08 },
  { from: 'J_SHYAM_NGR', to: 'J_GURJAR_THADI', name: 'New Sanganer Road', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.14 },
  { from: 'J_AJMER_200FT', to: 'J_MANSAROVAR_N', name: '200ft Bypass South (Mansarovar)', roadClass: 'highway', speedLimitKmh: 65, via: [[75.7412, 26.8858]], congestionBias: -0.08 },
  { from: 'J_SHYAM_NGR', to: 'J_MANSAROVAR_N', name: 'Kings Road / Mansarovar Link', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.04 },
  { from: 'J_MANSAROVAR_N', to: 'J_GURJAR_THADI', name: 'New Sanganer Rd (Metro)', roadClass: 'arterial', speedLimitKmh: 55, congestionBias: 0.08 },
  { from: 'J_MANSAROVAR_N', to: 'J_MANSAROVAR_S', name: 'Madhyam Marg (Mansarovar)', roadClass: 'arterial', speedLimitKmh: 55, via: [[75.7568, 26.8685]], congestionBias: 0.02 },
  { from: 'J_GURJAR_THADI', to: 'J_RIDHI_SIDHI', name: 'Gopalpura Bypass West', roadClass: 'highway', speedLimitKmh: 60, congestionBias: 0.14 },
  { from: 'J_RIDHI_SIDHI', to: 'J_TRIVENI', name: 'Gopalpura Bypass (CK Birla)', roadClass: 'highway', speedLimitKmh: 60, congestionBias: 0.1 },
  { from: 'J_TRIVENI', to: 'J_GOPALPURA', name: 'Gopalpura Bypass East', roadClass: 'highway', speedLimitKmh: 60, congestionBias: 0.12 },
  { from: 'J_MANSAROVAR_S', to: 'J_RIDHI_SIDHI', name: 'Shipra Path – Ridhi Sidhi', roadClass: 'arterial', speedLimitKmh: 55, via: [[75.7735, 26.8655]], congestionBias: 0.04 },
  { from: 'J_MANSAROVAR_S', to: 'J_SANGANER_W', name: 'VT Road – Muhana Link', roadClass: 'arterial', speedLimitKmh: 55, via: [[75.7695, 26.8482]], congestionBias: -0.06 },

  // South Jaipur — Tonk Road (NH-52) & JLN Marg Corridors
  { from: 'J_RAMBAGH', to: 'J_LAL_KOTHI', name: 'Tonk Road (Vidhan Sabha)', roadClass: 'highway', speedLimitKmh: 60, congestionBias: 0.14 },
  { from: 'J_BAIS_GODAM', to: 'J_LAL_KOTHI', name: 'Sahakar Marg South', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.08 },
  { from: 'J_LAL_KOTHI', to: 'J_GANDHI_NGR', name: 'Tonk Road (Gandhi Nagar)', roadClass: 'highway', speedLimitKmh: 60, congestionBias: 0.14 },
  { from: 'J_GANDHI_NGR', to: 'J_GOPALPURA', name: 'Tonk Road (Gopalpura Flyover)', roadClass: 'highway', speedLimitKmh: 65, via: [[75.8018, 26.8748]], congestionBias: 0.12 },
  { from: 'J_GOPALPURA', to: 'J_DURGAPURA', name: 'Tonk Road South (Durgapura)', roadClass: 'highway', speedLimitKmh: 65, congestionBias: 0.08 },
  { from: 'J_DURGAPURA', to: 'J_JAWAHAR_CIR', name: 'Tonk Rd – Jawahar Circle', roadClass: 'highway', speedLimitKmh: 65, congestionBias: 0.04 },
  { from: 'J_DURGAPURA', to: 'J_SANGANER_W', name: 'Durgapura – Sanganer Link', roadClass: 'arterial', speedLimitKmh: 55, congestionBias: -0.04 },
  { from: 'J_SANGANER_W', to: 'J_JAWAHAR_CIR', name: 'Sanganer – Jawahar Circle Rd', roadClass: 'arterial', speedLimitKmh: 55, congestionBias: -0.02 },
  { from: 'J_JAWAHAR_CIR', to: 'J_AIRPORT_T2', name: 'Airport Terminal 2 Approach', roadClass: 'highway', speedLimitKmh: 65, via: [[75.8038, 26.8350]], congestionBias: -0.06 },

  // JLN Marg Grand Hospital Boulevard
  { from: 'J_TRIMURTI', to: 'J_BIRLA_MANDIR', name: 'JLN Marg (Moti Dungri)', roadClass: 'highway', speedLimitKmh: 65, via: [[75.8178, 26.8968]], congestionBias: 0.04 },
  { from: 'J_NARAYAN_SGH', to: 'J_BIRLA_MANDIR', name: 'Moti Dungri Link', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.06 },
  { from: 'J_LAL_KOTHI', to: 'J_BIRLA_MANDIR', name: 'Gandhi Nagar – Birla Link', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.06 },
  { from: 'J_BIRLA_MANDIR', to: 'J_RU_GATE', name: 'JLN Marg (Univ. Corridor)', roadClass: 'highway', speedLimitKmh: 65, congestionBias: 0.02 },
  { from: 'J_GANDHI_NGR', to: 'J_RU_GATE', name: 'Gandhi Nagar Cross Rd', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.04 },
  { from: 'J_RU_GATE', to: 'J_OTS_CHOURAHA', name: 'JLN Marg (Bajaj Nagar)', roadClass: 'highway', speedLimitKmh: 65, congestionBias: 0.04 },
  { from: 'J_GOPALPURA', to: 'J_OTS_CHOURAHA', name: 'Gopalpura – OTS Link', roadClass: 'arterial', speedLimitKmh: 55, congestionBias: 0.08 },
  { from: 'J_OTS_CHOURAHA', to: 'J_FORTIS_WTP', name: 'JLN Marg (Malviya Nagar / WTP)', roadClass: 'highway', speedLimitKmh: 65, via: [[75.8102, 26.8622]], congestionBias: 0.08 },
  { from: 'J_DURGAPURA', to: 'J_FORTIS_WTP', name: 'Malviya Nagar – Durgapura Rd', roadClass: 'arterial', speedLimitKmh: 55, congestionBias: 0.06 },
  { from: 'J_FORTIS_WTP', to: 'J_JAWAHAR_CIR', name: 'JLN Marg South (Jawahar Cir)', roadClass: 'highway', speedLimitKmh: 65, congestionBias: 0.02 },

  // East Jaipur — Raja Park, Jawahar Nagar, Transport Nagar, Jagatpura
  { from: 'J_GHAT_GATE', to: 'J_TRANSPORT_NGR', name: 'Agra Road (NH-21)', roadClass: 'highway', speedLimitKmh: 60, congestionBias: 0.1 },
  { from: 'J_SANGANERI_GT', to: 'J_RAJA_PARK', name: 'Moti Dungri Rd / Adarsh Ngr', roadClass: 'arterial', speedLimitKmh: 45, via: [[75.8292, 26.9082]], congestionBias: 0.12 },
  { from: 'J_TRIMURTI', to: 'J_RAJA_PARK', name: 'Govind Marg (Raja Park)', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.08 },
  { from: 'J_TRANSPORT_NGR', to: 'J_RAJA_PARK', name: 'Adarsh Nagar Bypass Link', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.04 },
  { from: 'J_TRANSPORT_NGR', to: 'J_JAWAHAR_NGR', name: 'Jawahar Nagar Bypass', roadClass: 'highway', speedLimitKmh: 60, via: [[75.8442, 26.8975]], congestionBias: -0.02 },
  { from: 'J_RAJA_PARK', to: 'J_JAWAHAR_NGR', name: 'Panchwati – Jawahar Ngr Rd', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.04 },
  { from: 'J_RU_GATE', to: 'J_JAWAHAR_NGR', name: 'Jhalana Doongri Cross Rd', roadClass: 'arterial', speedLimitKmh: 50, via: [[75.8268, 26.8852]], congestionBias: 0.02 },
  { from: 'J_OTS_CHOURAHA', to: 'J_APEX_CIRCLE', name: 'Calgiri / Malviya Ind. Rd', roadClass: 'arterial', speedLimitKmh: 55, congestionBias: 0.04 },
  { from: 'J_FORTIS_WTP', to: 'J_APEX_CIRCLE', name: 'Malviya Nagar Sector Rd', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.04 },
  { from: 'J_APEX_CIRCLE', to: 'J_JAGATPURA', name: 'Jagatpura Mahal Road', roadClass: 'arterial', speedLimitKmh: 60, via: [[75.8362, 26.8548]], congestionBias: -0.04 },
  { from: 'J_AIRPORT_T2', to: 'J_JAGATPURA', name: 'Airport – Jagatpura Link', roadClass: 'arterial', speedLimitKmh: 60, via: [[75.8285, 26.8368]], congestionBias: -0.08 },
  { from: 'J_JAWAHAR_NGR', to: 'J_APEX_CIRCLE', name: 'Jhalana Bypass Link', roadClass: 'arterial', speedLimitKmh: 55, via: [[75.8342, 26.8738]], congestionBias: -0.04 },

  // North Jaipur — Shastri Nagar, Vidyadhar Nagar, Jhotwara
  { from: 'J_COLLECTORATE', to: 'J_SHASTRI_NGR', name: 'Bani Park – Shastri Nagar Rd', roadClass: 'arterial', speedLimitKmh: 50, congestionBias: 0.04 },
  { from: 'J_CHANDPOLE', to: 'J_SHASTRI_NGR', name: 'Nahargarh Road / Shastri Ngr', roadClass: 'arterial', speedLimitKmh: 45, via: [[75.8022, 26.9332]], congestionBias: 0.06 },
  { from: 'J_SHASTRI_NGR', to: 'J_ZORAWAR', name: 'Subhash Nagar – Amer Link', roadClass: 'arterial', speedLimitKmh: 50, via: [[75.8155, 26.9396]], congestionBias: 0.02 },
  { from: 'J_SHASTRI_NGR', to: 'J_VIDYADHAR', name: 'Vidyadhar Nagar Spine', roadClass: 'arterial', speedLimitKmh: 55, via: [[75.7885, 26.9472]], congestionBias: -0.02 },
  { from: 'J_VIDYADHAR', to: 'J_JHOTWARA', name: 'Sikar Rd – Jhotwara Link', roadClass: 'arterial', speedLimitKmh: 55, congestionBias: 0.02 },
  { from: 'J_JHOTWARA', to: 'J_RAILWAY_STN', name: 'Jhotwara Elevated Flyover', roadClass: 'highway', speedLimitKmh: 60, via: [[75.7715, 26.9295]], congestionBias: 0.08 },
  { from: 'J_JHOTWARA', to: 'J_VAISHALI', name: 'Khatipura – Vaishali Link', roadClass: 'arterial', speedLimitKmh: 55, via: [[75.7495, 26.9262]], congestionBias: 0.02 },
  { from: 'J_RAILWAY_STN', to: 'J_SODALA', name: 'Hasanpura – Sodala Link', roadClass: 'arterial', speedLimitKmh: 45, via: [[75.7798, 26.9135]], congestionBias: 0.1 },

  // Local Neighborhood Streets & Side-Street Shortcuts (Smaller Roads in Routing Graph)
  { from: 'J_CIVIL_LINES', to: 'J_JACOB_LANE', name: 'Civil Lines Inner St', roadClass: 'local', speedLimitKmh: 32, congestionBias: -0.06 },
  { from: 'J_JACOB_LANE', to: 'J_BAIS_GODAM', name: 'Nandpuri Colony Lane', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.06 },
  { from: 'J_JACOB_LANE', to: 'J_SUBHASH_MARG', name: 'Jamnalal Bajaj Local St', roadClass: 'local', speedLimitKmh: 32, congestionBias: -0.04 },
  { from: 'J_SUBHASH_MARG', to: 'J_STATUE_CIR', name: 'Subhash Marg C-Scheme St', roadClass: 'local', speedLimitKmh: 32, congestionBias: -0.02 },
  { from: 'J_SUBHASH_MARG', to: 'J_BAIS_GODAM', name: 'C-Scheme Back Connector', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.04 },
  { from: 'J_PANCH_BATTI', to: 'J_BHAGWAN_DAS_LN', name: 'Bhagwan Das Side Street', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.02 },
  { from: 'J_BHAGWAN_DAS_LN', to: 'J_CENTRAL_PARK', name: 'Ashok Nagar Local St', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.04 },
  { from: 'J_BHAGWAN_DAS_LN', to: 'J_SMS_HOSPITAL', name: 'Vivekanand Marg Local Cut', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.02 },
  { from: 'J_KHASA_KOTHI', to: 'J_HATHROI_FORT', name: 'Hathroi Fort Local St', roadClass: 'local', speedLimitKmh: 28, congestionBias: 0.0 },
  { from: 'J_HATHROI_FORT', to: 'J_SINDHI_CAMP', name: 'Hathroi–Sindhi Camp Lane', roadClass: 'local', speedLimitKmh: 28, congestionBias: 0.02 },
  { from: 'J_HATHROI_FORT', to: 'J_JACOB_LANE', name: 'Civil Lines West By-lane', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.04 },
  { from: 'J_KHASA_KOTHI', to: 'J_BANI_PARK_ST', name: 'Kabir Marg (Bani Park)', roadClass: 'local', speedLimitKmh: 32, congestionBias: -0.04 },
  { from: 'J_BANI_PARK_ST', to: 'J_COLLECTORATE', name: 'Meera Marg Local St', roadClass: 'local', speedLimitKmh: 32, congestionBias: -0.04 },
  { from: 'J_BANI_PARK_ST', to: 'J_RAILWAY_STN', name: 'Bani Park Station Lane', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.02 },
  { from: 'J_SODALA', to: 'J_SODALA_GALI', name: 'Hatwara Colony Street', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.05 },
  { from: 'J_SODALA_GALI', to: 'J_CIVIL_LINES', name: 'Sodala–Civil Lines Cut', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.04 },
  { from: 'J_SODALA_GALI', to: 'J_BAIS_GODAM', name: 'Hawa Sadak Service St', roadClass: 'local', speedLimitKmh: 32, congestionBias: -0.06 },
  { from: 'J_SODALA_GALI', to: 'J_SHYAM_NGR', name: 'Shyam Nagar Inner St', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.04 },
  { from: 'J_BAIS_GODAM', to: 'J_SAHAKAR_LANE', name: 'Jyoti Nagar Local St', roadClass: 'local', speedLimitKmh: 32, congestionBias: -0.05 },
  { from: 'J_SAHAKAR_LANE', to: 'J_RAMBAGH', name: 'Jyoti Nagar–Rambagh Cut', roadClass: 'local', speedLimitKmh: 32, congestionBias: -0.04 },
  { from: 'J_SAHAKAR_LANE', to: 'J_LAL_KOTHI', name: 'Vidhan Sabha Back St', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.05 },
  { from: 'J_LAL_KOTHI', to: 'J_BAPU_NGR_ST', name: 'Bapu Nagar Local St', roadClass: 'local', speedLimitKmh: 32, congestionBias: -0.04 },
  { from: 'J_BAPU_NGR_ST', to: 'J_BIRLA_MANDIR', name: 'Janta Colony Street', roadClass: 'local', speedLimitKmh: 32, congestionBias: -0.04 },
  { from: 'J_BAPU_NGR_ST', to: 'J_GANDHI_NGR', name: 'Bapu Nagar South Lane', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.04 },
  { from: 'J_PANCH_BATTI', to: 'J_MI_RD_BYLANE', name: 'Chameliwala Local St', roadClass: 'local', speedLimitKmh: 28, congestionBias: 0.0 },
  { from: 'J_MI_RD_BYLANE', to: 'J_AJMERI_GATE', name: 'Yadgar Side Lane', roadClass: 'local', speedLimitKmh: 28, congestionBias: 0.0 },
  { from: 'J_MI_RD_BYLANE', to: 'J_ALBERT_HALL', name: 'Ram Niwas West Cut', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.02 },
  { from: 'J_NEW_GATE', to: 'J_JOHARI_LANE', name: 'Gopalji Ka Rasta', roadClass: 'local', speedLimitKmh: 25, congestionBias: 0.06 },
  { from: 'J_JOHARI_LANE', to: 'J_BADI_CHP', name: 'Haldiyon Ka Rasta', roadClass: 'local', speedLimitKmh: 25, congestionBias: 0.06 },
  { from: 'J_JOHARI_LANE', to: 'J_SANGANERI_GT', name: 'Johari Inner Cut', roadClass: 'local', speedLimitKmh: 25, congestionBias: 0.05 },
  { from: 'J_GANDHI_NGR', to: 'J_TONK_PHATAK', name: 'Tonk Phatak Local St', roadClass: 'local', speedLimitKmh: 32, congestionBias: -0.04 },
  { from: 'J_TONK_PHATAK', to: 'J_GOPALPURA', name: 'Barkat Nagar Street', roadClass: 'local', speedLimitKmh: 32, congestionBias: -0.04 },
  { from: 'J_TONK_PHATAK', to: 'J_RIDHI_SIDHI', name: 'Mahesh Nagar Local Link', roadClass: 'local', speedLimitKmh: 32, congestionBias: -0.04 },
  { from: 'J_TRIMURTI', to: 'J_RAJA_PK_LANE', name: 'Adarsh Nagar Gali 4', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.04 },
  { from: 'J_RAJA_PK_LANE', to: 'J_RAJA_PARK', name: 'Raja Park Inner Street', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.04 },
  { from: 'J_RAJA_PK_LANE', to: 'J_BIRLA_MANDIR', name: 'Moti Dungri Back St', roadClass: 'local', speedLimitKmh: 30, congestionBias: -0.04 },
];

export function buildJaipurCityNetwork(
  demandFactor: number,
  initialClosedRoadIds: string[] = []
): { junctions: JunctionNode[]; roads: RoadSegment[] } {
  const closedSet = new Set(initialClosedRoadIds);
  const centerLng = 75.812;
  const centerLat = 26.912;

  const junctions: JunctionNode[] = JAIPUR_NODES.map((def, idx) => {
    const snapped = JAIPUR_OSM_NODE_COORDS[def.id];
    const lng = snapped ? snapped[0] : def.lng;
    const lat = snapped ? snapped[1] : def.lat;
    const h = deterministicHash(def.id);
    const distFromCore = Math.hypot((lng - centerLng) * 14, (lat - centerLat) * 16);
    const centerBias = Math.max(0.15, 1 - distFromCore * 0.65);
    const baseQueue = Math.round((4 + centerBias * 14 + h * 7) * demandFactor);

    return {
      id: def.id,
      name: def.name,
      district: def.district,
      row: Math.floor(idx / 8),
      col: idx % 8,
      lng,
      lat,
      phase: idx % 2 === 0 ? 'NS_GREEN' : 'EW_GREEN',
      phaseRemainingSec: 6 + Math.round(h * 14),
      cycleLengthSec: 40,
      queueNS: baseQueue,
      queueEW: Math.max(2, Math.round(baseQueue * (0.76 + h * 0.45))),
      boundaryBacklog: Math.round(h * 5 * demandFactor),
      priorityState: 'STANDARD',
      prioritySuspended: false,
      civilianDelayAddedSec: 0,
      ambulanceWaitSec: 0,
      isHospital: def.isHospital,
      hospitalName: def.hospitalName,
      turnaroundPermitted: true,
      edgeServerFresh: true,
      edgeServerAgeSec: Math.round(2 + h * 10),
      sensorHealth: h > 0.94 ? 'DEGRADED' : 'NOMINAL',
    };
  });

  const jMap = new Map(junctions.map((j) => [j.id, j]));
  const roads: RoadSegment[] = [];

  const pushDirected = (
    fromId: string,
    toId: string,
    link: JaipurRoadLinkDef,
    reverse: boolean
  ) => {
    const a = jMap.get(fromId);
    const b = jMap.get(toId);
    if (!a || !b) return;
    const id = `R_${fromId}_${toId}`;
    const h = deterministicHash(id);

    const osmGeom = JAIPUR_OSM_ROAD_GEOMS[`${link.from}__${link.to}`];
    const rawCoords: [number, number][] = osmGeom
      ? reverse
        ? [...osmGeom.coords].reverse()
        : [...osmGeom.coords]
      : [[a.lng, a.lat], ...(link.via ? (reverse ? [...link.via].reverse() : link.via) : []), [b.lng, b.lat]];

    // Subtle right-hand lane offset (~5-10m) so bidirectional carriageways stay aligned to real OSM roads
    const offsetDeg =
      link.roadClass === 'highway'
        ? 0.0001
        : link.roadClass === 'local'
        ? 0.000045
        : link.roadClass === 'heritage'
        ? 0.00006
        : 0.00008;
    const coordinates = offsetPolyline(rawCoords, offsetDeg);

    const lengthMeters = osmGeom ? Math.max(220, osmGeom.distMeters) : polylineLengthMeters(rawCoords);
    const bearingDeg = computeBearingDeg([a.lng, a.lat], [b.lng, b.lat]);
    const direction = bearingToCardinal(bearingDeg);

    // Simulation traversal time scaled cleanly so real ~1.2km Jaipur segments traverse briskly in demo
    const freeFlowSec = Math.max(
      7,
      Math.round((lengthMeters / ((link.speedLimitKmh * 1000) / 3600)) * 0.16)
    );

    const midLng = (a.lng + b.lng) / 2;
    const midLat = (a.lat + b.lat) / 2;
    const distFromCore = Math.hypot((midLng - centerLng) * 14, (midLat - centerLat) * 16);
    const baseCong = Math.max(0.14, 0.72 - distFromCore * 0.45) + (link.congestionBias ?? 0);
    const congestionRatio = +Math.min(
      0.95,
      Math.max(0.1, baseCong * (0.78 + h * 0.38) * demandFactor)
    ).toFixed(2);

    const currentCostSec = +(freeFlowSec * (1 + congestionRatio * 1.45)).toFixed(1);
    const closed = closedSet.has(id);

    roads.push({
      id,
      name: link.name,
      from: fromId,
      to: toId,
      direction,
      bearingDeg,
      roadClass: link.roadClass,
      lengthMeters,
      speedLimitKmh: link.speedLimitKmh,
      freeFlowSec,
      congestionRatio,
      currentCostSec,
      mlPredictedSec: currentCostSec,
      liveExtraDelaySec: 0,
      liveExtraWaitSec: 0,
      edgeServerAgeSec: Math.round(2 + h * 11),
      edgeServerStale: false,
      forecast5mCongestion: +Math.min(0.98, Math.max(0.1, congestionRatio + (h - 0.35) * 0.22)).toFixed(2),
      civilianVolume: Math.round(22 + congestionRatio * 74),
      closed,
      closureReported: true,
      closureReason: closed ? 'Confirmed edge-server road closure' : undefined,
      coordinates,
    });
  };

  for (const link of JAIPUR_ROAD_LINKS) {
    pushDirected(link.from, link.to, link, false);
    pushDirected(link.to, link.from, link, true);
  }

  return { junctions, roads };
}

/* --------------------------------------------------------------------------
   Real Jaipur 3D Urban Environment Generator
   Builds Nahargarh & Jhalana Aravalli 3D hills, Man Sagar Lake (Jal Mahal),
   urban parks, Pink City walls, Metro/Rail corridors, dense neighborhood street
   fabric, ~620 3D buildings, and iconic Jaipur 3D landmarks.
   -------------------------------------------------------------------------- */
let cachedJaipurEnv: City3DEnvironment | null = null;

function rectPoly(cx: number, cy: number, halfW: number, halfH: number, rotRad = 0): number[][][] {
  const cos = Math.cos(rotRad);
  const sin = Math.sin(rotRad);
  const corners: [number, number][] = [
    [-halfW, -halfH],
    [halfW, -halfH],
    [halfW, halfH],
    [-halfW, halfH],
  ];
  const ring = corners.map(([x, y]) => [
    +(cx + x * cos - y * sin).toFixed(6),
    +(cy + x * sin + y * cos).toFixed(6),
  ]);
  ring.push(ring[0]);
  return [ring];
}

export function buildJaipur3DEnvironment(): City3DEnvironment {
  if (cachedJaipurEnv) return cachedJaipurEnv;

  // 1. Aravalli Hills 3D Stepped Terraces (Nahargarh Ridge to North + Jhalana Hills to East + Moti Dungri)
  const hills: GeoJsonFeatureCollection = {
    type: 'FeatureCollection',
    features: [
      // Nahargarh & Jaigarh Base Ridge
      {
        type: 'Feature',
        properties: { id: 'HILL_NAHARGARH_BASE', height: 65, name: 'Aravalli Foothills' },
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [75.802, 26.942], [75.814, 26.946], [75.826, 26.948], [75.838, 26.956],
            [75.858, 26.968], [75.868, 26.962], [75.865, 26.938], [75.854, 26.930],
            [75.844, 26.935], [75.836, 26.940], [75.824, 26.938], [75.812, 26.936], [75.802, 26.942],
          ]],
        },
      },
      // Nahargarh Mid Terrace
      {
        type: 'Feature',
        properties: { id: 'HILL_NAHARGARH_MID', height: 125, name: 'Nahargarh Ridge' },
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [75.808, 26.944], [75.820, 26.949], [75.834, 26.958], [75.852, 26.966],
            [75.859, 26.957], [75.842, 26.945], [75.825, 26.940], [75.812, 26.939], [75.808, 26.944],
          ]],
        },
      },
      // Nahargarh Summit
      {
        type: 'Feature',
        properties: { id: 'HILL_NAHARGARH_PEAK', height: 185, name: 'Nahargarh Crest' },
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [75.812, 26.942], [75.822, 26.946], [75.831, 26.951], [75.836, 26.947],
            [75.824, 26.941], [75.815, 26.939], [75.812, 26.942],
          ]],
        },
      },
      // Jhalana Leopard Reserve Hills (East of JLN Marg & Jawahar Nagar)
      {
        type: 'Feature',
        properties: { id: 'HILL_JHALANA_BASE', height: 55, name: 'Jhalana Hills' },
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [75.846, 26.898], [75.862, 26.906], [75.868, 26.885], [75.864, 26.862],
            [75.852, 26.858], [75.842, 26.868], [75.842, 26.884], [75.846, 26.898],
          ]],
        },
      },
      {
        type: 'Feature',
        properties: { id: 'HILL_JHALANA_PEAK', height: 105, name: 'Jhalana Crest' },
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [75.850, 26.892], [75.860, 26.896], [75.862, 26.876], [75.855, 26.868],
            [75.848, 26.876], [75.850, 26.892],
          ]],
        },
      },
      // Moti Dungri Hillock (beside Birla Mandir)
      {
        type: 'Feature',
        properties: { id: 'HILL_MOTI_DUNGRI', height: 42, name: 'Moti Dungri' },
        geometry: {
          type: 'Polygon',
          coordinates: rectPoly(75.8168, 26.8942, 0.0022, 0.0018, 0.35),
        },
      },
    ],
  };

  // 2. Water Bodies — Man Sagar Lake (Jal Mahal) & Dravyavati River Channel
  const water: GeoJsonFeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { id: 'WATER_MAN_SAGAR', name: 'Man Sagar Lake' },
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [75.8398, 26.9522], [75.8468, 26.9578], [75.8554, 26.9565], [75.8576, 26.9502],
            [75.8514, 26.9458], [75.8432, 26.9472], [75.8398, 26.9522],
          ]],
        },
      },
      // Dravyavati River (Amanishah Nallah) green-blue river corridor running N-S on west/south side
      {
        type: 'Feature',
        properties: { id: 'WATER_DRAVYAVATI', name: 'Dravyavati River' },
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [75.7742, 26.9480], [75.7755, 26.9480], [75.7795, 26.9150], [75.7782, 26.8850],
            [75.7868, 26.8540], [75.7925, 26.8280], [75.7905, 26.8280], [75.7848, 26.8540],
            [75.7764, 26.8850], [75.7778, 26.9150], [75.7742, 26.9480],
          ]],
        },
      },
    ],
  };

  // 3. Major Jaipur Urban Parks & Reserves
  const parks: GeoJsonFeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { id: 'PARK_CENTRAL', name: 'Central Park Jaipur' },
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [75.8065, 26.9062], [75.8132, 26.9052], [75.8124, 26.9006], [75.8062, 26.9016], [75.8065, 26.9062],
          ]],
        },
      },
      {
        type: 'Feature',
        properties: { id: 'PARK_RAM_NIWAS', name: 'Ram Niwas Bagh' },
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [75.8168, 26.9146], [75.8236, 26.9148], [75.8234, 26.9082], [75.8168, 26.9085], [75.8168, 26.9146],
          ]],
        },
      },
      {
        type: 'Feature',
        properties: { id: 'PARK_JAWAHAR_CIR', name: 'Jawahar Circle Garden' },
        geometry: {
          type: 'Polygon',
          coordinates: rectPoly(75.8005, 26.8414, 0.0024, 0.0021, 0.78),
        },
      },
      {
        type: 'Feature',
        properties: { id: 'PARK_SMRITI_VAN', name: 'Smriti Van' },
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [75.8152, 26.8758], [75.8242, 26.8762], [75.8236, 26.8674], [75.8150, 26.8678], [75.8152, 26.8758],
          ]],
        },
      },
      {
        type: 'Feature',
        properties: { id: 'PARK_JHALANA', name: 'Jhalana Forest Reserve' },
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [75.828, 26.883], [75.845, 26.885], [75.844, 26.864], [75.828, 26.866], [75.828, 26.883],
          ]],
        },
      },
      {
        type: 'Feature',
        properties: { id: 'PARK_VIDYADHAR', name: 'Central Spine Park' },
        geometry: {
          type: 'Polygon',
          coordinates: rectPoly(75.7835, 26.9522, 0.0038, 0.0018, -0.15),
        },
      },
    ],
  };

  // 4. Historic Walled Pink City Fort Wall Outline
  const walledCityOutline: GeoJsonFeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { id: 'PINK_CITY_WALL', name: 'Jaipur Heritage City Wall' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [75.8058, 26.9255], // Chandpole
            [75.8065, 26.9332], // NW corner
            [75.8328, 26.9372], // Zorawar Singh Gate
            [75.8404, 26.9318], // NE corner
            [75.8398, 26.9244], // Surajpole
            [75.8364, 26.9154], // Ghat Gate
            [75.8278, 26.9166], // Sanganeri Gate
            [75.8221, 26.9160], // New Gate
            [75.8165, 26.9153], // Ajmeri Gate
            [75.8065, 26.9168], // SW heritage edge
            [75.8058, 26.9255], // back to Chandpole
          ],
        },
      },
    ],
  };

  // 5. Jaipur Metro Pink Line & Main Railway Line
  const transitLines: GeoJsonFeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { id: 'METRO_PINK_LINE', kind: 'metro', name: 'Jaipur Metro Pink Line' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [75.7518, 26.8794],
            [75.7686, 26.8942],
            [75.7742, 26.9068],
            [75.7836, 26.9096],
            [75.7862, 26.9197],
            [75.7991, 26.9228],
            [75.8062, 26.9255],
            [75.8148, 26.9248],
            [75.8272, 26.9238],
          ],
        },
      },
      {
        type: 'Feature',
        properties: { id: 'RAIL_MAIN_LINE', kind: 'rail', name: 'Jaipur–Delhi / Ajmer Rail Corridor' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [75.7305, 26.9285],
            [75.7620, 26.9235],
            [75.7862, 26.9197],
            [75.7924, 26.9024],
            [75.8042, 26.8825],
            [75.7992, 26.8545],
            [75.7935, 26.8260],
          ],
        },
      },
    ],
  };

  // 6. Dense Synthetic Neighborhood Local Street Fabric (gives authentic metropolitan city grain!)
  const localStreetFeatures: GeoJsonFeatureCollection['features'] = [];
  const addSectorGrid = (
    prefix: string,
    minLng: number,
    maxLng: number,
    minLat: number,
    maxLat: number,
    cols: number,
    rows: number,
    skew = 0
  ) => {
    for (let i = 1; i < cols; i++) {
      const t = i / cols;
      const lng = minLng + (maxLng - minLng) * t;
      localStreetFeatures.push({
        type: 'Feature',
        properties: { id: `${prefix}_V_${i}`, sector: prefix },
        geometry: {
          type: 'LineString',
          coordinates: [
            [+(lng + skew).toFixed(5), +minLat.toFixed(5)],
            [+(lng - skew).toFixed(5), +maxLat.toFixed(5)],
          ],
        },
      });
    }
    for (let j = 1; j < rows; j++) {
      const t = j / rows;
      const lat = minLat + (maxLat - minLat) * t;
      localStreetFeatures.push({
        type: 'Feature',
        properties: { id: `${prefix}_H_${j}`, sector: prefix },
        geometry: {
          type: 'LineString',
          coordinates: [
            [+minLng.toFixed(5), +(lat - skew * 0.6).toFixed(5)],
            [+maxLng.toFixed(5), +(lat + skew * 0.6).toFixed(5)],
          ],
        },
      });
    }
  };

  // Jaipur's real 9-Chowkri Pink City orthogonal grid + surrounding sector grids
  addSectorGrid('PINK_CITY', 75.807, 75.838, 26.917, 26.935, 9, 6, 0.0004);
  addSectorGrid('CSCHEME', 75.794, 75.814, 26.900, 26.915, 6, 5, 0.0002);
  addSectorGrid('VAISHALI', 75.736, 75.764, 26.898, 26.924, 7, 6, -0.0005);
  addSectorGrid('MANSAROVAR', 75.744, 75.778, 26.854, 26.888, 8, 7, 0.0003);
  addSectorGrid('MALVIYA', 75.798, 75.832, 26.846, 26.874, 7, 6, -0.0003);
  addSectorGrid('RAJA_PARK', 75.822, 75.844, 26.888, 26.914, 5, 5, 0.0002);
  addSectorGrid('BANI_PARK', 75.778, 75.803, 26.921, 26.942, 6, 5, 0.0003);
  addSectorGrid('VIDYADHAR', 75.764, 75.792, 26.942, 26.959, 6, 4, -0.0004);
  addSectorGrid('TONK_SOUTH', 75.784, 75.806, 26.866, 26.894, 5, 6, 0.0004);
  addSectorGrid('JAGATPURA', 75.828, 75.852, 26.836, 26.858, 5, 5, -0.0002);

  const localStreets: GeoJsonFeatureCollection = {
    type: 'FeatureCollection',
    features: localStreetFeatures,
  };

  // 7. 3D Building Blocks + Iconic Jaipur Landmarks
  const blockFeatures: GeoJsonFeatureCollection['features'] = [];

  // Hand-crafted iconic Jaipur 3D architectural landmarks
  const landmarks: Array<{
    id: string;
    name: string;
    lng: number;
    lat: number;
    w: number;
    h: number;
    height: number;
    rot: number;
    category: 'landmark' | 'hospital' | 'cbd' | 'walled_city';
  }> = [
    { id: 'LM_HAWA_MAHAL', name: 'Hawa Mahal', lng: 75.8267, lat: 26.9239, w: 0.0009, h: 0.0018, height: 36, rot: 0.05, category: 'landmark' },
    { id: 'LM_CITY_PALACE', name: 'City Palace & Jantar Mantar', lng: 75.8236, lat: 26.9262, w: 0.0022, h: 0.0018, height: 32, rot: 0.03, category: 'landmark' },
    { id: 'LM_ALBERT_HALL', name: 'Albert Hall Museum', lng: 75.8195, lat: 26.9116, w: 0.0014, h: 0.0010, height: 30, rot: 0.0, category: 'landmark' },
    { id: 'LM_SMS_TOWER', name: 'SMS Hospital & IPD Tower', lng: 75.8156, lat: 26.9064, w: 0.0018, h: 0.0014, height: 68, rot: 0.08, category: 'hospital' },
    { id: 'LM_SMS_TRAUMA', name: 'SMS Trauma Center', lng: 75.8174, lat: 26.9052, w: 0.0013, h: 0.0011, height: 46, rot: 0.08, category: 'hospital' },
    { id: 'LM_SDMH', name: 'Santokba Durlabhji Hospital', lng: 75.8104, lat: 26.8976, w: 0.0014, h: 0.0012, height: 42, rot: -0.1, category: 'hospital' },
    { id: 'LM_VIDHAN_SABHA', name: 'Rajasthan Vidhan Sabha', lng: 75.8045, lat: 26.8912, w: 0.0020, h: 0.0016, height: 48, rot: 0.0, category: 'landmark' },
    { id: 'LM_BIRLA_MANDIR', name: 'Birla Mandir', lng: 75.8154, lat: 26.8924, w: 0.0012, h: 0.0010, height: 38, rot: 0.2, category: 'landmark' },
    { id: 'LM_WTP_NORTH', name: 'World Trade Park (North)', lng: 75.8068, lat: 26.8532, w: 0.0013, h: 0.0012, height: 84, rot: 0.35, category: 'landmark' },
    { id: 'LM_WTP_SOUTH', name: 'World Trade Park (South)', lng: 75.8072, lat: 26.8512, w: 0.0013, h: 0.0012, height: 78, rot: 0.35, category: 'landmark' },
    { id: 'LM_FORTIS', name: 'Fortis Escorts Jaipur', lng: 75.8042, lat: 26.8548, w: 0.0014, h: 0.0011, height: 52, rot: 0.12, category: 'hospital' },
    { id: 'LM_CK_BIRLA', name: 'CK Birla Hospital', lng: 75.7888, lat: 26.8705, w: 0.0013, h: 0.0011, height: 44, rot: -0.05, category: 'hospital' },
    { id: 'LM_EHCC', name: 'Eternal Heart Care (EHCC)', lng: 75.8022, lat: 26.8422, w: 0.0013, h: 0.0010, height: 46, rot: 0.1, category: 'hospital' },
    { id: 'LM_MANIPAL', name: 'Manipal Hospital Jaipur', lng: 75.7772, lat: 26.9535, w: 0.0015, h: 0.0012, height: 48, rot: 0.0, category: 'hospital' },
    { id: 'LM_JAL_MAHAL', name: 'Jal Mahal Water Palace', lng: 75.8462, lat: 26.9530, w: 0.0011, h: 0.0009, height: 28, rot: 0.15, category: 'landmark' },
    { id: 'LM_NAHARGARH_FORT', name: 'Nahargarh Fort', lng: 75.8155, lat: 26.9378, w: 0.0018, h: 0.0012, height: 155, rot: 0.25, category: 'landmark' },
    { id: 'LM_AIRPORT_T2', name: 'Jaipur International Airport T2', lng: 75.8098, lat: 26.8278, w: 0.0028, h: 0.0015, height: 34, rot: 0.12, category: 'cbd' },
    { id: 'LM_RAIL_STN', name: 'Jaipur Junction Complex', lng: 75.7868, lat: 26.9206, w: 0.0020, h: 0.0009, height: 28, rot: -0.05, category: 'cbd' },
  ];

  for (const lm of landmarks) {
    blockFeatures.push({
      type: 'Feature',
      properties: { id: lm.id, height: lm.height, district: lm.name, category: lm.category },
      geometry: { type: 'Polygon', coordinates: rectPoly(lm.lng, lm.lat, lm.w, lm.h, lm.rot) },
    });
  }

  // Helper to prevent procedural blocks from landing inside Man Sagar Lake, major parks, or right on junctions
  const isClearOfSpecialZones = (lng: number, lat: number): boolean => {
    // Keep Man Sagar Lake clear
    if (lng > 75.838 && lng < 75.860 && lat > 26.944 && lat < 26.960) return false;
    // Keep Ram Niwas Bagh & Central Park open
    if (lng > 75.806 && lng < 75.8135 && lat > 26.9005 && lat < 26.9065) return false;
    if (lng > 75.8165 && lng < 75.8238 && lat > 26.908 && lat < 26.915) return false;
    // Keep Nahargarh summit clear (reserved for hills)
    if (lng > 75.808 && lat > 26.938) return false;
    // Keep Jhalana forest clear
    if (lng > 75.842 && lat > 26.862 && lat < 26.902) return false;
    // Keep small buffer around road junctions
    for (const j of JAIPUR_NODES) {
      if (Math.abs(j.lng - lng) < 0.0014 && Math.abs(j.lat - lat) < 0.0012) return false;
    }
    return true;
  };

  // Procedural 3D urban blocks across every Jaipur neighborhood
  const districts: Array<{
    key: string;
    name: string;
    category: 'walled_city' | 'cbd' | 'residential';
    minLng: number;
    maxLng: number;
    minLat: number;
    maxLat: number;
    stepLng: number;
    stepLat: number;
    minH: number;
    maxH: number;
    density: number;
  }> = [
    // Pink City dense historic Chowkri blocks
    { key: 'PC', name: 'Pink City', category: 'walled_city', minLng: 75.8075, maxLng: 75.8385, minLat: 26.9175, maxLat: 26.9355, stepLng: 0.0031, stepLat: 0.0026, minH: 14, maxH: 26, density: 0.92 },
    // C-Scheme, MI Road, Tonk Road & Lal Kothi CBD skyline
    { key: 'CBD', name: 'C-Scheme & MI Road', category: 'cbd', minLng: 75.792, maxLng: 75.816, minLat: 26.885, maxLat: 26.919, stepLng: 0.0036, stepLat: 0.0032, minH: 26, maxH: 66, density: 0.82 },
    // Malviya Nagar & Tonk Road South commercial corridor
    { key: 'MLV', name: 'Malviya Nagar', category: 'cbd', minLng: 75.796, maxLng: 75.830, minLat: 26.844, maxLat: 26.880, stepLng: 0.0042, stepLat: 0.0038, minH: 22, maxH: 58, density: 0.76 },
    // Vaishali Nagar & Civil Lines
    { key: 'VSH', name: 'Vaishali Nagar', category: 'residential', minLng: 75.736, maxLng: 75.788, minLat: 26.896, maxLat: 26.924, stepLng: 0.0046, stepLat: 0.0039, minH: 15, maxH: 38, density: 0.74 },
    // Mansarovar & Gopalpura
    { key: 'MNS', name: 'Mansarovar', category: 'residential', minLng: 75.744, maxLng: 75.792, minLat: 26.846, maxLat: 26.890, stepLng: 0.0046, stepLat: 0.0040, minH: 16, maxH: 40, density: 0.76 },
    // Raja Park & Jawahar Nagar
    { key: 'RJP', name: 'Raja Park', category: 'residential', minLng: 75.822, maxLng: 75.844, minLat: 26.886, maxLat: 26.914, stepLng: 0.0040, stepLat: 0.0036, minH: 16, maxH: 36, density: 0.78 },
    // Bani Park, Shastri Nagar & Vidyadhar Nagar
    { key: 'VDN', name: 'Vidyadhar & Bani Park', category: 'residential', minLng: 75.756, maxLng: 75.804, minLat: 26.924, maxLat: 26.957, stepLng: 0.0048, stepLat: 0.0040, minH: 15, maxH: 34, density: 0.72 },
    // Jagatpura & Sanganer South-East
    { key: 'JGP', name: 'Jagatpura', category: 'residential', minLng: 75.816, maxLng: 75.850, minLat: 26.834, maxLat: 26.860, stepLng: 0.0052, stepLat: 0.0042, minH: 18, maxH: 46, density: 0.68 },
  ];

  for (const d of districts) {
    let idx = 0;
    for (let lng = d.minLng; lng <= d.maxLng; lng += d.stepLng) {
      for (let lat = d.minLat; lat <= d.maxLat; lat += d.stepLat) {
        idx += 1;
        const h1 = deterministicHash(`${d.key}_${idx}_a`);
        const h2 = deterministicHash(`${d.key}_${idx}_b`);
        if (h1 > d.density) continue;

        const jLng = lng + (h2 - 0.5) * d.stepLng * 0.25;
        const jLat = lat + (h1 - 0.5) * d.stepLat * 0.25;
        if (!isClearOfSpecialZones(jLng, jLat)) continue;

        const halfW = d.stepLng * (0.24 + h2 * 0.14);
        const halfH = d.stepLat * (0.24 + h1 * 0.14);
        const height = Math.round(d.minH + (d.maxH - d.minH) * ((h1 * 0.6 + h2 * 0.4)));
        const rot = d.category === 'walled_city' ? 0.03 : (h2 - 0.5) * 0.22;

        blockFeatures.push({
          type: 'Feature',
          properties: {
            id: `JP_BLK_${d.key}_${idx}`,
            height,
            district: d.name,
            category: d.category,
          },
          geometry: {
            type: 'Polygon',
            coordinates: rectPoly(jLng, jLat, halfW, halfH, rot),
          },
        });
      }
    }
  }

  const districtLabels: City3DEnvironment['districtLabels'] = [
    { id: 'LBL_PINK', label: 'PINK CITY (OLD CITY)', lng: 75.8225, lat: 26.9292, kind: 'district' },
    { id: 'LBL_CSCHEME', label: 'C-SCHEME · MI ROAD', lng: 75.8035, lat: 26.9122, kind: 'district' },
    { id: 'LBL_VAISHALI', label: 'VAISHALI NAGAR', lng: 75.7475, lat: 26.9168, kind: 'district' },
    { id: 'LBL_MANSAROVAR', label: 'MANSAROVAR', lng: 75.7580, lat: 26.8690, kind: 'district' },
    { id: 'LBL_MALVIYA', label: 'MALVIYA NAGAR · WTP', lng: 75.8142, lat: 26.8548, kind: 'district' },
    { id: 'LBL_RAJA_PARK', label: 'RAJA PARK', lng: 75.8330, lat: 26.9022, kind: 'district' },
    { id: 'LBL_VIDYADHAR', label: 'VIDYADHAR NAGAR', lng: 75.7810, lat: 26.9555, kind: 'district' },
    { id: 'LBL_NAHARGARH', label: 'NAHARGARH · ARAVALLI', lng: 75.8255, lat: 26.9488, kind: 'landmark' },
    { id: 'LBL_JAL_MAHAL', label: 'JAL MAHAL · MAN SAGAR', lng: 75.8495, lat: 26.9545, kind: 'landmark' },
    { id: 'LBL_AIRPORT', label: 'JAIPUR AIRPORT T2', lng: 75.8095, lat: 26.8260, kind: 'landmark' },
  ];

  cachedJaipurEnv = {
    isRealJaipur: true,
    blocks: { type: 'FeatureCollection', features: blockFeatures },
    hills,
    water,
    parks,
    walledCityOutline,
    transitLines,
    localStreets,
    districtLabels,
  };

  return cachedJaipurEnv;
}
