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

## Status: step 4 of 8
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
- `packages/signs`: text reader wrapper, line cleaning and filtering, sign kinds, sign tracker.
- `packages/people`: face detector wrapper, expression cues, head direction, posture, face-to-person matching, optional attribute interface.
- `packages/detect`: object detector wrapper, tracker with persistent ids, labels and categories, distance estimate and calibration.
- `demo/`: the web UI.

## Roadmap
1. Camera, scene format, day/night, zoom insets (done)
2. Objects and animals, with estimated distance (done)
3. People cues and face rectangles (done)
4. Signs (OCR) (this step)
5. Places and pins
6. Scene memory and dataset export
7. On-device "Describe" model
8. Evaluation and a fine-tuning guide

## Licence
MIT
