import { promises as fs } from "node:fs";
import path from "node:path";
import fg from "fast-glob";
import ignore, { type Ignore } from "ignore";
import { parseXmlBuffer } from "../xml/parser.js";

const DEFAULT_EXCLUDES = ["**/.git/**", "**/node_modules/**", "**/dist/**", "**/coverage/**", "**/.xmltool/**"];

const XML_EXTENSIONS = new Set([
  ".xml",
  ".xaml",
  ".csproj",
  ".fsproj",
  ".vbproj",
  ".props",
  ".targets",
  ".config",
  ".svg",
  ".xsd",
  ".xsl",
  ".xslt",
  ".resx",
  ".nuspec",
  ".plist",
  ".pom"
]);

export interface DiscoveryOptions {
  includes?: string[];
  excludes?: string[];
  contentDetect?: boolean;
  respectGitignore?: boolean;
  followSymlinks?: boolean;
  maxFileSize?: number;
  onProgress?: (progress: DiscoveryProgress) => void;
}

export interface DiscoveryProgress {
  checkedFiles: number;
  acceptedFiles: number;
  currentFile: string;
}

export async function discoverXmlFiles(inputPaths: string[], options: DiscoveryOptions = {}): Promise<string[]> {
  const requested = inputPaths.length > 0 ? inputPaths : [process.cwd()];
  const candidates = new Set<string>();
  const explicitFiles = new Set<string>();

  for (const input of requested) {
    if (hasGlobMagic(input)) {
      const matches = await fg(input, {
        absolute: true,
        onlyFiles: true,
        dot: true,
        followSymbolicLinks: options.followSymlinks ?? false,
        ignore: [...DEFAULT_EXCLUDES, ...(options.excludes ?? [])]
      });
      for (const file of matches) candidates.add(path.resolve(file));
      continue;
    }

    const resolved = path.resolve(input);
    const stat = await fs.stat(resolved).catch(() => undefined);
    if (!stat) throw new Error(`Path does not exist: ${input}`);
    if (stat.isFile()) {
      candidates.add(resolved);
      explicitFiles.add(resolved);
      continue;
    }
    if (!stat.isDirectory()) continue;

    const matches = await fg(options.includes?.length ? options.includes : ["**/*"], {
      cwd: resolved,
      absolute: true,
      onlyFiles: true,
      dot: true,
      followSymbolicLinks: options.followSymlinks ?? false,
      ignore: [...DEFAULT_EXCLUDES, ...(options.excludes ?? [])]
    });
    const gitignore = options.respectGitignore === false ? undefined : await loadGitignore(resolved);
    for (const file of matches) {
      const absolute = path.resolve(file);
      const relative = normalizePath(path.relative(resolved, absolute));
      if (!gitignore?.ignores(relative)) candidates.add(absolute);
    }
  }

  const accepted: string[] = [];
  let checkedFiles = 0;
  for (const file of candidates) {
    const stat = await fs.stat(file).catch(() => undefined);
    if (stat?.isFile() && stat.size <= (options.maxFileSize ?? 64 * 1024 * 1024)) {
      if (explicitFiles.has(file) || XML_EXTENSIONS.has(path.extname(file).toLowerCase())) {
        accepted.push(file);
      } else if (options.contentDetect !== false && (await looksLikeXml(file))) {
        accepted.push(file);
      }
    }
    checkedFiles++;
    options.onProgress?.({ checkedFiles, acceptedFiles: accepted.length, currentFile: file });
  }

  return accepted.sort((left, right) => left.localeCompare(right, "en", { sensitivity: "base" }));
}

async function loadGitignore(directory: string): Promise<Ignore | undefined> {
  const file = path.join(directory, ".gitignore");
  const content = await fs.readFile(file, "utf8").catch(() => undefined);
  return content === undefined ? undefined : ignore().add(content);
}

async function looksLikeXml(file: string): Promise<boolean> {
  try {
    const head = await readHeader(file);
    const hasUtf16Bom =
      head.length >= 2 && ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff));
    if (!hasUtf16Bom) {
      if (head.includes(0)) return false;
      const text = head
        .toString("utf8")
        .replace(/^\uFEFF/, "")
        .trimStart();
      if (!/^(?:<\?xml\b|<!--|<!DOCTYPE\b|<[A-Za-z_:])/i.test(text)) return false;
    }

    // An unknown extension is only accepted when the complete file is valid XML.
    // This avoids reporting parser errors for text files that merely start with a
    // tag-like line, while still supporting valid XML in custom extensions.
    parseXmlBuffer(file, await fs.readFile(file));
    return true;
  } catch {
    return false;
  }
}

async function readHeader(file: string): Promise<Buffer> {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(8192);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function hasGlobMagic(value: string): boolean {
  return /[*?{}[\]]/.test(value);
}

function normalizePath(value: string): string {
  return value.replaceAll("\\", "/");
}
