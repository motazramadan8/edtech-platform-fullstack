import { createInstance } from "i18next";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import type { BrandConfig } from "../../../clients/brand.types";
import { buildBrandCss } from "../../../clients/brand-css";
import { StaffHome, StudentHome } from "./homes";
import { LandingPreview } from "./landing";
import { createPreviewHandler, type PreviewRender } from "./protocol";
import "../index.css";
import "./preview.css";

const container = document.getElementById("preview-root")!;
const tokens = document.getElementById("brand-tokens")!;
const root = createRoot(container);
const html = document.documentElement;
const i18n = createInstance();
void i18n.init({ lng: "en", resources: { en: { translation: {} } }, initAsync: false });

function render({ brand, assets, theme, page }: PreviewRender) {
  // Only use validated posted image URLs, never the original public paths.
  const image = (path: string) => Object.hasOwn(assets, path) ? assets[path] : "";
  const runtimeBrand: BrandConfig = {
    ...brand,
    meta: { ...brand.meta, dir: brand.meta.lang === "ar" ? "rtl" : "ltr" },
    assets: {
      logoDark: image(brand.assets.logoDark),
      iconmark: image(brand.assets.iconmark) || image(brand.assets.logoDark),
      favicon: image(brand.assets.favicon),
    },
    fonts: {
      body: `${brand.fonts.body}, system-ui, sans-serif`,
      display: `${brand.fonts.display}, system-ui, sans-serif`,
    },
  };
  const css = buildBrandCss(brand, true);
  tokens.textContent = css.tokens + css.theme;
  html.lang = runtimeBrand.meta.lang;
  html.dir = runtimeBrand.meta.dir;
  html.classList.toggle("dark", theme === "dark");
  document.title = page === "staff" ? brand.meta.adminTitle : brand.meta.title;

  const view = page === "landing" ? <LandingPreview brand={runtimeBrand} dark={theme === "dark"} />
    : page === "student" ? <StudentHome brand={runtimeBrand} />
      : <StaffHome brand={runtimeBrand} />;
  flushSync(() => root.render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>{page === "landing" ? view : <div className="preview-home">{view}</div>}</MemoryRouter>
    </I18nextProvider>,
  ));
}

flushSync(() => root.render(
  <p className="grid min-h-44 place-items-center p-6 text-sm text-ui-ink-muted" role="status">Waiting for the brand…</p>,
));

const handler = createPreviewHandler({
  parent: window.parent,
  post: (message) => window.parent.postMessage(message, "*"),
  render,
  // Measure content instead of imposing the iframe's current viewport height as a minimum.
  measure: () => Math.ceil(Math.max(container.scrollHeight, container.getBoundingClientRect().height)),
});
window.addEventListener("message", handler.receive);
new ResizeObserver(handler.resized).observe(container);
handler.ready();
