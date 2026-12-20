export function finiteNum(v, fallback) {
    if (typeof v === "number") return Number.isFinite(v) ? v : fallback;
    if (typeof v === "string") {
        const trimmed = v.trim();
        if (trimmed === "") return fallback;
        const n = Number(trimmed);
        return Number.isFinite(n) ? n : fallback;
    }
    return fallback;
}

export function parseRatio(ratio) {
    if (typeof ratio === "number") return Number.isFinite(ratio) && ratio > 0 ? ratio : 0;
    if (typeof ratio === "string") {
        const trimmed = ratio.trim();
        if (trimmed === "") return 0;
        const parts = trimmed.split(/[:/]/);
        if (parts.length === 2) {
            const w = finiteNum(parts[0], 0);
            const h = finiteNum(parts[1], 0);
            if (w > 0 && h > 0) {
                const r = w / h;
                return Number.isFinite(r) && r > 0 ? r : 0;
            }
            return 0;
        }
        const num = finiteNum(trimmed, 0);
        return num > 0 ? num : 0;
    }
    return 0;
}

export function clamp(v) {
    return v < 0 ? 0 : v > 255 ? 255 : v;
}

export function clampRange(v, min, max) {
    return v < min ? min : v > max ? max : v;
}

export function findPercentile(hist, total, pct) {
    const target = total * pct;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
        acc += hist[i];
        if (acc >= target) return i;
    }
    return 255;
}

export function round1(v) {
    return Math.round(v * 10) / 10;
}

export function round2(v) {
    return Math.round(v * 100) / 100;
}

export function round4(v) {
    return Math.round(v * 10000) / 10000;
}

export function medianOf(values) {
    if (values.length === 0) return 0;
    const sorted = Array.from(values).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
