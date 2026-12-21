import { parseRatio } from "../engine/math.js";

export { parseRatio };

export const EFFECT_ORDER = [
    "crop",
    "rotate",
    "scale",
    "balance",
    "adjust",
    "curve",
    "detail",
    "blur",
    "grain"
];

export const SCALE_PRESETS = [25, 50, 75, 100, 150, 200];

export const ADJUST_GROUPS = [
    {
        label: "Light",
        keys: ["exp", "con", "hl", "sh", "wh", "bl"]
    },
    {
        label: "Color",
        keys: ["temp", "tint", "vib", "sat"]
    }
];

export const EXT_BY_MIME = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/avif": ".avif"
};

export const EFFECT_SPECS = {
    crop: {
        label: "Crop",
        defaults: { x: 0, y: 0, width: 100, height: 100, ratio: "" },
        controls: [
            { key: "x", label: "X", min: 0, max: 99, default: 0, unit: "%" },
            { key: "y", label: "Y", min: 0, max: 99, default: 0, unit: "%" },
            { key: "width", label: "Width", min: 1, max: 100, default: 100, unit: "%" },
            { key: "height", label: "Height", min: 1, max: 100, default: 100, unit: "%" }
        ],
        ratioPresets: ["", "16/9", "4/3", "3/2", "1/1", "9/16"]
    },
    scale: {
        label: "Scale",
        defaults: { value: 100 },
        controls: [
            { key: "value", label: "Scale", min: 10, max: 400, default: 100, unit: "%" }
        ]
    },
    rotate: {
        label: "Rotate",
        defaults: { angle: 0 },
        controls: [
            { key: "angle", label: "Angle", min: -180, max: 180, default: 0, unit: "deg" }
        ],
        presets: [
            { label: "-90°", key: "angle", value: -90 },
            { label: "0°", key: "angle", value: 0 },
            { label: "+90°", key: "angle", value: 90 },
            { label: "180°", key: "angle", value: 180 }
        ]
    },
    balance: {
        label: "Balance",
        defaults: { strength: 100 },
        controls: [
            { key: "strength", label: "Strength", min: 0, max: 100, default: 100, unit: "%" }
        ]
    },
    adjust: {
        label: "Adjust",
        defaults: {
            exp: 100,
            con: 100,
            sat: 100,
            temp: 0,
            tint: 0,
            hl: 0,
            sh: 0,
            wh: 0,
            bl: 0,
            vib: 0
        },
        controls: [
            { key: "exp", label: "Exposure", min: 0, max: 200, default: 100, unit: "%" },
            { key: "con", label: "Contrast", min: 0, max: 200, default: 100, unit: "%" },
            { key: "sat", label: "Saturation", min: 0, max: 200, default: 100, unit: "%" },
            { key: "temp", label: "Temperature", min: -100, max: 100, default: 0, unit: "%" },
            { key: "tint", label: "Tint", min: -100, max: 100, default: 0, unit: "%" },
            { key: "hl", label: "Highlights", min: -100, max: 100, default: 0, unit: "%" },
            { key: "sh", label: "Shadows", min: -100, max: 100, default: 0, unit: "%" },
            { key: "wh", label: "Whites", min: -100, max: 100, default: 0, unit: "%" },
            { key: "bl", label: "Blacks", min: -100, max: 100, default: 0, unit: "%" },
            { key: "vib", label: "Vibrance", min: -100, max: 100, default: 0, unit: "%" }
        ]
    },
    curve: {
        label: "Curve",
        defaults: {
            rgb: "0:0/255:255",
            r: "0:0/255:255",
            g: "0:0/255:255",
            b: "0:0/255:255"
        },
        controls: []
    },
    detail: {
        label: "Detail",
        defaults: { tex: 0, clar: 0 },
        controls: [
            { key: "tex", label: "Texture", min: -100, max: 100, default: 0, unit: "" },
            { key: "clar", label: "Clarity", min: -100, max: 100, default: 0, unit: "" }
        ]
    },
    blur: {
        label: "Blur",
        defaults: { radius: 5 },
        controls: [
            { key: "radius", label: "Radius", min: 0, max: 50, default: 5, unit: "px" }
        ]
    },
    grain: {
        label: "Grain",
        defaults: { amount: 25, size: 25, roughness: 50, color: 0 },
        controls: [
            { key: "amount", label: "Amount", min: 0, max: 100, default: 25, unit: "%" },
            { key: "size", label: "Size", min: 0, max: 100, default: 25, unit: "%" },
            { key: "roughness", label: "Roughness", min: 0, max: 100, default: 50, unit: "%" },
            { key: "color", label: "Color", min: 0, max: 100, default: 0, unit: "%" }
        ]
    }
};

export function createLayer(type, overrides = {}) {
    const spec = EFFECT_SPECS[type];
    return { type, ...spec.defaults, ...overrides };
}

const LAYER_META_KEYS = ["id", "enabled", "pinId", "pinVersion", "auto", "collapsed", "autoResolved"];

export function parseEffects(raw) {
    let parsed = raw;
    if (typeof raw === "string") {
        try {
            parsed = JSON.parse(raw);
        } catch {
            return [];
        }
    }
    if (!Array.isArray(parsed)) return [];
    return parsed
        .filter((ef) => ef && EFFECT_SPECS[ef.type])
        .map((ef) => {
            const layer = createLayer(ef.type, ef);
            for (const key of LAYER_META_KEYS) {
                if (ef[key] !== undefined && !(key in layer)) {
                    layer[key] = ef[key];
                }
            }
            return layer;
        });
}

export function isLayerNoop(layer) {
    const spec = EFFECT_SPECS[layer.type];
    if (!spec) return true;
    if (layer.type === "crop") {
        if (layer.auto === true) return false;
        return (
            layer.x === 0 &&
            layer.y === 0 &&
            layer.width === 100 &&
            layer.height === 100 &&
            !layer.ratio
        );
    }
    if (layer.type === "rotate" && layer.auto === true) return false;
    if (layer.type === "balance") return layer.strength === 0;
    if (layer.type === "blur") return layer.radius === 0;
    if (layer.type === "grain") return layer.amount === 0;
    if (layer.type === "curve") {
        return ["rgb", "r", "g", "b"].every((ch) => !layer[ch] || layer[ch] === "0:0/255:255");
    }
    return Object.entries(spec.defaults).every(([k, v]) => layer[k] === v);
}

export function formatLayerSummary(layer) {
    const spec = EFFECT_SPECS[layer.type];
    if (!spec) return "";
    if (layer.type === "crop") {
        if (layer.auto === true) {
            return layer.ratio ? `Auto (${layer.ratio})` : "Auto";
        }
        const base = `x:${layer.x}% y:${layer.y}% w:${layer.width}% h:${layer.height}%`;
        return layer.ratio ? `${base} (${layer.ratio})` : base;
    }
    if (layer.type === "rotate" && layer.auto === true) {
        return `Auto (${layer.angle}°)`;
    }
    if (layer.type === "curve") {
        const parts = [];
        for (const ch of ["rgb", "r", "g", "b"]) {
            const val = layer[ch];
            if (!val || val === "0:0/255:255") continue;
            const count = val.split(/[;/\s]+/).filter(Boolean).length;
            parts.push(`${ch.toUpperCase()} (${count} pts)`);
        }
        return parts.length > 0 ? parts.join(", ") : "Linear";
    }
    const changed = spec.controls
        .filter((c) => layer[c.key] !== c.default)
        .map((c) => `${c.key}: ${layer[c.key]}${c.unit}`);
    if (changed.length > 0) return changed.join(", ");
    const first = spec.controls[0];
    return `${first.key}: ${layer[first.key]}${first.unit}`;
}

function quoteShellArg(value) {
    const str = String(value);
    if (/^[A-Za-z0-9._/:=,-]+$/.test(str)) return str;
    return `'${str.replace(/'/g, "'\\''")}'`;
}

export function formatEffectArg(layer) {
    if (!layer || !EFFECT_SPECS[layer.type] || layer.enabled === false || isLayerNoop(layer)) return null;
    const spec = EFFECT_SPECS[layer.type];
    const params = [];

    if (layer.type === "crop" && layer.auto === true) {
        params.push("auto");
        if (layer.ratio) params.push(`ratio=${layer.ratio}`);
    } else if (layer.type === "rotate" && layer.auto === true) {
        params.push("auto");
    } else if (layer.type === "curve") {
        for (const ch of ["rgb", "r", "g", "b"]) {
            const val = layer[ch];
            if (val && val !== "0:0/255:255") {
                params.push(`${ch}=${val}`);
            }
        }
    } else {
        for (const [key, defVal] of Object.entries(spec.defaults)) {
            const val = layer[key];
            if (val === undefined || val === null || val === "" || val === defVal) continue;
            params.push(`${key}=${val}`);
        }
    }

    return params.length > 0 ? `${layer.type}:${params.join(",")}` : layer.type;
}

export function formatCliCommand(name, effectsList = [], mimeType = "") {
    const file = name || "input.png";
    const dotIdx = file.lastIndexOf(".");
    const base = dotIdx > 0 ? file.slice(0, dotIdx) : file;
    const ext = EXT_BY_MIME[mimeType] || (dotIdx > 0 ? file.slice(dotIdx) : ".png");
    const outName = `${base}-edited${ext}`;

    const parts = ["frotos", "-i", quoteShellArg(file), "-o", quoteShellArg(outName)];
    for (const layer of effectsList) {
        const arg = formatEffectArg(layer);
        if (arg) parts.push("-e", quoteShellArg(arg));
    }
    return parts.join(" ");
}
