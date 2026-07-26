import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import writeFileAtomic from "write-file-atomic";
import type { ApplyFileResult, ApplyOptions, ApplyReport, ChangePlan } from "../model.js";
import { encodeXmlText } from "../xml/encoding.js";
import { parseXmlBuffer } from "../xml/parser.js";
import { sha256 } from "./plan.js";

interface PreparedChange {
  file: string;
  bytes: Buffer;
  originalBytes: Buffer;
  mode: number;
  backup?: string;
}

export async function applyChangePlan(plan: ChangePlan, options: ApplyOptions): Promise<ApplyReport> {
  const preflightResults: ApplyFileResult[] = [];
  const prepared: PreparedChange[] = [];
  const timestamp = new Date().toISOString().replace(/[.:]/g, "-");

  for (const change of plan.files) {
    try {
      const current = await readFile(change.file);
      if (sha256(current) !== change.originalHash) {
        preflightResults.push({
          file: change.file,
          status: "conflict",
          error: "File changed after the plan was created"
        });
        continue;
      }
      const updated = encodeXmlText(change.updatedSource, change.encoding);
      parseXmlBuffer(change.file, updated);
      const metadata = await stat(change.file);
      const backup = options.backup
        ? await backupPath(change.file, plan.id, timestamp, options.backupDirectory)
        : undefined;
      prepared.push({
        file: change.file,
        bytes: updated,
        originalBytes: current,
        mode: metadata.mode,
        ...(backup ? { backup } : {})
      });
    } catch (error) {
      preflightResults.push({
        file: change.file,
        status: "error",
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }

  if (preflightResults.length > 0) {
    for (const item of prepared)
      preflightResults.push({ file: item.file, status: "skipped", error: "Batch preflight failed" });
    return report(plan.id, preflightResults);
  }

  const applied: PreparedChange[] = [];
  const results: ApplyFileResult[] = [];
  try {
    for (const item of prepared) {
      if (item.backup) {
        await mkdir(path.dirname(item.backup), { recursive: true });
        await copyFile(item.file, item.backup);
      }
      await writeFileAtomic(item.file, item.bytes, { mode: item.mode, fsync: true });
      applied.push(item);
      results.push({ file: item.file, status: "applied", ...(item.backup ? { backup: item.backup } : {}) });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    for (const item of [...applied].reverse()) {
      await writeFileAtomic(item.file, item.originalBytes, { mode: item.mode, fsync: true }).catch(() => undefined);
    }
    return report(
      plan.id,
      prepared.map((item) => ({
        file: item.file,
        status: "error",
        error: `Batch rolled back: ${message}`
      }))
    );
  }

  return report(plan.id, results);
}

async function backupPath(file: string, planId: string, timestamp: string, directory?: string): Promise<string> {
  if (!directory) return `${file}.xmltool-backup-${timestamp}-${planId.slice(0, 8)}.bak`;
  const discriminator = sha256(path.resolve(file)).slice(0, 10);
  return path.resolve(directory, `${path.basename(file)}.${discriminator}.${timestamp}.bak`);
}

function report(planId: string, files: ApplyFileResult[]): ApplyReport {
  return {
    planId,
    applied: files.filter((file) => file.status === "applied").length,
    conflicts: files.filter((file) => file.status === "conflict").length,
    errors: files.filter((file) => file.status === "error").length,
    files
  };
}
