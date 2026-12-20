export function makeImage(width, height, pixelFn) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const [r, g, b, a = 255] = pixelFn(x, y, width, height);
            const idx = (y * width + x) * 4;
            data[idx] = r;
            data[idx + 1] = g;
            data[idx + 2] = b;
            data[idx + 3] = a;
        }
    }
    return { width, height, data };
}

export function makeSolid(width, height, r, g, b, a = 255) {
    return makeImage(width, height, () => [r, g, b, a]);
}

export function makeCheckerboard(width, height, cellSize = 8, c1 = [20, 20, 20], c2 = [235, 235, 235]) {
    return makeImage(width, height, (x, y) => {
        const cx = Math.floor(x / cellSize);
        const cy = Math.floor(y / cellSize);
        const c = (cx + cy) % 2 === 0 ? c1 : c2;
        return [c[0], c[1], c[2], 255];
    });
}

export function makeBalancedScene(width = 300, height = 200) {
    return makeImage(width, height, (x, y) => {
        const u = x / width;
        const v = y / height;

        // Smooth sky/ground gradient background with moderate color
        let r = 60 + 110 * v + 25 * u;
        let g = 100 + 80 * (1 - Math.abs(v - 0.5)) + 20 * (1 - u);
        let b = 175 - 115 * v;

        // Crisp high-contrast geometric subject placed near rule-of-thirds point (1/3, 1/3)
        const sx = width / 3;
        const sy = height / 3;
        const sw = width * 0.22;
        const sh = height * 0.28;
        if (Math.abs(x - sx) <= sw / 2 && Math.abs(y - sy) <= sh / 2) {
            const dx = Math.floor((x - (sx - sw / 2)) / 4);
            const dy = Math.floor((y - (sy - sh / 2)) / 4);
            if ((dx + dy) % 2 === 0) {
                r = 225;
                g = 215;
                b = 200;
            } else {
                r = 28;
                g = 32;
                b = 42;
            }
        }

        // Clean horizon line across the lower third
        const horizonY = Math.round(height * 0.68);
        if (Math.abs(y - horizonY) <= 1) {
            r = 35;
            g = 40;
            b = 48;
        }

        return [r, g, b, 255];
    });
}

export function makeBokehScene(width = 300, height = 200) {
    return makeImage(width, height, (x, y) => {
        const u = x / width;
        const v = y / height;

        // Very smooth low-frequency background
        let r = 90 + 60 * u;
        let g = 110 + 40 * v;
        let b = 135 - 30 * u;

        // Single sharp high-contrast textured patch centered around (0.7, 0.3)
        const cx = width * 0.7;
        const cy = height * 0.3;
        const halfW = width * 0.1;
        const halfH = height * 0.12;
        if (Math.abs(x - cx) <= halfW && Math.abs(y - cy) <= halfH) {
            const cellX = Math.floor(x / 3);
            const cellY = Math.floor(y / 3);
            if ((cellX + cellY) % 2 === 0) {
                r = 245;
                g = 245;
                b = 245;
            } else {
                r = 15;
                g = 15;
                b = 15;
            }
        }

        return [r, g, b, 255];
    });
}

export function makeTiltedLines(width = 320, height = 240, angleDeg = 0) {
    const rad = (angleDeg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    const cx = width / 2;
    const cy = height / 2;

    return makeImage(width, height, (x, y) => {
        const dx = x - cx;
        const dy = y - cy;
        const ry = -dx * sinA + dy * cosA;
        const band = Math.floor((ry + 1000) / 24);
        const v = band % 2 === 0 ? 225 : 30;
        return [v, v, v, 255];
    });
}

export function makeSmoothTiltedHorizon(width = 320, height = 240, angleDeg = 0, transitionPx = 4) {
    const rad = (angleDeg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    const cx = width / 2;
    const cy = height / 2;
    const period = 48;
    const halfPeriod = period / 2;
    const ramp = Math.max(0.5, transitionPx);

    return makeImage(width, height, (x, y) => {
        const dx = x - cx;
        const dy = y - cy;
        const ry = -dx * sinA + dy * cosA;
        const phase = (((ry + 1000) % period) + period) % period;
        const distToEdge = Math.min(phase, Math.abs(phase - halfPeriod), period - phase);
        const insideHigh = phase < halfPeriod;
        const blend = distToEdge >= ramp ? (insideHigh ? 1 : 0) : insideHigh ? 0.5 + 0.5 * (distToEdge / ramp) : 0.5 - 0.5 * (distToEdge / ramp);
        const v = 30 + blend * 195;
        return [v, v, v, 255];
    });
}

export function assertAllFiniteNumbers(obj, path = "root") {
    if (typeof obj === "number") {
        if (!Number.isFinite(obj)) {
            throw new Error(`Expected finite number at ${path}, got ${obj}`);
        }
        return;
    }
    if (obj && typeof obj === "object") {
        for (const [k, v] of Object.entries(obj)) {
            assertAllFiniteNumbers(v, `${path}.${k}`);
        }
    }
}

function mulberry32(seed) {
    let t = seed >>> 0;
    return () => {
        t += 0x6d2b79f5;
        let r = Math.imul(t ^ (t >>> 15), 1 | t);
        r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
}

export function addDeterministicNoise(img, amplitude, seed = 42) {
    const rand = mulberry32(seed);
    const data = new Uint8ClampedArray(img.data.length);
    for (let i = 0; i < img.data.length; i += 4) {
        data[i] = img.data[i] + (rand() * 2 - 1) * amplitude;
        data[i + 1] = img.data[i + 1] + (rand() * 2 - 1) * amplitude;
        data[i + 2] = img.data[i + 2] + (rand() * 2 - 1) * amplitude;
        data[i + 3] = img.data[i + 3];
    }
    return { width: img.width, height: img.height, data };
}

export function cloneImage(img) {
    return {
        width: img.width,
        height: img.height,
        data: new Uint8ClampedArray(img.data),
    };
}

export function pixelAt(img, x, y) {
    const idx = (y * img.width + x) * 4;
    return [img.data[idx], img.data[idx + 1], img.data[idx + 2], img.data[idx + 3]];
}

export function meanRGB(img) {
    const count = img.width * img.height;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < img.data.length; i += 4) {
        r += img.data[i];
        g += img.data[i + 1];
        b += img.data[i + 2];
    }
    return { r: r / count, g: g / count, b: b / count };
}

export function lumaAt(data, idx) {
    return 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
}

export function meanLuma(img) {
    const count = img.width * img.height;
    let sum = 0;
    for (let i = 0; i < img.data.length; i += 4) {
        sum += lumaAt(img.data, i);
    }
    return sum / count;
}

export function lumaStdDev(img) {
    const count = img.width * img.height;
    const mean = meanLuma(img);
    let sq = 0;
    for (let i = 0; i < img.data.length; i += 4) {
        const d = lumaAt(img.data, i) - mean;
        sq += d * d;
    }
    return Math.sqrt(sq / count);
}

export function edgeEnergy(img) {
    const { width, height, data } = img;
    let sum = 0;
    let count = 0;
    for (let y = 0; y < height - 1; y++) {
        for (let x = 0; x < width - 1; x++) {
            const idx = (y * width + x) * 4;
            const l0 = lumaAt(data, idx);
            const lx = lumaAt(data, idx + 4);
            const ly = lumaAt(data, idx + width * 4);
            sum += Math.abs(l0 - lx) + Math.abs(l0 - ly);
            count += 2;
        }
    }
    return count > 0 ? sum / count : 0;
}

export function meanChroma(img) {
    const count = img.width * img.height;
    let sum = 0;
    for (let i = 0; i < img.data.length; i += 4) {
        const r = img.data[i];
        const g = img.data[i + 1];
        const b = img.data[i + 2];
        sum += Math.max(r, g, b) - Math.min(r, g, b);
    }
    return sum / count;
}
