import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "../../generated/prisma/index.js";
import { join } from "node:path";
import type { Run } from "../shared/model.js";

const currentScanKey = (datasetKey: string) => `${datasetKey}:analysis-4`;

export function openHistory(directory: string) {
  const path = join(directory, "landwatch.sqlite");
  const sqlite = new DatabaseSync(path);
  try {
    sqlite.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS "Scan" (
        "id" TEXT PRIMARY KEY NOT NULL, "datasetKey" TEXT NOT NULL,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "result" TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS "Scan_datasetKey_createdAt_idx" ON "Scan" ("datasetKey", "createdAt");
      CREATE TABLE IF NOT EXISTS "Setting" ("key" TEXT PRIMARY KEY NOT NULL, "value" TEXT NOT NULL);
    `);
  } finally { sqlite.close(); }
  const prisma = new PrismaClient({ datasourceUrl: "file:" + path.replaceAll("\\", "/") });
  return {
    close: () => prisma.$disconnect(),
    async preferences() {
      const row = await prisma.setting.findUnique({ where: { key: "appearance" } });
      return row ? JSON.parse(row.value) : {};
    },
    async setPreferences(value: { lang: string; theme: string }) {
      const json = JSON.stringify(value);
      await prisma.setting.upsert({ where: { key: "appearance" }, create: { key: "appearance", value: json }, update: { value: json } });
    },
    async latest(key: string): Promise<Run | null> {
      const row = await prisma.scan.findFirst({ where: { datasetKey: currentScanKey(key) }, orderBy: { createdAt: "desc" } });
      return row ? JSON.parse(row.result) as Run : null;
    },
    async save(run: Run) {
      await prisma.scan.create({ data: {
        id: run.id, datasetKey: currentScanKey(run.datasetKey), createdAt: new Date(run.createdAt), result: JSON.stringify(run),
      } });
    },
    async datasetPath() {
      return (await prisma.setting.findUnique({ where: { key: "dataset" } }))?.value;
    },
    async rememberDataset(value: string) {
      await prisma.setting.upsert({ where: { key: "dataset" }, create: { key: "dataset", value }, update: { value } });
    },
  };
}
