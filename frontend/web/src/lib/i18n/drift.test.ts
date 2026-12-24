import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { accept, drift, hashOf, packSidecar, unpackSidecar, type Tree } from "./drift";
import { en } from "./messages/en";
import { vi } from "./messages/vi";

describe("translation drift", () => {
  const source: Tree = { a: { save: "Save", n_one: "{count} task", n_other: "{count} tasks" }, b: "Hello" };
  const vi1: Tree = { a: { save: "Lưu", n_other: "{count} việc" } };

  it("finds translations made from an older English string", () => {
    const rec = accept(source, vi1);
    expect(rec["a.n_other"]).toBe(hashOf("{count} tasks"));
    expect(drift(source, vi1, rec)).toEqual({ stale: [], untracked: [], missing: 2 });
    const changed: Tree = { ...source, a: { ...(source.a as Tree), save: "Save changes" } };
    expect(drift(changed, vi1, rec).stale).toEqual(["a.save"]);
    expect(drift(changed, vi1, accept(changed, vi1, rec, ["a.save"])).stale).toEqual([]);
  });

  it("lists translations with no record and drops records of removed keys", () => {
    expect(drift(source, vi1, {}).untracked).toHaveLength(2);
    expect(accept(source, {}, { "gone.key": "abc123" })).toEqual({});
  });

  it("packs the record as a tree", () => {
    const rec = { "a.save": "111111", b: "333333" };
    expect(packSidecar(rec)).toEqual({ a: { save: "111111" }, b: "333333" });
    expect(unpackSidecar(packSidecar(rec))).toEqual(rec);
  });

  it("no shipped translation is stale (after changing English, re-translate and run i18n:drift --accept)", () => {
    const rec = unpackSidecar(JSON.parse(readFileSync(new URL("./messages/translated-from.json", import.meta.url), "utf8")) as Tree);
    expect(drift(en as unknown as Tree, vi as unknown as Tree, rec).stale).toEqual([]);
  });
});
