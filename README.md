# Transport Simulator Web App

An installable, offline-capable transport simulator for desktop and mobile. It is an independent, serverless clone of Transport Simulator: the app, dependencies, audio, icons, and initial routes are bundled into a static PWA.

## Features

- Trains, cars, aircraft, ships, hyperloop vehicles, rockets, submarines, and helicopters
- Automatic, semi-auto, and manual simulation
- OpenLayers 2D maps and a three.js train world with real terrain elevation, location-aware regional landscapes for the Indian subcontinent, seasonal forests, a sun/moon/star sky, and weather-driven effects
- G-force-limited acceleration and braking that includes route grade and vertical curves, timetable/ETA calculations, HUD themes, sound, weather effects, and career mode
- Local-first routes with browser storage, JSON import/export, and optional `Downloads/routes/routes.json` mirroring in supported desktop browsers
- Automatic offline elevation (and optional mapped-feature) downloads for saved routes
- Installable PWA with a precached application shell and runtime map-tile caching

On the 2D map, stops, waypoints, and dummy points have distinct markers. Rail platforms are hidden in the zoomed-out route preview and shown at full size during gameplay; map editing temporarily hides the active route so the editable preview stays clear.

## Driving a train

Choose **Train**, then **Free Drive** or **Career**, and a driving mode. New sessions default to Free Drive / Automatic.

| Mode | Driver | Simulator |
| --- | --- | --- |
| Manual | Drive, brake, stop, operate doors and depart. | Free Drive also offers optional Autopilot. Move the lever to take over. |
| Semi-Auto | Operate the doors, apply power and brake as needed. | Limits speed for the route and curves, brakes for stations, and waits for you to depart. |
| Automatic | Watch the journey or manage coaches in Career. | Drives, boards passengers and departs automatically. |

Push the spring-return lever up for power or down for service braking. **W / Up** and **S / Down** do the same. By default, releasing the lever **coasts**: the train gradually slows from rolling resistance and air drag. Service braking adds to that resistance in proportion to your input, and the emergency brake applies a stronger stop. To hold speed instead, turn on **Cruise** (C). If you brake with Cruise enabled, releasing the brake holds the new speed, not the old one. Your Cruise choice is saved on this device. Safety and station protection take priority. Use **D** for doors, **H** for horn, **E** for emergency brake and **P** to pause or resume.

**Settings → Joystick** lets you select a controller, remap buttons and axes, invert a stick, adjust dead zone, and change vibration or cruise. Cruise applies to all inputs. Standard pads use RT for power, LT for brake, A for doors, X for horn, B for emergency and Y for cruise. **RT/LT trigger response** defaults to **Fine control**, which applies less power or brake at partial travel; choose **Linear** for proportional response beyond the dead zone. Both reach full effort at full travel, and braking takes priority. This uses analog trigger travel, not adaptive trigger resistance; digital triggers still give on/off input.

On supported controllers, applied traction produces a smooth rumble and service braking produces a stronger pulse that fades as the train stops. **Acceleration vibration** and **Braking vibration** independently scale those effects from 0% (off) to 100%; the **Vibration** switch also turns off door, assist, and emergency cues. These settings stay on this device and work offline once the app is cached. Use HTTPS or localhost; controller detection and rumble depend on the browser and hardware. Press a button with the page focused, then center the controls. The driving panel hides its lever and driving buttons when a usable controller is ready and restores them on disconnect.

Use **Settings → Joystick → Test vibration** with **Vibration** enabled to send a half-second, full-strength pulse without starting a train. Input can work even when the browser cannot drive the motors. On Windows, if a Cosmic Byte Stellaris does not vibrate over Bluetooth, try a USB data cable or its 2.4 GHz receiver in PC (XInput) mode in Chrome or Edge. Reconnect, press a controller button with the app focused, and run the test again. If the test reports that the controller accepted the command but you felt nothing, the controller itself is ignoring rumble: check its vibration setting and battery, or try a wired connection.

In **Career**, the station board shows passenger flow, coach occupancy, fares, balance and the next action. Wait for boarding before closing doors. Auto Doors can handle both door actions in Manual and Semi-Auto, but never applies power. In Career Manual, passing more than 150 m beyond an unserved station pauses the run. End the run or continue with a full fare refund for riders due there. Refunded riders keep their seats until the next served stop and aren't refunded again. A refund that exhausts the balance ends the run.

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

### Commit and deploy on Windows

Run `deploy.bat` from the `main` branch to review and confirm the changes, check imports, run tests, build, commit all non-ignored changes, and push to `origin/main`. Review the list carefully for secrets and unwanted files before confirming; previously staged changes are included. Changes made while validation runs are also included. Git must be configured with a commit identity and permission to push. If validation or the push fails, fix the reported error and run the script again; a failed push leaves any new commit locally.

The existing GitHub Actions workflow deploys new pushes to `main` to GitHub Pages. Enable GitHub Pages with **GitHub Actions** as its source in the repository settings and check the Actions run for deployment status. If there are no new commits to push, the script does not trigger a new deployment; run the workflow manually from GitHub Actions if needed.

## Offline behavior

If 3D View reports that its files could not be loaded, reconnect and reload the app before trying again. If it reports that WebGL 2 could not start, check your browser's hardware acceleration setting or try another WebGL 2-capable browser. The 2D view remains available.

- Core simulation, saved routes, HUD, audio, and 3D rendering work after the app has been installed/cached.
- The 3D world opens with the **Terrain** view. Terrain uses real elevation downloaded for saved routes or cached on this device; where none is available, land relief is generated locally. Toggle Terrain off to return to geographic ground and imagery.
- The regional atlas for the Indian subcontinent and the coastline mask are bundled with the app, so automatic regional landscapes work offline.
- Previously viewed OpenStreetMap, CARTO, and Esri tiles may be available from the service-worker cache.
- New map tiles, Nominatim reverse geocoding, OSRM road routing, Overpass/scenery data, satellite providers, and elevation for unsaved routes require connectivity when their cache is empty.
- Live OpenWeather data is optional. Configure a secure weather proxy in Settings; a personal key can be used as a local-device fallback but is not suitable as a shared app secret.

## 3D world

3D models, sign faces and sky effects are generated locally. Optional OpenStreetMap scenery and satellite imagery use the network when they are not cached.

- **Settings > 3D World > Landscape** offers Pine Woods, Autumn Woods, Desert Canyon, Bamboo, Savanna, Snow, Moor, Coast, Dense Jungle and City, plus nine **Indian subcontinent** themes: Thar & Indus dryland, Indo-Gangetic plains, Deccan dry woodland, Western Ghats rainforest, Himalayan foothills, High Himalaya, Northeast hill forest, Tropical coast and Sundarbans delta. **Automatic** uses the bundled regional atlas between 5–38° N and 60–98° E, choosing the theme, monsoon or winter season, land cover, settlement density and water proximity at the train's location; zones blend over a few kilometres and stay identical between reloads. Dense built-up atlas cells and mapped urban areas use City. Outside the atlas, Automatic uses mapped urban areas, conifer woods, heath and sand where available, then regional and seasonal estimates. Mapped building footprints replace generated buildings in the loaded corridor. Regional themes add low-poly banyan, bamboo, mangrove and alpine shrubs; village and town houses, stalls and shrines (kept 25 m from the line); paddy, stubble, terrace and tea fields; reeds near water; and instanced cows, buffalo, goats, camels, yaks and villagers. These are generated illustrations, not mapped or real-time observations. Animals and people are capped per tier (Performance 12/8 and static; Balanced 40/30; High 64/48) and animate only near the train. **Random biomes** streams a deterministic mix in **25 km chunks** by default; **Biome proximity** adjusts this to 1-100 km. Settings remain on this device.
- Jungle has dense layered woodland with simplified distant trees. City can add illustrative apartment blocks, glass skyscrapers and streets where mapped coverage is incomplete.
- Terrain and mapped scenery check for updates in each 1 km route cell. OpenStreetMap supplies nearby lakes (including islands), rivers, streams, roads, buildings and land cover when available; these features are approximate and limited to the loaded corridor. Lakes and rivers use animated water shading. Seas and oceans use a bundled [Natural Earth 1:10m coastline mask](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-ocean/), animated wind ripples, and sky reflections. A detailed [OpenStreetMap coastline](https://www.openstreetmap.org/copyright) overlay corrects the Pamban strait; the data is available under the Open Database License. Marine crossings use flyovers above sea level even with illustrative flyovers disabled. The coastline data also works offline, but other narrow channels and small islands may be simplified. The Natural Earth mask can be regenerated with `node scripts/build-ocean-mask.mjs ne_10m_ocean.geojson assets/ocean-mask.bin` from Natural Earth v5.1.2. To regenerate the Pamban overlay, obtain Overpass JSON with `way[natural=coastline](9.275,79.18,9.29,79.22);out geom;`, then run `node scripts/build-coastal-overlay.mjs overpass.json js/modules/three-d/pambanCoastData.js 9.275 79.18 9.29 79.22`.
- **Settings > 3D Cabin Environment > Real terrain and track elevation (2D and 3D)** is on by default (existing devices are migrated once). Land uses [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) at zoom 12 (about 36 m pixels near the equator), bilinearly interpolated; only tile numbers are requested. The 3D track follows the shared route altitude profile described in [Altitude, grade and G-force](#altitude-grade-and-g-force), and land blends from the track formation to the real ground between 18 and 240 m from the rails; stations keep level platforms. Where a tile is missing, the 3D view falls back to Open-Meteo's elevation API (Copernicus GLO-90 DEM, about 890 m grid, free for non-commercial use), then procedural land. This is not surveyed railway geometry.
- The 3D toolbar shows the current ground mode. **Terrain relief** shows shaped ground, using mapped heights where available and simulated relief elsewhere. **Flat ground** shows satellite imagery where available and a simulated surface otherwise. Switching ground modes does not change the route's elevation setting or simulated track grades.
- In rural corridors such as Alavaakkottai and Paganeri, mapped agricultural boundaries and well positions are used when present in the loaded data. The simulator adds field textures, illustrative rural wells where coverage is missing, and cattle in suitable farmland or grazing areas. Livestock and unmapped wells aren't observations, and exact mapped coverage varies by route and by what is cached.
- **Grass pattern** switches between natural patches with fine blade detail, soft patches, and no added pattern. **Terrain detail** selects an automatic, coarser, or finer terrain mesh independently of the elevation data. Battery-saving Performance Mode can cap high detail.
- **Snow layer** offers Automatic, Off, Light and Deep independently of snowfall. Automatic gives snowy landscapes immediate cover and accumulates snow during snow weather. Snow follows the cut terrain around tunnel portals and coats upward-facing foliage, roofs and rocks without extra object meshes.
- Forests mix tall pines, birches, flat-topped acacias, bamboo groves, saguaro cacti and desert scrub with the existing tree types. Each tree gets its own seasonal leaf colour. Leaves, bamboo and grass sway with live wind, storms and the passing train.
- Near the track: grass tufts and wildflowers, angular rock outcrops on steep ground and at tunnel cuttings, dry-stone walls and post-and-rail fences with gates, and pitched-roof houses, barns, silos and castle towers. OpenStreetMap buildings are matched to these models. Distance and speed signs, local posters and flyers line the route. Spectators wave from platform ends and level crossings, and boarding and alighting passengers walk through sliding coach doors.
- Sky: distant mountain ranges that grow paler with distance and have snowy peaks in high country; a warm sunrise and sunset glow with gold-lit clouds; stars, a moon and faint moonlight at night; low-lying fog that looks warmer toward the sun; and distant bird flocks.
- **3D Weather** offers Live, Clear, Partly cloudy, Cloudy, Overcast, Light rain, Rain, Thunderstorm, Snow, Fog and Haze. Manual presets work offline without a weather API key. Layered clouds and sunlight respond to the preset and time of day; haze cuts distant visibility without the thicker effect of fog. Rain darkens the ground and crop surfaces and makes ballast and rails shinier. Reduced motion stops cloud drift and hides 3D precipitation particles.
- **Graphics quality** sets how much of this is drawn. Balanced and High add a glow on bright light, a warm colour grade, a vignette, sun rays when the sun is low, and sky reflections on wet surfaces. High respects the same full-detail preset on phones and desktops, with sharp display resolution up to 2x and no automatic resolution downgrade. Phones default to Performance; selecting High opts into its greater GPU and battery use. The explicit **Performance Mode** battery-saving override still caps rendering. The amount of ground cover also follows the preset.
- **Advanced graphics** is a collapsible section under Settings > 3D World. Every control defaults to **Use preset** and remains saved when Graphics Quality changes. Trees, ground cover, buildings, animals and birds (livestock and bird flocks; the saved key is still `birds`) and illustrative people (station/crossing crowds and villagers) can be reduced or hidden; Simplified buildings retain their mapped footprint, and Off leaves the route, stations and portals visible. People settings do not change passenger simulation or maintenance crews. Render scale lowers only the 3D drawing resolution, not the HUD or minimap. Shadows, post-processing and wet reflections can each be turned off; tier and Performance Mode limits are shown when they cap an override. Post-processing Off removes glow, grading, vignette and sun rays; motion blur remains independently controlled and uses its direct-render fallback. Reset advanced graphics clears only these overrides, not Landscape or other settings. The existing Grass pattern Off choice still disables grass.
- Scenery generation and terrain sampling are spread across bounded frame batches while the previous corridor remains visible. Deterministic 80 m scenery cells are cached only around the active corridor; tree geometry and materials are shared, distant trees use simpler models, and snow shares the terrain geometry. There is no route-sized collection of 3D objects.
- Directional motion blur builds from 120 to 720 km/h and follows the track in the current camera view. **Settings > 3D World > Motion blur** offers Off, Low, Normal and Strong; the device's reduced-motion preference disables it regardless of setting. The center stays clearer when looking along the track; side views show lateral streaks. The cab instruments remain sharp. The grading pass reuses its existing target; without post-processing, one colour target is used only while blur is active. On Balanced and Performance (or with Performance Mode enabled), above 650 km/h scenery detail, near-track cover and resolution are reduced; shadows, reflections, bloom and sun rays are skipped. Detail returns below 550 km/h to avoid repeated rebuilds around the threshold. These presets also adapt resolution to sustained frame load and gradually recover when the device has headroom. High retains its chosen detail and resolution at all speeds unless Performance Mode is enabled. Physics and simulation speed are unchanged.
- Tunnel portals blend exposure, fog and lighting around the camera's position rather than switching the entire scene at the train's nose. Exterior scenery remains loaded through portal openings, and scenery cells and crossings keep their positions across streaming boundaries.
- Stations have double-sided, suspended station-name lightboxes, tactile platform edges, lit canopies and side stairs to raised landings. Named waypoint stations also appear in 3D, but remain non-stopping; unnamed routing waypoints and dummy points do not create stations. Underground stations also have tiled walls and signed elevator alcoves. The 3D platforms extend at least 30 m past the stopped locomotive's nose on both sides without crossing the track.
- **Flyover and tunnel design:** Flyovers add (1) deck girders, (2) capped piers with bearing pads and footings, (3) expansion-joint covers, (4) guarded maintenance walkways, and (5) periodic refuge bays. Covered tunnels outside stations add (6) evacuation handrails, (7) paired service conduits, (8) grated drainage channels, (9) amber wayfinding markers, and (10) illuminated emergency equipment cabinets. Existing maintenance crews, numbered exit boards, and steel bridges remain.
- **Settings > 3D World > 3D Rail Scenery** controls tunnel and flyover frequency independently (Off, Occasional, Standard or Frequent). Choose Short, Standard or Long for each; the selectors show the length ranges. Changes apply in the current 3D view and are saved on this device. Short routes may not have enough room for a structure. Flyover settings leave steel bridges enabled.
- Each tunnel keeps one of 13 route-seeded styles for its full covered length of at least 3 km, including brick vaults, segmental concrete, corrugated steel, tiled metro walls, basalt and limestone. Concrete transitions frame portals and stations, and rock outcrops only appear in exposed-rock bores. These finishes are procedural, not mapped geology.
- Maintenance crews are occasional and can have one to three workers. Some patrol the service walkway in hard hats with lit headlamps. Separate wall-mounted access ladders have LED markers at the rails and landing.
- In both 2D and 3D, the locomotive stop is near the departure end of the platform, with room for the coaches behind it. Platforms follow the track and remain level in 3D. Saved stops, braking and the shared simulation physics are unchanged.
- Every 3D session opens in Cab view. Its compact dashboard shows the minimap, speed and G-force. The minimap defaults to **Vehicle-up**, where the map rotates and the marker points up. Select the top-right compass for **North-up** to lock the map and let the marker turn instead. The orientation, zoom and layer are saved on this device and can also be changed under **Settings > 3D World**. Cached tiles and the local route overlay work offline; new tiles still need connectivity. **Controls** (desktop) or **Drive** (mobile) hides or restores manual controls independently of the displays.
- The 3D top bar provides **Weather**, **Biome**, and **View distance** selectors, synchronized with Settings and saved on this device. Choose automatic, 900 m, 1.6 km, or 2.4 km; Performance Mode caps the distance at 1.5 km.
- **Headlamp**, next to **Biome**, offers cool-white LED, warm halogen, and a stylized neon option. Low beam is wider, shorter and dipped; high beam reaches farther with a narrower hotspot. Intensity runs from 0% (off) to 100%, and the settings stay on this device. The beam is projected from the cab camera position, so in Cab view it starts at the driver's eye rather than ahead of it. It is more visible in fog and tunnels.
- **Settings > 3D World** controls windshield glass color and transparency, defaulting to **90% transparent**. A beveled frame and edge reflections make the glass recognizable without full-screen blur. **Passenger** looks out through a framed side window from a coach seat; the camera follows the vehicle and its own tunnel position. The camera toolbar auto-hides in both interior views.
- Drag with a mouse or touch to look around from the passenger seat; use the camera zoom buttons or mouse wheel to zoom. The train lever docks on the right, opposite the Career station board. Cab and Passenger views fill the screen behind the compact toolbar.
- Passenger announcements use concise operator wording. An emergency stop interrupts routine speech and gives seating and handhold instructions without reading cab diagnostics aloud. Announcements keep decimal distances in one sentence and replace stale route messages on arrival without interrupting safety speech. Speech failures report their cause and can fall back to a local voice.
- Switching between 2D and 3D only changes rendering. Driving controls, route progress, passenger handling and the shared physics continue in the same simulation. Real route grade feeds the G-meter in both views, but it does not change train speed; illustrative 3D tunnel ramps do not alter 2D readings.
- Required map and scenery credits remain in a small overlay at the bottom edge rather than a separate contributor-label bar that shrinks the view. The OpenStreetMap license link is also available in **Settings > 3D World**.

## Altitude, grade and G-force

With **Real terrain and track elevation** enabled, rail, road and hyperloop routes get one altitude profile shared by the 2D map and the 3D world. Flights have none. The profile samples the ground every 25 m along the same smoothed path the vehicle follows. It then builds a vertical alignment the way engineered routes do: box smoothing (rail 400 m, road 140 m, hyperloop 3 km support), a ruling-grade limit (rail 4%, road 15%, hyperloop 2%) applied forward and backward so climbs are not shifted, and eased vertical curves. Cuttings and embankments therefore replace the raw ground profile, so the track never climbs a cliff. Route ends and stops sit level on their measured ground, and climbs start early enough to reach them within the ruling grade.

The G-meter shows altitude above sea level, current grade and felt vertical G. With pitch θ = atan(grade), speed v, acceleration a and vertical curvature κ:

- longitudinal = a/g + sin θ, so a steady climb reads as **Climb** rather than Accel and a descent as **Descent**
- vertical = cos θ + v²κ/g: above 1 g in a sag and below 1 g over a crest
- total = √(longitudinal² + lateral² + (vertical − 1)²)

The 3D cab statistics also show the current altitude. Terrain appears progressively as elevation tiles load, and the readout shows — until the profile is known. Grade affects only G-force readings and the HUD, not train speed or braking. Elevation is the ground surface from the DEM, which is accurate to tens of metres and is not surveyed railway geometry.

## Offline maps for saved routes

**Settings > Offline route maps** downloads map data for every saved route in the background, so 3D terrain, altitude and G-force keep working without a connection. The download starts at app launch and whenever routes or settings change. Routes nearest the current map or 3D location are downloaded first, and several open tabs share one download queue.

- **Elevation** downloads automatically: AWS Terrain Tiles at zoom 12 within 2.5 km of each saved route. Requests contain only tile coordinates.
- **Mapped features** (land use, water, buildings and roads) for offline 3D scenery need a custom OpenMapTiles vector tile URL and confirmation that the source permits automated prefetch and offline storage. Tiles are zoom 14 within 350 m of the route. OpenFreeMap and OpenStreetMap Foundation tiles are blocked because their terms forbid bulk prefetching; the reasons are shown in Settings. When live OpenStreetMap scenery is unavailable, the 3D world uses downloaded features, then regional atlas or procedural scenery, and its status line names the source.
- Tiles are stored once in IndexedDB, even when routes overlap. Storage is limited to the smaller of 512 MB and half the browser's quota, and persistent storage is requested once. Routes that do not fit report **Doesn't fit in storage**. Unused tiles are evicted first; tiles a saved route still needs are never silently removed.
- **Pause**, **Resume** and **Clear downloaded maps** control downloads; clearing keeps downloads paused until Resume. Without IndexedDB, downloads last only for the session.
- Attribution: Terrain Tiles (Mapzen/Tilezen on AWS Open Data; SRTM and GMTED2010 courtesy of the U.S. Geological Survey; ETOPO1 from NOAA); mapped features © OpenStreetMap contributors (ODbL).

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
`node scripts/three-d-streaming-regression.mjs` exercises landscape and motion-blur persistence, moving mapped scenery and elevation opt-in, jungle/city object budgets, snow cover and 1240 km/h streaming on desktop, portrait and landscape viewports. Its headless software-renderer timings are regression diagnostics, not a hardware FPS guarantee.

`node scripts/three-d-regression.mjs --dashboard` focuses on dashboard input/clearance, unclipped speed readouts, edge-to-edge mobile views, automatic stats-only mode, vehicle-up minimap direction, explicit High rendering, persistent glass appearance and rendered passenger-window scenery.

`npm run build:atlas` rebuilds `assets/regional-atlas-v1.bin` from its public sources (`--offline` reuses downloaded sources; `--concurrency=N` limits parallel downloads). The atlas is a 333 KB gzip file holding 0.05° zone and 0.025° land-cover grids. It is derived from RESOLVE Ecoregions 2017 (Dinerstein et al. 2017, CC BY 4.0), ESA WorldCover 2021 (contains modified Copernicus Sentinel data processed by the ESA WorldCover consortium, CC BY 4.0), Terrain Tiles (SRTM and GMTED2010 courtesy of the U.S. Geological Survey, ETOPO1 courtesy of NOAA) and Natural Earth (public domain). The data was resampled, reclassified and combined, and the derived atlas is CC BY 4.0. See [`assets/regional-atlas-v1.LICENSE.md`](./assets/regional-atlas-v1.LICENSE.md) for the class mapping and known generalisations: coastlines and towns are generalised to 3–5 km, and irrigated Punjab/Haryana cropland uses the plains theme even though RESOLVE places it in the Thar ecoregion.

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
Map credits follow the visible 2D layer, cab minimap, and 3D scenery sources. On small screens, tap **Map sources** or **Imagery sources** for the full Esri provider list.
