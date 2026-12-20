# Changelog

## 1.1.0 (Unreleased)

- Added `analyze` command and engine API for pure-JS image quality, composition, and perceptual hash analysis.

## 1.0.3

- Added `blur` and `detail` (`tex`, `clar`) effects.
- Updated `compare` to apply geometry transforms to the original image and overlay compact RGB histograms.
- Updated the browser app to run all effects via Web Worker with `engine.js`, layered editing, live histogram, and `rulable` theme tokens.

## 1.0.2

- Added `auto` normalization effect.
- Updated CLI with `-i`, `-o`, `-e` flags and `edit`, `compare`, `hist` commands.

## 1.0.1

- Added `frotos` CLI (`crop`, `scale`, `rotate`, `adjust`).
