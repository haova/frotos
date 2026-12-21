export async function decodeBlobToImage(blob) {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width: imgData.width, height: imgData.height, data: imgData.data };
}

export async function ensureOrigImage(item) {
    if (item.origImage) return item.origImage;
    if (!item.origPromise) {
        item.origPromise = decodeBlobToImage(item.blob).then((img) => {
            item.origImage = img;
            delete item.origPromise;
            return img;
        });
    }
    return item.origPromise;
}

export function imageToCanvas(image) {
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    ctx.putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
    return canvas;
}

export function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve) => {
        if (quality !== undefined && (type === "image/jpeg" || type === "image/webp")) {
            canvas.toBlob((blob) => resolve(blob), type, quality);
        } else {
            canvas.toBlob((blob) => resolve(blob), type || "image/png");
        }
    });
}

export async function createThumbnailBlob(source, maxDim = 240) {
    let srcW = 0;
    let srcH = 0;
    let drawSource = null;
    let closeBitmap = false;

    if (source instanceof Blob) {
        drawSource = await createImageBitmap(source);
        srcW = drawSource.width;
        srcH = drawSource.height;
        closeBitmap = true;
    } else if (source && source.data && source.width && source.height) {
        drawSource = imageToCanvas(source);
        srcW = source.width;
        srcH = source.height;
    } else {
        return null;
    }

    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(drawSource, 0, 0, dstW, dstH);
    if (closeBitmap) drawSource.close();

    return {
        blob: await canvasToBlob(canvas, "image/jpeg", 0.78),
        width: srcW,
        height: srcH
    };
}

export class LRUImageCache {
    constructor(maxEntries = 6) {
        this.maxEntries = maxEntries;
        this.map = new Map();
    }

    get(key) {
        if (!this.map.has(key)) return null;
        const val = this.map.get(key);
        this.map.delete(key);
        this.map.set(key, val);
        return val;
    }

    ensure(key) {
        let entry = this.get(key);
        if (!entry) {
            entry = { origImage: null, renderedImage: null, origPromise: null };
            this.map.set(key, entry);
        }
        return entry;
    }

    delete(key) {
        this.map.delete(key);
    }

    clear() {
        this.map.clear();
    }

    evict(pinnedKey = null) {
        if (this.map.size <= this.maxEntries) return;
        for (const key of this.map.keys()) {
            if (this.map.size <= this.maxEntries) break;
            if (key === pinnedKey) continue;
            this.map.delete(key);
        }
    }

    set(key, patch, pinnedKey = null) {
        const entry = this.ensure(key);
        Object.assign(entry, patch);
        this.evict(pinnedKey);
        return entry;
    }
}

export function drawHistogram(canvas, image) {
    if (!canvas || !image) return;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");
    const histBg = getComputedStyle(document.documentElement).getPropertyValue("--color-hist-bg").trim() || "#121212";
    ctx.fillStyle = histBg;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
        const gx = (i / 4) * width;
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, height);
        ctx.stroke();
    }

    const histR = new Uint32Array(256);
    const histG = new Uint32Array(256);
    const histB = new Uint32Array(256);
    const { data } = image;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        histR[data[i]]++;
        histG[data[i + 1]]++;
        histB[data[i + 2]]++;
    }

    let max = 1;
    for (let i = 1; i < 255; i++) {
        if (histR[i] > max) max = histR[i];
        if (histG[i] > max) max = histG[i];
        if (histB[i] > max) max = histB[i];
    }

    const pad = 4 * dpr;
    const plotH = height - pad * 2;
    const channels = [
        [histR, "#ff4d4d"],
        [histG, "#4dff4d"],
        [histB, "#4d88ff"]
    ];

    ctx.lineWidth = 1.5 * dpr;
    for (const [hist, color] of channels) {
        ctx.strokeStyle = color;
        ctx.beginPath();
        for (let i = 0; i < 256; i++) {
            const x = (i / 255) * width;
            const norm = Math.min(1, hist[i] / max);
            const y = height - pad - norm * plotH;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();
    }
}
