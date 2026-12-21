import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildZipUint8Array, crc32 } from "../src/web/zip.js";

describe("zip builder", () => {
    it("computes standard IEEE CRC-32 for known input", () => {
        const bytes = new TextEncoder().encode("123456789");
        assert.equal(crc32(bytes), 0xcbf43926);
    });

    it("builds a valid PKZIP store archive with deduplicated filenames", () => {
        const enc = new TextEncoder();
        const dec = new TextDecoder();
        const zip = buildZipUint8Array([
            { name: "photo.jpg", data: enc.encode("hello") },
            { name: "photo.jpg", data: enc.encode("world!") }
        ]);
        const view = new DataView(zip.buffer);

        // Local file header 1
        assert.equal(view.getUint32(0, true), 0x04034b50);
        const nameLen1 = view.getUint16(26, true);
        const dataLen1 = view.getUint32(22, true);
        assert.equal(dec.decode(zip.subarray(30, 30 + nameLen1)), "photo.jpg");
        assert.equal(dec.decode(zip.subarray(30 + nameLen1, 30 + nameLen1 + dataLen1)), "hello");

        // Local file header 2 (deduplicated)
        const offset2 = 30 + nameLen1 + dataLen1;
        assert.equal(view.getUint32(offset2, true), 0x04034b50);
        const nameLen2 = view.getUint16(offset2 + 26, true);
        const dataLen2 = view.getUint32(offset2 + 22, true);
        assert.equal(dec.decode(zip.subarray(offset2 + 30, offset2 + 30 + nameLen2)), "photo-2.jpg");
        assert.equal(
            dec.decode(zip.subarray(offset2 + 30 + nameLen2, offset2 + 30 + nameLen2 + dataLen2)),
            "world!"
        );

        // EOCD record at tail
        const eocdOffset = zip.length - 22;
        assert.equal(view.getUint32(eocdOffset, true), 0x06054b50);
        assert.equal(view.getUint16(eocdOffset + 8, true), 2);
        assert.equal(view.getUint16(eocdOffset + 10, true), 2);
        const cdOffset = view.getUint32(eocdOffset + 16, true);
        assert.equal(view.getUint32(cdOffset, true), 0x02014b50);
    });
});
