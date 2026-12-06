import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import express from "express";

const endpoint = "https://vector.openstreetmap.org/shortbread_v1/";
const userAgent = "LandWatch (+https://github.com/IsMaN-programmer/Uzspace)";
const maxTileBytes = 2 * 1024 * 1024;
const fallbackLifetime = 7 * 24 * 60 * 60;
type Tile = { bytes: Buffer; expiresAt: number };

export function osmTileRoutes(profile: string) {
  const root = join(profile, "online-tiles", "osm-shortbread-v1");
  const router = express.Router();
  const pending = new Map<string, Promise<Tile>>();

  async function readCached(file: string): Promise<Tile | null> {
    try {
      const info = await stat(file);
      if (!info.isFile() || info.size === 0 || info.size > maxTileBytes) return null;
      // The cache file's modification timestamp stores the upstream expiration.
      return { bytes: await readFile(file), expiresAt: info.mtimeMs };
    } catch {
      return null;
    }
  }

  async function getTile(coordinates: string[], file: string): Promise<Tile> {
    const cached = await readCached(file);
    if (cached && cached.expiresAt > Date.now()) return cached;

    let tile: Tile;
    try {
      const response = await fetch(endpoint + coordinates.join("/") + ".mvt", {
        headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(15_000), redirect: "error",
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("vector-tile")) {
        throw new Error("OpenStreetMap tile service unavailable.");
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > maxTileBytes) throw new Error("Unexpected vector tile size.");
      const cacheControl = response.headers.get("cache-control") ?? "";
      const age = Number(response.headers.get("age") || 0);
      const maxAge = Number(/(?:^|,)\s*max-age=(\d+)/i.exec(cacheControl)?.[1] ?? fallbackLifetime);
      tile = { bytes, expiresAt: Date.now() + Math.max(0, maxAge - age) * 1000 };
    } catch (error) {
      if (cached && Date.now() - cached.expiresAt < 86_400_000) return cached;
      throw error;
    }

    const temporary = file + "." + randomUUID() + ".tmp";
    try {
      await mkdir(root, { recursive: true });
      await writeFile(temporary, tile.bytes);
      await utimes(temporary, new Date(), new Date(tile.expiresAt));
      await rename(temporary, file);
    } catch {
      await unlink(temporary).catch(() => {});
    }
    return tile;
  }

  router.get("/:z/:x/:y", async (request, response) => {
    const coordinates = [request.params.z, request.params.x, request.params.y];
    if (!coordinates.every(value => /^\d{1,5}$/.test(value))) { response.sendStatus(400); return; }
    const [zoom, x, y] = coordinates.map(Number);
    if (zoom < 12 || zoom > 14 || x >= 2 ** zoom || y >= 2 ** zoom) { response.sendStatus(400); return; }
    const key = [zoom, x, y].join("-");
    let tile = pending.get(key);
    if (!tile) {
      tile = getTile([zoom, x, y].map(String), join(root, key + ".mvt")).finally(() => { pending.delete(key); });
      pending.set(key, tile);
    }
    try {
      const { bytes, expiresAt } = await tile;
      const remaining = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
      response.set("Cache-Control", "private, max-age=" + remaining).type("application/vnd.mapbox-vector-tile").send(bytes);
    } catch {
      response.status(503).end();
    }
  });
  return router;
}
