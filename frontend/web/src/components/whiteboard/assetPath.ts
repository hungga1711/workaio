/**
 * The drawing editor fetches its fonts from `EXCALIDRAW_ASSET_PATH`, then from a public CDN (esm.sh) as a fallback.
 * We serve them ourselves (public/excalidraw/, copied from the package by scripts/excalidraw-assets.mjs) so a
 * self-hosted installation works offline and the CSP stays 'self'. Imported before the editor so the path is set
 * when it builds its font list.
 *
 * The CDN fallback is still written into every font's source list, and the browser checks each source against the
 * CSP as soon as the face is created: one console violation per face (~250, most of them CJK faces never used).
 * So font faces are created without CDN sources; the one Latin family we do not serve (Liberation Sans, see the
 * script) then simply fails over to the next family. Creating a face downloads nothing: the browser fetches a file
 * when text on the board needs a character in its unicode-range.
 *
 * Xiaolai, the editor's hand-drawn CJK fallback (209 files, 12 MB), is not served: the product is in English and
 * Vietnamese. The editor still registers its faces and names the family in every hand-drawn font stack, so Chinese
 * text would ask for files that are not there (a 404 each, and a "failed to load font" error from the editor). Its
 * faces are therefore created with a unicode-range no text has and no file to fetch: the browser never picks them,
 * `document.fonts.load` and the editor's SVG export (which reads the same range) skip them, and CJK text falls
 * through to the next family in the stack, the system's own font.
 */
declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[];
  }
}

const CDN = "://esm.sh/";
/** The CJK family whose files are not shipped, and a range (a Unicode noncharacter) that no text contains. */
const NOT_SERVED = "Xiaolai";
const NO_TEXT = "U+10FFFF";

if (typeof window !== "undefined") {
  window.EXCALIDRAW_ASSET_PATH = "/excalidraw/";
  const Native = window.FontFace as typeof FontFace & { __localOnly?: true };
  if (Native && !Native.__localOnly) {
    class LocalFontFace extends Native {
      constructor(family: string, source: string | BufferSource, descriptors?: FontFaceDescriptors) {
        if (family === NOT_SERVED) {
          super(family, `local("${NOT_SERVED}")`, { ...descriptors, unicodeRange: NO_TEXT });
          return;
        }
        const local =
          typeof source === "string" && source.includes(CDN)
            ? source
                .split(/,\s*(?=url\()/)
                .filter((s) => !s.includes(CDN))
                .join(", ")
            : "";
        super(family, local || source, descriptors);
      }
    }
    Object.assign(LocalFontFace, { __localOnly: true });
    window.FontFace = LocalFontFace;
  }
}
export {};
