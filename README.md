<div align="center">

# Anomaly Watch

**A seismograph for your Mac that learns what is normal and flags what is not.**

![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=nodedotjs&logoColor=white)

<img src="docs/screenshot.jpg" width="860" alt="Anomaly Watch">

</div>

Activity Monitor shows numbers. It doesn't tell you whether they are strange. Anomaly Watch learns what is usual for *your* Mac and speaks up when something isn't.

## What it does
- **Five signals on one timeline:** processor, memory, disk, network and connection speed.
- **A shaded "usual range"** behind every line, learned from recent readings.
- **Incidents** that open when a signal goes odd and close when it calms down, with the busiest apps listed beside them.
- **One slider** decides how big a change has to be before it tells you.
- **A test button** makes a harmless spike, so you can see that detection works.

## Quick start
```bash
git clone https://github.com/jkernel2711/anomaly-watch.git
cd anomaly-watch
node server.js
```
Open http://localhost:7400.

On a Mac you can double-click **`OPEN.command`** instead. Needs macOS and Node.js 18 or newer. There are no packages to install.

## How detection works
Each reading is scored two ways and the scores are averaged: its distance from the recent **median** (hard to fool) and from a **moving average** (quick to react).

- Two odd readings in a row open an incident, so a single blip never does. Four calm ones close it.
- Odd readings teach the baseline slowly. A spike never becomes "normal", but a lasting change does.

The whole detector is about 40 lines, in `lib/detector.js`.

## Good to know
- Incidents and your alert setting are saved in `data/state.json`. The last 30 minutes of readings are kept in memory only.
- Connection speed is timed against 1.1.1.1. Start with `PROBE_HOST=off` to stop that.
- macOS doesn't share temperature or fan speed without an admin password, so they aren't shown.

## Test
`node test.js` checks the detector, then runs the real server and makes it catch a real spike. It takes about a minute.
