import { promises as fs } from "node:fs";
import { type DiscoveryOptions, discoverXmlFiles } from "./discovery/files.js";
import { parseXmlBuffer } from "./xml/parser.js";

export interface ValidationResult {
  file: string;
  valid: boolean;
  error?: string;
}

export async function validateXmlFiles(paths: string[], options: DiscoveryOptions = {}): Promise<ValidationResult[]> {
  const files = await discoverXmlFiles(paths, options);
  const results: ValidationResult[] = [];
  for (const file of files) {
    try {
      parseXmlBuffer(file, await fs.readFile(file));
      results.push({ file, valid: true });
    } catch (error) {
      results.push({ file, valid: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return results;
}
