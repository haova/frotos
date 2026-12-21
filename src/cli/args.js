export const USAGE =
    "Usage: frotos [edit|compare|hist|analyze] -i <input-image> [-o <output>] [-e <type>:<k>=<v>,...] [-d hist,face,crop] [--json]";

export function parseEffect(spec) {
    const colonIdx = spec.indexOf(":");
    const type = colonIdx === -1 ? spec : spec.slice(0, colonIdx);
    const effect = { type };
    if (colonIdx !== -1) {
        const paramsStr = spec.slice(colonIdx + 1);
        for (const pair of paramsStr.split(",")) {
            if (!pair) continue;
            const eqIdx = pair.indexOf("=");
            if (eqIdx === -1) {
                effect[pair] = true;
                continue;
            }
            const k = pair.slice(0, eqIdx);
            const v = pair.slice(eqIdx + 1);
            if (!k) continue;
            if (v === "true") {
                effect[k] = true;
            } else if (v === "false") {
                effect[k] = false;
            } else {
                const num = Number(v);
                effect[k] = Number.isNaN(num) ? v : num;
            }
        }
    }
    return effect;
}

export function parseArgs(argv) {
    let command = "edit";
    let startIdx = 0;

    if (argv[0] === "edit" || argv[0] === "compare" || argv[0] === "hist" || argv[0] === "analyze") {
        command = argv[0];
        startIdx = 1;
    }

    let inputPath;
    let outputPath;
    let outputJson = false;
    const positional = [];
    const effects = [];
    const debug = new Set();

    for (let i = startIdx; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "-i" && argv[i + 1] !== undefined) {
            inputPath = argv[++i];
        } else if (arg === "-o" && argv[i + 1] !== undefined) {
            outputPath = argv[++i];
        } else if (arg === "-e" && argv[i + 1] !== undefined) {
            effects.push(parseEffect(argv[++i]));
        } else if ((arg === "-d" || arg === "--debug") && argv[i + 1] !== undefined) {
            for (const flag of argv[++i].split(",")) {
                const trimmed = flag.trim().toLowerCase();
                if (trimmed) debug.add(trimmed);
            }
        } else if (command === "analyze" && arg === "--json") {
            outputJson = true;
        } else {
            positional.push(arg);
        }
    }

    inputPath = inputPath ?? positional[0];
    outputPath = outputPath ?? positional[1] ?? (command === "analyze" ? undefined : "output.png");

    return { command, inputPath, outputPath, outputJson, effects, debug };
}
