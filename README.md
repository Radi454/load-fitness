# LOAD

LOAD is a strength training app that runs in the browser. English and Arabic (right-to-left), light and dark themes, built for a phone screen.

## What it does

- Exercise library: 87 exercises (78 resistance, 9 cardio), searchable in Arabic and English, including common Arabic gym names. Resistance exercises show a two-frame illustration that alternates between the start and end position.
- Two built-in programs (3 days and 4 days a week) and a workout builder: pick muscle groups and it generates exercises, with sets, reps, weight and rest you can edit.
- Sessions: a set timer and rest timer, and set logging.
- Cardio entries.
- Progress dashboard with session, set and muscle-group counts.
- Data is stored in the browser on your device (IndexedDB). There is no server and no account. The app shows a "Not saved" banner if the browser blocks storage. It has versioned export and import for backups.

## Files

- `index.html`: the app's page. It loads the two files in `assets/`.
- `assets/app.js`: the built app bundle. The Arabic font and the exercise images are inlined in it, so it makes no other network requests.
- `assets/app.css`: the built stylesheet.
- `source/src/`: the React and TypeScript source files the app was built from.

## About the source

`source/src/` contains the source files only. The package manifest and bundler configuration that produced `assets/` are not included in this repository, so the source cannot be built from here as is. `index.html` and `assets/` are the working artifact.

## Credits

Exercise illustrations are from Everkinetic (everkinetic.com), licensed CC BY-SA 4.0, and were adapted: cropped, converted to WebP and recoloured. The Arabic font is Noto Sans Arabic.

This is general training information, not medical advice.
