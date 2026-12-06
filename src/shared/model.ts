export type Position = [number, number];
export type Ring = Position[];
export type Polygon = Ring[];
export type MultiPolygon = Polygon[];
export type Bounds = [number, number, number, number];

export const categories = [
  "Supported detection",
  "False positive",
  "Missed change",
  "Correctly unchanged",
  "Uncertain case",
] as const;
export type Category = (typeof categories)[number];

export type Grid = {
  width: number;
  height: number;
  west: number;
  north: number;
  pixel: number;
};

export type DatasetInfo = {
  key: string;
  name: string;
  region: string;
  beforeDate: string;
  afterDate: string;
  areaKm2: number;
  boundary: MultiPolygon;
  grid: Grid;
  path: string;
};

export type SiteMetrics = {
  ndvi2023: number;
  ndvi2025: number;
  dVis: number;
  bsi2025: number;
  structureShare: number;
  roadDistanceM: number;
  roadClass: string | null;
  sizeTerm: number;
  structTerm: number;
  brightTerm: number;
  roadTerm: number;
  agriPenalty: number;
  score: number;
  seasonalUsed: boolean;
  seasonalShare: number;
  seasonalCoverage: number;
  seasonalMaxNdvi: number | null;
  persistTerm: number;
  seasonalPenalty: number;
  seasonalObsMean: number;
  followupUsed: boolean;
  cropCycleShare: number;
  clearedShare: number;
  followupGreenShare: number;
  followupMaxNdvi: number | null;
  ndbiChange: number;
  perimeterM: number;
  widthM: number;
  lengthM: number;
  radarUsed: boolean;
  s1VvChange: number | null;
  s1VhChange: number | null;
  radarConfirmed: boolean;
  radarTerm: number;
  seasonalPenaltyApplied: number;
  builtUsed?: boolean;
  builtShare2018?: number | null;
};

export type ChangeType = "building_footprint" | "paved_surface" | "earthworks" | "road" | "other";
export type Confidence = "high" | "medium" | "uncertain";

export type Hotspot = {
  rank: number;
  location: Position;
  projected: Position;
  areaM2: number;
  pixels: number;
  structureShare: number;
  persistentShare: number | null;
  radarVv: number | null;
  signals: string;
};

// OPTIONAL EXTENSION with SYNTHETIC demo records only (no real approval records exist in the pack).
// Never changes status, rank or score; a missing record is never evidence of anything.
export type ApprovalRecord = { id: string; use: string; issued: string; validUntil: string; polygons: MultiPolygon; bounds: Bounds };
export type ApprovalMatch = "covered" | "partial" | "outside_period" | "none";
export type ApprovalCheck = { match: ApprovalMatch; share: number; ids: string[] };

export const approvalLabels: Record<ApprovalMatch, string> = {
  covered: "Covered by a SYNTHETIC record",
  partial: "Partly covered by a SYNTHETIC record",
  outside_period: "SYNTHETIC record outside the period",
  none: "No matching SYNTHETIC record",
};

export function approvalText(check: ApprovalCheck) {
  const pct = Math.round(check.share * 100) + "%", ids = check.ids.join(", ");
  switch (check.match) {
    case "covered": return "SYNTHETIC record " + ids + " covers " + pct + " of the site.";
    case "partial": return "SYNTHETIC record " + ids + " covers only " + pct + " of the site.";
    case "outside_period": return "SYNTHETIC record " + ids + " overlaps " + pct + " of the site but was not valid between the two image dates.";
    default: return "No SYNTHETIC record overlaps the site.";
  }
}

// "Already built before period 1" context from Copernicus GHSL 2018 (share of site pixels with >= 25 m2 of
// built-up surface per 10 m cell). Context only: never change evidence and never used in the score.
export type BuiltContext = "expansion" | "edge" | "infill";
export function builtContext(share: number): BuiltContext {
  return share >= 0.5 ? "infill" : share >= 0.1 ? "edge" : "expansion";
}
export const builtContextLabels: Record<BuiltContext, string> = {
  expansion: "Expansion: not built-up in 2018",
  edge: "Edge of a 2018 built-up area",
  infill: "Infill or redevelopment: built-up in 2018",
};

export type Candidate = {
  id: string;
  rank: number;
  areaM2: number;
  location: Position;
  projectedPoint: Position;
  bounds: Bounds;
  polygons: MultiPolygon;
  priorityReason: string;
  evidence: string;
  status: "requires_review";
  changeType: ChangeType;
  confidence: Confidence;
  sensorsUsed: "S2" | "S2+S1";
  hotspots?: Hotspot[];
  approval?: ApprovalCheck;
  metrics: SiteMetrics;
};

export type Reference = {
  id: string;
  label: "construction_change" | "unchanged" | "uncertain";
  position: Position;
  stratum: string;
};

export type Validation = Reference & {
  flagged: boolean;
  category: Category;
  siteId: string | null;
  siteRank: number | null;
  distanceM: number;
};

// Bump when the method changes, so the app does not reopen a run made by older code.
export const METHOD_VERSION = "2.3";

export type Run = {
  id: string;
  method?: string;
  datasetKey: string;
  createdAt: string;
  sites: Candidate[];
  validation: Validation[];
  areaM2: number;
  minimumAreaM2: number;
  seasonal: { mode: "exclude" | "rank"; file: string; excludedPixels: number; followupFile: string | null } | null;
  radarFile?: string | null;
  approvals?: { file: string; records: ApprovalRecord[] } | null;
  builtFile?: string | null;
};

export type Step = "Reading local dataset" | "Comparing images" | "Grouping candidate sites" | "Checking reference points" | "Saving results";
export type Job = { status: "running"; step: Step } | { status: "idle" } | { status: "error"; message: string };
export type Preview = { status: "loading" | "ready" } | { status: "error"; message: string };
export type AppState = {
  dataset: DatasetInfo | null;
  datasetError: string | null;
  preview: Preview;
  job: Job;
  run: Run | null;
};
export type StateOverview = Omit<AppState, "run"> & { runId: string | null };

export const minimumArea = 1_000;
export const matchDistance = 10;
export const previewNames = ["before.png", "after.png", "before_swir.png", "after_swir.png", "roads.png", "buildings.png"] as const;
export type PreviewName = (typeof previewNames)[number];
