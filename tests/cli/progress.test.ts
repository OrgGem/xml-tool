import { describe, expect, it } from "vitest";
import { CliSearchProgress, formatProgressLine } from "../../src/cli/progress.js";
import type { SearchProgressEvent } from "../../src/core/model.js";

describe("CLI progress", () => {
  it("formats count, percentage, speed, ETA, matches, and errors", () => {
    const event: SearchProgressEvent = {
      phase: "processing",
      processedFiles: 50,
      totalFiles: 200,
      matches: 12,
      errors: 2,
      currentFile: "C:\\projects\\current.xml",
      elapsedMs: 3_000,
      processingElapsedMs: 2_000
    };
    const line = formatProgressLine(event, 3_000);
    expect(line).toContain("50/200 files (25.0%)");
    expect(line).toContain("12 matches");
    expect(line).toContain("2 errors");
    expect(line).toContain("25.0 files/s");
    expect(line).toContain("ETA 6.0s");
    expect(line).toContain("current.xml");
  });

  it("shows discovery liveness counters before the total is known", () => {
    const line = formatProgressLine(
      {
        phase: "discovering",
        elapsedMs: 2_000,
        checkedFiles: 1_250,
        acceptedFiles: 43,
        currentFile: "C:\\projects\\candidate.dat"
      },
      2_000
    );
    expect(line).toContain("1,250 checked");
    expect(line).toContain("43 XML");
    expect(line).toContain("candidate.dat");
  });

  it("renders an animated TTY line and a final newline", () => {
    let now = 1_000;
    const stream = new MemoryStream(true);
    const progress = new CliSearchProgress({ stream, mode: "auto", intervalMs: 16, now: () => now });
    progress.update({ phase: "discovering", elapsedMs: 0 });
    now = 1_500;
    progress.update({ phase: "discovered", totalFiles: 10, elapsedMs: 500 });
    now = 2_000;
    progress.update({
      phase: "processing",
      processedFiles: 5,
      totalFiles: 10,
      matches: 3,
      errors: 0,
      currentFile: "half.xml",
      elapsedMs: 1_000,
      processingElapsedMs: 500
    });
    now = 2_500;
    progress.update({
      phase: "complete",
      processedFiles: 10,
      totalFiles: 10,
      matches: 7,
      errors: 0,
      elapsedMs: 1_500,
      processingElapsedMs: 1_000,
      truncated: false
    });

    const output = stream.output();
    expect(output).toContain("50.0%");
    expect(output).toContain("✓ Done 10/10 files (100%)");
    expect(output.endsWith("\n")).toBe(true);
  });

  it("stays silent for non-TTY auto mode", () => {
    const stream = new MemoryStream(false);
    const progress = new CliSearchProgress({ stream, mode: "auto" });
    progress.update({ phase: "discovering", elapsedMs: 0 });
    progress.update({
      phase: "complete",
      processedFiles: 0,
      totalFiles: 0,
      matches: 0,
      errors: 0,
      elapsedMs: 1,
      processingElapsedMs: 0,
      truncated: false
    });
    expect(stream.output()).toBe("");
  });
});

class MemoryStream {
  readonly chunks: string[] = [];
  readonly columns = 200;

  constructor(readonly isTTY: boolean) {}

  write(chunk: string): void {
    this.chunks.push(chunk);
  }

  output(): string {
    return this.chunks.join("");
  }
}
