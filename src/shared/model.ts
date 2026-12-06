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
  hasReferences?: boolean;
  context?: { path: string; view: Grid; buildings: boolean };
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
  measurements?: { vegetation: number; swir: number; brightness: number; crop: number | null; signal: "regrowth" | "harvest" | "crop" | "field" | "clearing" | "surface" };
  fieldLike?: boolean;
  status: "requires_review";
};

export type Reference = {
  id: string;
  label: "construction_change" | "unchanged" | "uncertain";
  position: Position;
};

export type Validation = Reference & {
  flagged: boolean;
  category: Category;
  siteId: string | null;
};

export type Run = {
  id: string;
  datasetKey: string;
  createdAt: string;
  sites: Candidate[];
  seasonal?: Candidate[];
  validation: Validation[];
  areaM2: number;
  minimumAreaM2: number;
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
export const buildingDetailSpan = 9_000;
export const previewRevision = "native-rgb-3";
export const previewNames = ["before.png", "after.png", "roads.png", "buildings.png"] as const;
export const contextImages = ["context-before.png", "context-after.png"] as const;
export type PreviewName = (typeof previewNames)[number] | (typeof contextImages)[number];
