# frotos

A lightweight, composable photo processing engine and CLI built with pure JavaScript, running natively in browsers or any JS-compatible runtime.

## Installation

Run directly without installing using `bunx`:

```bash
bunx frotos -i <input-image> -o [output-image]
```

Or install globally:

```bash
npm install -g frotos
# or
bun add -g frotos
```

## CLI Usage

```bash
frotos [command] -i <input-image> [-o <output-image>] [-e <type>:<key>=<value>,...]
```

- `command`: Optional subcommand (`edit`, `compare`, `hist`, or `analyze`). Defaults to `edit`.
  - `edit`: Apply effects and write the edited image.
  - `compare`: Place the original image (left, with any `rotate`/`scale` applied) and edited image (right) side-by-side.
  - `hist`: Render an RGB histogram chart (`1024x512`) of the image (after any `-e` effects).
  - `analyze`: Compute pure-JS technical quality, composition heuristics, and perceptual dHash for an image.
- `-i <input-image>`: Path to the source image (required).
- `-o <output-image>`: Path to the output image file (`.png`, `.jpg`, `.webp`, `.avif`; defaults to `output.png`).
- `-e <type>:<key>=<value>,...`: Add an effect layer. Can be passed multiple times; effects are applied in the exact order given.

```bash
frotos -i input.jpg -o out.png -e balance
frotos edit -i input.jpg -o out.png -e crop:x=10,y=10,width=80
frotos compare -i input.jpg -o compare.png -e balance -e adjust:con=115,temp=10
frotos hist -i input.jpg -o hist.png
frotos analyze -i input.jpg
frotos analyze -i input.jpg --json
```

## Analyze

Run fast, offline, pure-JS image analysis on a single image. Any `-e` effects passed are applied before analysis.

```bash
frotos analyze -i <input-image> [--json] [-o <output-file>] [-e ...]
```

| Option | Default | Description |
| ------ | ------- | ----------- |
| `--json` | `false` | Output report as JSON |
| `-o <file>` | `stdout` | Write report to file (`.json` defaults to JSON format) |

Metrics returned for each image:

- `sharpness`: `global`, `focusPeak` (top 20% of a `5×5` tile grid, bokeh-friendly), `focusPoint`, `blurry`.
- `exposure`: `mean`, `median`, `contrast`, `range`, `clippedHi`, `clippedLo`, `saturation`, `status` (`good`, `underexposed`, `overexposed`, `low-contrast`).
- `noise`: `sigma` (native-resolution Immerkaer estimate on flattest sub-blocks), `noisy`.
- `composition`: `thirdsScore`, `balance`, `tiltDeg`, `edgeClip`, `center`.
- `dhash`: 64-bit perceptual difference hash (16-char hex).
- `score`: Composite `0–100` technical score.

```bash
# Inspect a single photo
frotos analyze -i input.jpg

# Output JSON (after applying effects)
frotos analyze -i input.jpg -e balance --json -o report.json
```

## Effects

### `crop`

Crop a region of the image.

| Parameter | Default | Description                                                               |
| --------- | ------- | ------------------------------------------------------------------------- |
| `x`       | `0`     | Left offset in percent (`0`-`100`)                                        |
| `y`       | `0`     | Top offset in percent (`0`-`100`)                                         |
| `width`   | `100`   | Crop width in percent (`0`-`100`)                                         |
| `height`  | `100`   | Crop height in percent (`0`-`100`)                                        |
| `ratio`   | -       | Aspect ratio (`16/9`, `16:9`, or `1.6`). Overrides `height` based on `width`. |

```bash
frotos input.jpg out.png -e crop:x=10,y=10,width=80,height=80
frotos input.jpg out.png -e crop:x=1,y=1,ratio=16/9
```

### `scale`

Resize the image by percentage.

| Parameter | Default | Description                                                     |
| --------- | ------- | --------------------------------------------------------------- |
| `value`   | `100`   | Scale percentage (e.g. `50` = half size, `200` = double size)   |

```bash
frotos input.jpg out.png -e scale:value=50
```

### `rotate`

Rotate the image clockwise by `angle` degrees.

| Parameter | Default | Description                                                     |
| --------- | ------- | --------------------------------------------------------------- |
| `angle`   | `0`     | Rotation angle in degrees (e.g. `90`, `180`, `270`, `-90`, `45`) |

```bash
frotos input.jpg out.png -e rotate:angle=90
```

### `balance`

Automatically normalize white balance, contrast range, and midtones. Useful before `adjust` to keep a consistent style across different photos.

| Parameter  | Range     | Default | Description                    |
| ---------- | --------- | ------- | ------------------------------ |
| `strength` | `0`-`100` | `100`   | Normalization blend amount (`%`) |

```bash
frotos input.jpg out.png -e balance
frotos input.jpg out.png -e balance:strength=70 -e adjust:con=110,temp=10
```

### `blur`

Apply a smooth box blur to the image.

| Parameter | Default | Description             |
| --------- | ------- | ----------------------- |
| `radius`  | `5`     | Blur radius in pixels   |

```bash
frotos -i input.jpg -o out.png -e blur
frotos -i input.jpg -o out.png -e blur:radius=12
```

### `grain`

Apply deterministic organic film grain weighted toward midtones.

| Parameter   | Range     | Default | Description                                        |
| ----------- | --------- | ------- | -------------------------------------------------- |
| `amount`    | `0`-`100` | `25`    | Grain intensity (`%`)                              |
| `size`      | `0`-`100` | `25`    | Resolution-aware clump size (`%`)                  |
| `roughness` | `0`-`100` | `50`    | Fine-to-coarse grain texture blend (`%`)           |
| `color`     | `0`-`100` | `0`     | Color emulsion grain mix (`0` = monochrome, `%`)   |

```bash
frotos -i input.jpg -o out.png -e grain
frotos -i input.jpg -o out.png -e grain:amount=35,size=30,roughness=55,color=15
```

### `detail`

Adjust local surface texture and midtone clarity.

| Parameter | Range        | Default | Description                     |
| --------- | ------------ | ------- | ------------------------------- |
| `tex`     | `-100`-`100` | `0`     | Texture (fine local detail)     |
| `clar`    | `-100`-`100` | `0`     | Clarity (midtone local contrast)|

```bash
frotos -i input.jpg -o out.png -e detail:tex=20,clar=15
```

### `adjust`

Apply color and tone adjustments in a single floating-point pass.

| Parameter | Range        | Default | Description        |
| --------- | ------------ | ------- | ------------------ |
| `exp`     | `0`-`200`    | `100`   | Exposure (`%`)     |
| `con`     | `0`-`200`    | `100`   | Contrast (`%`)     |
| `sat`     | `0`-`200`    | `100`   | Saturation (`%`)   |
| `temp`    | `-100`-`100` | `0`     | Temperature (`%`)  |
| `tint`    | `-100`-`100` | `0`     | Tint (`%`)         |
| `hl`      | `-100`-`100` | `0`     | Highlights (`%`)   |
| `sh`      | `-100`-`100` | `0`     | Shadows (`%`)      |
| `wh`      | `-100`-`100` | `0`     | Whites (`%`)       |
| `bl`      | `-100`-`100` | `0`     | Blacks (`%`)       |
| `vib`     | `-100`-`100` | `0`     | Vibrance (`%`)     |

```bash
frotos input.jpg out.png -e adjust:exp=110,con=115,sat=120,temp=15
```

### `curve`

Apply monotone cubic spline tone curves to the master RGB and/or individual R, G, B channels.

| Parameter | Default       | Description                                               |
| --------- | ------------- | --------------------------------------------------------- |
| `rgb`     | `0:0/255:255` | Master RGB curve control points (`x:y/x:y/...`, `0`-`255`)|
| `r`       | `0:0/255:255` | Red channel curve control points                          |
| `g`       | `0:0/255:255` | Green channel curve control points                        |
| `b`       | `0:0/255:255` | Blue channel curve control points                         |

```bash
frotos -i input.jpg -o out.png -e curve:rgb=0:0/64:48/192:208/255:255
frotos -i input.jpg -o out.png -e curve:rgb=0:24/64:62/192:198/255:244,b=0:15/255:245
```

## Chaining Multiple Effects

```bash
frotos input.jpg out.png \
  -e crop:x=10,y=10,ratio=16/9 \
  -e rotate:angle=90 \
  -e adjust:exp=105,con=110,vib=20 \
  -e scale:value=50
```

## Batch Processing

`frotos` processes one image per invocation so it composes cleanly with standard shell tools for parallel batch jobs.

### With `xargs`

```bash
# Edit a folder in parallel (4 workers)
mkdir -p out
find photos -maxdepth 1 -type f \( -iname '*.jpg' -o -iname '*.png' \) -print0 \
  | xargs -0 -n 1 -P 4 -I {} sh -c 'frotos edit -i "$1" -o "out/$(basename "$1")" -e balance' _ {}

# Analyze a folder in parallel, drop blurry shots, and pick the top 5 with jq
find photos -maxdepth 1 -type f -iname '*.jpg' -print0 \
  | xargs -0 -n 1 -P 4 frotos analyze --json -i \
  | jq -s 'map(select(.sharpness.blurry | not)) | sort_by(-.score) | .[:5] | .[].file'
```

### With GNU `parallel`

```bash
mkdir -p out
parallel --bar 'frotos edit -i {} -o out/{/} -e balance' ::: photos/*.jpg
parallel 'frotos analyze -i {} --json' ::: photos/*.jpg | jq -s 'sort_by(-.score)'
```
