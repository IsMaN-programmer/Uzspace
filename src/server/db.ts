import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "../../generated/prisma/index.js";
import { join } from "node:path";
import type { FieldResult, Run } from "../shared/model.js";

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
    async latest(key: string): Promise<Run | null> {
      const row = await prisma.scan.findFirst({ where: { datasetKey: key }, orderBy: { createdAt: "desc" } });
      return row ? JSON.parse(row.result) as Run : null;
    },
    async save(run: Run) {
      await prisma.scan.create({ data: {
        id: run.id, datasetKey: run.datasetKey, createdAt: new Date(run.createdAt), result: JSON.stringify(run),
      } });
    },
    async fieldResults(key: string): Promise<FieldResult[]> {
      const row = await prisma.setting.findUnique({ where: { key: "field:" + key } });
      return row ? JSON.parse(row.value) as FieldResult[] : [];
    },
    async saveFieldResults(key: string, results: FieldResult[]) {
      const value = JSON.stringify(results);
      await prisma.setting.upsert({ where: { key: "field:" + key }, create: { key: "field:" + key, value }, update: { value } });
    },
    async datasetPath() {
      return (await prisma.setting.findUnique({ where: { key: "dataset" } }))?.value;
    },
    async rememberDataset(value: string) {
      await prisma.setting.upsert({ where: { key: "dataset" }, create: { key: "dataset", value }, update: { value } });
    },
  };
}
