import {
    WCAG_CONTRAST,
    color,
    colorMix,
    content,
    contrastColor,
    dimension,
    inherit,
    leading,
    opacity,
    ratio,
    rulable,
    scale,
    surface
} from "https://cdn.jsdelivr.net/npm/rulable@1.2.1/dist/index.js";

const css = rulable(
    {
        light: {
            color: {
                bg: surface("light", "hex"),
                surface: colorMix("$.color.bg", "$.color.ink", 0.06, "hex"),
                "surface-hover": colorMix("$.color.bg", "$.color.ink", 0.12, "hex"),
                ink: content("light", "hex"),
                muted: colorMix("$.color.ink", "$.color.bg", 0.42, "hex"),
                border: colorMix("$.color.bg", "$.color.ink", 0.22, "hex"),
                "border-strong": colorMix("$.color.bg", "$.color.ink", 0.4, "hex"),
                accent: "$.color.ink",
                "accent-ink": "$.color.bg",
                danger: color("#991b1b", "hex"),
                "danger-ink": contrastColor("#ffffff", "$.color.danger", WCAG_CONTRAST.AA, "hex"),
                overlay: opacity("#000000", 0.72, "rgba"),
                "overlay-ink": "#ffffff",
                "hist-bg": surface("dark", "hex")
            },
            spacing: scale("4px", 4, ["1", "2", "3", "4", "5", "6"]),
            font: {
                family: "system-ui, -apple-system, sans-serif",
                size: ratio("11px", 1.125, ["xs", "sm", "md", "lg", "xl"]),
                leading: leading("$.font.size", { baseSize: "$.font.size.sm" })
            },
            radius: {
                sm: dimension("3px"),
                md: dimension("4px"),
                full: "9999px"
            },
            size: {
                border: dimension("1px"),
                "border-selected": dimension("2px"),
                "accent-border": dimension("3px"),
                topbar: dimension("56px"),
                hist: dimension("84px"),
                "thumb-h": dimension("90px"),
                "thumb-w": dimension("120px"),
                filmstrip: dimension("165px"),
                sidebar: dimension("280px")
            }
        },
        dark: inherit("$light", {
            color: {
                bg: surface("dark", "hex"),
                surface: colorMix("$.color.bg", "$.color.ink", 0.08, "hex"),
                "surface-hover": colorMix("$.color.bg", "$.color.ink", 0.16, "hex"),
                ink: content("dark", "hex"),
                muted: colorMix("$.color.ink", "$.color.bg", 0.38, "hex"),
                border: colorMix("$.color.bg", "$.color.ink", 0.22, "hex"),
                "border-strong": colorMix("$.color.bg", "$.color.ink", 0.4, "hex"),
                accent: "$.color.ink",
                "accent-ink": "$.color.bg"
            }
        })
    },
    { reset: true, defaultTheme: "light", snap: ["1px"] }
);

export function injectTheme() {
    const styleEl = document.createElement("style");
    styleEl.textContent = css;
    document.head.appendChild(styleEl);
}
