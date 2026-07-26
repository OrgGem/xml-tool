import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { render } from "ink-testing-library";
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { XmlToolTui } from "../../src/tui/app.js";

describe("TUI", () => {
  let directory: string | undefined;

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("renders the search screen and accepts typed input", async () => {
    const view = render(React.createElement(XmlToolTui, { paths: ["C:\\work\\xml"] }));
    expect(view.lastFrame()).toContain("xmltool");
    expect(view.lastFrame()).toContain("Mode: literal");

    view.stdin.write("Legacy");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(view.lastFrame()).toContain("Legacy");
    view.unmount();
  });

  it("runs a search and renders the three result panes", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "xmltool-tui-"));
    await writeFile(path.join(directory, "sample.xml"), `<root><value>old</value></root>`, "utf8");
    const view = render(React.createElement(XmlToolTui, { paths: [directory] }));
    view.stdin.write("old");
    await new Promise((resolve) => setTimeout(resolve, 20));
    view.stdin.write("\r");

    await waitFor(() => view.lastFrame()?.includes("Matches") === true);
    expect(view.lastFrame()).toContain("Files");
    expect(view.lastFrame()).toContain("Context");
    expect(view.lastFrame()).toContain("/root[1]/value[1]/text()[1]");
    view.unmount();
  });
});

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for TUI update");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
