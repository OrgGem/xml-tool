export interface Span {
  start: number;
  end: number;
}

export type XmlEncoding = "utf8" | "utf8-bom" | "utf16le" | "utf16be";

export type XmlNodeKind = "document" | "element" | "text" | "cdata" | "comment" | "processing-instruction" | "doctype";

export interface XmlNodeBase {
  id: number;
  kind: XmlNodeKind;
  span: Span;
  parent?: XmlDocumentNode | XmlElementNode;
}

export interface XmlDocumentNode extends XmlNodeBase {
  kind: "document";
  children: XmlChildNode[];
}

export interface XmlAttribute {
  id: number;
  kind: "attribute";
  name: string;
  nameSpan: Span;
  valueSpan: Span;
  span: Span;
  deleteSpan: Span;
  quote: '"' | "'";
  parent: XmlElementNode;
}

export interface XmlElementNode extends XmlNodeBase {
  kind: "element";
  name: string;
  nameSpan: Span;
  startTagSpan: Span;
  closeNameSpan?: Span;
  closeTagSpan?: Span;
  attributes: XmlAttribute[];
  children: XmlChildNode[];
  selfClosing: boolean;
}

export interface XmlTextNode extends XmlNodeBase {
  kind: "text";
}

export interface XmlCdataNode extends XmlNodeBase {
  kind: "cdata";
  contentSpan: Span;
}

export interface XmlCommentNode extends XmlNodeBase {
  kind: "comment";
  contentSpan: Span;
}

export interface XmlProcessingInstructionNode extends XmlNodeBase {
  kind: "processing-instruction";
  contentSpan: Span;
}

export interface XmlDoctypeNode extends XmlNodeBase {
  kind: "doctype";
}

export type XmlChildNode =
  | XmlElementNode
  | XmlTextNode
  | XmlCdataNode
  | XmlCommentNode
  | XmlProcessingInstructionNode
  | XmlDoctypeNode;

export interface ParsedXmlDocument {
  path: string;
  source: string;
  originalBytes: Buffer;
  encoding: XmlEncoding;
  document: XmlDocumentNode;
  root: XmlElementNode;
  lineStarts: number[];
  nodesById: Map<number, XmlChildNode | XmlAttribute | XmlDocumentNode>;
}

export type SearchScope = "element-name" | "attribute-name" | "attribute-value" | "text" | "cdata" | "comment" | "raw";

export interface Candidate {
  id: string;
  scope: SearchScope;
  span: Span;
  rawValue: string;
  value: string;
  sourceOffsets?: number[];
  node: XmlChildNode | XmlAttribute | XmlDocumentNode;
  path: string;
}

export interface SearchMatch {
  id: string;
  candidateId: string;
  file: string;
  scope: SearchScope;
  path: string;
  line: number;
  column: number;
  match: string;
  startInValue: number;
  endInValue: number;
  captures: Array<string | undefined>;
  groups: Record<string, string | undefined>;
  context: string;
  candidate: Candidate;
}

export interface FileSearchResult {
  file: string;
  document?: ParsedXmlDocument;
  matches: SearchMatch[];
  error?: string;
}

export interface SearchSummary {
  filesScanned: number;
  filesMatched: number;
  matches: number;
  errors: number;
  truncated: boolean;
}

export interface SearchResponse {
  query: SearchRequest;
  results: FileSearchResult[];
  summary: SearchSummary;
}

export interface SearchRequest {
  paths: string[];
  pattern: string;
  mode: "literal" | "regex";
  flags?: string;
  ignoreCase?: boolean;
  wholeWord?: boolean;
  scopes: SearchScope[];
  xpath?: string;
  namespaces?: Record<string, string>;
  includes?: string[];
  excludes?: string[];
  contentDetect?: boolean;
  respectGitignore?: boolean;
  followSymlinks?: boolean;
  maxFileSize?: number;
  maxResults?: number;
  concurrency?: number;
  regexTimeoutMs?: number;
}

export type SearchProgressEvent =
  | {
      phase: "discovering";
      elapsedMs: number;
      checkedFiles?: number;
      acceptedFiles?: number;
      currentFile?: string;
    }
  | {
      phase: "discovered";
      totalFiles: number;
      elapsedMs: number;
    }
  | {
      phase: "processing";
      processedFiles: number;
      totalFiles: number;
      matches: number;
      errors: number;
      currentFile: string;
      elapsedMs: number;
      processingElapsedMs: number;
    }
  | {
      phase: "complete";
      processedFiles: number;
      totalFiles: number;
      matches: number;
      errors: number;
      elapsedMs: number;
      processingElapsedMs: number;
      truncated: boolean;
    };

export interface SearchExecutionOptions {
  onProgress?: (event: SearchProgressEvent) => void;
}

export interface TextEdit {
  start: number;
  end: number;
  replacement: string;
  reason: string;
  matchIds: string[];
}

export interface FileChange {
  file: string;
  originalHash: string;
  originalSource: string;
  updatedSource: string;
  encoding: XmlEncoding;
  edits: TextEdit[];
  diff: string;
}

export interface ChangePlan {
  version: 1;
  id: string;
  createdAt: string;
  action: "replace" | "delete";
  files: FileChange[];
  matches: number;
  replacement?: string;
  deleteTarget?: DeleteTarget;
}

export type DeleteTarget = "match" | "value" | "attribute" | "node" | "unwrap";

export interface ApplyOptions {
  backup: boolean;
  backupDirectory?: string;
}

export interface ApplyFileResult {
  file: string;
  status: "applied" | "skipped" | "conflict" | "error";
  backup?: string;
  error?: string;
}

export interface ApplyReport {
  planId: string;
  applied: number;
  conflicts: number;
  errors: number;
  files: ApplyFileResult[];
}
