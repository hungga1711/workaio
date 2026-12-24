import { createHash } from "node:crypto";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { api, PASSWORD, setupWorkspace, signIn } from "./helpers";

/**
 * What two people do on one whiteboard beyond drawing (whiteboard.spec.ts): follow each other's view, comment on a
 * place or a shape, and paste shapes with images from another board. Plus the fonts a board made on excalidraw.com
 * uses. The canvas has no DOM text, so the specs read what the canvas host keeps in its attributes (`data-view`:
 * the part of the board on screen) and the pins, which are real buttons.
 */
const SHOTS = process.env.WB_SHOTS;
const canvas = (p: Page) => p.locator("[data-whiteboard-canvas]");
const shot = async (p: Page, name: string) => {
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` });
};
/** The part of the board on screen: [left, top, right, bottom] in scene coordinates. */
const view = async (p: Page) => ((await canvas(p).getAttribute("data-view")) ?? "").split(",").map(Number);
const centre = async (p: Page) => {
  const [l, t, r, b] = await view(p);
  return [Math.round((l! + r!) / 2), Math.round((t! + b!) / 2)];
};
/** Presses on the canvas itself (the first canvas under the pointer), away from the editor's toolbars. */
const board = (p: Page) => p.locator(".excalidraw canvas.interactive");

async function two(browser: Browser, run: string) {
  const owner = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await setupWorkspace(owner, { company: `Bảng ${run}`, name: "Lê Minh", email: `wbt-${run}@example.com` });
  const lanEmail = `wbt-lan-${run}@example.com`;
  await api(owner, "POST", "identity/members/invite", { email: lanEmail, displayName: "Phan Lan", roleNames: ["Employee"], password: PASSWORD });
  // Another window size on purpose: a followed view has to fit a screen of another shape.
  const lan = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  await signIn(lan, lanEmail);
  return { owner, lan };
}

/** A sticky as our tool makes it, at a known place. */
const sticky = (id: string, x: number, y: number, text: string) => [
  {
    id,
    type: "rectangle",
    x,
    y,
    width: 200,
    height: 200,
    angle: 0,
    strokeColor: "transparent",
    backgroundColor: "#FEF3C7",
    fillStyle: "solid",
    strokeWidth: 1,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: { type: 3 },
    seed: 1,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    boundElements: [{ type: "text", id: `${id}-t` }],
    updated: 1,
    link: null,
    locked: false,
    customData: { sticky: true },
    index: "a0",
  },
  {
    id: `${id}-t`,
    type: "text",
    x: x + 10,
    y: y + 85,
    width: 180,
    height: 25,
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 1,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: 2,
    version: 1,
    versionNonce: 2,
    isDeleted: false,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
    text,
    originalText: text,
    fontSize: 20,
    fontFamily: 6,
    textAlign: "center",
    verticalAlign: "middle",
    containerId: id,
    autoResize: true,
    lineHeight: 1.25,
    index: "a1",
  },
];

test("whiteboard: follow a collaborator's view, until your own pan or Stop", async ({ browser }) => {
  test.setTimeout(240_000);
  const { owner, lan } = await two(browser, Date.now().toString(36));
  const b = (await api(owner, "POST", "work/whiteboards", { title: "Cùng xem" })).body;
  await api(owner, "PUT", `work/whiteboards/${b.id}/scene`, { baseVersion: 1, scene: { elements: sticky("s1", 0, 0, "Bắt đầu"), appState: {}, files: {} } });
  await owner.goto(`/app/work/whiteboards/${b.code}`);
  await lan.goto(`/app/work/whiteboards/${b.code}`);
  await expect(canvas(owner)).toHaveAttribute("data-view", /\d/);
  await expect(canvas(lan)).toHaveAttribute("data-view", /\d/);

  // Lan follows Minh from his face in the header: the indicator names him.
  const face = lan.getByRole("button", { name: "Theo dõi màn hình của Lê Minh" });
  await face.click();
  const following = lan.getByRole("status").filter({ hasText: "Đang theo dõi Lê Minh" });
  await expect(following).toBeVisible();
  await expect(lan.getByRole("button", { name: "Ngừng theo dõi Lê Minh" })).toHaveAttribute("aria-pressed", "true");
  // One indicator, ours: the editor's own English badge stays hidden, its frame around the canvas shows.
  await expect(lan.locator(".follow-mode")).toBeVisible();
  await expect(lan.locator(".follow-mode__badge")).toBeHidden();
  await shot(lan, "follow-light");

  // Minh pans and zooms: Lan's screen goes where his is, and shows all of what he sees.
  const start = (await centre(owner)).join();
  await board(owner).hover({ position: { x: 600, y: 500 } });
  await owner.mouse.wheel(900, 700);
  await owner.keyboard.down("ControlOrMeta");
  await owner.mouse.wheel(0, -300);
  await owner.keyboard.up("ControlOrMeta");
  await expect.poll(async () => (await centre(owner)).join()).not.toBe(start);
  await expect
    .poll(async () => {
      const [a, c] = [await centre(owner), await centre(lan)];
      return Math.abs(a[0]! - c[0]!) <= 2 && Math.abs(a[1]! - c[1]!) <= 2;
    })
    .toBe(true);
  const [ol, ot, or, ob] = await view(owner);
  const [ll, lt, lr, lb] = await view(lan);
  expect(ll! <= ol! + 1 && lt! <= ot! + 1 && lr! >= or! - 1 && lb! >= ob! - 1).toBe(true);

  // Her own pan ends it: the indicator goes, and Minh's next move no longer moves her screen.
  await board(lan).hover({ position: { x: 500, y: 400 } });
  await lan.mouse.wheel(-400, 0);
  await expect(following).toHaveCount(0);
  await expect(face).toHaveAttribute("aria-pressed", "false");
  const mine = (await centre(lan)).join();
  await owner.mouse.wheel(0, 600);
  await owner.waitForTimeout(600);
  expect((await centre(lan)).join()).toBe(mine);

  // Following again, then Stop.
  await face.click();
  await expect(following).toBeVisible();
  await expect
    .poll(async () => {
      const [a, c] = [await centre(owner), await centre(lan)];
      return Math.abs(a[0]! - c[0]!) <= 2 && Math.abs(a[1]! - c[1]!) <= 2;
    })
    .toBe(true);
  await following.getByRole("button", { name: "Dừng" }).click();
  await expect(following).toHaveCount(0);

  // The person followed leaves: following ends by itself.
  await face.click();
  await expect(following).toBeVisible();
  await owner.goto("/app/work/whiteboards");
  await expect(following).toHaveCount(0);
});

test("whiteboard: comments pinned to a shape, live for the other person, replies, resolve, notify", async ({ browser }) => {
  test.setTimeout(240_000);
  const { owner, lan } = await two(browser, Date.now().toString(36));
  const b = (await api(owner, "POST", "work/whiteboards", { title: "Góp ý thiết kế" })).body;
  await api(owner, "PUT", `work/whiteboards/${b.id}/scene`, { baseVersion: 1, scene: { elements: sticky("s1", 0, 0, "Trang chủ"), appState: {}, files: {} } });
  await owner.goto(`/app/work/whiteboards/${b.code}`);
  await lan.goto(`/app/work/whiteboards/${b.code}`);
  await expect(canvas(owner)).toHaveAttribute("data-sticky-text", /Trang chủ/);
  await expect(canvas(lan)).toHaveAttribute("data-sticky-text", /Trang chủ/);

  // Minh starts a comment on the sticky: Comments, New comment, a click on the note, then the text.
  await owner.getByRole("button", { name: "Bình luận (0)" }).click();
  const panel = owner.getByRole("complementary", { name: "Bình luận" });
  await expect(panel.getByText("Chưa có bình luận nào")).toBeVisible();
  await panel.getByRole("button", { name: "Bình luận mới" }).click();
  const place = owner.locator("[data-comment-place]");
  await expect(place).toBeFocused();
  // The sticky is in the middle of the fitted view; its upper left part, away from the middle (the pin lands there).
  const box = (await canvas(owner).boundingBox())!;
  const [l, t, r, bt] = await view(owner);
  const toScreen = (x: number, y: number) => ({ x: box.x + ((x - l!) / (r! - l!)) * box.width, y: box.y + ((y - t!) / (bt! - t!)) * box.height });
  const onNote = toScreen(40, 40);
  await owner.mouse.click(onNote.x, onNote.y);
  await expect(owner.locator("[data-comment-draft]")).toBeVisible();
  const composer = panel.getByRole("textbox", { name: "Bình luận mới" });
  await expect(composer).toBeFocused();
  await composer.fill("Tiêu đề này nên ngắn hơn");
  await owner.keyboard.press("Enter");
  const thread = panel.locator("[data-thread]");
  await expect(thread).toHaveCount(1);
  await expect(thread.getByText("Tiêu đề này nên ngắn hơn")).toBeVisible();
  const pin = owner.locator("[data-comment-pin]");
  await expect(pin).toHaveCount(1);
  await expect(pin).toHaveAccessibleName("Bình luận của Lê Minh: Tiêu đề này nên ngắn hơn");
  await expect(owner.getByRole("button", { name: "Bình luận (1)" })).toBeVisible();
  // The pin is where the click was, and it is on the sticky (the server stored the element).
  const pinBox = (await pin.boundingBox())!;
  expect(Math.abs(pinBox.x + pinBox.width / 2 - onNote.x)).toBeLessThan(3);
  expect(Math.abs(pinBox.y + pinBox.height / 2 - onNote.y)).toBeLessThan(3);
  const stored = (await api(owner, "GET", `work/whiteboards/${b.id}/comments`)).body.comments;
  expect(stored[0].pin.elementId).toBe("s1");
  await shot(owner, "comments-light");

  // Lan gets the pin without reloading; its click opens the thread, where she replies.
  const lanPin = lan.locator("[data-comment-pin]");
  await expect(lanPin).toHaveCount(1);
  await lanPin.click();
  const lanPanel = lan.getByRole("complementary", { name: "Bình luận" });
  await expect(lanPanel.locator("[data-thread][aria-current='true']").getByText("Tiêu đề này nên ngắn hơn")).toBeVisible();
  await lanPanel.getByRole("button", { name: "Trả lời" }).click();
  const reply = lanPanel.getByRole("textbox", { name: "Trả lời" });
  await reply.fill("Đồng ý, để mình sửa");
  await lan.keyboard.press("Enter");
  // Minh sees the reply arrive, and the pin counts two.
  await expect(thread.getByText("Đồng ý, để mình sửa")).toBeVisible();
  await expect(pin).toContainText("2");
  // He is told in his inbox (he owns the board and started the thread).
  await expect
    .poll(async () =>
      ((await api(owner, "GET", "home/notifications")).body.updates as { kind: string; url: string }[]).filter((n) => n.kind === "whiteboard.commented").map((n) => n.url),
    )
    .toEqual([`/app/work/whiteboards/${b.id}?comment=${stored[0].id}`]);

  // Lan rewrites her reply: Minh sees the new words and "(đã sửa)" without reloading, and the pin still counts two.
  await lanPanel.getByText("Đồng ý, để mình sửa").hover();
  // Her "⋯" is on her own comment only (Minh's is his to change).
  await expect(lanPanel.getByRole("button", { name: "Thao tác với bình luận" })).toHaveCount(1);
  await lanPanel.getByRole("button", { name: "Thao tác với bình luận" }).click();
  await lan.getByRole("menuitem", { name: "Sửa" }).click();
  const editor = lanPanel.getByRole("textbox", { name: "Sửa bình luận" });
  await expect(editor).toHaveValue("Đồng ý, để mình sửa");
  await editor.fill("Đồng ý, mình sửa trong hôm nay");
  await editor.press("ControlOrMeta+Enter");
  await expect(lanPanel.getByText("Đồng ý, mình sửa trong hôm nay")).toBeVisible();
  await expect(lanPanel.getByText("(đã sửa)")).toBeVisible();
  await expect(thread.getByText("Đồng ý, mình sửa trong hôm nay")).toBeVisible();
  await expect(thread.getByText("(đã sửa)")).toBeVisible();
  await expect(thread.getByText("Đồng ý, để mình sửa")).toHaveCount(0);
  await expect(pin).toContainText("2");
  await shot(owner, "comments-edited");
  // Nobody edits what someone else wrote, the board's owner included.
  const lanReply = ((await api(owner, "GET", `work/whiteboards/${b.id}/comments`)).body.comments as { id: string; parentId: string | null; editedAt: string | null }[]).find(
    (c) => c.parentId,
  )!;
  expect(lanReply.editedAt).toBeTruthy();
  expect((await api(owner, "PATCH", `work/whiteboards/${b.id}/comments/${lanReply.id}`, { body: "Sửa hộ" })).status).toBe(403);

  // The pin follows the sticky when Minh drags it (pressing on the note away from the pin).
  await owner.keyboard.press("Escape");
  const grab = toScreen(150, 160);
  await owner.mouse.move(grab.x, grab.y);
  await owner.mouse.down();
  await owner.mouse.move(grab.x + 60, grab.y + 40, { steps: 4 });
  await owner.mouse.move(grab.x + 180, grab.y + 120, { steps: 6 });
  await owner.mouse.up();
  await expect
    .poll(async () => {
      const p = (await pin.boundingBox())!;
      return [Math.round(p.x + p.width / 2 - onNote.x), Math.round(p.y + p.height / 2 - onNote.y)].join();
    })
    .toBe("180,120");
  // On Lan's screen too: her pin is at the same place of the board (the note's corner moved by what Minh dragged).
  const k = box.width / (r! - l!);
  const want = [40 + 180 / k, 40 + 120 / k];
  const sceneOf = async (p: Page, pinOn: Locator) => {
    const host = (await canvas(p).boundingBox())!;
    const [vl, vt, vr, vb] = await view(p);
    const at = (await pinOn.boundingBox())!;
    return [vl! + ((at.x + at.width / 2 - host.x) / host.width) * (vr! - vl!), vt! + ((at.y + at.height / 2 - host.y) / host.height) * (vb! - vt!)];
  };
  const near = (a: number[], b: number[]) => Math.abs(a[0]! - b[0]!) <= 4 && Math.abs(a[1]! - b[1]!) <= 4;
  await expect.poll(async () => near(await sceneOf(lan, lanPin), want)).toBe(true);
  // And the saved pin is that point: the next person to open the board finds it there.
  const savedPin = async () => {
    const p = (await api(owner, "GET", `work/whiteboards/${b.id}/comments`)).body.comments[0].pin as { x: number; y: number; elementId: string };
    return [p.x, p.y];
  };
  await expect.poll(async () => near(await savedPin(), want)).toBe(true);

  // Deleting the sticky leaves the pin where the sticky last was, on screen and in what is saved.
  const before = (await pin.boundingBox())!;
  await owner.keyboard.press("Delete");
  await expect(canvas(owner)).toHaveAttribute("data-stickies", "0");
  await expect.poll(async () => ((await api(owner, "GET", `work/whiteboards/${b.id}`)).body.scene.elements as { isDeleted?: boolean }[]).every((e) => e.isDeleted)).toBe(true);
  const after = (await pin.boundingBox())!;
  expect([Math.round(after.x), Math.round(after.y)]).toEqual([Math.round(before.x), Math.round(before.y)]);
  expect(near(await savedPin(), want)).toBe(true);
  await expect.poll(async () => near(await sceneOf(lan, lanPin), want)).toBe(true);
  await owner.reload();
  await expect(owner.locator("[data-comment-pin]")).toHaveCount(1);
  await expect.poll(async () => near(await sceneOf(owner, owner.locator("[data-comment-pin]")), want)).toBe(true);

  // Resolving tidies the pin away for both; the list still has it under "resolved", where it can be reopened.
  await owner.locator("[data-comment-pin]").click();
  const again = owner.getByRole("complementary", { name: "Bình luận" });
  await again.getByRole("button", { name: "Đánh dấu đã xử lý" }).click();
  await expect(lanPanel.locator("[data-thread]").getByText("Đã xử lý")).toBeVisible();
  await lanPanel.getByRole("button", { name: "Đóng" }).click();
  await expect(lan.locator("[data-comment-pin]")).toHaveCount(0);
  await expect(lan.getByRole("button", { name: "Bình luận (0)" })).toBeVisible();
  await again.getByRole("button", { name: "Mở lại" }).click();
  await expect(lan.locator("[data-comment-pin]")).toHaveCount(1);

  // From the keyboard: New comment, Enter puts it in the middle of the view; Esc gives up a placement.
  await lan.getByRole("button", { name: "Bình luận (1)" }).click();
  await lanPanel.getByRole("button", { name: "Bình luận mới" }).click();
  await lan.keyboard.press("Escape");
  await expect(lan.locator("[data-comment-place]")).toHaveCount(0);
  await lanPanel.getByRole("button", { name: "Bình luận mới" }).click();
  await lan.keyboard.press("Enter");
  await expect(lan.locator("[data-comment-draft]")).toBeVisible();
  await lanPanel.getByRole("textbox", { name: "Bình luận mới" }).fill("Còn thiếu phần chân trang");
  await lan.keyboard.press("Enter");
  await expect(owner.locator("[data-comment-pin]")).toHaveCount(2);
  await shot(lan, "comments-keyboard");

  // A mention reaches the person as something to act on, with a link that opens the thread.
  const minhId = (await api(owner, "GET", `work/whiteboards/${b.id}`)).body.ownerId as string;
  const lanThread = ((await api(lan, "GET", `work/whiteboards/${b.id}/comments`)).body.comments as { id: string; body: string }[]).find((c) => c.body.includes("chân trang"))!;
  await api(lan, "POST", `work/whiteboards/${b.id}/comments`, { body: `<@${minhId}> xem giúp nhé`, parentId: lanThread.id });
  let url = "";
  await expect
    .poll(async () => {
      const n = ((await api(owner, "GET", "home/notifications")).body.action as { kind: string; url: string; title: string }[]).find((x) => x.kind === "whiteboard.mention");
      url = n?.url ?? "";
      return n?.title;
    })
    .toBe(`Bạn được nhắc tên trên bảng trắng ${b.code}`);
  // The link from the inbox, in the dark theme: the list opens on that thread and its pin is marked.
  await owner.context().addCookies([{ name: "wos_theme", value: "dark", url: new URL(owner.url()).origin }]);
  await owner.goto(url);
  await expect(owner.getByRole("complementary", { name: "Bình luận" }).locator("[data-thread][aria-current='true']").getByText("Còn thiếu phần chân trang")).toBeVisible();
  await expect(owner.locator("[data-comment-pin][aria-current='true']")).toHaveCount(1);
  await shot(owner, "comments-dark");
});

// A 2×2 PNG.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4GBgYGJAQoAHxcCAr7cPMsAAAAASUVORK5CYII=";
// The editor names an image by the SHA-1 of its bytes, and the server copies a file between boards only when what
// it stored hashes to the id asked for: the ids here are the real ones.
const sha1 = (dataUrl: string) =>
  createHash("sha1")
    .update(Buffer.from(dataUrl.split(",")[1]!, "base64"))
    .digest("hex");
const IMAGE_ID = sha1(PNG);
// Another picture (1×1), for the board Lan cannot open.
const PNG_SECRET = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const imageElement = (id: string) => ({
  id,
  type: "image",
  x: 100,
  y: 100,
  width: 120,
  height: 120,
  angle: 0,
  strokeColor: "transparent",
  backgroundColor: "transparent",
  fillStyle: "solid",
  strokeWidth: 1,
  strokeStyle: "solid",
  roughness: 0,
  opacity: 100,
  groupIds: [],
  frameId: null,
  roundness: null,
  seed: 7,
  version: 1,
  versionNonce: 7,
  isDeleted: false,
  boundElements: null,
  updated: 1,
  link: null,
  locked: false,
  status: "saved",
  fileId: IMAGE_ID,
  scale: [1, 1],
  crop: null,
});
/** Pastes what the editor itself puts on the clipboard when shapes are copied (its JSON, as text). */
async function pasteScene(p: Page, payload: unknown) {
  await board(p).click({ position: { x: 500, y: 500 } });
  await p.evaluate((text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, JSON.stringify(payload));
}
const filesOf = async (p: Page, id: string) => (await api(p, "GET", `work/whiteboards/${id}`)).body.scene.files as Record<string, { fileId: string; mimeType: string }>;

test("whiteboard: pasted shapes bring their images along, from the clipboard or from a board the person can open", async ({ browser }) => {
  test.setTimeout(240_000);
  const { owner, lan } = await two(browser, Date.now().toString(36));
  const a = (await api(owner, "POST", "work/whiteboards", { title: "Nguồn ảnh" })).body;
  const secret = (await api(owner, "POST", "work/whiteboards", { title: "Ảnh riêng", visibility: "private" })).body;
  const mine = (await api(lan, "POST", "work/whiteboards", { title: "Bảng của Lan", visibility: "private" })).body;

  // Minh pastes a copied image (its bytes are in the clipboard payload): it is uploaded to this board.
  await owner.goto(`/app/work/whiteboards/${a.code}`);
  await expect(canvas(owner)).toHaveAttribute("data-view", /\d/);
  await pasteScene(owner, {
    type: "excalidraw/clipboard",
    elements: [imageElement("img-a")],
    files: { [IMAGE_ID]: { id: IMAGE_ID, mimeType: "image/png", dataURL: PNG, created: 1 } },
  });
  await expect.poll(async () => Object.keys(await filesOf(owner, a.id))).toEqual([IMAGE_ID]);
  const original = (await filesOf(owner, a.id))[IMAGE_ID]!.fileId;
  expect((await owner.request.get(`/files/${original}`)).status()).toBe(200);

  // Lan pastes the same shapes on her own board with no bytes at all (elements only): the server finds the image on
  // Minh's board, which she can open, and copies it to hers. Her board gets its own file, readable by her.
  await lan.goto(`/app/work/whiteboards/${mine.code}`);
  await expect(canvas(lan)).toHaveAttribute("data-view", /\d/);
  await pasteScene(lan, { type: "excalidraw/clipboard", elements: [imageElement("img-b")] });
  await expect.poll(async () => Object.keys(await filesOf(lan, mine.id))).toEqual([IMAGE_ID]);
  const copy = (await filesOf(lan, mine.id))[IMAGE_ID]!.fileId;
  expect(copy).not.toBe(original);
  const got = await lan.request.get(`/files/${copy}`);
  expect(got.status()).toBe(200);
  expect((await got.body()).equals(Buffer.from(PNG.split(",")[1]!, "base64"))).toBe(true);
  // Minh cannot open Lan's board, so not its copy either.
  expect((await owner.request.get(`/files/${copy}`)).status()).toBe(404);
  // The picture is drawn on her board: the editor has its bytes (fetched through the file's own address).
  await lan.reload();
  await expect.poll(async () => (await lan.request.get(`/files/${copy}`)).status()).toBe(200);
  await shot(lan, "paste-image");

  // An image that only exists on a board Lan cannot open is not handed over: her board names no file for it.
  await owner.goto(`/app/work/whiteboards/${secret.code}`);
  await expect(canvas(owner)).toHaveAttribute("data-view", /\d/);
  const other = sha1(PNG_SECRET);
  await pasteScene(owner, {
    type: "excalidraw/clipboard",
    elements: [{ ...imageElement("img-s"), fileId: other }],
    files: { [other]: { id: other, mimeType: "image/png", dataURL: PNG_SECRET, created: 1 } },
  });
  await expect.poll(async () => Object.keys(await filesOf(owner, secret.id))).toEqual([other]);
  await pasteScene(lan, { type: "excalidraw/clipboard", elements: [{ ...imageElement("img-c"), fileId: other }] });
  await expect
    .poll(
      async () =>
        ((await api(lan, "GET", `work/whiteboards/${mine.id}`)).body.scene.elements as { type: string; isDeleted?: boolean }[]).filter((e) => e.type === "image" && !e.isDeleted)
          .length,
    )
    .toBe(2);
  expect(Object.keys(await filesOf(lan, mine.id))).toEqual([IMAGE_ID]);
  expect((await api(lan, "POST", `work/whiteboards/${mine.id}/images`, { ids: [other] })).body).toEqual({ files: [], missing: [other] });
});

test("whiteboard: a board made on excalidraw.com keeps its Latin fonts; Chinese and Vietnamese text draw without asking for a font that is not served", async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await setupWorkspace(owner, { company: "Phông chữ", name: "Lê Minh", email: `wbf-${Date.now().toString(36)}@example.com` });
  // An .excalidraw file as excalidraw.com saves one: hand-drawn text (Excalifont, family 5), the same with Chinese
  // (the editor's CJK fallback, Xiaolai, is not served: the system's font draws it) and with Vietnamese (letters
  // Excalifont lacks fall back to the system's sans), and the older hand-drawn font (Virgil, family 1).
  const text = (id: string, y: number, fontFamily: number, value: string, index: string) => ({
    id,
    type: "text",
    x: 100,
    y,
    width: 520,
    height: 45,
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: 11,
    version: 3,
    versionNonce: 11,
    isDeleted: false,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
    text: value,
    originalText: value,
    fontSize: 36,
    fontFamily,
    textAlign: "left",
    verticalAlign: "top",
    containerId: null,
    autoResize: true,
    lineHeight: 1.25,
    index,
  });
  const file = {
    type: "excalidraw",
    version: 2,
    source: "https://excalidraw.com",
    elements: [
      text("t1", 100, 5, "Hand-drawn plan for Q3", "a0"),
      text("t2", 180, 5, "季度计划：发布新版本", "a1"),
      text("t3", 260, 1, "Older boards used Virgil", "a2"),
      text("t4", 340, 5, "Kế hoạch quý 3: phát hành phiên bản mới, đường dẫn ở dưới", "a3"),
    ],
    appState: { viewBackgroundColor: "#ffffff", gridSize: 20 },
    files: {},
  };
  const b = (await api(owner, "POST", "work/whiteboards", { title: "Từ excalidraw.com" })).body;
  expect((await api(owner, "PUT", `work/whiteboards/${b.id}/scene`, { baseVersion: 1, scene: file })).status).toBe(200);

  const fonts: { url: string; status: number }[] = [];
  owner.on("response", (r) => {
    if (r.url().includes("/excalidraw/fonts/")) fonts.push({ url: new URL(r.url()).pathname, status: r.status() });
  });
  // Anything the page or the editor complains about while drawing: a refused source, a font that failed to load.
  const complaints: string[] = [];
  owner.on("console", (m) => {
    if (m.type() === "error" && /font|Xiaolai|esm\.sh|404/i.test(m.text())) complaints.push(m.text());
  });
  owner.on("requestfailed", (r) => {
    if (r.url().includes("/excalidraw/")) complaints.push(`failed: ${r.url()}`);
  });
  await owner.goto(`/app/work/whiteboards/${b.code}`);
  await expect(canvas(owner)).toHaveAttribute("data-view", /\d/);
  // The faces the Latin text needs are loaded from this server (no CDN, nothing refused).
  await expect.poll(() => owner.evaluate(() => document.fonts.check("36px Excalifont", "Hand-drawn plan"))).toBe(true);
  await expect.poll(() => owner.evaluate(() => document.fonts.check("36px Virgil", "Older boards"))).toBe(true);
  // The Chinese and the Vietnamese line are on the board, and drawing them needs no face that is still to be fetched:
  // the editor's font stack for hand-drawn text settles with the system's font for what Excalifont lacks.
  const stack = "36px Excalifont, Xiaolai, sans-serif, Segoe UI Emoji";
  await expect.poll(() => owner.evaluate((f) => document.fonts.check(f, "季度计划发布新版本"), stack)).toBe(true);
  await expect.poll(() => owner.evaluate((f) => document.fonts.check(f, "Kế hoạch quý phát hành phiên bản mới đường dẫn ở dưới"), stack)).toBe(true);
  // What the editor itself does for a board's text: it resolves, and brings no CJK face.
  const loaded = await owner.evaluate(async (f) => (await document.fonts.load(f, "季度计划：发布新版本 Kế hoạch")).map((x) => x.family), stack);
  expect(loaded.filter((family) => /Xiaolai/.test(family))).toEqual([]);
  await owner.waitForTimeout(1500);
  expect(fonts.filter((f) => f.status !== 200 && f.status !== 304)).toEqual([]);
  expect(fonts.some((f) => f.url.includes("/Excalifont/"))).toBe(true);
  expect(fonts.some((f) => f.url.includes("/Virgil/"))).toBe(true);
  // Not one request for the CJK family, served or not, and nothing in the console about fonts.
  expect(fonts.filter((f) => f.url.includes("/Xiaolai/"))).toEqual([]);
  expect(complaints).toEqual([]);
  // The file is really gone from what the app serves.
  expect((await owner.request.get("/excalidraw/fonts/Xiaolai/OFL.txt")).status()).toBe(404);
  await shot(owner, "fonts-light");

  // A board with Latin text only fetches no CJK slice at all.
  const latin = (await api(owner, "POST", "work/whiteboards", { title: "Chỉ chữ Latin" })).body;
  await api(owner, "PUT", `work/whiteboards/${latin.id}/scene`, { baseVersion: 1, scene: { ...file, elements: [file.elements[0]] } });
  const page = await owner.context().newPage();
  const second: string[] = [];
  page.on("response", (r) => {
    if (r.url().includes("/excalidraw/fonts/")) second.push(new URL(r.url()).pathname);
  });
  await page.goto(`/app/work/whiteboards/${latin.code}`);
  await expect(canvas(page)).toHaveAttribute("data-view", /\d/);
  await expect.poll(() => page.evaluate(() => document.fonts.check("36px Excalifont", "Hand-drawn plan"))).toBe(true);
  await page.waitForTimeout(1500);
  expect(second.filter((u) => u.includes("/Xiaolai/"))).toEqual([]);
});
