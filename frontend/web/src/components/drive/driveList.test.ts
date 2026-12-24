import { describe, expect, it } from "vitest";
import { compareDriveItems, placeDriveItem } from "./driveList";

const f = (id: string, name: string, kind: "folder" | "file" = "file") => ({ id, kind, name });
const names = (xs: { name: string }[]) => xs.map((x) => x.name);

describe("drive list order", () => {
  it("folders first, then names the Vietnamese way, then id", () => {
    const rows = [f("3", "b.txt"), f("9", "Zalo", "folder"), f("2", "ánh.txt"), f("1", "an.txt"), f("5", "b.txt"), f("4", "đ.txt"), f("8", "dự án", "folder")];
    expect([...rows].sort(compareDriveItems).map((x) => `${x.name}#${x.id}`)).toEqual(["dự án#8", "Zalo#9", "an.txt#1", "ánh.txt#2", "b.txt#3", "b.txt#5", "đ.txt#4"]);
  });

  it("puts a new row where it sorts", () => {
    const rows = [f("1", "A", "folder"), f("2", "a.txt"), f("3", "c.txt")];
    expect(names(placeDriveItem(rows, f("4", "b.txt"), false))).toEqual(["A", "a.txt", "b.txt", "c.txt"]);
    expect(names(placeDriveItem(rows, f("5", "B", "folder"), true))).toEqual(["A", "B", "a.txt", "c.txt"]);
    expect(names(placeDriveItem(rows, f("6", "z.txt"), false))).toEqual(["A", "a.txt", "c.txt", "z.txt"]);
  });

  it("leaves a row for its own page when it sorts after everything loaded and more is to come", () => {
    const rows = [f("1", "a.txt"), f("2", "c.txt")];
    expect(names(placeDriveItem(rows, f("3", "z.txt"), true))).toEqual(["a.txt", "c.txt"]);
    // An empty first page has nothing after it to wait for.
    expect(names(placeDriveItem([], f("3", "z.txt"), true))).toEqual(["z.txt"]);
  });

  it("replaces a row already there (a renamed file moves to its new place)", () => {
    const rows = [f("1", "a.txt"), f("2", "b.txt"), f("3", "c.txt")];
    expect(placeDriveItem(rows, f("1", "d.txt"), false).map((x) => x.id)).toEqual(["2", "3", "1"]);
  });
});
