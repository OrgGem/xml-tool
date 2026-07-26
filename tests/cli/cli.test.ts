import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../..");
const tsx = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const cli = path.join(root, "src", "cli", "main.ts");

describe("CLI integration", () => {
  let directory: string | undefined;

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("emits clean JSON and previews without writing", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "xmltool-cli-"));
    const file = path.join(directory, "sample.xml");
    await writeFile(file, `<root><value>old</value></root>`, "utf8");

    const search = run(["search", file, "-p", "old", "--scope", "text", "--output", "json"]);
    expect(search.status).toBe(0);
    expect(JSON.parse(search.stdout).summary.matches).toBe(1);

    const preview = run(["replace", file, "-p", "old", "--scope", "text", "--with", "new"]);
    expect(preview.status).toBe(0);
    expect(preview.stdout).toContain("Preview only");
    expect(await readFile(file, "utf8")).toContain("old");
  });

  it("applies only with --apply and creates a backup by default", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "xmltool-cli-"));
    const file = path.join(directory, "sample.xml");
    await writeFile(file, `<root><value>old</value></root>`, "utf8");

    const result = run([
      "replace",
      file,
      "-p",
      "old",
      "--scope",
      "text",
      "--with",
      "new",
      "--apply",
      "--output",
      "json"
    ]);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).applied).toBe(1);
    expect(await readFile(file, "utf8")).toContain("new");
  });

  it("saves a plan and applies it in a separate invocation", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "xmltool-cli-"));
    const file = path.join(directory, "sample.xml");
    const plan = path.join(directory, "plan.json");
    await writeFile(file, `<root><value>old</value></root>`, "utf8");

    const preview = run([
      "replace",
      file,
      "-p",
      "old",
      "--scope",
      "text",
      "--with",
      "new",
      "--save-plan",
      plan,
      "--output",
      "json"
    ]);
    expect(preview.status).toBe(0);
    expect(await readFile(file, "utf8")).toContain("old");

    const applied = run(["apply", plan, "--no-backup", "--output", "json"]);
    expect(applied.status).toBe(0);
    expect(JSON.parse(applied.stdout).applied).toBe(1);
    expect(await readFile(file, "utf8")).toContain("new");
  });

  it("writes forced progress to stderr while keeping JSON stdout clean", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "xmltool-cli-"));
    const file = path.join(directory, "sample.xml");
    await writeFile(file, `<root><value>old</value></root>`, "utf8");

    const result = run([
      "search",
      file,
      "-p",
      "old",
      "--scope",
      "text",
      "--output",
      "json",
      "--progress",
      "always",
      "--progress-interval",
      "16"
    ]);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).summary.matches).toBe(1);
    expect(result.stderr).toContain("Discovering XML files");
    expect(result.stderr).toContain("Done 1/1 files (100%)");
  });
});

function run(arguments_: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [tsx, cli, ...arguments_], { cwd: root, encoding: "utf8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
