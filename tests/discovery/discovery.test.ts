import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discoverXmlFiles } from "../../src/core/discovery/files.js";

describe("file discovery", () => {
  let directory: string | undefined;

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("respects gitignore and detects XML content with unknown extensions", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "xmltool-discovery-"));
    await mkdir(path.join(directory, "ignored"));
    await writeFile(path.join(directory, ".gitignore"), "ignored/\n", "utf8");
    await writeFile(path.join(directory, "document.custom"), "  <root/>", "utf8");
    await writeFile(path.join(directory, "plain.txt"), "not XML", "utf8");
    await writeFile(path.join(directory, "_uploads.txt"), "<root>\n  <item/>\n</unexpected>", "utf8");
    await writeFile(path.join(directory, "ignored", "hidden.xml"), "<root/>", "utf8");

    const files = await discoverXmlFiles([directory]);
    expect(files.map((file) => path.basename(file))).toEqual(["document.custom"]);
  });

  it("still accepts malformed known XML extensions so callers can report parse errors", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "xmltool-discovery-"));
    await writeFile(path.join(directory, "broken.xml"), "<root>", "utf8");

    const files = await discoverXmlFiles([directory]);
    expect(files.map((file) => path.basename(file))).toEqual(["broken.xml"]);
  });

  it("keeps explicitly supplied files even when their extension is unknown", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "xmltool-discovery-"));
    const file = path.join(directory, "broken.data");
    await writeFile(file, "<root>", "utf8");

    const files = await discoverXmlFiles([file]);
    expect(files).toEqual([path.resolve(file)]);
  });
});
