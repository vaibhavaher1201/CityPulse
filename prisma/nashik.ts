/**
 * Nashik Municipal Corporation reference data.
 *
 * NMC is administered through six ward committees (divisions): Panchavati,
 * Nashik East, Nashik West, Satpur, CIDCO and Nashik Road.
 *
 * IMPORTANT — the ward polygons produced here are APPROXIMATE. They are a grid
 * partition of the municipal bounding box, assigned to the nearest division
 * centre, so that point-in-polygon ward resolution works end to end during
 * development. They are NOT the legal ward boundaries. Before any real
 * deployment, replace `buildWards()` with official GeoJSON from the NMC /
 * Maharashtra open-data portal (or OSM `admin_level=9`) — see docs/WARDS.md.
 */

export const CITY = {
  name: "Nashik",
  state: "Maharashtra",
  centerLat: 19.9975,
  centerLng: 73.7898,
};

/** Municipal-area bounding box (approximate). */
export const CITY_BBOX = {
  minLat: 19.9200,
  maxLat: 20.0600,
  minLng: 73.6800,
  maxLng: 73.8700,
};

export const DIVISIONS = [
  { name: "Panchavati", lat: 20.0110, lng: 73.7930, wards: 6 },
  { name: "Nashik East", lat: 19.9990, lng: 73.8150, wards: 5 },
  { name: "Nashik West", lat: 19.9940, lng: 73.7620, wards: 5 },
  { name: "Satpur", lat: 20.0060, lng: 73.7220, wards: 4 },
  { name: "CIDCO", lat: 19.9620, lng: 73.7480, wards: 6 },
  { name: "Nashik Road", lat: 19.9430, lng: 73.8340, wards: 5 },
] as const;

/** Well-known Nashik landmarks — used for demo reports and for testing ward resolution. */
export const LANDMARKS = [
  { name: "Ramkund, Panchavati", lat: 20.0069, lng: 73.7930 },
  { name: "Kalaram Temple", lat: 20.0100, lng: 73.7967 },
  { name: "CBS Chowk", lat: 19.9975, lng: 73.7898 },
  { name: "College Road", lat: 20.0011, lng: 73.7660 },
  { name: "Gangapur Road", lat: 20.0060, lng: 73.7480 },
  { name: "Satpur MIDC", lat: 20.0080, lng: 73.7180 },
  { name: "Pathardi Phata", lat: 19.9490, lng: 73.7560 },
  { name: "CIDCO Ambad Link Road", lat: 19.9680, lng: 73.7360 },
  { name: "Nashik Road Railway Station", lat: 19.9463, lng: 73.8377 },
  { name: "Deolali Camp", lat: 19.9420, lng: 73.8330 },
  { name: "Dwarka Circle", lat: 19.9840, lng: 73.8090 },
  { name: "Indira Nagar", lat: 19.9720, lng: 73.7830 },
] as const;

type Ring = [number, number][]; // [lng, lat]

export interface WardSeed {
  number: number;
  name: string;
  division: string;
  population: number;
  /** GeoJSON MultiPolygon coordinates: [polygon][ring][point][lng, lat] */
  polygons: Ring[][];
  centerLat: number;
  centerLng: number;
}

const GRID_COLS = 24;
const GRID_ROWS = 18;

function cellPolygon(col: number, row: number): Ring {
  const w = (CITY_BBOX.maxLng - CITY_BBOX.minLng) / GRID_COLS;
  const h = (CITY_BBOX.maxLat - CITY_BBOX.minLat) / GRID_ROWS;
  const x0 = CITY_BBOX.minLng + col * w;
  const y0 = CITY_BBOX.minLat + row * h;
  const x1 = x0 + w;
  const y1 = y0 + h;
  // Closed ring, counter-clockwise.
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ];
}

function cellCentre(col: number, row: number): { lat: number; lng: number } {
  const w = (CITY_BBOX.maxLng - CITY_BBOX.minLng) / GRID_COLS;
  const h = (CITY_BBOX.maxLat - CITY_BBOX.minLat) / GRID_ROWS;
  return {
    lng: CITY_BBOX.minLng + (col + 0.5) * w,
    lat: CITY_BBOX.minLat + (row + 0.5) * h,
  };
}

/**
 * Partition the city bbox into wards:
 *   1. every grid cell is assigned to its nearest division centre;
 *   2. each division's cells are ordered north-to-south, west-to-east;
 *   3. that ordered list is cut into N contiguous chunks, one per ward.
 *
 * The result is a full, non-overlapping cover of the bbox — which is what
 * ST_Contains needs in order to resolve any city coordinate to exactly one ward.
 */
export function buildWards(): WardSeed[] {
  const byDivision = new Map<string, { col: number; row: number }[]>();
  for (const d of DIVISIONS) byDivision.set(d.name, []);

  for (let row = 0; row < GRID_ROWS; row++) {
    for (let col = 0; col < GRID_COLS; col++) {
      const c = cellCentre(col, row);
      let best: (typeof DIVISIONS)[number] = DIVISIONS[0];
      let bestDist = Infinity;
      for (const d of DIVISIONS) {
        // Scale longitude by cos(lat) so the "nearest" test is metric, not degree-based.
        const dx = (d.lng - c.lng) * Math.cos((c.lat * Math.PI) / 180);
        const dy = d.lat - c.lat;
        const dist = dx * dx + dy * dy;
        if (dist < bestDist) {
          bestDist = dist;
          best = d;
        }
      }
      byDivision.get(best.name)!.push({ col, row });
    }
  }

  const wards: WardSeed[] = [];
  let wardNumber = 1;

  for (const division of DIVISIONS) {
    const cells = byDivision.get(division.name)!;
    // North to south, then west to east — mirrors how municipal wards are numbered.
    cells.sort((a, b) => b.row - a.row || a.col - b.col);

    const chunkSize = Math.ceil(cells.length / division.wards);
    for (let i = 0; i < division.wards; i++) {
      const chunk = cells.slice(i * chunkSize, (i + 1) * chunkSize);
      if (chunk.length === 0) continue;

      const polygons = chunk.map((c) => [cellPolygon(c.col, c.row)]);
      const centres = chunk.map((c) => cellCentre(c.col, c.row));
      const centerLat = centres.reduce((s, p) => s + p.lat, 0) / centres.length;
      const centerLng = centres.reduce((s, p) => s + p.lng, 0) / centres.length;

      wards.push({
        number: wardNumber,
        name: `${division.name} — Ward ${wardNumber}`,
        division: division.name,
        population: 28000 + ((wardNumber * 3719) % 34000),
        polygons,
        centerLat,
        centerLng,
      });
      wardNumber++;
    }
  }

  return wards;
}

export const DEPARTMENTS = [
  {
    slug: "public-works",
    name: "Public Works (Roads & Bridges)",
    contactEmail: "publicworks@nmc.gov.in",
    contactPhone: "+912532222333",
  },
  {
    slug: "health-sanitation",
    name: "Health & Sanitation",
    contactEmail: "sanitation@nmc.gov.in",
    contactPhone: "+912532222334",
  },
  {
    slug: "electrical",
    name: "Electrical & Street Lighting",
    contactEmail: "electrical@nmc.gov.in",
    contactPhone: "+912532222335",
  },
  {
    slug: "water-supply",
    name: "Water Supply & Drainage",
    contactEmail: "water@nmc.gov.in",
    contactPhone: "+912532222336",
  },
  {
    slug: "traffic",
    name: "Traffic & Transport",
    contactEmail: "traffic@nmc.gov.in",
    contactPhone: "+912532222337",
  },
] as const;

/**
 * `dedupeRadiusM` is the physical footprint of the problem: two streetlight reports
 * 30 m apart are different lights, but two "damaged road" reports 100 m apart are
 * very likely the same stretch of road.
 */
export const CATEGORIES = [
  {
    slug: "pothole",
    name: "Pothole",
    icon: "circle-dot",
    colour: "#b45309",
    dedupeRadiusM: 40,
    baseWeight: 15,
    defaultSlaHours: 72,
    siblingSlugs: ["damaged_road"],
    department: "public-works",
  },
  {
    slug: "garbage",
    name: "Garbage / Uncollected Waste",
    icon: "trash-2",
    colour: "#65a30d",
    dedupeRadiusM: 75,
    baseWeight: 12,
    defaultSlaHours: 24,
    siblingSlugs: ["illegal_dumping"],
    department: "health-sanitation",
  },
  {
    slug: "streetlight",
    name: "Broken Street Light",
    icon: "lightbulb-off",
    colour: "#ca8a04",
    dedupeRadiusM: 25,
    baseWeight: 10,
    defaultSlaHours: 48,
    siblingSlugs: [],
    department: "electrical",
  },
  {
    slug: "water_leakage",
    name: "Water Leakage",
    icon: "droplets",
    colour: "#0284c7",
    dedupeRadiusM: 60,
    baseWeight: 22,
    defaultSlaHours: 12,
    siblingSlugs: [],
    department: "water-supply",
  },
  {
    slug: "traffic",
    name: "Traffic Problem",
    icon: "traffic-cone",
    colour: "#dc2626",
    dedupeRadiusM: 150,
    baseWeight: 14,
    defaultSlaHours: 48,
    siblingSlugs: [],
    department: "traffic",
  },
  {
    slug: "damaged_road",
    name: "Damaged Road",
    icon: "construction",
    colour: "#92400e",
    dedupeRadiusM: 120,
    baseWeight: 18,
    defaultSlaHours: 168,
    siblingSlugs: ["pothole"],
    department: "public-works",
  },
  {
    slug: "illegal_dumping",
    name: "Illegal Dumping",
    icon: "biohazard",
    colour: "#4d7c0f",
    dedupeRadiusM: 75,
    baseWeight: 16,
    defaultSlaHours: 48,
    siblingSlugs: ["garbage"],
    department: "health-sanitation",
  },
  {
    slug: "public_infrastructure",
    name: "Public Infrastructure",
    icon: "landmark",
    colour: "#7c3aed",
    dedupeRadiusM: 50,
    baseWeight: 10,
    defaultSlaHours: 120,
    siblingSlugs: [],
    department: "public-works",
  },
] as const;
