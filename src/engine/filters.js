import { clamp, clampRange, finiteNum } from "./math.js";

export function blurAxis(src, dst, lines, lineLen, step, lineStride, r, channels) {
    const inv = 1 / (2 * r + 1);
    const acc = new Float32Array(channels);

    for (let l = 0; l < lines; l++) {
        const base = l * lineStride;
        for (let c = 0; c < channels; c++) {
            acc[c] = src[base + c] * (r + 1);
        }
        for (let k = 1; k <= r; k++) {
            const idx = base + Math.min(lineLen - 1, k) * step;
            for (let c = 0; c < channels; c++) {
                acc[c] += src[idx + c];
            }
        }
        for (let i = 0; i < lineLen; i++) {
            const di = base + i * step;
            for (let c = 0; c < channels; c++) {
                dst[di + c] = acc[c] * inv;
            }
            const addIdx = base + Math.min(lineLen - 1, i + r + 1) * step;
            const subIdx = base + Math.max(0, i - r) * step;
            for (let c = 0; c < channels; c++) {
                acc[c] += src[addIdx + c] - src[subIdx + c];
            }
        }
    }
}

export function boxBlur(src, width, height, r, channels, passes = 2) {
    const buf = new Float32Array(src);
    const tmp = new Float32Array(src.length);
    for (let pass = 0; pass < passes; pass++) {
        blurAxis(buf, tmp, height, width, channels, width * channels, r, channels);
        blurAxis(tmp, buf, width, height, width * channels, channels, r, channels);
    }
    return buf;
}

export function applyBlur(image, radius = 5) {
    const r = Math.max(0, Math.round(finiteNum(radius, 5)));
    if (r === 0) return image;

    const { width, height, data: src } = image;
    const buf = boxBlur(src, width, height, r, 4);
    const data = new Uint8ClampedArray(src.length);
    for (let i = 0; i < buf.length; i++) {
        data[i] = clamp(Math.round(buf[i]));
    }
    return { width, height, data };
}

export function applyDetail(image, tex = 0, clar = 0) {
    const texVal = finiteNum(tex, 0);
    const clarVal = finiteNum(clar, 0);
    if (texVal === 0 && clarVal === 0) return image;

    const { width, height, data: src } = image;
    const count = width * height;
    const lum = new Float32Array(count);
    for (let p = 0, i = 0; p < count; p++, i += 4) {
        lum[p] = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
    }

    const blurTex = texVal !== 0 ? boxBlur(lum, width, height, 3, 1) : null;
    const blurClar = clarVal !== 0 ? boxBlur(lum, width, height, 24, 1) : null;
    const texF = (texVal / 100) * 0.8;
    const clarF = (clarVal / 100) * 0.7;

    const data = new Uint8ClampedArray(src.length);
    for (let p = 0, i = 0; p < count; p++, i += 4) {
        const l = lum[p];
        let delta = 0;
        if (blurTex) delta += texF * (l - blurTex[p]);
        if (blurClar) {
            const norm = clampRange(l / 255, 0, 1);
            const midW = 4 * norm * (1 - norm);
            delta += clarF * midW * (l - blurClar[p]);
        }

        data[i] = clamp(src[i] + delta);
        data[i + 1] = clamp(src[i + 1] + delta);
        data[i + 2] = clamp(src[i + 2] + delta);
        data[i + 3] = src[i + 3];
    }
    return { width, height, data };
}

function makeRng(seed) {
    let s = (seed >>> 0) || 0x9e3779b9;
    return () => {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        return (s >>> 0) / 4294967296;
    };
}

function gauss(rand) {
    return (rand() + rand() + rand() - 1.5) * 2;
}

function buildGrainGrid(gw, gh, seed) {
    const rand = makeRng(seed);
    const grid = new Float32Array(gw * gh);
    for (let i = 0; i < grid.length; i++) {
        grid[i] = gauss(rand);
    }
    return grid;
}

function sampleGrid(grid, row0, row1, x0, x1, sx, sy) {
    const top = grid[row0 + x0] + (grid[row0 + x1] - grid[row0 + x0]) * sx;
    const bot = grid[row1 + x0] + (grid[row1 + x1] - grid[row1 + x0]) * sx;
    return top + (bot - top) * sy;
}

export function applyGrain(image, amount = 25, size = 25, roughness = 50, color = 0) {
    const amt = clampRange(finiteNum(amount, 25), 0, 100);
    if (amt === 0) return image;

    const sz = clampRange(finiteNum(size, 25), 0, 100);
    const rough = clampRange(finiteNum(roughness, 50), 0, 100) / 100;
    const col = clampRange(finiteNum(color, 0), 0, 100) / 100;

    const { width, height, data: src } = image;
    const refScale = Math.max(1, Math.min(width, height) / 1000);
    const grainScale = (1 + (sz / 100) * 3.5) * refScale;
    const gw = Math.max(1, Math.round(width / grainScale));
    const gh = Math.max(1, Math.round(height / grainScale));
    const coarseGain = (gw < width ? 1.26 : 1) * (gh < height ? 1.26 : 1);

    const x0Arr = new Int32Array(width);
    const x1Arr = new Int32Array(width);
    const sxArr = new Float32Array(width);
    for (let x = 0; x < width; x++) {
        const gx = width > 1 && gw > 1 ? (x * (gw - 1)) / (width - 1) : 0;
        const x0 = gx | 0;
        const x1 = x0 + 1 < gw ? x0 + 1 : x0;
        const fx = gx - x0;
        x0Arr[x] = x0;
        x1Arr[x] = x1;
        sxArr[x] = fx * fx * (3 - 2 * fx);
    }

    const baseSeed = ((width * 73856093) ^ (height * 19349663) ^ 0x9e3779b9) >>> 0;
    const gridL = buildGrainGrid(gw, gh, baseSeed);
    const fineL = makeRng(baseSeed ^ 0x85ebca6b);

    let gridR = null;
    let gridG = null;
    let gridB = null;
    let fineR = null;
    let fineG = null;
    let fineB = null;
    if (col > 0) {
        gridR = buildGrainGrid(gw, gh, baseSeed ^ 0xc2b2ae35);
        gridG = buildGrainGrid(gw, gh, baseSeed ^ 0x27d4eb2f);
        gridB = buildGrainGrid(gw, gh, baseSeed ^ 0x165667b1);
        fineR = makeRng(baseSeed ^ 0x7f4a7c15);
        fineG = makeRng(baseSeed ^ 0x94d049bb);
        fineB = makeRng(baseSeed ^ 0xbf58476d);
    }

    const fineW = rough * 0.75;
    const coarseW = Math.sqrt(1 - fineW * fineW);
    const chromaMix = col * 0.65;
    const lumaMix = Math.sqrt(1 - chromaMix * chromaMix);
    const strength = (amt / 100) * 44;

    const data = new Uint8ClampedArray(src.length);
    for (let y = 0; y < height; y++) {
        const gy = height > 1 && gh > 1 ? (y * (gh - 1)) / (height - 1) : 0;
        const y0 = gy | 0;
        const y1 = y0 + 1 < gh ? y0 + 1 : y0;
        const fy = gy - y0;
        const sy = fy * fy * (3 - 2 * fy);
        const row0 = y0 * gw;
        const row1 = y1 * gw;
        let i = y * width * 4;

        for (let x = 0; x < width; x++, i += 4) {
            const a = src[i + 3];
            if (a === 0) {
                data[i] = src[i];
                data[i + 1] = src[i + 1];
                data[i + 2] = src[i + 2];
                data[i + 3] = 0;
                continue;
            }

            const r = src[i];
            const g = src[i + 1];
            const b = src[i + 2];
            const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
            const toneW = 2 * Math.sqrt(Math.max(0, lum * (1 - lum))) * (1.1 - 0.2 * lum);
            const amp = strength * toneW;

            const x0 = x0Arr[x];
            const x1 = x1Arr[x];
            const sx = sxArr[x];
            const cL = sampleGrid(gridL, row0, row1, x0, x1, sx, sy) * coarseGain;
            const nL = cL * coarseW + gauss(fineL) * fineW;

            if (col === 0) {
                const delta = nL * amp;
                data[i] = clamp(r + delta);
                data[i + 1] = clamp(g + delta);
                data[i + 2] = clamp(b + delta);
            } else {
                const nR = sampleGrid(gridR, row0, row1, x0, x1, sx, sy) * coarseGain * coarseW + gauss(fineR) * fineW;
                const nG = sampleGrid(gridG, row0, row1, x0, x1, sx, sy) * coarseGain * coarseW + gauss(fineG) * fineW;
                const nB = sampleGrid(gridB, row0, row1, x0, x1, sx, sy) * coarseGain * coarseW + gauss(fineB) * fineW;
                data[i] = clamp(r + (nL * lumaMix + nR * chromaMix) * amp);
                data[i + 1] = clamp(g + (nL * lumaMix + nG * chromaMix) * amp);
                data[i + 2] = clamp(b + (nL * lumaMix + nB * chromaMix) * amp);
            }
            data[i + 3] = a;
        }
    }
    return { width, height, data };
}
