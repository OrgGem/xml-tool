import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { discoverXmlFiles } from "./discovery/files.js";
import type { FileSearchResult, SearchExecutionOptions, SearchMatch, SearchRequest, SearchResponse } from "./model.js";
import { collectCandidates } from "./query/candidates.js";
import { matchCandidates } from "./query/matcher.js";
import { offsetToLineColumn, parseXmlBuffer } from "./xml/parser.js";

export async function searchXml(
  request: SearchRequest,
  execution: SearchExecutionOptions = {}
): Promise<SearchResponse> {
  validateRequest(request);
  const startedAt = performance.now();
  execution.onProgress?.({ phase: "discovering", elapsedMs: 0 });
  const files = await discoverXmlFiles(request.paths, {
    ...(request.includes ? { includes: request.includes } : {}),
    ...(request.excludes ? { excludes: request.excludes } : {}),
    ...(request.contentDetect !== undefined ? { contentDetect: request.contentDetect } : {}),
    ...(request.respectGitignore !== undefined ? { respectGitignore: request.respectGitignore } : {}),
    ...(request.followSymlinks !== undefined ? { followSymlinks: request.followSymlinks } : {}),
    ...(request.maxFileSize !== undefined ? { maxFileSize: request.maxFileSize } : {}),
    ...(execution.onProgress
      ? {
          onProgress(progress) {
            execution.onProgress?.({
              phase: "discovering",
              elapsedMs: performance.now() - startedAt,
              checkedFiles: progress.checkedFiles,
              acceptedFiles: progress.acceptedFiles,
              currentFile: progress.currentFile
            });
          }
        }
      : {})
  });
  const processingStartedAt = performance.now();
  execution.onProgress?.({ phase: "discovered", totalFiles: files.length, elapsedMs: processingStartedAt - startedAt });
  const maxResults = request.maxResults ?? 10_000;
  let processedFiles = 0;
  let matchesFound = 0;
  let errorsFound = 0;
  const results = await mapLimit(files, request.concurrency ?? 4, async (file) => {
    const result = await searchFile(file, request, maxResults);
    processedFiles++;
    matchesFound += result.matches.length;
    if (result.error) errorsFound++;
    const now = performance.now();
    execution.onProgress?.({
      phase: "processing",
      processedFiles,
      totalFiles: files.length,
      matches: matchesFound,
      errors: errorsFound,
      currentFile: file,
      elapsedMs: now - startedAt,
      processingElapsedMs: now - processingStartedAt
    });
    return result;
  });

  const totalMatches = results.reduce((sum, result) => sum + result.matches.length, 0);
  let remaining = maxResults;
  const truncated = totalMatches > maxResults;
  for (const result of results) {
    if (result.matches.length > remaining) {
      result.matches = result.matches.slice(0, remaining);
    }
    remaining -= result.matches.length;
    if (remaining <= 0) remaining = 0;
  }

  const response: SearchResponse = {
    query: request,
    results,
    summary: {
      filesScanned: results.length,
      filesMatched: results.filter((result) => result.matches.length > 0).length,
      matches: results.reduce((sum, result) => sum + result.matches.length, 0),
      errors: results.filter((result) => result.error).length,
      truncated
    }
  };
  const completedAt = performance.now();
  execution.onProgress?.({
    phase: "complete",
    processedFiles: response.summary.filesScanned,
    totalFiles: files.length,
    matches: response.summary.matches,
    errors: response.summary.errors,
    elapsedMs: completedAt - startedAt,
    processingElapsedMs: completedAt - processingStartedAt,
    truncated
  });
  return response;
}

async function searchFile(file: string, request: SearchRequest, maximum: number): Promise<FileSearchResult> {
  try {
    const bytes = await fs.readFile(file);
    const document = parseXmlBuffer(file, bytes);
    const candidates = collectCandidates(document, request.scopes, request.xpath, request.namespaces);
    const candidateMap = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    const occurrences = await matchCandidates(candidates, request, maximum);
    const matches: SearchMatch[] = [];
    for (const occurrence of occurrences) {
      const candidate = candidateMap.get(occurrence.candidateId);
      if (!candidate) continue;
      const absoluteOffset = candidate.span.start + (candidate.sourceOffsets?.[occurrence.start] ?? occurrence.start);
      const location = offsetToLineColumn(document.lineStarts, absoluteOffset);
      matches.push({
        id: stableId(file, candidate.id, occurrence.start, occurrence.end),
        candidateId: candidate.id,
        file,
        scope: candidate.scope,
        path: candidate.path,
        line: location.line,
        column: location.column,
        match: occurrence.match,
        startInValue: occurrence.start,
        endInValue: occurrence.end,
        captures: occurrence.captures,
        groups: occurrence.groups,
        context: lineContext(document.source, absoluteOffset),
        candidate
      });
    }
    return { file, document, matches };
  } catch (error) {
    return { file, matches: [], error: error instanceof Error ? error.message : String(error) };
  }
}

function validateRequest(request: SearchRequest): void {
  if (!request.pattern) throw new Error("A non-empty search pattern is required");
  if (request.scopes.length === 0) throw new Error("At least one search scope is required");
  if ((request.maxResults ?? 1) <= 0) throw new Error("maxResults must be greater than zero");
  if ((request.concurrency ?? 1) <= 0) throw new Error("concurrency must be greater than zero");
}

function stableId(file: string, candidate: string, start: number, end: number): string {
  return createHash("sha256").update(`${file}\0${candidate}\0${start}\0${end}`).digest("hex").slice(0, 16);
}

function lineContext(source: string, offset: number): string {
  const start = source.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  const lineEnd = source.indexOf("\n", offset);
  return source.slice(start, lineEnd === -1 ? source.length : lineEnd).replace(/\r$/, "");
}

async function mapLimit<T, U>(values: T[], concurrency: number, mapper: (value: T) => Promise<U>): Promise<U[]> {
  const output = new Array<U>(values.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= values.length) return;
      output[index] = await mapper(values[index] as T);
    }
  });
  await Promise.all(workers);
  return output;
}
