# Insole app

One-file web app (`index.html`) that shows live weight distribution from the FS-INS-16Z board
running `firmware/insole_ble/insole_ble.ino`.

## Run it

Web Bluetooth only works on an **https** page (or `http://localhost`).

- **iPhone:** host `index.html` on https (for example GitHub Pages) and open the link in the free
  **Bluefy** browser from the App Store. Safari cannot use Bluetooth.
- **Windows PC (Chrome or Edge):** in this folder run `python -m http.server 8000`, then open
  `http://localhost:8000`.
- **No board:** tap **Demo**, or open `index.html?demo`.

## Use

1. **Connect**, then pick `FS-INS R` (or `L`).
2. Lift the foot off the insole and tap **Zero**. This stores the unloaded voltages; they are kept between visits.
3. Watch the heatmap, the centre of pressure (white dot and trail), the toe/forefoot/midfoot/heel shares and the inside/outside edge split.
4. **Record**, then **Stop**, then **Export** to share or save a CSV (raw mV per frame plus derived columns).

Settings: foot side, mirror the zone layout, zone labels, drag zones to new positions ("Edit layout"; the
zone you press gets a ring), scan rate, sleep the board.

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
