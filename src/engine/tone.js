import { clamp, clampRange, findPercentile, finiteNum } from "./math.js";

export function applyBalance(image, strength = 100) {
    const s = clampRange(finiteNum(strength, 100), 0, 100) / 100;
    if (s === 0) return image;

    const { width, height, data: src } = image;
    const histL = new Uint32Array(256);
    let sogR = 0;
    let sogG = 0;
    let sogB = 0;
    let neuR = 0;
    let neuG = 0;
    let neuB = 0;
    let neuCount = 0;
    let wbCount = 0;
    let count = 0;

    for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        const r = src[i];
        const g = src[i + 1];
        const b = src[i + 2];
        count++;

        if (r > 8 && r < 247 && g > 8 && g < 247 && b > 8 && b < 247) {
            const rn = r / 255;
            const gn = g / 255;
            const bn = b / 255;
            const r2 = rn * rn;
            const g2 = gn * gn;
            const b2 = bn * bn;
            sogR += r2 * r2 * r2;
            sogG += g2 * g2 * g2;
            sogB += b2 * b2 * b2;
            wbCount++;

            const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
            const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
            if (maxC - minC < 0.2 * maxC && maxC > 35 && maxC < 245) {
                neuR += r;
                neuG += g;
                neuB += b;
                neuCount++;
            }
        }
    }

    if (count === 0) return image;

    let wbR = 1;
    let wbG = 1;
    let wbB = 1;
    if (wbCount > 0) {
        const sR = Math.pow(sogR / wbCount, 1 / 6);
        const sG = Math.pow(sogG / wbCount, 1 / 6);
        const sB = Math.pow(sogB / wbCount, 1 / 6);
        const sMean = Math.max(1e-6, (sR + sG + sB) / 3);
        let estR = sR / sMean;
        let estG = sG / sMean;
        let estB = sB / sMean;
        if (neuCount > 0) {
            const nMean = Math.max(1, (neuR + neuG + neuB) / 3);
            const conf = Math.min(1, neuCount / wbCount / 0.08);
            estR += (neuR / nMean - estR) * conf;
            estG += (neuG / nMean - estG) * conf;
            estB += (neuB / nMean - estB) * conf;
        }
        wbR = clampRange(1 + 0.75 * (1 / Math.max(1e-6, estR) - 1), 0.65, 1.5);
        wbG = clampRange(1 + 0.75 * (1 / Math.max(1e-6, estG) - 1), 0.65, 1.5);
        wbB = clampRange(1 + 0.75 * (1 / Math.max(1e-6, estB) - 1), 0.65, 1.5);
    }

    for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3] === 0) continue;
        const sr = src[i];
        const sg = src[i + 1];
        const sb = src[i + 2];
        const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
        const hlFade = lum > 220 ? Math.max(0, 1 - (lum - 220) / 35) : 1;
        const wr = sr * (1 + (wbR - 1) * hlFade);
        const wg = sg * (1 + (wbG - 1) * hlFade);
        const wb = sb * (1 + (wbB - 1) * hlFade);
        const wL = 0.299 * wr + 0.587 * wg + 0.114 * wb;
        histL[clamp(Math.round(wL))]++;
    }

    const lowL = findPercentile(histL, count, 0.001);
    const highL = findPercentile(histL, count, 0.999);
    const midL = findPercentile(histL, count, 0.5);

    const blackPt = lowL > 8 ? lowL - 4 : 0;
    const whitePt = highL < 247 ? highL + 4 : 255;
    const span = Math.max(1, whitePt - blackPt);
    const toneScale = 255 / span;
    const chromaScale = clampRange(1 + (toneScale - 1) * 0.15, 1, 1.35);

    const midNorm = clampRange((midL - blackPt) / span, 0.05, 0.95);
    const rawGamma = midNorm >= 0.42 && midNorm <= 0.58 ? 1 : Math.log(0.5) / Math.log(midNorm);
    const gamma = clampRange(rawGamma, 0.85, 1.2);
    const useGamma = Math.abs(gamma - 1) > 0.01;
    const useWB = Math.abs(wbR - 1) > 0.01 || Math.abs(wbG - 1) > 0.01 || Math.abs(wbB - 1) > 0.01;
    const useDither = toneScale > 1.02 || useGamma || useWB;

    const data = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
        const sr = src[i];
        const sg = src[i + 1];
        const sb = src[i + 2];

        // Keep highlights neutral
        const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
        const hlFade = lum > 220 ? Math.max(0, 1 - (lum - 220) / 35) : 1;
        const wr = sr * (1 + (wbR - 1) * hlFade);
        const wg = sg * (1 + (wbG - 1) * hlFade);
        const wb = sb * (1 + (wbB - 1) * hlFade);
        const wL = 0.299 * wr + 0.587 * wg + 0.114 * wb;

        let targetL = clamp((wL - blackPt) * toneScale);
        if (useGamma) {
            targetL = 255 * Math.pow(targetL / 255, gamma);
        }

        const edgeFade = Math.min(1, targetL / 24, (255 - targetL) / 24);
        const effChroma = 1 + (chromaScale - 1) * edgeFade;
        let r = targetL + (wr - wL) * effChroma;
        let g = targetL + (wg - wL) * effChroma;
        let b = targetL + (wb - wL) * effChroma;

        if (useDither) {
            const u1 = (((Math.sin(i * 12.9898) * 43758.5453) % 1) + 1) % 1;
            const u2 = (((Math.sin((i + 1) * 78.233) * 43758.5453) % 1) + 1) % 1;
            const d = u1 - u2;
            r += d;
            g += d;
            b += d;
        }

        data[i] = clamp(sr + (clamp(r) - sr) * s);
        data[i + 1] = clamp(sg + (clamp(g) - sg) * s);
        data[i + 2] = clamp(sb + (clamp(b) - sb) * s);
        data[i + 3] = src[i + 3];
    }

    return { width, height, data };
}

export function applyAdjust(
    image,
    exp = 100,
    con = 100,
    sat = 100,
    temp = 0,
    tint = 0,
    hl = 0,
    sh = 0,
    wh = 0,
    bl = 0,
    vib = 0
) {
    const { width, height, data: src } = image;
    const data = new Uint8ClampedArray(src.length);

    const expVal = finiteNum(exp, 100);
    const conVal = finiteNum(con, 100);
    const satVal = finiteNum(sat, 100);
    const tempVal = finiteNum(temp, 0);
    const tintVal = finiteNum(tint, 0);
    const hlVal = finiteNum(hl, 0);
    const shVal = finiteNum(sh, 0);
    const whVal = finiteNum(wh, 0);
    const blVal = finiteNum(bl, 0);
    const vibVal = finiteNum(vib, 0);

    const expF = expVal / 100;
    const conF = conVal / 100;
    const satF = satVal / 100;

    for (let i = 0; i < src.length; i += 4) {
        // 1. White Balance (Temperature & Tint)
        let r = src[i] + tempVal * 0.5;
        let g = src[i + 1] + tintVal * 0.5;
        let b = src[i + 2] - tempVal * 0.5;

        // 2. Exposure (linear)
        r *= expF;
        g *= expF;
        b *= expF;

        // 3. Contrast (tone)
        r = (r - 128) * conF + 128;
        g = (g - 128) * conF + 128;
        b = (b - 128) * conF + 128;

        // 4. Highlights, Shadows, Whites, Blacks
        const lum = Math.max(0, Math.min(1, (0.299 * r + 0.587 * g + 0.114 * b) / 255));
        const hlD = hlVal * 0.6 * (lum * lum);
        const shD = shVal * 0.6 * ((1 - lum) * (1 - lum));
        const wbD = whVal * 0.4 * lum + blVal * 0.4 * (1 - lum);
        const toneDelta = hlD + shD + wbD;
        r += toneDelta;
        g += toneDelta;
        b += toneDelta;

        // 5. Vibrance
        if (vibVal !== 0) {
            const maxC = Math.max(r, g, b);
            const minC = Math.min(r, g, b);
            const satLevel = Math.max(0, Math.min(1, (maxC - minC) / 255));
            const vibF = 1 + (vibVal / 100) * (1 - satLevel);
            const vGray = 0.299 * r + 0.587 * g + 0.114 * b;
            r = vGray + (r - vGray) * vibF;
            g = vGray + (g - vGray) * vibF;
            b = vGray + (b - vGray) * vibF;
        }

        // 6. Saturation
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        r = gray + (r - gray) * satF;
        g = gray + (g - gray) * satF;
        b = gray + (b - gray) * satF;

        // 7. Clamp to 8-bit at the end
        data[i] = clamp(r);
        data[i + 1] = clamp(g);
        data[i + 2] = clamp(b);
        data[i + 3] = src[i + 3];
    }

    return { width, height, data };
}

export function parseCurvePoints(raw) {
    if (raw == null) return null;
    const pts = [];

    if (Array.isArray(raw)) {
        for (const item of raw) {
            let x;
            let y;
            if (Array.isArray(item) && item.length >= 2) {
                x = finiteNum(item[0], NaN);
                y = finiteNum(item[1], NaN);
            } else if (item && typeof item === "object") {
                x = finiteNum(item.x, NaN);
                y = finiteNum(item.y, NaN);
            } else {
                continue;
            }
            if (Number.isFinite(x) && Number.isFinite(y)) {
                pts.push([clamp(x), clamp(y)]);
            }
        }
    } else if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (!trimmed) return null;
        const tokens = trimmed.includes(";")
            ? trimmed.split(/;+/)
            : trimmed.split(/[/\s]+/);
        for (const tok of tokens) {
            if (!tok) continue;
            const sep = tok.includes(":") ? ":" : tok.includes("/") ? "/" : null;
            if (!sep) continue;
            const parts = tok.split(sep);
            if (parts.length !== 2) continue;
            const x = finiteNum(parts[0], NaN);
            const y = finiteNum(parts[1], NaN);
            if (Number.isFinite(x) && Number.isFinite(y)) {
                pts.push([clamp(x), clamp(y)]);
            }
        }
    } else {
        return null;
    }

    if (pts.length < 2) return null;

    pts.sort((a, b) => a[0] - b[0]);
    const dedup = [];
    for (const p of pts) {
        if (dedup.length > 0 && dedup[dedup.length - 1][0] === p[0]) {
            dedup[dedup.length - 1] = p;
        } else {
            dedup.push(p);
        }
    }
    return dedup.length >= 2 ? dedup : null;
}

export function buildCurveLut(points) {
    const lut = new Uint8Array(256);
    const pts = parseCurvePoints(points);

    if (!pts || pts.length < 2) {
        for (let i = 0; i < 256; i++) lut[i] = i;
        return lut;
    }

    const n = pts.length;
    const dx = new Float64Array(n - 1);
    const m = new Float64Array(n - 1);
    for (let k = 0; k < n - 1; k++) {
        dx[k] = pts[k + 1][0] - pts[k][0];
        m[k] = (pts[k + 1][1] - pts[k][1]) / dx[k];
    }

    const t = new Float64Array(n);
    t[0] = m[0];
    t[n - 1] = m[n - 2];
    for (let k = 1; k < n - 1; k++) {
        if (m[k - 1] * m[k] <= 0) {
            t[k] = 0;
        } else {
            const w1 = 2 * dx[k] + dx[k - 1];
            const w2 = dx[k] + 2 * dx[k - 1];
            t[k] = (w1 + w2) / (w1 / m[k - 1] + w2 / m[k]);
        }
    }

    for (let k = 0; k < n - 1; k++) {
        if (m[k] === 0) {
            t[k] = 0;
            t[k + 1] = 0;
        } else {
            const a = t[k] / m[k];
            const b = t[k + 1] / m[k];
            const s = a * a + b * b;
            if (s > 9) {
                const tau = 3 / Math.sqrt(s);
                t[k] = tau * a * m[k];
                t[k + 1] = tau * b * m[k];
            }
        }
    }

    let seg = 0;
    const xFirst = pts[0][0];
    const yFirst = clamp(Math.round(pts[0][1]));
    const xLast = pts[n - 1][0];
    const yLast = clamp(Math.round(pts[n - 1][1]));

    for (let x = 0; x < 256; x++) {
        if (x <= xFirst) {
            lut[x] = yFirst;
        } else if (x >= xLast) {
            lut[x] = yLast;
        } else {
            while (seg < n - 2 && x > pts[seg + 1][0]) seg++;
            const h = dx[seg];
            const u = (x - pts[seg][0]) / h;
            const u2 = u * u;
            const u3 = u2 * u;
            const h00 = 2 * u3 - 3 * u2 + 1;
            const h10 = u3 - 2 * u2 + u;
            const h01 = -2 * u3 + 3 * u2;
            const h11 = u3 - u2;
            const y = h00 * pts[seg][1] + h10 * h * t[seg] + h01 * pts[seg + 1][1] + h11 * h * t[seg + 1];
            lut[x] = clamp(Math.round(y));
        }
    }

    return lut;
}

function isIdentityLut(lut) {
    for (let i = 0; i < 256; i++) {
        if (lut[i] !== i) return false;
    }
    return true;
}

export function applyCurve(image, rgb, r, g, b) {
    const lutRGB = buildCurveLut(rgb);
    const rawR = buildCurveLut(r);
    const rawG = buildCurveLut(g);
    const rawB = buildCurveLut(b);

    if (isIdentityLut(lutRGB) && isIdentityLut(rawR) && isIdentityLut(rawG) && isIdentityLut(rawB)) {
        return image;
    }

    const lutR = new Uint8Array(256);
    const lutG = new Uint8Array(256);
    const lutB = new Uint8Array(256);
    for (let v = 0; v < 256; v++) {
        lutR[v] = lutRGB[rawR[v]];
        lutG[v] = lutRGB[rawG[v]];
        lutB[v] = lutRGB[rawB[v]];
    }

    const { width, height, data: src } = image;
    const data = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
        data[i] = lutR[src[i]];
        data[i + 1] = lutG[src[i + 1]];
        data[i + 2] = lutB[src[i + 2]];
        data[i + 3] = src[i + 3];
    }

    return { width, height, data };
}
