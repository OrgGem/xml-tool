import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { validateXmlFiles } from "../../src/core/validate.js";

describe("XML validation", () => {
  let directory: string | undefined;

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("reports valid and invalid discovered documents independently", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "xmltool-validation-"));
    await writeFile(path.join(directory, "good.xml"), `<root/>`, "utf8");
    await writeFile(path.join(directory, "bad.xml"), `<root>`, "utf8");
    const results = await validateXmlFiles([directory]);
    expect(results.map(({ valid }) => valid)).toEqual([false, true]);
    expect(results[0]?.error).toBeTruthy();
  });
});
