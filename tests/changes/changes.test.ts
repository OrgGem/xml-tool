import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyChangePlan } from "../../src/core/changes/apply.js";
import { createDeletePlan, createReplacePlan } from "../../src/core/changes/plan.js";
import { searchXml } from "../../src/core/search.js";
import { encodeXmlText } from "../../src/core/xml/encoding.js";

describe("change planning and apply", () => {
  let directory: string;
  let file: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "xmltool-change-"));
    file = path.join(directory, "sample.xml");
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("replaces only the selected value and supports capture expansion", async () => {
    const original = `<root>\r\n  <item code='old-42'>Keep &amp; preserve</item>\r\n</root>\r\n`;
    await writeFile(file, original, "utf8");
    const response = await searchXml({
      paths: [file],
      pattern: "old-(\\d+)",
      mode: "regex",
      scopes: ["attribute-value"]
    });
    const plan = createReplacePlan(response, "new-$1");

    expect(plan.files).toHaveLength(1);
    expect(plan.files[0]?.updatedSource).toBe(original.replace("old-42", "new-42"));
    expect(plan.files[0]?.diff).toContain("new-42");
  });

  it("renames both opening and closing element names", async () => {
    await writeFile(file, `<root><old-name>value</old-name></root>`, "utf8");
    const response = await searchXml({
      paths: [file],
      pattern: "old",
      mode: "literal",
      scopes: ["element-name"]
    });
    const plan = createReplacePlan(response, "new");
    expect(plan.files[0]?.updatedSource).toBe(`<root><new-name>value</new-name></root>`);
  });

  it("deletes an attribute explicitly without disturbing surrounding markup", async () => {
    await writeFile(file, `<root><item id="remove" keep='yes'/></root>`, "utf8");
    const response = await searchXml({
      paths: [file],
      pattern: "remove",
      mode: "literal",
      scopes: ["attribute-value"]
    });
    const plan = createDeletePlan(response, "attribute");
    expect(plan.files[0]?.updatedSource).toBe(`<root><item keep='yes'/></root>`);
  });

  it("deduplicates nested node deletions", async () => {
    await writeFile(file, `<root><group><item>remove</item><item>remove</item></group></root>`, "utf8");
    const response = await searchXml({
      paths: [file],
      pattern: "remove",
      mode: "literal",
      scopes: ["text"],
      xpath: "//group"
    });
    const plan = createDeletePlan(response, "node");
    expect(plan.files[0]?.updatedSource).toBe(`<root><group></group></root>`);
  });

  it("unwraps an element while preserving its children", async () => {
    await writeFile(file, `<root><wrapper class="old"><first/><second>keep</second></wrapper></root>`, "utf8");
    const response = await searchXml({
      paths: [file],
      pattern: "wrapper",
      mode: "literal",
      scopes: ["element-name"]
    });
    const plan = createDeletePlan(response, "unwrap");
    expect(plan.files[0]?.updatedSource).toBe(`<root><first/><second>keep</second></root>`);
  });

  it("applies atomically with backup and rejects a stale plan", async () => {
    await writeFile(file, `<root><value>old</value></root>`, "utf8");
    const response = await searchXml({
      paths: [file],
      pattern: "old",
      mode: "literal",
      scopes: ["text"]
    });
    const plan = createReplacePlan(response, "new");
    const report = await applyChangePlan(plan, { backup: true });

    expect(report.applied).toBe(1);
    expect(await readFile(file, "utf8")).toContain("new");
    const backup = (await readdir(directory)).find((name) => name.includes("xmltool-backup"));
    expect(backup).toBeTruthy();
    expect(await readFile(path.join(directory, backup as string), "utf8")).toBe(`<root><value>old</value></root>`);

    const stale = await applyChangePlan(plan, { backup: false });
    expect(stale.conflicts).toBe(1);
    expect(await readFile(file, "utf8")).toContain("new");
  });

  it("escapes replacement text while leaving unrelated entities untouched", async () => {
    const source = `<root><first>old</first><second>A &amp; B</second></root>`;
    await writeFile(file, source, "utf8");
    const response = await searchXml({ paths: [file], pattern: "old", mode: "literal", scopes: ["text"] });
    const plan = createReplacePlan(response, `<new & safe>`);
    expect(plan.files[0]?.updatedSource).toBe(
      `<root><first>&lt;new &amp; safe&gt;</first><second>A &amp; B</second></root>`
    );
  });

  it("keeps a batch unchanged when any file is stale", async () => {
    const second = path.join(directory, "second.xml");
    await writeFile(file, `<root>old</root>`, "utf8");
    await writeFile(second, `<root>old</root>`, "utf8");
    const response = await searchXml({ paths: [file, second], pattern: "old", mode: "literal", scopes: ["text"] });
    const plan = createReplacePlan(response, "new");
    await writeFile(second, `<root>changed elsewhere</root>`, "utf8");

    const report = await applyChangePlan(plan, { backup: false });
    expect(report.applied).toBe(0);
    expect(report.conflicts).toBe(1);
    expect(await readFile(file, "utf8")).toBe(`<root>old</root>`);
  });

  it("preserves UTF-16 LE and BOM during mutation", async () => {
    await writeFile(file, encodeXmlText(`<?xml version="1.0" encoding="UTF-16"?><root>old</root>`, "utf16le"));
    const response = await searchXml({ paths: [file], pattern: "old", mode: "literal", scopes: ["text"] });
    const report = await applyChangePlan(createReplacePlan(response, "new"), { backup: false });
    const bytes = await readFile(file);
    expect(report.applied).toBe(1);
    expect([...bytes.subarray(0, 2)]).toEqual([0xff, 0xfe]);
    expect(new TextDecoder("utf-16le").decode(bytes.subarray(2))).toContain("new");
  });

  it("refuses to plan mutations when any discovered XML is invalid", async () => {
    const invalid = path.join(directory, "invalid.xml");
    await writeFile(file, `<root>old</root>`, "utf8");
    await writeFile(invalid, `<root>`, "utf8");
    const response = await searchXml({ paths: [directory], pattern: "old", mode: "literal", scopes: ["text"] });
    expect(() => createReplacePlan(response, "new")).toThrow("failed to parse");
  });
});
