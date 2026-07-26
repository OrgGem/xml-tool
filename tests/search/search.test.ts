import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SearchProgressEvent } from "../../src/core/model.js";
import { searchXml } from "../../src/core/search.js";

describe("XML search", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "xmltool-search-"));
    await writeFile(
      path.join(directory, "sample.xml"),
      `<?xml version="1.0"?>\n<root><item id="item-42">Hello world</item><item id="item-7">Other</item></root>`,
      "utf8"
    );
    await writeFile(path.join(directory, "project.csproj"), `<Project><Version>1.2.3</Version></Project>`, "utf8");
    await writeFile(path.join(directory, "unknown.data"), `<catalog><title>Hello world</title></catalog>`, "utf8");
    await writeFile(path.join(directory, "_uploads.txt"), "<root>\n  <item/>\n</unexpected>", "utf8");
    await writeFile(path.join(directory, "broken.xml"), `<root>`, "utf8");
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("discovers XML by extension and content, then returns deterministic locations", async () => {
    const response = await searchXml({
      paths: [directory],
      pattern: "Hello",
      mode: "literal",
      scopes: ["text"]
    });

    expect(response.summary.filesScanned).toBe(4);
    expect(response.summary.filesMatched).toBe(2);
    expect(response.summary.matches).toBe(2);
    expect(response.summary.errors).toBe(1);
    expect(response.results.flatMap((result) => result.matches).map((match) => match.line)).toEqual([2, 1]);
  });

  it("supports XPath filtering and attribute scopes", async () => {
    const response = await searchXml({
      paths: [path.join(directory, "sample.xml")],
      pattern: "item-",
      mode: "literal",
      scopes: ["attribute-value"],
      xpath: "//item[@id='item-42']"
    });

    expect(response.summary.matches).toBe(1);
    expect(response.results[0]?.matches[0]?.path).toBe("/root[1]/item[1]/@id");
  });

  it("uses JavaScript regex features inside a time-limited worker", async () => {
    const response = await searchXml({
      paths: [path.join(directory, "sample.xml")],
      pattern: "(?<=item-)\\d+",
      mode: "regex",
      flags: "u",
      scopes: ["attribute-value"]
    });

    expect(response.results[0]?.matches.map((match) => match.match)).toEqual(["42", "7"]);
  });

  it("supports namespace mappings in XPath", async () => {
    const file = path.join(directory, "namespaced.xml");
    await writeFile(file, `<n:root xmlns:n="urn:test"><n:item code="old"/></n:root>`, "utf8");
    const response = await searchXml({
      paths: [file],
      pattern: "old",
      mode: "literal",
      scopes: ["attribute-value"],
      xpath: "//n:item",
      namespaces: { n: "urn:test" }
    });
    expect(response.summary.matches).toBe(1);
  });

  it("reports source columns correctly when decoded entities precede a match", async () => {
    const file = path.join(directory, "entities.xml");
    await writeFile(file, `<root>A &amp; B target</root>`, "utf8");
    const response = await searchXml({
      paths: [file],
      pattern: "target",
      mode: "literal",
      scopes: ["text"]
    });
    expect(response.results[0]?.matches[0]?.column).toBe(17);
  });

  it("terminates a pathological regex instead of blocking the process", async () => {
    const file = path.join(directory, "redos.xml");
    await writeFile(file, `<root>${"a".repeat(20_000)}!</root>`, "utf8");
    const response = await searchXml({
      paths: [file],
      pattern: "(a+)+$",
      mode: "regex",
      scopes: ["text"],
      regexTimeoutMs: 100
    });
    expect(response.summary.errors).toBe(1);
    expect(response.results[0]?.error).toContain("timeout");
  });

  it("reports discovery, per-file counts, matches, errors, and completion", async () => {
    const events: SearchProgressEvent[] = [];
    const response = await searchXml(
      {
        paths: [path.join(directory, "sample.xml"), path.join(directory, "broken.xml")],
        pattern: "Hello",
        mode: "literal",
        scopes: ["text"]
      },
      { onProgress: (event) => events.push(event) }
    );

    expect(events[0]?.phase).toBe("discovering");
    expect(events.some((event) => event.phase === "discovered" && event.totalFiles === 2)).toBe(true);
    expect(events.at(-1)?.phase).toBe("complete");
    const discovery = events.filter((event) => event.phase === "discovering").at(-1);
    expect(discovery).toMatchObject({ checkedFiles: 2, acceptedFiles: 2 });
    const processing = events.filter((event) => event.phase === "processing");
    expect(processing.map((event) => event.processedFiles).sort((left, right) => left - right)).toEqual([1, 2]);
    const complete = events.at(-1);
    expect(complete).toMatchObject({ phase: "complete", processedFiles: 2, matches: 1, errors: 1 });
    expect(response.summary).toMatchObject({ filesScanned: 2, matches: 1, errors: 1 });
  });
});
