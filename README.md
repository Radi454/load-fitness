# LOAD

LOAD is a strength training app that runs in the browser. English and Arabic (right-to-left), light and dark themes, built for a phone screen.

## What it does

- Exercise library: 77 exercises (68 resistance, 9 cardio). Resistance exercises show a two-frame illustration that alternates between the start and end position.
- Workout builder: pick muscle groups and it generates exercises, with sets, reps, weight and rest you can edit.
- Sessions: a set timer and rest timer, and set logging.
- Cardio entries.
- Progress dashboard with session, set and muscle-group counts.
- Data is stored in the browser on your device (local storage). There is no server and no account. The app shows a "Not saved" banner if the browser blocks storage. It has export and import for backups.

## Files

- `index.html`: the built single-file app. CSS, JavaScript, the Arabic font and all exercise images are inlined, so it makes no network requests. This is what GitHub Pages serves. No build step is needed.
- `source/src/`: the React and TypeScript source files the app was built from.

## About the source

`source/src/` contains the source files only. The package manifest and bundler configuration that produced `index.html` are not included in this repository, so the source cannot be built from here as is. `index.html` is the working artifact.

## Credits

Exercise illustrations are from Everkinetic (everkinetic.com), licensed CC BY-SA 4.0, and were adapted: cropped, converted to WebP and recoloured. The Arabic font is Noto Sans Arabic.

This is general training information, not medical advice.
