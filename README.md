# Insole app

One-file web app (`index.html`) that shows live weight distribution from the FS-INS-16Z board
running `firmware/insole_ble/insole_ble.ino`.

## Run it

Web Bluetooth only works on an **https** page (or `http://localhost`).

- **iPhone:** host `index.html` on https (for example GitHub Pages) and open the link in the free
  **Bluefy** browser from the App Store. Safari cannot use Bluetooth.
- **Windows PC (Chrome or Edge):** in this folder run `python -m http.server 8000`, then open
  `http://localhost:8000`.
- **No board:** tap **Try the demo**, or open `index.html?demo`.

## Use

The app has four tabs: **Live**, **Recordings**, **Calibrate** and **Settings** (along the bottom on a
phone, floating at the top on a computer). It follows the phone's light or dark mode; **Settings >
Appearance** can fix it to Light or Dark.

1. **Connect**, then pick `FS-INS R` (or `L`).
2. Lift the foot off the insole and tap **Zero**. This stores the unloaded voltages; they are kept between visits.
   Until then an amber "Not zeroed" banner with its own Zero button shows (not in the demo). If zones read above 300 mV or move while zeroing, it asks before
   using them (a laced boot can press zones legitimately).
3. Watch the live view: **Front / Back** (toes + forefoot against midfoot + heel) and **Inside / Outside**
   in large numbers, the pressure map (one aqua scale, relative to the highest recent load: in dark mode
   brighter = more, in light mode darker = more; blue and orange are kept for the Front and Inside lines) with the centre of pressure (white dot and trail), the four region shares, and a
   chart of front % and inside % over the last 10 s. Touch or hover the chart to read a moment.
4. **Record**, then **Stop** (the bar at the bottom shows the elapsed time; a red dot on the Live tab shows a
   recording is running). Open the **Recordings** tab: pick **Full CSV** (raw mV, derived
   columns and `vbat_mV`) or **Raw CSV** (mV and `vbat_mV` only, about 40 % of the size), wait for it to be
   prepared, then tap **Save** to share or download it.

Recordings are saved in the browser while they run (every 5 s), so a reload, crash or closed tab keeps
everything up to the last few seconds; such a recording is marked "interrupted" and still exports. Memory
use stays small however long the recording is: 30 min at 200 Hz takes about 17 MB of browser storage and
gives a 25 MB raw or 65 MB full CSV. The browser may clear its storage, so export what you want to keep, and
use **Delete** to free space. If the browser refuses to store data, the app says so and keeps the
recording in memory until the page closes.

The battery estimate sits at the top right while streaming: a percentage from the cell voltage, smoothed over
about 15 s. It turns amber at 20 % and red at 5 %; the board sleeps at 3.40 V (0 %). It reads a few percent
low under load and close to 100 % while the cell charges on USB. "USB / no cell" means no cell voltage was seen.

## Calibrate

Open **Calibrate** (needs the board connected and a **Zero** first).

1. **Zone gains** (once per insole, insole flat on a table). Put a rigid puck smaller than a zone
   (a coin) under a known weight. Enter the total weight, tap **Start**, and load the zone the
   app rings on the foot. Keep still: it takes the reading 3 s after the load settles, buzzes,
   and asks you to lift. **Back** redoes a zone, **Skip** leaves it out. Run it a second time with
   another weight (for example 1 kg and 3 kg) so the app can fit how the zones respond:
   load = c·Fⁿ, one c per zone and one n for all. With one weight, n = 1 is assumed.
   A ⚠ beside a zone means a neighbour rose more than 15 % while it was loaded.
2. **Body weight** (once per skater, insole in the boot). Zero with the foot lifted, enter the
   weight, tap **Capture**, stand on this foot only for the 3 s countdown and 3 s hold. The total
   is then shown in kg. Re-capture after changing the zone gains (the app says when it's out of date).

Percentages and the centre of pressure use the gain-matched values once zone gains exist.
The CSV keeps the raw mV and raw load, and adds `_force` columns, `total_kg` and the calibration
in `#` lines.

Each board name (`FS-INS L`, `FS-INS R`) keeps its own zero, calibration and zone layout; Demo has its own
too. A recording copies these when it starts, and the CSV is computed from that copy, so re-zeroing or
recalibrating before exporting does not change it. Zero and calibration are disabled while recording.

Settings: the demo, appearance, foot side, mirror the zone layout, zone labels, drag zones to new positions ("Edit layout"; the
zone you press gets a ring), scan rate, standby. In standby (firmware 1.1) the board wakes when you stand on the heel for about a
second or press its BOOT button; it also goes into standby by itself after 5 min with no connection, or
when BOOT is held for 2 s.

## Zone layout

From the sensor, toe to heel, left to right, seen from above:

```
   P10 P11
 P0  P8  P12
 P1  P4  P13
 P2  P5  P18
 P3  P7  P17
   P16 P15
```

Regions: toes = row 1, forefoot = rows 2–3, midfoot = row 4, heel = rows 5–6.

## Protocol

See the header comment in `firmware/insole_ble/insole_ble.ino`: 16 channels × 12 bit per frame,
up to 8 frames per notification, plus frame index, timestamp, period and battery.

## Code and tests

- `index.html`: the page (Bluetooth, drawing, settings, calibration wizard, recordings storage).
- `core.js`: the maths, with no page code: packet decoding and lost-frame counting, the load formula,
  centre of pressure and region shares, the calibration fit, the foot and zone layout, the battery
  curve, the zero check and the CSV format. The page loads it as `core.js?v=…`. Raise that number
  together with the version label when `core.js` changes, so phones don't mix a new page with an
  old cached `core.js`.
- `test/core.test.js`: tests for `core.js`. Run from the `Codebase` folder with `node --test app/test`
  (Node 18 or newer, nothing to install). The tests aren't published to the site.

Publish `index.html`, `core.js` and `README.md` together.
