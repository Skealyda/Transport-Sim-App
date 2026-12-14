# Transport Simulator Web App

An installable, offline-capable transport simulator for desktop and mobile. It is an independent, serverless clone of Transport Simulator: the app, dependencies, audio, icons, and initial routes are bundled into a static PWA.

## Features

- Trains, cars, aircraft, ships, hyperloop vehicles, rockets, submarines, and helicopters
- Automatic, semi-auto, and manual simulation
- OpenLayers 2D maps and a procedural three.js train world with locally generated rolling terrain, landscape themes, seasonal forests, a sun/moon/star sky, and weather-driven effects
- G-force-limited acceleration and braking, timetable/ETA calculations, HUD themes, sound, weather effects, and career mode
- Local-first routes with browser storage, JSON import/export, and optional `Downloads/routes/routes.json` mirroring in supported desktop browsers
- Installable PWA with a precached application shell and runtime map-tile caching

## Requirements

- Node.js 20 or newer
- A modern browser
- Internet access for new map tiles, geocoding, road routing, and external scenery data

No Python or Flask server is required.

## Quick start on Windows

Double-click `run.bat`, or in VS Code press **F5** (Run and Debug → **Run Transport Simulator**) or **Ctrl+Shift+B**. It installs dependencies when they are missing or `package-lock.json` changes, builds the app, starts it at `http://localhost:4173`, and opens the browser. Keep its window open while using the app; close it to stop. If the build fails, it starts the previous build when one exists. Open the app once while online so it can cache itself for offline use.

## Develop

```bash
npm install
npm run dev
```

Open the URL printed by Vite, usually `http://localhost:5173`.

## Build and run the PWA

```bash
npm run build
npm run preview
```

The production application is in `dist/`. Deploy that directory to any static HTTPS host. Service workers and installation require HTTPS, except on localhost.

On a supported desktop or mobile browser, use **Install app** or **Add to Home Screen** after the first successful load. The app shell remains available offline. Routes and settings stay on the device.

## Offline behavior

- Core simulation, saved routes, HUD, audio, and 3D rendering work after the app has been installed/cached.
- The 3D world opens with the **Terrain** view: stylized rolling terrain, low-poly trees and clouds generated locally. It is illustrative, not surveyed elevation, and requires no network assets. Toggle Terrain off to return to geographic ground and imagery.
- Previously viewed OpenStreetMap, CARTO, and Esri tiles may be available from the service-worker cache.
- New map tiles, Nominatim reverse geocoding, OSRM road routing, Overpass/scenery data, and satellite providers require connectivity when their cache is empty.
- Live OpenWeather data is optional. Configure a secure weather proxy in Settings; a personal key can be used as a local-device fallback but is not suitable as a shared app secret.

## 3D world

All 3D scenery, models, sign faces and sky effects are generated locally and need no network requests.

- **Settings > 3D World > Landscape** picks one look for the whole route: Pine Woods, Autumn Woods, Desert Canyon, Bamboo, Savanna, Snow, Moor or Coast. **Automatic** chooses from the route's starting latitude/longitude and the current month. The theme sets ground, sky and fog colours, the tree mix, ground cover, distant mountains, and farm or castle dressing.
- Forests mix tall pines, birches, flat-topped acacias, bamboo groves, saguaro cacti and desert scrub with the existing tree types. Each tree gets its own seasonal leaf colour. Leaves, bamboo and grass sway with live wind, storms and the passing train.
- Near the track: grass tufts and wildflowers, angular rock outcrops on steep ground and at tunnel cuttings, dry-stone walls and post-and-rail fences with gates, and pitched-roof houses, barns, silos and castle towers. OpenStreetMap buildings are matched to these models. Distance and speed signs line the route, and spectators wave from platform ends and level crossings.
- Sky: distant mountain ranges that grow paler with distance and have snowy peaks in high country; a warm sunrise and sunset glow with gold-lit clouds; stars, a moon and faint moonlight at night; low-lying fog that looks warmer toward the sun; and distant bird flocks.
- Weather: above 30 km/h in dry weather the train raises a dust trail. Rain darkens the ground, ballast and rails and makes them shinier.
- **Graphics quality** sets how much of this is drawn. Balanced and High add a glow on bright light, a warm colour grade, a vignette, sun rays when the sun is low, and sky reflections on wet surfaces. The glow, colour grade, vignette and sun rays are skipped on Low, in performance mode and on mobile devices. The amount of ground cover also follows the preset.
- Tunnel portals blend exposure, fog and lighting around the camera's position rather than switching the entire scene at the train's nose. Exterior scenery remains loaded through portal openings, and scenery cells and crossings keep their positions across streaming boundaries.
- Tunnels have chamfered concrete lining, weathering, maintenance walkways and cable runs. Fixed lamps vary in spacing, side, colour and output, with soft light pools instead of alternating bright wall panels. Cabin bloom and reflective glare are restrained.
- The cab dashboard shows live speed, selected limit, next-stop distance, ETA, schedule, doors, G-force and grade. It follows the active manual, autopilot or automatic simulation; automatic power/brake fields read **AUTO**, not stale manual slider values. The GPS route is centred within its screen, and mobile cabins also show distance and ETA.
- Switching between 2D and 3D only changes rendering. Driving controls, route progress, passenger handling and the shared physics continue in the same simulation; illustrative 3D hills and tunnel grades do not alter 2D physics.

## Routes

The routes in [`routes.json`](./routes.json) are copied into browser storage once on first launch. After that, browser storage is authoritative. Deleting a bundled route does not re-add it until site data is cleared.

Use **Settings > Route Storage** to:

- mirror routes to a user-selected Downloads folder where the File System Access API is supported
- download a portable `routes.json`
- import an exported route collection

## API configuration

Open **Settings > Local API Settings** in the installed app to configure:

- a referrer-restricted Google Maps browser key
- an optional restricted Cesium ion token
- a secure OpenWeather-compatible proxy URL
- a personal OpenWeather key as a device-local fallback

These values are stored in this browser's local storage and are not committed, built into the app, or synchronized to other devices. Clear them from the same Settings section.

For maintainers who intentionally distribute a public browser-only map key, `.env.example` documents optional `VITE_*` defaults. Vite embeds those values in the client bundle, so they must be provider-restricted and must never be server secrets.

## Scripts

```bash
npm run check:imports
npm test
npm run build
npm run preview
```

Browser regression scripts use a running Vite development server and can be pointed at it with `WORLD_TEST_URL`.
Run `npm run test:manual`, `npm run test:3d` and `npm run test:map` for driving and rendering checks. After building and starting `npm run preview`, `node scripts/offline-regression.mjs` verifies the cached production shell, saved routes and 3D driving without connectivity (default `http://localhost:4173`; also accepts `WORLD_TEST_URL`).

## Structure

```text
public/icons/          PWA icons
js/main.js             Browser bootstrap and global UI exports
js/modules/            Simulation, UI, map, audio, and storage modules
js/modules/net/        Rate-limited third-party network access
assets/                Bundled vehicle images and audio
routes.json            Initial built-in route collection
vite.config.js         Static build and PWA/service-worker configuration
```

All third-party data remains subject to its provider's terms and attribution requirements.
