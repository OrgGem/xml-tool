import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { executeRule, loadRuleFile } from "../../src/core/rules.js";

describe("structured YAML rules", () => {
  let directory: string | undefined;

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("combines XML structure and nested all/any/not keyword conditions", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "xmltool-rule-"));
    const xml = path.join(directory, "items.xml");
    const ruleFile = path.join(directory, "rule.yaml");
    await writeFile(
      xml,
      `<root>
  <item status="old" keep="false"><name>Legacy API</name><note>deprecated</note></item>
  <item status="old" keep="true"><name>Legacy API</name><note>deprecated</note></item>
  <item status="new" keep="false"><name>Modern</name><note>deprecated</note></item>
</root>`,
      "utf8"
    );
    await writeFile(
      ruleFile,
      `version: 1
paths:
  - ${JSON.stringify(xml)}
select:
  xpath: //item
  scopes: [text]
  pattern: deprecated
where:
  all:
    - scope: attribute-value
      attribute: status
      equals: old
    - any:
        - scope: text
          element: name
          keyword: Legacy
        - scope: text
          keyword: unsupported
    - not:
        scope: attribute-value
        attribute: keep
        equals: "true"
action:
  type: replace
  with: supported
`,
      "utf8"
    );

    const execution = await executeRule(await loadRuleFile(ruleFile));
    expect(execution.response.summary.matches).toBe(1);
    expect(execution.plan?.files[0]?.updatedSource.match(/supported/g)).toHaveLength(1);
    expect(execution.plan?.files[0]?.updatedSource.match(/deprecated/g)).toHaveLength(2);
  });
});
