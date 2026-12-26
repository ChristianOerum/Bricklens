# Bricklens

A web app that turns 3D models or photos of an object into a brick build, with matching colours, a parts list and
layer-by-layer instructions. Everything runs in the browser. Models and photos are never uploaded.

## Run it

Needs Node 24 or newer.

    npm install
    npm run dev       # development, shows the address to open
    npm test          # all checks, about a minute
    npm run build     # finished site in dist/

## Where things are

| Folder | What it does |
|---|---|
| `src/catalog` | Bricks and colours, with BrickLink and LDraw numbers. Add a brick by adding a row in `parts.ts` |
| `src/import` | Opens GLB, glTF, OBJ, STL, PLY and 3MF files, rotates and crops |
| `src/engine` | Model to grid, colour matching, choosing bricks, checking that it holds together |
| `src/scan` | Recording, frame matching, outlines and 3D shape |
| `src/instructions`, `src/export` | Steps, PDF, BrickLink list, CSV, LDraw and project file |
| `src/view`, `src/ui` | 3D view and screens |
| `scripts/availability.ts` | Turns parts data into the list of part and colour combinations that were really made |

## Limits

- A recording works on ordinary tables, but needs slow, steady movement, and something with detail in view: the table, the object or the room.
- Two rounds give the best result. Half a round also makes a model, but the colours of the side that was not filmed are a guess, and below about 150° so is the depth. On a completely plain table, put something patterned under the object.
- The scan works from outlines. It cannot see hollows, and fills in part of the space under overhangs.
- Until `public/availability.json` exists, the app cannot tell whether a part was ever made in the chosen colour.

## Built with

three.js, fflate and jsPDF (MIT), the Rubik font (SIL Open Font License 1.1), and Google's Draco decoder in
`public/draco` (Apache License 2.0, https://github.com/google/draco). Outlines of scanned objects are drawn by Google's
MediaPipe with the MagicTouch model (both Apache License 2.0). It runs on the device, and its usage reports are taken out in
`vite.config.ts`.

LEGO® is a trademark of the LEGO Group of companies, which does not sponsor, authorize or endorse this project.
