import { Worker } from "node:worker_threads";
import type { Candidate, SearchRequest } from "../model.js";

export interface MatchOccurrence {
  candidateId: string;
  start: number;
  end: number;
  match: string;
  captures: Array<string | undefined>;
  groups: Record<string, string | undefined>;
}

export async function matchCandidates(
  candidates: Candidate[],
  request: SearchRequest,
  maximum: number
): Promise<MatchOccurrence[]> {
  if (!request.pattern) throw new Error("Search pattern cannot be empty");
  if (request.mode === "literal") return matchLiteral(candidates, request, maximum);
  return matchRegexInWorker(candidates, request, maximum);
}

function matchLiteral(candidates: Candidate[], request: SearchRequest, maximum: number): MatchOccurrence[] {
  const output: MatchOccurrence[] = [];
  const needle = request.ignoreCase ? request.pattern.toLocaleLowerCase() : request.pattern;
  for (const candidate of candidates) {
    const haystack = request.ignoreCase ? candidate.value.toLocaleLowerCase() : candidate.value;
    let cursor = 0;
    while (cursor <= haystack.length - needle.length && output.length < maximum) {
      const found = haystack.indexOf(needle, cursor);
      if (found === -1) break;
      const end = found + needle.length;
      if (!request.wholeWord || isWholeWord(candidate.value, found, end)) {
        output.push({
          candidateId: candidate.id,
          start: found,
          end,
          match: candidate.value.slice(found, end),
          captures: [],
          groups: {}
        });
      }
      cursor = Math.max(end, found + 1);
    }
    if (output.length >= maximum) break;
  }
  return output;
}

async function matchRegexInWorker(
  candidates: Candidate[],
  request: SearchRequest,
  maximum: number
): Promise<MatchOccurrence[]> {
  const flags = normalizeFlags(request.flags ?? "u", request.ignoreCase ?? false);
  const workerData = {
    pattern: request.pattern,
    flags,
    wholeWord: request.wholeWord ?? false,
    maximum,
    candidates: candidates.map(({ id, value }) => ({ id, value }))
  };
  const worker = new Worker(REGEX_WORKER_SOURCE, { eval: true, workerData });
  const timeoutMs = request.regexTimeoutMs ?? 2_000;

  return await new Promise<MatchOccurrence[]>((resolve, reject) => {
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error(`Regex exceeded the ${timeoutMs}ms timeout`));
    }, timeoutMs);
    worker.once("message", (message: { ok: boolean; matches?: MatchOccurrence[]; error?: string }) => {
      clearTimeout(timer);
      void worker.terminate();
      if (message.ok) resolve(message.matches ?? []);
      else reject(new Error(message.error ?? "Regex worker failed"));
    });
    worker.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function normalizeFlags(flags: string, ignoreCase: boolean): string {
  const allowed = new Set(["d", "i", "m", "s", "u", "v"]);
  const normalized = new Set(flags.split(""));
  normalized.delete("g");
  normalized.delete("y");
  if (ignoreCase) normalized.add("i");
  for (const flag of normalized) {
    if (!allowed.has(flag)) throw new Error(`Unsupported regex flag: ${flag}`);
  }
  if (normalized.has("u") && normalized.has("v")) throw new Error("Regex flags 'u' and 'v' cannot be combined");
  return `${[...normalized].join("")}g`;
}

function isWholeWord(value: string, start: number, end: number): boolean {
  const before = start > 0 ? value[start - 1] : undefined;
  const after = end < value.length ? value[end] : undefined;
  const word = /[\p{L}\p{N}_]/u;
  return (!before || !word.test(before)) && (!after || !word.test(after));
}

const REGEX_WORKER_SOURCE = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
const word = /[\p{L}\p{N}_]/u;
const isWholeWord = (value, start, end) => {
  const before = start > 0 ? value[start - 1] : undefined;
  const after = end < value.length ? value[end] : undefined;
  return (!before || !word.test(before)) && (!after || !word.test(after));
};
try {
  const output = [];
  for (const candidate of workerData.candidates) {
    const regex = new RegExp(workerData.pattern, workerData.flags);
    let match;
    while ((match = regex.exec(candidate.value)) !== null && output.length < workerData.maximum) {
      const start = match.index;
      const end = start + match[0].length;
      if (!workerData.wholeWord || isWholeWord(candidate.value, start, end)) {
        output.push({
          candidateId: candidate.id,
          start,
          end,
          match: match[0],
          captures: match.slice(1),
          groups: match.groups || {}
        });
      }
      if (match[0].length === 0) regex.lastIndex++;
    }
    if (output.length >= workerData.maximum) break;
  }
  parentPort.postMessage({ ok: true, matches: output });
} catch (error) {
  parentPort.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
}
`;
