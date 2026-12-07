# Measuring Horus, then making it better

Horus uses ready-made models. This guide shows how to measure how good they are on *your* camera and places,
and what to do about the weak spots, in order of effort. Do the cheap things first.

## 1. Collect pictures worth measuring

- Press **Save to dataset** on at least 60 to 100 pictures. Spread them: day and night, indoors and outdoors, near and far,
  front and rear camera, people sitting and standing, a few cluttered scenes.
- Download the zip and unzip it on your computer or in Termux, for example into `~/dataset`.
  Pictures are already pixelated where faces and plates were found. Keep datasets out of git (`.gitignore` already skips
  `dataset/`, `dataset-fixed/` and `horus-dataset-*/`).

## 2. Correct the labels (the slow, valuable part)

The zip's `labels/` folder holds what Horus *thought* it saw, in YOLO format, with `labels/classes.txt` for the class names.
Your job is to produce a corrected copy:

1. Copy `~/dataset/labels/*.txt` into `~/dataset-fixed/` (keep the file names).
2. Open pictures and labels in a free labelling tool that reads and writes YOLO files, such as CVAT, Label Studio or
   labelImg (check each tool's current instructions), or edit the `.txt` files by hand for a few pictures.
3. Fix wrong boxes, delete boxes with nothing there, add boxes Horus missed.
4. Only pictures that have a file in `dataset-fixed/` are scored, so you can do 20 at a time.

## 3. Score it

```
node tools/eval.mjs --pred ~/dataset --truth ~/dataset-fixed
```

You get, for every class, **hits**, **false** (boxes with nothing true under them), **missed**, **precision**
(of Horus's boxes, how many were right), **recall** (of the true things, how many Horus found), **F1** (the two together)
and the average box overlap. A box counts as a hit when it overlaps the true box by at least 0.5 (`--iou 0.5`) and has the
same class.

Optional extras:

- **Distance.** Measure a few real distances with a tape, then write a file `d.csv`:
  ```
  file,id,metres
  000001,person_1,3.5
  000004,object_2,6
  ```
  (`file` is the picture number, `id` is the id in that picture's JSON, e.g. `person_1`.) Add `--distances d.csv`.
  You get the typical error, how often it is within 20 percent, and whether it leans too near or too far.
  If it leans, redo the **Distance calibration** card, then measure again.
- **Sign text.** Write `s.csv` with `file,id,text` (what the sign really says) and add `--signs s.csv`.
  You get the exact-read rate and the share of characters wrong.
- `--json eval-1.json` saves the numbers, so you can compare before and after a change.

Judge by the *pattern*, not one number: 20 pictures is a rough guide, 100+ is something you can lean on.

## 4. Fixes, cheapest first

| What the numbers say | Try |
|---|---|
| Many false boxes | raise the detector's score threshold in the object detector settings; remove classes you don't need |
| Many missed things, mostly small or far | draw a zoom region (insets are read at higher detail), or keep the phone steadier and closer |
| Distances lean one way | Distance calibration card, with something at a tape-measured distance |
| Signs misread | read from a zoom region; improve light; accept that curved or small text is hard for Tesseract |
| Wrong classes for things *you* care about (a specific robot, tool, pet toy) | fine-tune a detector (section 5) |
| Descriptions are vague or wrong | fine-tune the describe model (section 6), or ask a more specific question in the box |

## 5. Fine-tuning a detector

The shipped detector is EfficientDet-Lite0 trained on the 80 COCO classes. If your robot needs classes it does not know
(your own tools, a charging dock, a specific door), train it on your corrected pictures.

- **How many pictures:** a rough rule of thumb is 100 to 200 corrected examples per new class to see a real gain, more for
  variable scenes. Start with fewer to check your whole pipeline works, then add.
- **Training and test pictures must differ.** Keep 15 to 20 percent of pictures aside (and different scenes, not just
  different frames of the same scene) and score on those only.
- **Tools.** Two routes people use; check each project's current docs before starting:
  - MediaPipe Model Maker (Apache-2.0) can fine-tune EfficientDet-Lite on COCO-format data (`annotations.json` in the zip)
    and export a model that plugs into the same MediaPipe task Horus already uses, so Horus needs only a new model URL.
  - Ultralytics YOLO trains quickly from the zip's YOLO labels and `data.yaml`. **It is AGPL-3.0**: fine for private
    experiments, but if you ship an app or service using it you take on copyleft obligations, or need their commercial
    licence. Read the licence first.
- **Where to train.** A GPU makes this hours instead of days. Your Oracle Cloud free machine has no GPU, and a phone is not
  a good place to train. Rent a GPU for a few hours or use a free notebook service, and move only the labels and pictures
  there. Check you are allowed to upload those pictures (section 7).
- After training, run `node tools/eval.mjs` again on the held-out pictures, and compare with the old numbers. Keep the
  new model only if it is better on pictures it never saw.

## 6. Fine-tuning the describe model

SmolVLM-256M can be fine-tuned on picture and text pairs with Hugging Face TRL and PEFT (LoRA), which trains a small
add-on and fits on a modest GPU (several GB of memory, check current examples for exact settings).

- `metadata.jsonl` already has `file_name` and `text`. **The `text` is a template caption**, so a model trained on it
  just learns the template. For real gains, write or correct 100+ descriptions yourself in the style you want
  (short, positions, safety), and use the saved model `description` field only as a first draft to edit.
- Keep the instruction the same as the Describe button's prompt, so training and use match.
- Using a fine-tuned model in the browser needs converting it to ONNX in the layout Transformers.js reads. Follow the
  Transformers.js conversion guide for your version, then change `MODEL_ID` in `packages/describe/src/engine.js`.
- Evaluate by reading: put 20 held-out pictures through old and new and mark which description you would trust a robot with.

## 7. People, privacy and sharing

- Pictures with people are personal information. Get permission from the people in them before you share or train on them
  elsewhere, and in South Africa follow POPIA (this is a pointer, not legal advice).
- The pixelated faces in the zip are best effort. A missed face stays visible, so open the pictures before you upload or
  publish anything. Never push datasets to a public repo.
- Faces are pixelated, so a model trained on this data learns "a pixelated blob is a head". That is intended: Horus does not
  recognise or identify anyone, and this dataset is not a tool for that.
- Do not train a model to guess age, gender, ethnicity or feelings from these pictures. The describe prompt forbids it,
  and the labels do not contain it.
- The datasets you produce belong to you and the people in them; check the licence of the model you fine-tune
  (EfficientDet-Lite and SmolVLM are Apache-2.0) and of any extra data you mix in.
