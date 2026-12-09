/**
 * --top limits displayed rows without changing project totals or upgrade advice.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { emptyBaseline } from "../src/baseline.js";
import { judge } from "../src/judge.js";
import { parseNpmAudit } from "../src/ingest/npm-audit.js";
import { renderHuman, renderJson } from "../src/report.js";
import { renderSarif } from "../src/sarif.js";

const findings = parseNpmAudit(
  readFileSync(fileURLToPath(new URL("./fixtures/npm-audit.json", import.meta.url)), "utf8"),
);

const all = judge(findings, { baseline: emptyBaseline() });
const capped = judge(findings, { baseline: emptyBaseline(), top: 1 });

describe("--top", () => {
  it("does not change how many findings are outstanding", () => {
    expect(capped.applied.fresh.length).toBe(all.applied.fresh.length);
    expect(capped.fixNow.length).toBe(1);
  });

  it("does not change the reduction percentage", () => {
    const percent = (text: string) => /\((\d+)% fewer listed\)/.exec(text)?.[1];

    expect(percent(renderHuman(capped, false))).toBe(percent(renderHuman(all, false)));
  });

  it("says the real number first and the shown number second", () => {
    const text = renderHuman(capped, false);

    expect(text).toContain(`findings to review: ${all.applied.fresh.length} (top 1 shown)`);
    expect(text).toContain("showing 1");
  });

  it("keeps the remediation advice about the whole project", () => {
    const cappedJson = JSON.parse(renderJson(capped));
    const allJson = JSON.parse(renderJson(all));

    // One upgrade below the cutoff is still an upgrade worth naming.
    expect(cappedJson.upgrades).toEqual(allJson.upgrades);
    expect(cappedJson.transitiveFixes).toEqual(allJson.transitiveFixes);
  });

  it("reports both counts in JSON so a consumer cannot confuse them", () => {
    const json = JSON.parse(renderJson(capped));

    expect(json.summary.fixNow).toBe(all.applied.fresh.length);
    expect(json.summary.shown).toBe(1);
    expect(json.fixNow).toHaveLength(1);
  });
});

const cappedTwo = judge(findings, { baseline: emptyBaseline(), top: 2 });

describe("possibleDuplicates truncation", () => {
  // With top: 2 the first retained row names a related fingerprint that --top
  // cut from the output, so removing the renderer filtering makes these fail.
  const retainedFingerprints = () =>
    new Set(cappedTwo.fixNow.map((entry) => entry.finding.fingerprint));

  const danglingReferences = () => {
    const retained = retainedFingerprints();
    return cappedTwo.fixNow.flatMap((entry) =>
      entry.finding.relatedTo.filter((fingerprint) => !retained.has(fingerprint)),
    );
  };

  it("drops possibleDuplicates references that point outside the truncated set", () => {
    const dangling = danglingReferences();
    expect(dangling.length).toBeGreaterThan(0);

    const json = JSON.parse(renderJson(cappedTwo));
    const returnedFingerprints = new Set(json.fixNow.map((f: any) => f.fingerprint));

    for (const row of json.fixNow) {
      for (const dup of row.possibleDuplicates) {
        expect(returnedFingerprints.has(dup)).toBe(true);
      }
    }
    for (const dup of dangling) {
      expect(returnedFingerprints.has(dup)).toBe(false);
    }
  });

  it("drops possibleDuplicates references outside the SARIF result set", () => {
    const dangling = danglingReferences();
    expect(dangling.length).toBeGreaterThan(0);

    const sarif = JSON.parse(renderSarif(cappedTwo));
    const returnedFingerprints = new Set(
      sarif.runs[0].results.map((entry: { partialFingerprints: { zeroShelter: string } }) =>
        entry.partialFingerprints.zeroShelter,
      ),
    );

    for (const entry of sarif.runs[0].results) {
      for (const duplicate of entry.properties.possibleDuplicates) {
        expect(returnedFingerprints.has(duplicate)).toBe(true);
      }
    }
    for (const dup of dangling) {
      expect(returnedFingerprints.has(dup)).toBe(false);
    }
  });
});
