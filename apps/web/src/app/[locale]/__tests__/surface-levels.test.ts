/**
 * Surface levels (globals.css, "SURFACE LEVELS") are computed from each
 * theme's own colors. This test evaluates the same CSS for every color theme
 * in light and dark mode and checks that:
 *  - text stays readable on every level,
 *  - the levels are visibly apart (panels stand out from the page behind them).
 *
 * The formulas are read from globals.css itself, so the test follows any change.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(__dirname, "..", "globals.css"), "utf8");

type Vars = Record<string, string>;
type Rgb = [number, number, number];
type Lab = [number, number, number];

function block(selector: string): Vars {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (!match) return {};
  const vars: Vars = {};
  for (const [, name, value] of match[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    vars[name] = value.trim();
  }
  return vars;
}

const themes = [...css.matchAll(/html\[data-theme="([\w-]+)"\]\s*\{/g)].map((m) => m[1]);

// Theme variables are defined first in the file; the surface blocks come after
// the themes, so read the first `:root` / `.dark` for the theme and the ones
// with --surface-canvas for the levels.
const rootTheme = block(":root");
const darkTheme = block(".dark");
const surfaceSection = css.slice(css.indexOf("===== SURFACE LEVELS"));
function surfaceBlock(selector: string): Vars {
  const match = new RegExp(`\\n\\s*${selector.replace(".", "\\.")}\\s*\\{([^}]*)\\}`).exec(
    surfaceSection
  );
  const vars: Vars = {};
  for (const [, name, value] of match![1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    vars[name] = value.trim();
  }
  return vars;
}
const surfaceLight = surfaceBlock(":root");
const surfaceDark = surfaceBlock(".dark");

function hslToRgb(value: string): Rgb {
  const m = /hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/.exec(value);
  if (!m) throw new Error(`Unsupported color: ${value}`);
  const h = Number(m[1]) / 360;
  const s = Math.min(1, Number(m[2]) / 100);
  const l = Number(m[3]) / 100;
  const k = (n: number) => (n + h * 12) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)];
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function rgbToOklab([r, g, b]: Rgb): Lab {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb([L, A, B]: Lab): Rgb {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb: Rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return rgb.map((c) => Math.min(1, Math.max(0, fromLinear(c)))) as Rgb;
}

function resolve(value: string, vars: Vars, depth = 0): Lab {
  if (depth > 20) throw new Error(`Too deep: ${value}`);
  value = value.trim();
  if (value === "white") return rgbToOklab([1, 1, 1]);
  if (value === "black") return rgbToOklab([0, 0, 0]);
  const ref = /^var\((--[\w-]+)\)$/.exec(value);
  if (ref) return resolve(vars[ref[1]], vars, depth + 1);
  if (value.startsWith("hsl(")) return rgbToOklab(hslToRgb(value));
  const mix = /^color-mix\(in oklab,\s*(.+?)\s+([\d.]+)%,\s*(.+)\)$/.exec(value);
  if (mix) {
    const p = Number(mix[2]) / 100;
    const a = resolve(mix[1], vars, depth + 1);
    const b = resolve(mix[3], vars, depth + 1);
    return [0, 1, 2].map((i) => a[i] * p + b[i] * (1 - p)) as Lab;
  }
  throw new Error(`Unsupported value: ${value}`);
}

function luminance(lab: Lab) {
  const [r, g, b] = oklabToRgb(lab).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: Lab, b: Lab) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const variants = ["default", ...themes].flatMap((theme) =>
  (["light", "dark"] as const).map((mode) => {
    const themeVars = theme === "default" ? {} : block(`html[data-theme="${theme}"]`);
    const themeDark = theme === "default" ? {} : block(`html[data-theme="${theme}"].dark`);
    const vars: Vars =
      mode === "light"
        ? { ...rootTheme, ...themeVars, ...surfaceLight }
        : {
            ...rootTheme,
            ...darkTheme,
            ...themeVars,
            ...themeDark,
            ...surfaceLight,
            ...surfaceDark,
          };
    return { name: `${theme} ${mode}`, mode, vars };
  })
);

describe("surface levels", () => {
  it("covers every color theme in light and dark mode", () => {
    expect(themes.length).toBeGreaterThanOrEqual(14);
    expect(variants).toHaveLength((themes.length + 1) * 2);
  });

  it.each(variants)("$name: text is readable on every level", ({ vars }) => {
    const text = resolve("var(--foreground)", vars);
    for (const level of ["canvas", "inset", "panel", "raised", "hover"]) {
      const surface = resolve(`var(--surface-${level})`, vars);
      expect(contrast(text, surface), level).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(variants)("$name: panels stand out from the page behind them", ({ vars }) => {
    const L = (level: string) => resolve(`var(--surface-${level})`, vars)[0];
    // Lightness steps in OKLab (0..1). 0.02 is clearly visible side by side.
    expect(Math.abs(L("panel") - L("canvas"))).toBeGreaterThanOrEqual(0.02);
    expect(Math.abs(L("panel") - L("inset"))).toBeGreaterThanOrEqual(0.01);
    expect(Math.abs(L("hover") - L("panel"))).toBeGreaterThanOrEqual(0.015);
  });

  it.each(variants.filter((v) => v.mode === "dark"))(
    "$name: the higher a surface, the lighter it is",
    ({ vars }) => {
      const L = (level: string) => resolve(`var(--surface-${level})`, vars)[0];
      expect(L("canvas")).toBeLessThan(L("inset"));
      expect(L("inset")).toBeLessThan(L("panel"));
      expect(L("panel")).toBeLessThan(L("raised"));
    }
  );
});
