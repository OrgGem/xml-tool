import path from "node:path";
import type { SearchProgressEvent } from "../core/model.js";

export type ProgressMode = "auto" | "always" | "never";

export interface ProgressStream {
  readonly isTTY?: boolean;
  readonly columns?: number;
  write(chunk: string): unknown;
}

export interface CliProgressOptions {
  stream: ProgressStream;
  mode: ProgressMode;
  intervalMs?: number;
  now?: () => number;
}

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export class CliSearchProgress {
  private readonly stream: ProgressStream;
  private readonly enabled: boolean;
  private readonly interactive: boolean;
  private readonly intervalMs: number;
  private readonly now: () => number;
  private latest?: SearchProgressEvent;
  private timer: NodeJS.Timeout | undefined;
  private startedAt = 0;
  private lastRenderAt = Number.NEGATIVE_INFINITY;
  private spinnerIndex = 0;
  private finished = false;

  constructor(options: CliProgressOptions) {
    this.stream = options.stream;
    this.interactive = options.stream.isTTY === true;
    this.enabled = options.mode === "always" || (options.mode === "auto" && this.interactive);
    this.intervalMs = Math.max(16, options.intervalMs ?? 100);
    this.now = options.now ?? Date.now;
  }

  update(event: SearchProgressEvent): void {
    if (!this.enabled || this.finished) return;
    if (this.startedAt === 0) this.startedAt = this.now();
    this.latest = event;

    if (event.phase === "discovering") {
      if (!this.timer) {
        this.render(true);
        this.startTimer();
      } else if (this.now() - this.lastRenderAt >= this.intervalMs) {
        this.render();
      }
    } else if (event.phase === "discovered") {
      this.render(true);
    } else if (event.phase === "complete") {
      this.finished = true;
      this.stopTimer();
      this.render(true, true);
    } else if (this.now() - this.lastRenderAt >= this.intervalMs) {
      this.render();
    }
  }

  fail(message: string): void {
    if (!this.enabled || this.finished) return;
    this.finished = true;
    this.stopTimer();
    const elapsedMs = this.startedAt === 0 ? 0 : this.now() - this.startedAt;
    this.writeLine(`✗ Search failed after ${formatDuration(elapsedMs)}: ${message}`, true);
  }

  stop(): void {
    this.stopTimer();
  }

  private startTimer(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (!this.latest || this.finished) return;
      if (this.interactive || this.now() - this.lastRenderAt >= Math.max(1_000, this.intervalMs)) this.render();
    }, this.intervalMs);
    this.timer.unref();
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private render(force = false, final = false): void {
    if (!this.latest) return;
    const now = this.now();
    if (!force && now - this.lastRenderAt < this.intervalMs) return;
    const wallElapsedMs = Math.max(this.latest.elapsedMs, now - this.startedAt);
    const line = formatProgressLine(this.latest, wallElapsedMs, this.spinnerIndex++);
    this.lastRenderAt = now;
    this.writeLine(line, final);
  }

  private writeLine(line: string, final: boolean): void {
    const fitted = fitLine(line, this.stream.columns ?? 120);
    if (this.interactive) this.stream.write(`\r\u001B[2K${fitted}${final ? "\n" : ""}`);
    else this.stream.write(`${fitted}\n`);
  }
}

export function formatProgressLine(event: SearchProgressEvent, wallElapsedMs: number, spinnerIndex = 0): string {
  if (event.phase === "discovering") {
    const count =
      event.checkedFiles === undefined
        ? ""
        : ` | ${formatInteger(event.checkedFiles)} checked | ${formatInteger(event.acceptedFiles ?? 0)} XML`;
    const current = event.currentFile ? ` | ${path.basename(event.currentFile)}` : "";
    return `${SPINNER[spinnerIndex % SPINNER.length]} Discovering XML files… ${formatDuration(wallElapsedMs)}${count}${current}`;
  }
  if (event.phase === "discovered") {
    return `${SPINNER[spinnerIndex % SPINNER.length]} Found ${formatInteger(event.totalFiles)} XML file(s); preparing workers… ${formatDuration(event.elapsedMs)}`;
  }
  if (event.phase === "complete") {
    return `✓ Done ${formatInteger(event.processedFiles)}/${formatInteger(event.totalFiles)} files (100%) | ${formatInteger(event.matches)} matches | ${formatInteger(event.errors)} errors | ${formatDuration(event.elapsedMs)}${event.truncated ? " | results truncated" : ""}`;
  }

  const percent = event.totalFiles === 0 ? 100 : (event.processedFiles / event.totalFiles) * 100;
  const rate = event.processingElapsedMs > 0 ? event.processedFiles / (event.processingElapsedMs / 1_000) : 0;
  const remaining = Math.max(0, event.totalFiles - event.processedFiles);
  const eta = rate > 0 ? formatDuration((remaining / rate) * 1_000) : "calculating";
  const current = path.basename(event.currentFile);
  return `${SPINNER[spinnerIndex % SPINNER.length]} Processing ${formatInteger(event.processedFiles)}/${formatInteger(event.totalFiles)} files (${percent.toFixed(1)}%) | ${formatInteger(event.matches)} matches | ${formatInteger(event.errors)} errors | ${rate.toFixed(1)} files/s | ETA ${eta} | ${current}`;
}

export function parseProgressMode(value: string | undefined): ProgressMode {
  const mode = value ?? "auto";
  if (mode === "auto" || mode === "always" || mode === "never") return mode;
  throw new Error(`Invalid progress mode: ${mode}; expected auto, always, or never`);
}

function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, milliseconds) / 1_000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  return `${minutes}m ${String(remainingSeconds).padStart(2, "0")}s`;
}

function formatInteger(value: number): string {
  return new Intl.NumberFormat("en-US").format(value);
}

function fitLine(value: string, columns: number): string {
  const width = Math.max(20, columns - 1);
  return value.length <= width ? value : `${value.slice(0, width - 1)}…`;
}
