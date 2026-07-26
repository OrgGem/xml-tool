import type { SearchRequest, SearchScope } from "../core/model.js";

export interface SearchCliOptions {
  pattern: string;
  regex?: boolean;
  flags?: string;
  ignoreCase?: boolean;
  wholeWord?: boolean;
  scope?: string;
  xpath?: string;
  namespace?: string[];
  include?: string[];
  exclude?: string[];
  contentDetect?: boolean;
  gitignore?: boolean;
  followSymlinks?: boolean;
  maxFileSize?: string;
  maxResults?: string;
  concurrency?: string;
  regexTimeout?: string;
  output?: string;
  color?: boolean;
  progress?: string;
  progressInterval?: string;
}

const VALID_SCOPES = new Set<SearchScope>([
  "element-name",
  "attribute-name",
  "attribute-value",
  "text",
  "cdata",
  "comment",
  "raw"
]);

export function toSearchRequest(paths: string[], options: SearchCliOptions): SearchRequest {
  const scopes = (options.scope ?? "text,attribute-value")
    .split(",")
    .map((scope) => scope.trim())
    .filter(Boolean) as SearchScope[];
  for (const scope of scopes) if (!VALID_SCOPES.has(scope)) throw new Error(`Invalid scope: ${scope}`);

  return {
    paths: paths.length ? paths : [process.cwd()],
    pattern: options.pattern,
    mode: options.regex ? "regex" : "literal",
    scopes,
    ...(options.flags ? { flags: options.flags } : {}),
    ...(options.ignoreCase !== undefined ? { ignoreCase: options.ignoreCase } : {}),
    ...(options.wholeWord !== undefined ? { wholeWord: options.wholeWord } : {}),
    ...(options.xpath ? { xpath: options.xpath } : {}),
    ...(options.namespace?.length ? { namespaces: parseNamespaces(options.namespace) } : {}),
    ...(options.include?.length ? { includes: options.include } : {}),
    ...(options.exclude?.length ? { excludes: options.exclude } : {}),
    ...(options.contentDetect !== undefined ? { contentDetect: options.contentDetect } : {}),
    ...(options.gitignore !== undefined ? { respectGitignore: options.gitignore } : {}),
    ...(options.followSymlinks !== undefined ? { followSymlinks: options.followSymlinks } : {}),
    ...(options.maxFileSize ? { maxFileSize: parsePositiveInteger(options.maxFileSize, "max-file-size") } : {}),
    ...(options.maxResults ? { maxResults: parsePositiveInteger(options.maxResults, "max-results") } : {}),
    ...(options.concurrency ? { concurrency: parsePositiveInteger(options.concurrency, "concurrency") } : {}),
    ...(options.regexTimeout ? { regexTimeoutMs: parsePositiveInteger(options.regexTimeout, "regex-timeout") } : {})
  };
}

export function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

export function parseOutput(value: string | undefined): "human" | "json" | "ndjson" {
  const output = value ?? "human";
  if (output !== "human" && output !== "json" && output !== "ndjson")
    throw new Error(`Invalid output format: ${output}`);
  return output;
}

function parseNamespaces(values: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const value of values) {
    const separator = value.indexOf("=");
    if (separator < 1) throw new Error(`Namespace must use prefix=URI syntax: ${value}`);
    result[value.slice(0, separator)] = value.slice(separator + 1);
  }
  return result;
}

function parsePositiveInteger(value: string, name: string): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new Error(`--${name} must be a positive integer`);
  return parsed;
}
