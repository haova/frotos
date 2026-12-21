import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    createPinFromLayer,
    extractLayerParams,
    hasPendingPins,
    syncPinnedEffectsForPhoto
} from "../src/web/pin-utils.js";
import { createLayer } from "../src/web/specs.js";

describe("lazy pin effects", () => {
    it("extracts only effect parameters and strips UI metadata", () => {
        const layer = {
            ...createLayer("adjust", { exp: 120, temp: -10 }),
            id: "ly_1",
            enabled: false,
            pinId: "pin_1",
            pinVersion: 2,
            collapsed: true
        };
        const params = extractLayerParams(layer);
        assert.equal(params.exp, 120);
        assert.equal(params.temp, -10);
        assert.equal("id" in params, false);
        assert.equal("enabled" in params, false);
        assert.equal("pinId" in params, false);
        assert.equal("pinVersion" in params, false);
        assert.equal("collapsed" in params, false);
    });

    it("detects pending pins accurately and ignores dismissed pins", () => {
        const pinA = createPinFromLayer(createLayer("balance", { strength: 80 }), "pin_a");
        const pinB = createPinFromLayer(createLayer("adjust", { con: 120 }), "pin_b");
        const photoUnvisited = { effectsList: [], dismissedPinIds: [] };
        assert.equal(hasPendingPins(photoUnvisited, [pinA, pinB]), true);

        const photoSynced = {
            effectsList: [
                { ...createLayer("balance", { strength: 80 }), pinId: "pin_a", pinVersion: 1 },
                { ...createLayer("adjust", { con: 120 }), pinId: "pin_b", pinVersion: 1 }
            ],
            dismissedPinIds: []
        };
        assert.equal(hasPendingPins(photoSynced, [pinA, pinB]), false);

        const photoDismissed = { effectsList: [], dismissedPinIds: ["pin_a", "pin_b"] };
        assert.equal(hasPendingPins(photoDismissed, [pinA, pinB]), false);

        // Bump version -> becomes pending again on revisit
        const pinAUpdated = { ...pinA, version: 2, strength: 50 };
        assert.equal(hasPendingPins(photoSynced, [pinAUpdated, pinB]), true);
    });

    it("applies pinned effects lazily to only the target photo without mutating others", () => {
        const pin1 = createPinFromLayer(createLayer("balance", { strength: 90 }), "pin_1");
        const pin2 = createPinFromLayer(createLayer("crop", { ratio: "16/9", auto: true }), "pin_2");

        const photoA = {
            effectsList: [{ id: "local_1", ...createLayer("grain", { amount: 20 }), enabled: true }],
            dismissedPinIds: []
        };
        const photoB = { effectsList: [], dismissedPinIds: [] };

        let seq = 0;
        const resultA = syncPinnedEffectsForPhoto(photoA, [pin1, pin2], () => `gen_${++seq}`);
        assert.equal(resultA.changed, true);
        assert.equal(resultA.addedCount, 2);
        assert.equal(resultA.updatedCount, 0);
        assert.equal(resultA.layers.length, 3);
        // Pinned effects inserted in pin order before existing local layers
        assert.equal(resultA.layers[0].pinId, "pin_1");
        assert.equal(resultA.layers[1].pinId, "pin_2");
        assert.equal(resultA.layers[1].auto, true);
        assert.equal(resultA.layers[1].autoResolved, false);
        assert.equal(resultA.layers[2].id, "local_1");
        // photoB must remain untouched!
        assert.equal(photoB.effectsList.length, 0);
        assert.equal(hasPendingPins(photoB, [pin1, pin2]), true);
    });

    it("updates existing pinned layer when global pin version increases", () => {
        const pin = {
            ...createPinFromLayer(createLayer("adjust", { exp: 135, con: 110 }), "pin_1"),
            version: 3
        };
        const photo = {
            effectsList: [
                {
                    id: "ly_existing",
                    ...createLayer("adjust", { exp: 105, con: 100 }),
                    enabled: true,
                    pinId: "pin_1",
                    pinVersion: 1
                }
            ],
            dismissedPinIds: []
        };

        const res = syncPinnedEffectsForPhoto(photo, [pin]);
        assert.equal(res.changed, true);
        assert.equal(res.addedCount, 0);
        assert.equal(res.updatedCount, 1);
        assert.equal(res.layers[0].exp, 135);
        assert.equal(res.layers[0].con, 110);
        assert.equal(res.layers[0].pinVersion, 3);
    });

    it("respects dismissedPinIds so detached/removed pinned layers are not resurrected", () => {
        const pin = createPinFromLayer(createLayer("blur", { radius: 8 }), "pin_blur");
        const photo = { effectsList: [], dismissedPinIds: ["pin_blur"] };
        const res = syncPinnedEffectsForPhoto(photo, [pin]);
        assert.equal(res.changed, false);
        assert.equal(res.layers.length, 0);
    });

    it("preserves rotate auto flag and resets autoResolved on pin sync/update", () => {
        const pin = createPinFromLayer({ ...createLayer("rotate"), auto: true }, "pin_rot");
        assert.equal(pin.auto, true);

        const photo = { effectsList: [], dismissedPinIds: [] };
        const added = syncPinnedEffectsForPhoto(photo, [pin], () => "ly_rot");
        assert.equal(added.changed, true);
        assert.equal(added.layers[0].auto, true);
        assert.equal(added.layers[0].autoResolved, false);

        // Simulate resolved state then pin version bump
        photo.effectsList = [{ ...added.layers[0], angle: 90, autoResolved: true }];
        const updated = syncPinnedEffectsForPhoto(photo, [{ ...pin, version: 2 }]);
        assert.equal(updated.updatedCount, 1);
        assert.equal(updated.layers[0].autoResolved, false);
    });
});
