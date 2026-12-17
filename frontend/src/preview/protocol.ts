import type { BrandConfig } from "../../../clients/brand.types";
import { isRecord, validateBrand, type Problem } from "./validation";

export const PAGES = ["landing", "student", "staff"] as const;
export const MAX_ASSET_BYTES = 900_000;
type Page = typeof PAGES[number];

export interface PreviewRender {
  brand: BrandConfig;
  assets: Record<string, string>;
  theme: "light" | "dark";
  page: Page;
}

type Reply =
  | { type: "khatwa.preview.ready"; v: 1; pages: typeof PAGES }
  | { type: "khatwa.preview.rendered"; v: 1; seq: number }
  | { type: "khatwa.preview.error"; v: 1; seq: number; problems: Problem[] }
  | { type: "khatwa.preview.size"; v: 1; seq: number; height: number };

function assetProblem(url: unknown): string | undefined {
  const invalid = "Must be a base64 data URL for PNG, JPEG, WebP or SVG";
  if (typeof url !== "string") return invalid;
  const prefix = /^data:image\/(?:png|jpeg|webp|svg\+xml);base64,/.exec(url);
  if (!prefix) return invalid;
  const encoded = url.slice(prefix[0].length);
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  const bytes = encoded.length / 4 * 3 - padding;
  if (bytes > MAX_ASSET_BYTES) return "Exceeds 900 KB decoded";
  if (!encoded.length || encoded.length % 4 !== 0 || /[^A-Za-z0-9+/]/.test(encoded.slice(0, encoded.length - padding))) {
    return invalid;
  }
}

export function createPreviewHandler({ parent, post, render, measure }: {
  parent: Window;
  post: (message: Reply) => void;
  render: (request: PreviewRender) => void;
  measure: () => number;
}) {
  let highestSeq = -Infinity;
  let lastHeight: number | undefined;

  function resized() {
    if (highestSeq === -Infinity) return;
    const height = measure();
    if (height === lastHeight) return;
    lastHeight = height;
    post({ type: "khatwa.preview.size", v: 1, seq: highestSeq, height });
  }

  return {
    ready: () => post({ type: "khatwa.preview.ready", v: 1, pages: PAGES }),
    receive: ({ source, data }: Pick<MessageEvent, "source" | "data">) => {
      if (source !== parent || !isRecord(data) || data.type !== "khatwa.preview.render" || data.v !== 1) return;
      const { seq, brand, assets, page, theme } = data;
      if (typeof seq !== "number" || !Number.isInteger(seq) || seq < highestSeq) return;
      highestSeq = seq;

      const problems = validateBrand(brand);
      if (!PAGES.includes(page as Page)) problems.push({ path: "page", message: "Must be landing, student or staff" });
      if (theme !== "light" && theme !== "dark") problems.push({ path: "theme", message: "Must be light or dark" });
      if (!isRecord(assets)) problems.push({ path: "assets", message: "Must be an object" });
      else {
        for (const [path, url] of Object.entries(assets)) {
          const message = assetProblem(url);
          if (message) problems.push({ path: `assets.${path}`, message });
        }
      }
      if (problems.length) post({ type: "khatwa.preview.error", v: 1, seq, problems });
      else {
        render({ brand, assets, page, theme } as PreviewRender);
        post({ type: "khatwa.preview.rendered", v: 1, seq });
      }
      lastHeight = undefined;
      resized();
    },
    resized,
  };
}
