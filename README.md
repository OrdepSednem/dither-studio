# Laser Dither Studio

A free, 100% offline image dithering tool for laser engraving. Runs entirely in your browser — **your images never leave your computer**.

**[▶ Use it in your browser](https://laperiut.github.io/dither-studio/)** &nbsp;·&nbsp; **[⬇ Download the single-file offline version](https://github.com/laperiut/dither-studio/releases/latest)** (save the file, double-click it, done — no install, no internet needed)

![Laser Dither Studio](https://img.shields.io/badge/100%25-offline-brightgreen) ![License](https://img.shields.io/badge/license-MIT-blue)

## What it does

Prepares photos for laser engraving the same way paid/online tools like imag-r do:

- **Material presets** — MDF, Birchwood, Rimu, black slate, black acrylic, leather, cork, glass, anodized aluminium, white tile (Norton method) — each with the right invert setting and a realistic on-material preview
- **12 dither algorithms** — Jarvis–Judice–Ninke, Stucki, Floyd–Steinberg, Atkinson, Burkes, Sierra (3 variants), Bayer 8×8 ordered, clustered-dot halftone, sketch, and plain threshold
- **Size & DPI control** — set output size in mm and DPI (254 / 282 / 423 / 508); the exported PNG has the DPI embedded, so LightBurn / xTool just needs image mode set to **Pass-through**
- **Image layers** — open several images at once and edit their crop, dither, brightness, contrast, gamma and sharpening independently. Drag an image to move it, pull a corner to resize it, and use the round handle to rotate it. Flip controls are in Image transform.
- **Text layers** — add engraved or knockout text above an image and set the clear space around letters in engraving pixels. Text opens with common font choices and accepts installed font names directly.
- **Board and guides** — lay out images and text on a rectangular or round workpiece. Move the grid by dragging its cyan handle, or add individual draggable guides. Enable snapping for placement and resizing.
- **Engraved preview** — processes at Engraving DPI and simulates how the dots blend on the material. Fit scales the display. Use 100% and Show dots to inspect the same dots exported to PNG. The status explicitly labels the fast draft while native rendering is in progress.
- **Large output** — engraving PNGs use one-bit artwork and streamed encoding. Rendering uses a 96 MiB packed bitmap budget and checks available browser canvas capacity for work bands.
- **Customer mockups** — export a material-rendered JPG at its own DPI, up to 1200. The browser must support the requested JPEG canvas. Large mockups use a sampled burn simulation from the engraving raster.

> imag-r's algorithm names (Norton, Kasia, Baning…) are proprietary presets built on the open algorithms above. Jarvis / Stucki give the smooth photographic look; "Norton" = white tile material + invert.

## One Click Engrave (3.0, experimental)

Newly imported images are analyzed automatically when **One Click Engrave on import** is checked (default). For an existing photo, use **One Click Engrave** in its layer inspector. The tool analyzes a bounded, transparency-aware sample at the intended engraving scale, estimates a material-dependent target dot density, solves an adaptive gamma curve, and evaluates five tonal/local-contrast recipes with both Jarvis and Stucki. The scoring considers tonal clipping, estimated dot coverage, local detail and the averaged dither result. It shows the chosen recipe, gamma, tonal stretch, local contrast and estimated coverage. Flat, binary or empty artwork is preserved.

The recipe is recalculated when material, polarity, crop, physical size or DPI changes. The same recipe is reused for every native render band, preview and export. **Switch to manual** turns it off; the original controls, 2.0 Auto Enhance, PNG, white JPG and mockup JPG remain available. Manual adjustments can fine-tune the automatically processed photo. White MDF includes a light-background preview and an experimental adaptive dot-density cap (v3.1). Based on the Atlantis engraving series, dark photographic subjects near mean luminance 35 target about 35% dots; the cap increases gradually to 54% at mean luminance 120. It never forces light subjects to gain dot density. Other material profiles are unchanged. This is a preliminary calibration from one image, and its test labels were likely swapped. Density targets are heuristics, not machine calibration, and the score is not a guarantee of physical engraving quality.

Test with `node --test tests/*.test.cjs`. With optional `@napi-rs/canvas`, run `node tests/smart-native-check.cjs` for a native raster check. An optional image path and output PNG path allow testing a private photo without placing it in the repository.

## Photo enhancement (experimental)

In **Adjustments**, enable **Auto Enhance (material-aware)** for a photo layer. It uses a shared, transparency-aware histogram of the source crop, a conservative tone profile for the selected material, and thresholded detail recovery. Strength controls the automatic treatment; Shadows, Midtones and Highlights are independent manual controls. Turn Auto Enhance off (and reset manual controls if needed) to compare with the original processing.

All processing stays local. The material profiles are starting points, not measured laser settings: use a small test engraving before production. The source crop histogram is reused for every native render band, avoiding local contrast changes at band boundaries. The engraving PNG remains one-bit at the chosen DPI. **Download white JPG** exports the same engraving raster as an opaque black-on-white JPEG at Engraving DPI (with embedded density), without a material texture or simulated burn. JPEG is lossy; use PNG for the exact engraving master.

Run the engine regression tests with `node --test tests/photo-engine.test.cjs`. For an optional native raster/PNG integration check, install `@napi-rs/canvas` in a temporary development environment and run `node tests/photo-native-check.cjs` and `node tests/white-jpeg-check.cjs` from the repository root. Rebuild the portable HTML with `node build-portable.js`.

## Remove background (3.2, experimental)

Open **Remove background** in Layers, choose a photo or use the selected image layer, then click **Remove background**. Compare the cutout with the original; use **Erase**, **Restore**, brush size, **Undo** and **Reset mask** to refine it. You can also start with **Edit mask manually** without any AI download. Import the cutout (or replace the selected layer while retaining its size, position, crop and adjustments), download a transparent PNG, or keep the original. The existing One Click Engrave workflow is unchanged; new imports follow its auto-on-import setting.

The local AI uses U²-Net-small (general salient-object segmentation, Apache-2.0) and ONNX Runtime Web 1.22.0 (MIT). It downloads a 4.6 MB model plus the runtime on first use; subsequent loads use the browser cache when available. Photos and masks are processed on-device. Only static model/runtime assets are requested from Hugging Face and jsDelivr; no inference service, account or API key is used. The model file is verified with SHA-256 before use. AI requires a modern browser on HTTPS or localhost, connectivity for uncached assets, and permission to load the CDN and create a Blob worker. Other studio features still work offline. Fine detail (hair, whiskers, overlapping subjects) can require brush corrections; check the result before engraving.

Model: [U²-Net](https://github.com/xuebinqin/U-2-Net) by Qin et al., *Going Deeper with Nested U-Structure for Salient Object Detection* (Pattern Recognition, 2020); [ONNX conversion and license](https://huggingface.co/nfa04/u2netp-onnx). Runtime: [ONNX Runtime](https://github.com/microsoft/onnxruntime). Neither is bundled into the repository; they load only when requested. The source photo's dimensions and existing transparency are retained, and only its alpha channel is masked. Photos larger than 24 MP or 8192 pixels on either side need resizing before use.

## Running it

**Easiest:** download [`dist/dither-studio-portable.html`](dist/dither-studio-portable.html) — a single self-contained file with everything embedded. Works from your desktop with no internet connection for the engraving tools. Remove Background AI requires its separate runtime/model download and a secure browser context.

**From source:** clone the repo and open `index.html` (or `dither-studio.html`) in any modern browser. For web hosting, upload the source files and their asset directories together; `index.html` opens the studio directly. The build command synchronizes both entry points. Both include a noindex/nofollow robots directive. To restrict crawler access to a hosted subdirectory, configure the domain-root robots.txt separately.

**Rebuilding the portable file** after editing the source:

```
node build-portable.js
```

## Typical workflow

1. Add images with the file picker, drag and drop, or paste. Select a layer in the list or on the canvas to edit it.
2. Choose the material and workpiece dimensions. Position the layers using the canvas handles or enter measurements in the inspector.
3. Set your engraving DPI and adjust each image’s dither and tone settings. Add text and bring it forward in the layer list if you want it above the images.
4. Choose **Download PNG** for a laser file and import it into LightBurn or xTool in **Pass-through** mode. Set **Mockup DPI** and choose **Download mockup JPG** for a rendered material preview.

## License

MIT — free to use, copy, modify, and share.
