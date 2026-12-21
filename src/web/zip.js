const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC32_TABLE[i] = c >>> 0;
}

export function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
        crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function deduplicateName(rawName, used) {
    const clean = String(rawName || "file").replace(/^\/+/, "").replace(/\\/g, "/");
    if (!used.has(clean.toLowerCase())) {
        used.add(clean.toLowerCase());
        return clean;
    }

    const slashIdx = clean.lastIndexOf("/");
    const dir = slashIdx >= 0 ? clean.slice(0, slashIdx + 1) : "";
    const file = slashIdx >= 0 ? clean.slice(slashIdx + 1) : clean;
    const dotIdx = file.lastIndexOf(".");
    const base = dotIdx > 0 ? file.slice(0, dotIdx) : file;
    const ext = dotIdx > 0 ? file.slice(dotIdx) : "";

    let n = 2;
    while (true) {
        const candidate = `${dir}${base}-${n}${ext}`;
        if (!used.has(candidate.toLowerCase())) {
            used.add(candidate.toLowerCase());
            return candidate;
        }
        n += 1;
    }
}

export function buildZipUint8Array(entries = []) {
    const encoder = new TextEncoder();
    const usedNames = new Set();
    const records = [];
    let localTotalSize = 0;
    let centralTotalSize = 0;

    for (const entry of entries) {
        const name = deduplicateName(entry.name, usedNames);
        const nameBytes = encoder.encode(name);
        const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
        const crc = crc32(data);
        const offset = localTotalSize;

        records.push({ nameBytes, data, crc, offset });
        localTotalSize += 30 + nameBytes.length + data.length;
        centralTotalSize += 46 + nameBytes.length;
    }

    const eocdSize = 22;
    const out = new Uint8Array(localTotalSize + centralTotalSize + eocdSize);
    const view = new DataView(out.buffer);

    let pos = 0;
    for (const rec of records) {
        // Local File Header
        view.setUint32(pos, 0x04034b50, true);
        view.setUint16(pos + 4, 20, true); // version needed
        view.setUint16(pos + 6, 0x0800, true); // UTF-8 flag
        view.setUint16(pos + 8, 0, true); // store (method 0)
        view.setUint16(pos + 10, 0, true); // mod time
        view.setUint16(pos + 12, 0x21, true); // mod date
        view.setUint32(pos + 14, rec.crc, true);
        view.setUint32(pos + 18, rec.data.length, true); // compressed size
        view.setUint32(pos + 22, rec.data.length, true); // uncompressed size
        view.setUint16(pos + 26, rec.nameBytes.length, true);
        view.setUint16(pos + 28, 0, true); // extra field len
        out.set(rec.nameBytes, pos + 30);
        out.set(rec.data, pos + 30 + rec.nameBytes.length);
        pos += 30 + rec.nameBytes.length + rec.data.length;
    }

    const centralDirOffset = pos;
    for (const rec of records) {
        // Central Directory File Header
        view.setUint32(pos, 0x02014b50, true);
        view.setUint16(pos + 4, 20, true); // version made by
        view.setUint16(pos + 6, 20, true); // version needed
        view.setUint16(pos + 8, 0x0800, true); // UTF-8 flag
        view.setUint16(pos + 10, 0, true); // store (method 0)
        view.setUint16(pos + 12, 0, true); // mod time
        view.setUint16(pos + 14, 0x21, true); // mod date
        view.setUint32(pos + 16, rec.crc, true);
        view.setUint32(pos + 20, rec.data.length, true);
        view.setUint32(pos + 24, rec.data.length, true);
        view.setUint16(pos + 28, rec.nameBytes.length, true);
        view.setUint16(pos + 30, 0, true); // extra len
        view.setUint16(pos + 32, 0, true); // comment len
        view.setUint16(pos + 34, 0, true); // disk number
        view.setUint16(pos + 36, 0, true); // internal attrs
        view.setUint32(pos + 38, 0, true); // external attrs
        view.setUint32(pos + 42, rec.offset, true);
        out.set(rec.nameBytes, pos + 46);
        pos += 46 + rec.nameBytes.length;
    }

    // End of Central Directory Record
    view.setUint32(pos, 0x06054b50, true);
    view.setUint16(pos + 4, 0, true);
    view.setUint16(pos + 6, 0, true);
    view.setUint16(pos + 8, records.length, true);
    view.setUint16(pos + 10, records.length, true);
    view.setUint32(pos + 12, centralTotalSize, true);
    view.setUint32(pos + 16, centralDirOffset, true);
    view.setUint16(pos + 20, 0, true);

    return out;
}

export function buildZipBlob(entries) {
    return new Blob([buildZipUint8Array(entries)], { type: "application/zip" });
}
