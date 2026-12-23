import { describe, expect, it } from "vitest";
import { localAdoption, localTaskPrompt } from "./hub-local.js";

describe("built-in model for AI › Áp dụng AI", () => {
  it("turns suggestions into ideas with a prompt", () => {
    const r = JSON.parse(
      localAdoption(
        {
          suggestions: [
            { topic: "sales", tasks: 5, coverage: 0.2, departments: ["Kinh doanh"] },
            { topic: "other", tasks: 9, coverage: 0 },
          ],
        },
        "vi",
      ),
    );
    expect(r.ideas).toHaveLength(1);
    expect(r.ideas[0]).toMatchObject({ topic: "sales", who: "Kinh doanh" });
    expect(r.ideas[0].prompt).toContain("[");
  });
});

describe("localTaskPrompt", () => {
  it("names the task and asks for its kind of work", () => {
    const r = JSON.parse(localTaskPrompt({ code: "T-1", title: "Monthly sales report", topic: "analysis" }, "en")) as { prompt: string };
    expect(r.prompt).toContain('T-1 "Monthly sales report"');
    expect(r.prompt).toContain("measures");
    const vi = JSON.parse(localTaskPrompt({ code: "T-2", title: "Lunch", topic: "nope" }, "vi")) as { prompt: string };
    expect(vi.prompt).toContain("Tôi đang làm việc T-2");
  });
});
