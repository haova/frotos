import { clamp, clampRange, findPercentile, finiteNum } from "./math.js";

export function applyAuto(image, strength = 100) {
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
    const useDither = toneScale > 1.02 || useGamma;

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
            const d = (((Math.sin(i * 12.9898) * 43758.5453) % 1) + 1) % 1 - 0.5;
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
