# Horus

Horus interprets what a camera sees and turns it into structured scene data: day or night, objects, animals,
people cues, signs and places. The aim is a perception layer a robot can use, plus a source of labelled
training data for a small vision model. It is the companion to [MotionTRC](https://github.com/AustinEDi/MotionTRC)
(motion), where Horus is the intelligence side.

No build step. Static ES modules. Everything runs in the browser, on the device.

## Privacy by design
- Nothing is uploaded unless you press a button that says so.
- No face recognition and no identities. People get anonymous ids.
- Camera recordings and saved scenes are git-ignored.

## Status: 8 steps plus the optional cloud landmark look-up
- Large camera view with status chips and tabs on each box (white boxes, tab at the top-left).
- Front and rear camera with a flip button, or load a video file.
- Day, dusk or night from the picture, with hysteresis and a clock check.
- Zoom insets: drag on the picture to draw a region; a magnified copy appears on the view, joined by a line.
- Optional real camera zoom slider when the browser exposes it.
- `scene-frame/1` JSON, validated live.
- Objects and animals (80 COCO classes, EfficientDet-Lite0, about 4.5 MB, downloaded on first use) with persistent ids such as `object_3`, kept apart from people (`person_1`).
- Estimated distance on every tab (`~3.4 m`), from how big a known kind of thing looks. Expect about 20 to 40 percent error. A box cut off by the picture edge shows `≥`. Calibrate on something at a measured distance to tighten it.
- People: face rectangles (dashed white), visible expression cues (smiling, mouth open, brows raised, eyes closed, frowning), which way the person faces (from head direction) and posture (standing, sitting, lying, from box shape). Face model is about 4 MB, loaded on demand. Face points are reduced to a box straight away and never kept. Nothing identifies anyone.
- Apparent age band and presentation label: the fields, validation and off-by-default switches exist, but no classifier is installed yet, so they stay empty.
- Signs and text: "Read signs" reads the picture (or just your zoom regions, which is sharper) with Tesseract.js on the device. Engine plus English data is about 10 MB, downloaded once. Each line gets a persistent id (`sign_1`), a kind (stop, speed limit, prohibition, warning, direction, info, number, text) and, for a detected stop sign, its distance. Text on people and vehicles is skipped by default, so names and number plates are not read.
- Places and pins: "Use location and compass" reads the phone's GPS and compass (rear or front camera direction, with tilt). "Look up places" asks Wikipedia and OpenStreetMap what is within about 600 m, then works out which are in front of the camera. The best match gets a marker line and tab on the picture (`place · Name`, `~140 m (GPS) · 70% likely`), a small north-up radar shows the rest, and "Drop pin" saves a place on the device (export as GeoJSON). Lookups send your position rounded to about 10 m to those two sites, only when you press the button. Your own position is never written into the scene data. Confidence never goes above 80 percent: GPS and compass are rough.
- Describe: the Describe button downloads SmolVLM-256M once (a few hundred MB, kept by the browser) and writes two or three sentences about the picture, on this device. The model sees a copy with faces and plates already pixelated, and is told not to identify anyone or guess age, gender or feelings. A description under 30 s old is saved in the frame JSON (`scene`) and in `metadata.jsonl` (`description`). Needs WebGPU to be quick.
- Dataset: "Save to dataset" keeps the current picture and its scene data (up to 150, in memory only). Faces are pixelated before a picture is kept (the head area if no face was found), vehicle number plates are covered, and a picture is only taken while detection is on, so there is something to find faces with. "Keep faces visible" exists but asks for confirmation and is off by default. Download gives one zip: JPEG pictures, one `scene-frame/1` JSON each, YOLO and COCO labels (signs are class `sign_text`), `metadata.jsonl` (picture plus a caption made by a fixed template, ready for Hugging Face imagefolder), and a README that states how many pictures had faces pixelated. Pixelating is best effort: a face the detectors missed stays visible, so look before sharing.
- Scene memory: what was seen recently and what was seen earlier, in memory only, with a Forget button.
- "Demo detections" button for trying the display with no model.

## Run
```
node --test
python3 serve.py        # then open http://localhost:8080/demo/
```
Camera access needs https or localhost.

## Layout
- `packages/scene-format`: `scene-frame/1` builder and validator.
- `packages/vision`: camera helpers, day/night estimator, inset geometry.
- `packages/landmarks`: optional cloud landmark look-up (Google Cloud Vision, your own API key). Off by default; each press asks first and sends one 640 px picture with faces and plates pixelated; at most 20 per page load; the key stays in this browser.
- `packages/describe`: SmolVLM-256M (Apache-2.0) through Transformers.js 3.5.2, loaded only when you press Describe, plus the prompt and text tidying.
- `packages/eval` and `tools/eval.mjs`: score boxes, distances and sign text against your corrected labels. Guide: `docs/EVALUATION_AND_FINETUNING.md`.
- `packages/dataset`: face and plate redaction, template captions, scene memory, COCO, YOLO and zip export.
- `packages/places`: distance and bearing maths, camera direction from the sensors, Wikipedia and OpenStreetMap lookups, ranking, pins.
- `packages/signs`: text reader wrapper, line cleaning and filtering, sign kinds, sign tracker.
- `packages/people`: face detector wrapper, expression cues, head direction, posture, face-to-person matching, optional attribute interface.
- `packages/detect`: object detector wrapper, tracker with persistent ids, labels and categories, distance estimate and calibration.
- `demo/`: the web UI.

## Roadmap
1. Camera, scene format, day/night, zoom insets (done)
2. Objects and animals, with estimated distance (done)
3. People cues and face rectangles (done)
4. Signs (OCR) (done)
5. Places and pins (done)
6. Scene memory and dataset export (done)
7. On-device "Describe" model (done)
8. Evaluation and a fine-tuning guide (done)
9. Optional cloud landmark look-up (this step)

## Licence
MIT
