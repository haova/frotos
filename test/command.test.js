import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseEffect } from "../src/cli/args.js";
import { createLayer, formatCliCommand, formatEffectArg } from "../src/web/specs.js";

describe("web CLI command export", () => {
    it("formats an image with no effects", () => {
        assert.equal(
            formatCliCommand("photo.jpg", [], "image/jpeg"),
            "frotos -i photo.jpg -o photo-edited.jpg"
        );
    });

    it("omits default parameters and skips no-op layers", () => {
        const layers = [
            createLayer("crop"),
            createLayer("balance"),
            createLayer("adjust", { exp: 102, con: 98, sat: 92, temp: 4, hl: -18, sh: 12, vib: 10 }),
            createLayer("curve", { rgb: "0:14/64:60/192:200/255:246", b: "0:4/255:252" }),
            createLayer("scale", { value: 167 }),
            createLayer("detail", { tex: -6, clar: -6 }),
            createLayer("grain", { amount: 10, size: 18, roughness: 40, color: 6 }),
        ];

        assert.equal(
            formatCliCommand("input.jpg", layers, "image/jpeg"),
            [
                "frotos -i input.jpg -o input-edited.jpg",
                "-e balance",
                "-e adjust:exp=102,con=98,sat=92,temp=4,hl=-18,sh=12,vib=10",
                "-e curve:rgb=0:14/64:60/192:200/255:246,b=0:4/255:252",
                "-e scale:value=167",
                "-e detail:tex=-6,clar=-6",
                "-e grain:amount=10,size=18,roughness=40,color=6",
            ].join(" ")
        );
    });

    it("quotes filenames with spaces or single quotes safely", () => {
        assert.equal(
            formatCliCommand("my photo's 1.png", [createLayer("blur")], "image/png"),
            "frotos -i 'my photo'\\''s 1.png' -o 'my photo'\\''s 1-edited.png' -e blur"
        );
    });

    it("round-trips formatted effect args through CLI parseEffect", () => {
        const layers = [
            createLayer("crop", { x: 10, y: 20, width: 60, ratio: "16/9" }),
            createLayer("rotate", { angle: -90 }),
            createLayer("balance"),
            createLayer("adjust", { temp: -8, tint: 5, con: 106 }),
            createLayer("curve", { rgb: "0:12/128:136/255:248", b: "0:8/255:246" }),
            createLayer("grain", { amount: 10, size: 18, roughness: 40, color: 0 }),
        ];

        for (const layer of layers) {
            const arg = formatEffectArg(layer);
            assert.ok(arg, `expected arg for ${layer.type}`);
            const parsed = parseEffect(arg);
            assert.equal(parsed.type, layer.type);
            for (const [k, v] of Object.entries(parsed)) {
                if (k === "type") continue;
                assert.equal(v, layer[k], `${layer.type}.${k}`);
            }
        }
    });

    it("skips disabled layers and formats crop:auto with optional ratio", () => {
        const layers = [
            { ...createLayer("blur", { radius: 10 }), enabled: false },
            { ...createLayer("crop", { ratio: "4/3" }), auto: true },
            { ...createLayer("crop"), auto: true },
            { ...createLayer("rotate"), auto: true }
        ];
        assert.equal(
            formatCliCommand("shot.png", layers, "image/png"),
            "frotos -i shot.png -o shot-edited.png -e crop:auto,ratio=4/3 -e crop:auto -e rotate:auto"
        );
        const parsedRot = parseEffect(formatEffectArg({ ...createLayer("rotate"), auto: true }));
        assert.deepEqual(parsedRot, { type: "rotate", auto: true });
    });
});
