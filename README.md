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

## Status: step 1 of 8
- Large camera view with status chips and tabs on each box (white boxes, tab at the top-left).
- Front and rear camera with a flip button, or load a video file.
- Day, dusk or night from the picture, with hysteresis and a clock check.
- Zoom insets: drag on the picture to draw a region; a magnified copy appears on the view, joined by a line.
- Optional real camera zoom slider when the browser exposes it.
- `scene-frame/1` JSON, validated live.

## Run
```
node --test
python3 serve.py        # then open http://localhost:8080/demo/
```
Camera access needs https or localhost.

## Layout
- `packages/scene-format`: `scene-frame/1` builder and validator.
- `packages/vision`: camera helpers, day/night estimator, inset geometry.
- `demo/`: the web UI.

## Roadmap
1. Camera, scene format, day/night, zoom insets (this step)
2. Objects and animals, with estimated distance
3. People cues and face rectangles
4. Signs (OCR)
5. Places and pins
6. Scene memory and dataset export
7. On-device "Describe" model
8. Evaluation and a fine-tuning guide

## Licence
MIT
