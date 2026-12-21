import { applyCrop, applyRotate, applyScale } from "./geometry.js";
import { applyAdjust, applyBalance, applyCurve } from "./tone.js";
import { applyBlur, applyDetail, applyGrain } from "./filters.js";

export { analyze, hammingDistance } from "./analyze.js";
export { computeAutoCrop } from "./autocrop.js";

export function apply(image, effects = []) {
    let current = image;
    for (const effect of effects) {
        if (!effect || typeof effect !== "object") continue;
        switch (effect.type) {
            case "crop":
                current = applyCrop(current, effect.x, effect.y, effect.width, effect.height, effect.ratio);
                break;
            case "scale":
                current = applyScale(current, effect.value);
                break;
            case "rotate":
                current = applyRotate(current, effect.angle);
                break;
            case "balance":
                current = applyBalance(current, effect.strength);
                break;
            case "blur":
                current = applyBlur(current, effect.radius);
                break;
            case "detail":
                current = applyDetail(current, effect.tex, effect.clar);
                break;
            case "grain":
                current = applyGrain(current, effect.amount, effect.size, effect.roughness, effect.color);
                break;
            case "adjust":
                current = applyAdjust(
                    current,
                    effect.exp,
                    effect.con,
                    effect.sat,
                    effect.temp,
                    effect.tint,
                    effect.hl,
                    effect.sh,
                    effect.wh,
                    effect.bl,
                    effect.vib
                );
                break;
            case "curve":
                current = applyCurve(current, effect.rgb, effect.r, effect.g, effect.b);
                break;
        }
    }
    return current;
}
