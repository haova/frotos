import { EFFECT_SPECS } from "./specs.js";

const STORAGE_KEY = "frotos:pinned-effects";

let idCounter = 0;
function defaultMakeId(prefix = "id") {
    idCounter += 1;
    return `${prefix}_${Date.now().toString(36)}_${idCounter}`;
}

export function extractLayerParams(layer) {
    const spec = EFFECT_SPECS[layer?.type];
    if (!spec) return {};
    const params = {};
    for (const [key, defVal] of Object.entries(spec.defaults)) {
        params[key] = layer[key] !== undefined ? layer[key] : defVal;
    }
    if ((layer.type === "crop" || layer.type === "rotate") && layer.auto !== undefined) {
        params.auto = Boolean(layer.auto);
    }
    return params;
}

export function createPinFromLayer(layer, pinId = defaultMakeId("pin")) {
    return {
        pinId,
        version: 1,
        type: layer.type,
        ...extractLayerParams(layer)
    };
}

export function hasPendingPins(photo, pinnedEffects) {
    if (!photo || !Array.isArray(pinnedEffects) || pinnedEffects.length === 0) return false;
    const dismissed = new Set(Array.isArray(photo.dismissedPinIds) ? photo.dismissedPinIds : []);
    const layers = Array.isArray(photo.effectsList) ? photo.effectsList : [];

    for (const pin of pinnedEffects) {
        if (!pin || !EFFECT_SPECS[pin.type] || dismissed.has(pin.pinId)) continue;
        const match = layers.find((layer) => layer.pinId === pin.pinId);
        if (!match || match.pinVersion !== pin.version) return true;
    }
    return false;
}

export function syncPinnedEffectsForPhoto(photo, pinnedEffects, makeId = () => defaultMakeId("layer")) {
    const layers = Array.isArray(photo?.effectsList) ? photo.effectsList.map((l) => ({ ...l })) : [];
    if (!photo || !Array.isArray(pinnedEffects) || pinnedEffects.length === 0) {
        return { changed: false, addedCount: 0, updatedCount: 0, layers };
    }

    const dismissed = new Set(Array.isArray(photo.dismissedPinIds) ? photo.dismissedPinIds : []);
    let addedCount = 0;
    let updatedCount = 0;
    let lastPinIndex = -1;

    for (const pin of pinnedEffects) {
        if (!pin || !EFFECT_SPECS[pin.type] || dismissed.has(pin.pinId)) continue;
        const existingIdx = layers.findIndex((layer) => layer.pinId === pin.pinId);

        if (existingIdx !== -1) {
            const existing = layers[existingIdx];
            if (existing.pinVersion !== pin.version) {
                const params = extractLayerParams(pin);
                Object.assign(existing, params);
                existing.pinVersion = pin.version;
                if ((existing.type === "crop" || existing.type === "rotate") && existing.auto) {
                    existing.autoResolved = false;
                }
                updatedCount += 1;
            }
            if (existingIdx > lastPinIndex) {
                lastPinIndex = existingIdx;
            }
        } else {
            const params = extractLayerParams(pin);
            const newLayer = {
                id: makeId(),
                type: pin.type,
                enabled: true,
                collapsed: false,
                pinId: pin.pinId,
                pinVersion: pin.version,
                ...params
            };
            if ((newLayer.type === "crop" || newLayer.type === "rotate") && newLayer.auto) {
                newLayer.autoResolved = false;
            }
            const insertAt = lastPinIndex + 1;
            layers.splice(insertAt, 0, newLayer);
            lastPinIndex = insertAt;
            addedCount += 1;
        }
    }

    return {
        changed: addedCount > 0 || updatedCount > 0,
        addedCount,
        updatedCount,
        layers
    };
}

export function loadPinnedEffects() {
    if (typeof localStorage === "undefined") return [];
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((p) => p && p.pinId && EFFECT_SPECS[p.type]).map((p) => ({
            pinId: String(p.pinId),
            version: Number.isFinite(p.version) ? p.version : 1,
            type: p.type,
            ...extractLayerParams(p)
        }));
    } catch {
        return [];
    }
}

export function savePinnedEffects(pins) {
    if (typeof localStorage === "undefined") return;
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(pins));
    } catch {
        // Ignore storage quota or private mode errors
    }
}
