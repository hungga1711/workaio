import { describe, expect, it } from "vitest";
import { aiPart, change, departmentFor } from "./model";

describe("process figures", () => {
  it("reads a change as a ratio, and nothing when it cannot", () => {
    expect(change(4, 1)).toBe(-0.75);
    expect(change(2, 3)).toBe(0.5);
    expect(change(0, 3)).toBeNull();
    expect(change(null, 3)).toBeNull();
  });

  it("counts AI steps whole and steps done together as half", () => {
    expect(aiPart([{ who: "ai" }, { who: "together" }, { who: "person" }, { who: "approval" }])).toBe(0.375);
    expect(aiPart([])).toBe(0);
  });

  it("finds the company's own department for a template", () => {
    const depts = [
      { id: "1", name: "Engineering" },
      { id: "2", name: "Customer Success & Finance" },
      { id: "3", name: "Phòng Nhân sự" },
      { id: "4", name: "Digital marketing" },
    ];
    expect(departmentFor("support", depts)?.id).toBe("2");
    expect(departmentFor("hr", depts)?.id).toBe("3");
    expect(departmentFor("marketing", depts)?.id).toBe("4");
    expect(departmentFor("legal", depts)).toBeUndefined();
    // A short hint matches a whole word only: "it" is not in "Digital".
    expect(departmentFor("engineering", [{ id: "4", name: "Digital marketing" }])).toBeUndefined();
  });
});
