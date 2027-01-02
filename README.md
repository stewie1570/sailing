# Lake Windermere — Sailing & Docking Simulator

Browser-based 3D sailing game targeting older tablets (≈5-year-old iPad) as the performance floor.
Multiplayer-ready from the start: ASP.NET Core + SignalR on the server, Vite + React + three.js on the client.

<img width="2880" height="1800" alt="image" src="https://github.com/user-attachments/assets/400caf46-e277-468a-9a4d-5e5339e2e0c9" />

<img width="2880" height="1800" alt="image" src="https://github.com/user-attachments/assets/5de1916d-21a9-49c2-80a6-9f033f911814" />



```
Sailing.sln
server/Sailing.Server/     ASP.NET Core 9 host: SignalR hub, REST, serves the built client
client/                    Vite + React + TypeScript, three.js via @react-three/fiber
tools/mapgen/              Builds the runtime map assets from the painted chart (source-map.jpg)
```

## Running

Two terminals in development (API + hub calls are proxied from Vite to the .NET server):

```bash
# terminal 1 — server on http://localhost:5000
cd server/Sailing.Server && dotnet run

# terminal 2 — client on http://localhost:5173
cd client && npm install && npm run dev
```

Production is one container. The image builds the client into `wwwroot` and runs the server, which
listens on `$PORT` when the host sets it and on 8080 otherwise. SignalR needs WebSockets enabled on
the platform; the health check is `GET /api/health`.

```bash
docker build -t sailing .
docker run --rm -p 8080:8080 sailing
# or: docker compose up --build
```

Regenerate map assets after editing `tools/mapgen/mapgen.mjs` or the source chart:

```bash
cd tools/mapgen && npm install && npm run build   # writes client/public/map/*
```

## Offline play and updates

Open the production game over HTTPS (or localhost) and wait for **Ready for offline play**.
Reopen the same address in that browser to use **Sail alone** and **Learn to Sail!** offline.
Hosting and joining rooms require a connection. Clearing site data or browser storage eviction
removes the offline copy. The Vite dev server skips worker registration.

Choose **Download update** on the main menu while online. Once the new worker has verified
and cached the full build, choose **Restart to update**. Browsers may also check in the
background and activate a downloaded version after all game tabs close. A failed download
leaves the current game available. Deploy the whole output together, including `sw.js`,
without rewriting files (the worker checks their contents). Serve `sw.js` without a long
CDN cache lifetime.

If multiplayer is unavailable, the menu suggests reconnecting or choosing **Sail alone**.
After a disconnect, the game retries automatically. Guests wait for a fresh roster from
the host before showing a successful reconnection. If the room cannot be restored,
the game returns to the menu.

### Version numbers

The menu, release tag and build artifact use `vMAJOR.MINOR.PATCH.BUILD`, for example
`v1.0.3.0`. The major and minor numbers start at 1 and 0.

- **Patch** counts integrations into `main` since PR #100. The first-parent history counts
  merge commits and GitHub squash titles ending in `(#123)` once each. Direct pushes,
  branch builds and PR test merges leave it unchanged. Use merge commits or keep the
  standard squash title so Git can identify the integration.
- **Build** on `main` starts at zero for each new patch. Each subsequent direct commit
  adds one, even when several commits arrive in one push. For example, a merge,
  a direct fix and another merge produce `v1.0.3.0`, `v1.0.3.1` and `v1.0.4.0`.
  Branch and PR builds keep the GitHub Actions run number so Render can match
  branch artifacts to runs. Retries of a main commit keep the same version.
  Successful pushes to
  `main` upload the built `wwwroot` and publish the matching Git tag.
- A clean checkout of a release uses its exact Git tag. Builds without an explicit
  `GAME_VERSION` or exact tag use the build time in Unix milliseconds for the last
  number. This keeps independent branch deployments distinct even on fresh machines.
  The version stays fixed when the game is downloaded, restarted or played offline.
- On Render, set **Settings → Auto-Deploy → After CI Checks Pass** so the tag job
  finishes before the build. The Dockerfile looks up the exact commit's release
  tag on GitHub. For an untagged branch, it reads the version from the artifact
  name of the successful **push** run for that branch and commit. The separate
  pull request run tests a merge and has its own build number. Branch pushes
  upload only `version.txt`. Missing or expired builds and failed lookups use
  `v1.0.0.<build time>`.
- For manual deploys, wait for the push workflow to pass first. If a build ran
  too early, choose **Clear build cache & deploy** after CI finishes. Compare
  `/app/wwwroot/version.txt` in Render Shell with the version in the menu.
- Docker excludes Git metadata. To set the version explicitly from a tagged
  checkout, pass `GAME_VERSION` as shown below. This overrides the Render lookup.

```bash
export GAME_VERSION="$(git describe --tags --exact-match --match 'v[0-9]*.*.*.*')"
docker build --build-arg GAME_VERSION -t sailing .
# or: docker compose up --build
```

To run the offline regression test after `npm ci` in `client/`, install Python Playwright
and Chromium (`python -m pip install playwright`, `python -m playwright install chromium`).
Run `python tools/test_offline.py` from the repo root.

## Eclipse and Triton

Choose **M/Y Eclipse + Triton 3300/6** before starting a solo outing or joining a room.
You start at the yacht's helm with Triton secured in the stern cradle.
Tap the vessel name on the panel to collapse the controls.

### Yacht challenges

At the Eclipse helm, open **Menu → Challenge** for a random timed outing.
The gold mark on the chart and the bearing and range in the banner guide you to the target.
Dive sites are drawn evenly across the lake from reachable open water at least 400 m
from Eclipse. A dive may take you all the way across the lake.

- **Treasure recovery, underwater cable repair or lakebed survey** — Sail within 120 m
  of the mark, stop and launch Triton. The sub launches 94 m astern, so passing the
  mark before stopping can save a long swim. Land on the lakebed inside the gold
  ring (12 m radius) to finish. The timer stops on landing. You can recover Triton
  at the turquoise stern circle afterwards.
- **Short cruise** — Tie up at the nearest yacht pier, then at another harbor's yacht
  pier. The next pier lights up when your lines go on.

### Motorboat challenges

**Menu → Challenge** gives you a one-in-three chance of each mission — deliver a
package, take a pilot to the superyacht Supriya, or take a pilot to a ferry.
For either pilot drop-off, follow the moving gold mark to the ship. Match its heading
and speed beside either gold platform on Supriya or either gold ladder on the ferry.
Hold there for three continuous seconds. Falling behind, switching sides or stopping
resets the countdown. If the ship docks first, the transfer is missed.

### Keyboard and controller settings

Open the **gear** on any helm. Each function has a **Keyboard** and a **Controller**
binding. Select one, then press a key, press a controller button, or move a stick.
Setup advances to the next function for that device. **Esc** cancels capture and
**Clear** removes one binding. The sailboat's **Engine** and **Sailing** tabs match the helm.
The motorboat, ferry, Eclipse and Triton each have one list.

Keyboard defaults can be restored for each vessel. The sailboat and motorboat share
controller presets for their common controls. The ferry, Eclipse and Triton save
their own controller assignments. On the ferry, **W/A/S/D** positions the bow pod
and the **arrow keys** position the stern pod.
Release either ferry dial or gamepad stick within 5° of 0°, 90°, 180° or 270° to snap the order to that angle.

By default, hold **Q/A** for the port main and **E/D** for starboard on Eclipse.
Use **←/→** for the rudders, **Z/X** for bow thrust, **W/S** for pod power and
**R/T** to rotate the pod. **Space** orders all stop. **1–4** select the outside,
port, center and starboard views. When launch is clear, **G** deploys Triton.

On Triton, use the arrow keys to drive and turn, **Space** to center both joysticks,
**W/S** to ascend or descend, **Q/E** to slide to port or starboard, **F/B** to flood or blow and **H** to hold ballast.
**D** toggles depth hold and **C** toggles heading hold. On either vessel, **I/J/K/L**
look around and **=** and **−** zoom in and out.

### Eclipse bridge

- Select **Center**, **Port wing** or **Starboard wing** to move between bridge stations.
  Zooming all the way in from **Outside** also takes you to the center station.
  On the starboard wing, the helm sits on the left and the chart controls on the right.
- Drag either main lever independently through neutral. The grey grips are orders, cyan dots show
  actual positions or normalized RPM. **All stop** orders neutral and centres the helm. Allow for coasting.
- The helm moves both rudders. They work in moving water with the pod off, including when coasting.
  The two bow tunnels share one lever and lose effectiveness as speed increases.
- Tap or click outside the slot and grip to aim the stern pod at that point on release.
  Drag around the dial to turn the current setting by the angle you sweep. Power stays the same.
  The amber arrows show the order. The two cyan icons track the actual pod as it turns.
  The rounded nose points in the direction of positive thrust, with the propeller opposite it.
  Drag the grip along the rotating slot toward **+** for forward thrust or **−** for reverse.
  Clicking the slot alone does nothing. The white line marks neutral. Each tick along the slot adds 25% power, with full power at the rim.
  For sideways motion try both mains idle, full starboard bow thrust and about 75% pod ahead at 90°.
  Adjust for wind and yaw. Approach a long, clear face parallel and slow, then idle all propulsion to tie up.
- On a standard gamepad the left and right sticks control port and starboard power vertically.
  Move the left stick horizontally for rudder and the right for bow thrust. D-pad left/right slews
  the pod order. RT increases pod power ahead and LT moves it toward reverse.
  Keys and gamepad inputs move the levers. Release to keep the setting. Push a little
  for fine adjustments or all the way for faster movement. **A** orders all stop.

### Yacht piers and diving around Eclipse

The **Mid** and **Near** chart views mark a 224 m yacht pier in gold outside each
harbor's northern breakwater. Approach the lake side, parallel to the long face.
At West Harbor use the east face. At East Harbor and Island Harbor use the west face. Idle all propulsion
and stay within 2.4 m of the face at less than 0.2 m/s for 3.5 seconds to tie up.

The pod and rudders keep their angles when Triton launches. Look forward from
behind the stern to see the twin screws, rudders and center pod. Approach the bow
from either side to see both tunnel thrusters. Leave room for the timber piles when
diving under a pier. The stone breakwaters extend to the lakebed. The outside
camera stays off Eclipse's decks, wings and crane while you move around the sub.
If that orbit meets the yacht, the view swings around the sub and stays with it.
The outside camera still uses its own collision, so the lens stays off the yacht.
Inside the cockpit the camera stays with Triton, and the sub's own collision is
what stops the view.
Eclipse ties up with two heavy lines forward and two aft. They draw the hull parallel to the dock.

### Triton dive controls

- Drag the blue **Lift & Slide** joystick up or down for lift, sideways to slide without turning,
  or diagonally to combine the two. Release to return to neutral.
  Vertical speed is positive on ascent.
- Zoom all the way in to see through the cockpit bubble. Look up and down stays inside that view until you zoom out. The dive lights switch on underwater.
  The amber drive joystick and blue lift and slide joystick follow your commands, even with the on-screen
  controls collapsed. The instruments show ballast, active holds, depth and vertical speed.
- **Flood** adds water, **Blow** removes it and **Hold** stops the transfer. The centre tick marks
  neutral trim at 125 kg. A little less ballast gives a passive rise.
- **Hold depth** captures the current depth and uses thrust to compensate for drift. **Hold heading**
  captures the current course. Manual vertical or turn commands release the corresponding hold.
  The lakebed limits dives well before the reference depth.
- On a standard gamepad steer and drive with the left stick. Use the right stick for lift and sideways thrust,
  LB/RB to flood/blow while held, A for depth hold and B for heading hold.

### Launch and recovery

1. Find clear water behind the stern, press **All stop** and let Eclipse slow below 0.35 m/s
   (about 0.68 kn). Press **Launch Triton**. The crew anchors Eclipse before lowering
   Triton. The yacht keeps its position and heading throughout the dive, even in wind.
   You take control of Triton once the hook is clear.
2. Leave the highlighted circle or dive deeper than 1 m to enable pickup. The chart marks
   the pickup point about 13 m behind the stern.
3. Surface inside the circle, center both joysticks. Switch off
   any automatic holds that are applying thrust. Leave the ballast selector in any position
   that keeps Triton at the surface. Stay steady below 0.25 m/s (about 0.49 kn) for two
   seconds. Once the crane secures Triton on deck, the crew raises the anchor automatically
   and you return to your previous bridge station. Existing mooring lines stay attached.

### Simulation assumptions

The designs are game references. Eclipse's actual underwater layout and carried sub are unverified.
See [expeditionDynamics.ts](client/src/scene/boat/expeditionDynamics.ts) for tunable pulls, drag,
inertias and device offsets. These are original game panels and simplified shapes.

| Reference | M/Y Eclipse | Triton 3300/6 |
| --- | --- | --- |
| Dimensions | 162.5 m long, 143 m waterline, 22.4 m beam, 5.9 m draft | 4.55 × 3.6 × 2.4 m |
| Mass | 11,600 t displacement | 11,000 kg at neutral trim |
| Speed target | 21–25 kn | 3 kn |
| Propulsion | Two 6.5 MW screws and rudders, 3.8 MW CO1400 pod, two 500 kW Brunvoll bow tunnels | Two horizontal and two vertical 12.5 kW thrusters, plus a simulated transverse jet |
| Reference data | Blohm + Voss, 2010, 13,564 GT, diesel-electric, four roughly 6 MW generators | Six seats, 1,000 m depth limit, 4,000 kg main and 250 kg variable ballast, 45 kWh, 10+ h endurance |

The ferry pods turn at 18°/s (10 seconds for a half turn), a simulation choice.
For Eclipse, [ABB’s reference list](https://library.e.abb.com/public/98a7ddd74d7ecb3bc1257b09004c14ab/ABB%20Propulsion%20Products%20reference%20list%202013.pdf)
identifies one 3.8 MW CO1400. The simulation uses [ABB’s manoeuvring rate](https://library.e.abb.com/public/7ea368295906a689c1257b1a005b78c5/Azipod%20C%20%20Basic.pdf#page=15)
of 12°/s (15 seconds for a half turn) at all speeds. It does not model the separate 6°/s cruise mode.

The screws and pod sit 65 m aft, with the screws 6 m either side. The linked rudders are 70 m aft
behind the screws. The tunnels are 65 and 57 m forward. The sub uses a fixed main-ballast condition
and a variable trim tank. The assumed buoyancy centre sits 0.25 m above the centre of gravity.
Restoring torque and water damping stabilize pitch and roll. Endurance, generator dispatch and
passenger loading are reference data only.

## Sound

Open **Menu → Sound** while underway to mute the game or set the volume of engines,
sails, water and impacts separately. The browser remembers the settings on this device.

The boat you control supplies the sound. Listen for the bow meeting the water as it
rises out of a trough, especially on the motorboat. The wake builds with speed,
while motor pitch follows shaft speed or thruster power. A glancing touch against
a dock makes a lighter knock than a head-on strike. On the sailboat, listen for
the mainsail, jib or spinnaker flapping as it loses pressure. The sound grows
with apparent wind and the amount of loose cloth, then fades as the sail fills.

The nine original effects in [client/public/sounds](client/public/sounds) were
generated with OpenAI Sound, trimmed and mixed to mono at 24 kHz. The loops have
crossfaded seams. The offline installation includes all nine clips (about 1.7 MB).
Web Audio reuses decoded buffers and plays at most five loops and four short effects
at once. The mixer suspends in hidden tabs and closes on mute or exit.

## Engine choice: three.js (via react-three-fiber)

The goal is "looks realistic, runs on a 5-year-old iPad". three.js was chosen over Babylon.js / PlayCanvas /
Unity-WebGL because:

- Smallest runtime and no engine-level systems running that we don't use. Every draw call and shader is ours,
  which matters on fill-rate-limited mobile GPUs.
- Full control over materials: the terrain, water and sky are small hand-written shaders rather than PBR
  materials, so the per-pixel cost is a fraction of a stock engine look.
- react-three-fiber lets the scene graph be declared alongside React UI (HUD, on-screen controls later)
  without a second component model.

## Rendering budget and techniques

| Element | Technique | Cost |
| --- | --- | --- |
| Terrain | A 16-bit heightmap displaces a static grid. Twelve tiles share the grid's vertices, normals and UVs so the renderer can skip offscreen tiles without seams. | 1 draw per visible tile, 8,192 triangles each on low |
| Water | One grid with a dense centre. Vertices follow the swell and nearby wind waves. Two normal-map samples add ripples to the sky reflection, sun glitter and occasional whitecaps. An 8-bit depth texture controls colour, transparency, wave shelter and shoreline foam. | 1 draw, 8,192 triangles on low |
| Hull wakes | Bow and stern waves use the lake's lighting, ripples and whitecaps. The nearest moving hull gets fine detail per pixel. Other nearby wakes use the water vertices. | No extra draws or triangles. One shared 288 KiB texture, at most one extra sample per water pixel |
| Propeller wash | All nearby jets share a 256 × 256 single-channel map centred on the orbit target. The lake shader samples it only inside that patch and reuses the ripple map inside the wash. | No extra draws or triangles. One 64 KiB upload per frame with visible wash, up to 1.875 MiB/s at 30 FPS |
| Sky | Analytic gradient dome shared with the water reflection + a 2-tap cloud layer | 1 draw |
| Fog wisps | Wind carries a repeating patch of 64 curved strips near the surface. Each uses one sample of the existing cloud texture. The camera skips distant scenery once fog obscures it. | 1 draw, 1,024 triangles. No draw in clear weather or high overhead |
| Trees | Instanced palms grouped in 2 km cells. Palms switch to full detail within 650 m and back to simplified geometry beyond 800 m. | Up to 2 draws per visible cell |
| Buoys / harbours | Instanced primitives; buoys bob with the swell | 5 draws |

Other decisions aimed at old hardware:

- No MSAA; device pixel ratio capped per quality level (1 / 1.5 / 2) — the biggest lever on tile-based GPUs.
- No shadow maps, no post-processing, no reflection/refraction render targets.
- Exponential fog hides distant detail and gives the haze that a 24 km lake actually has.
- The game uses the low preset in `client/src/scene/quality.ts`. The 30 FPS limiter keeps its schedule
  through small timing fluctuations and starts fresh after a missed frame interval or a long pause.

## Map pipeline (`tools/mapgen`)

The chart image is classified per pixel (deep water / shoal / land; chart UI, buoy glyphs and channel lines
are detected and inpainted). From the classification:

- `heightmap.png` — land rises with distance from shore plus fractal noise; lakebed deepens with distance
  from shore, with shoals held to ~3 m. Encoded 16-bit in R/G, class in B.
- `waterdepth.png` — 8-bit depth for the water shader (GPU-filterable).
- `chart.jpg` — the navigation chart, shaded by water depth on the low terrain mesh after clearing the marinas.
- `landcolor.jpg` — the painting itself, cleaned of overlays, with beach/lakebed colouring.
- `waternormal.png`, `detail.png` — tileable procedural textures.
- `mapdata.json` — scale (23.3 m/px from the chart's scale bar), 26 detected lateral buoys, harbours.
- `trees.json` — tree instances sampled from forest pixels, weighted toward the shoreline.

World units are metres; origin at the map centre, +x east, +z south, water at y = 0.

## Play

The first screen is the menu. Pick a sailboat, a motorboat or a vehicle ferry.

On the **sloop**, press **Hold heading** beside the Engine and Sailing tabs to keep the current compass heading while you trim the sails. The button shows the target. Press it again, steer manually, or change either engine to take over. The autopilot uses the rudder, so it needs boat speed or propeller wash to steer.

On a standard gamepad, **Back** (Xbox), **Share** (PlayStation) or **Minus** (Nintendo) toggles heading hold from either tab. If you use a custom layout, assign **Hold heading** in controller setup.

Use the apparent wind shown on the Sailing panel to choose the working sheet.

- **Jib** — With wind from port, ease the port sheet and trim the starboard sheet until the luff stops fluttering. Reverse the roles after a tack. Holding the old sheet tight backs the jib and pushes the bow away from the wind. Both sheets run to one clew, so the winches stop when both lines come taut.
- **Symmetric spinnaker** — Furl the jib first. The windward control becomes the guy that angles the pole. Let it forward on a reach and haul it aft as you turn downwind. Start with the pole roughly perpendicular to the apparent wind. Ease the leeward sheet until the leading edge starts to curl, then trim a little. The crew handles pole height, the lazy lines and the pole transfer on a gybe. Watch the control labels change sides.

The trim model follows UK Sailmakers’ guides to [jib trim](https://www.uksailmakers.com/encyclopedia/genoa-trim/), [spinnaker setup](https://www.uksailmakers.com/encyclopedia/spinnaker-setup-and-trim/) and [dip-pole gybes](https://www.uksailmakers.com/encyclopedia/spinnaker-jibes/). Sail forces and the response to poor trim are approximations for the game.

The **motorboat** is a 25 ft centre console with a single steerable outboard. Use the on-screen lever and wheel, or ↑/↓ for throttle and ←/→ to steer. On a standard gamepad, steer with the left stick and use the right stick for throttle. Double-click the lever to return to neutral. At docking speed, turn the wheel first and give the engine a short burst. Full helm swings the outboard nearly perpendicular to the hull. In reverse the stern moves toward the selected side. Zoom in from astern to look through the windshield from the helm. In neutral you can still turn while coasting quickly, but the wheel has little effect as you slow down.

The ferry is a double-ended hull with one bow pod and one stern pod; its bridge is a single panel, not the engine and sailing tabs. Each pod uses the same dial as Eclipse. Tap outside the slot and grip to aim at that point, or drag to turn by the angle you sweep. To change power, start the drag on the grip itself. Drag the grip into the shaded band around the white line to stop thrust without changing the angle. The cyan nose and propeller show the actual orientation as the pod turns toward the amber arrows. Reversing thrust leaves the icons in place. On a gamepad, the left stick controls the bow pod and the right stick controls the stern. Stick direction sets the angle and distance from centre sets power in active mode. Active throttles make each stick the lever, and centred is stop. Turn that off and the sticks walk the levers and leave them where you let go. The same switch is on the sailboat's engine levers. Zooming the camera onto the ferry puts you in the captain's chair. The cabin is drawn only from the outside, so from that seat you see the deck and the lake, and the view can turn a full circle. Zooming out steps just outside the hull and then further away. The ferry docks run along the shore opposite each harbour inlet. The sailboat and motorboat each carry one teak crate. The ferry carries three cars.

The small clock beside the speed shows lake time. Each new solo outing or hosted room starts at a random time of day. Each real minute advances the clock by one hour, so a full day takes **24 minutes**. The sun rises in the east at 06:00 and sets in the west at 18:00. Guests join at the host's time of day.

Fog covers the lake about **25% of the time**. Each spell ranges from light mist to dense fog and lasts 75–165 real seconds, including 30 seconds to roll in and 30 seconds to lift. The clear interval varies, and everyone in a room sees the same fog, even when joining mid-spell.

Low wisps drift across the deck with the wind.

At dusk, warm lamps mark the dock walkways and the ends of the fingers. Underway, boats carry red on the port rail (left) and green on the starboard rail (right). Both lights stay on as you move the camera, though the boat can block your view of either lamp. A white light faces astern. The motorboat, the ferry and a sloop using its engines also show a forward-facing white mast light. Running lights switch off when moored.

The steering slider appears when you look forward from within 45° of directly astern on either side. Turn the camera farther and it disappears, leaving the helm setting unchanged. Keyboard and gamepad steering still work. The ferry's two pod controls stay available in every view.

The breeze starts at 18 knots and varies between 6 and 25 knots. All three boats coast and drift with the breeze and swell. Waves lift the bow and stern in a head sea and roll the hull when they come from the side. The motorboat rides over individual crests, while the ferry spans several and moves less. The chase camera keeps the horizon level.

When a suitable dock is within reach, **dockable** appears in orange below the speed.

- **Sloop** — Approach any wooden dock. Centre both throttles, furl the main and jib, douse the spinnaker, and slow to 1.2 knots or less.
- **Motorboat** — Approach a wooden dock in neutral and slow to 1.2 knots or less.
- **Ferry** — Approach a ferry terminal bow or stern first, or lie alongside a terminal wall. Centre both pod levers and slow to about 0.4 knots or less. To load or unload cars, bring a ramp up to the marked landing.

Keep the boat in range with little turn for the **3.5-second countdown**. The lines go on automatically, and cargo can then move. Leaving range, speeding up or turning too quickly resets the countdown. Applying thrust or raising a sail resets the countdown or casts off if already tied up.

Each new game starts your boat in a random stretch of open water with room to turn.
In multiplayer, each seat draws from a separate set of starting positions.
Island Harbor, on the west side of the largest island, has 12 regular slips, three
ferry landings and a superyacht pier.

Choose **Single player** for solo sailing and lessons or **Multiplayer** to host or join a room. Switching tabs keeps your boat, name and room code.

- **Sail alone** never opens a socket. The boat, the breeze, and the chart stay on this device.
- **Host a room** picks a 4-character code. That browser is the source of truth for the room: who is in it, and the breeze. It is also the source of truth for the host's own boat.
- **Join** uses the code. Each guest is the source of truth for their own boat and publishes it into the room. Up to 8 sailors.

Leaving the menu from the HUD closes a hosted room. If the host's connection drops, guests keep the last roster for a few seconds in case it reconnects, then return to the menu.

### Wave motion

Wind changes take about eight seconds. The short waves take longer to catch up. Once the breeze steadies, the water covers about 95% of the remaining change in 45 seconds as waves build and 90 seconds as they subside. These timings are tuned for the game's two- to six-minute spells of wind. Sails and wind drift respond to the current breeze throughout.

The lake surface and all three hulls share one wave strength. At steady wind it scales as `(wind in knots / 18)^1.25`. The host sends the current strength with the room roster and live wind updates so guests joining during a lull see the lingering chop too. The long swell continues independently.

The [wave model](client/src/scene/boat/waves.ts) samples the lake's long swell at the bow, stern and both rails. Even in a steady breeze, short chop overlaps longer waves coming from slightly different directions. Their crests sometimes reinforce one another and sometimes cancel out, so the boat meets groups of larger waves followed by quieter stretches.

The wind waves span three wavelength bands from 9 to 34 m. Each component uses the deep-water dispersion relation `ω² = gk`, giving individual periods of about 2.4 to 4.7 seconds. The model averages the height and slope over the hull's waterline and accounts for the rate at which the boat encounters crests. Wave heights, hull response times and damping are estimates.

As speed builds, flow along the hull damps short-wave motion. The model scales speed by waterline length using the Froude number. The sloop gets extra roll damping from its keel, even under engine. Sails that are drawing also steady the roll around the boat's usual heel. This effect fades as the sails luff or furl. Speed and wave direction still matter, so a faster ride can feel rougher on some headings.

The [water surface](client/src/scene/Water.tsx) uses the same wave directions, phases and amplitudes as the hulls. Its grid follows the camera in whole 2 m steps so the waves stay anchored in world space. The shader calculates height and slope at nearby vertices. Short waves fade between 38 and 54 m from the camera as grid spacing increases. The long swell, reflections and fine ripples continue beyond that range.

The bow wave builds as the boat picks up speed, even under sail or coasting. Waves spread from both stern quarters and bend with the turn. On the double-ended ferry the pattern reverses with travel. The dominant crests narrow behind fast boats according to the deep-water model in [Rabaud & Moisy, equation 3](https://arxiv.org/abs/1304.2653). This approximation uses speed and waterline length. It keeps the bow and stern attached to the hull and does not model shallow-water changes in wave angle.

Propeller wash can appear even at a standstill. Each jet points against the thrust. The sloop’s rudder deflects forward-gear wash. A backing screw pushes water forward along its side. The outboard and ferry jets follow the actual leg and pod angles.

Each propeller keeps up to three seconds of [wash history](client/src/scene/boat/wash.ts). Once released, a patch of churned water keeps its starting velocity in lake coordinates, even when the boat turns, shifts to neutral or reverses. The patches spread and fade to approximate the [mixing of twin propeller jets](https://doi.org/10.1007/s12205-019-1370-x). Drift speed, foam coverage, reverse spill angles and lifetime are visual estimates. These effects leave the boat physics unchanged.

The wash map covers a 128 m square centred on the orbit target, keeping both ferry pods in view as the camera pulls back. Wash fades near the map edges and as the view zooms out from 0.5 to 2 metres per pixel at the target. The renderer skips uploads when the wash is too small to resolve or the patch is empty.

Each player's device animates the surface, hulls and fittings locally. Hull size, speed and sail trim affect how the boat rides those waves. The collision waterline and steering forces stay unchanged. The longer swell still drives drift. Mooring lines follow the moving cleats while their other ends stay fixed to the piles.

### Motorboat physics

The [Pathfinder 2500 single F350 sea trial](https://cdn.maverickboatgroup.com/wp-content/uploads/sites/3/2026/07/01135046/2500TOURNAMENT_YF350XSA.pdf) gives a 24′9″ hull with an 8′6″ beam and a test weight of 4,451 lb (about 2,020 kg). The simulator fits straight-line thrust and resistance to its 0–20 mph time of 6.91 seconds and top speed of 60.1 mph. The tests use flat water and still air. The trial provides no turning data.

The [planar motion model](https://www.fossen.biz/html/marineCraftModel.html) tracks forward speed, sideways speed and yaw rate. Two forces act at the transom in [motorDynamics.ts](client/src/scene/boat/motorDynamics.ts).

- [Vectored thrust](https://github.com/cybergalactic/MSS/blob/master/LIBRARY/modeling/thrConfig.m) contributes `T cos δ` forward and `T sin δ` sideways. The sideways force times the signed distance aft gives the turning moment. Reverse thrust changes its sign. At docking speed, steering assistance directs more of the same thrust sideways in either gear. The assist fades out by 1.5 m/s (about three knots), where the thrust angle matches the leg angle.
- The submerged leg and skeg resist water crossing them. Their normal force scales with [dynamic pressure](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/lift-equation/) as `½ ρ A V² Cn`. The local velocity includes the stern swinging during a turn. At a fixed flow angle, halving the speed cuts the force to a quarter. This also produces drag when coasting with the motor turned.

The outboard takes about 0.9 seconds to swing from centre to full lock. Propeller speed builds gradually when you engage a gear. Neutral cuts thrust immediately. The hull keeps moving and turning as water resistance slows it. Apparent wind acts on the exposed hull and console, and the slope of the swell pushes the boat even when underway.

During a tight turn the stern can sweep sideways even when the centre hardly moves. Above 0.5 m/s of sideways motion at either end of the waterline, the difference in drag between bow and stern resists the turn. This extra turning resistance fades out by 1.5 m/s of forward or reverse speed. The threshold and effective area of 0.6 m² per end are tuning estimates.

In a calm-water simulation, four seconds at half throttle and full lock turns the boat about 37° and leaves little way on, because the leg is nearly athwartships. Three seconds after shifting to neutral and centring the wheel, it still turns at about a third of its initial rate.

Approach at a shallow angle and turn away from the dock. Shift to neutral while steering towards the dock, then use reverse to slow down and bring the stern in. The hull carries its sideways motion through the shift. At low speed, the model adds up to 20% to the mass resisting sideways acceleration to account for water moving with the hull.

While the boat still has headway, the submerged bow resists sliding sideways. As reverse slows the boat, the model uses the stronger of this resistance and the resistance from reverse flow. The latter halves at about one knot of forward or reverse speed. After shifting out of reverse, the extra resistance decays with a 1.5 second time constant. Neutral still cuts thrust immediately. The added mass, headway effect and residual flow fade out by about three knots. These are handling estimates.

### Close-quarters handling

On the sloop, each propeller builds speed independently when you engage a gear. With sails furled and little way on, full revs take up to 0.35 seconds. Neutral disengages immediately. Water moving with the keel adds up to 50% to the inertia resisting sideways acceleration. As the keel starts to grip, resistance fore and aft checks the turn through neutral. These effects fade as sails go up or speed reaches 2.5 knots.

The ferry carries its sideways slide as you ease off the pods. Its extra sideways inertia starts at 20% and fades by about three knots of forward or reverse speed. The extra braking at idle eases out over the first 10% of pod travel. These values are handling estimates.

When Eclipse strikes a wooden dock, the point that hits rebounds at its incoming speed perpendicular to the face. In calm water with propulsion idle, a square hit sends the yacht coasting away as far as it would have coasted ahead over the same time. A glancing hit can turn the yacht while it slides along the pier. Below 2 cm/s of closing speed the hull settles against the dock.

For the other vessels, when the hull comes alongside a wooden dock at less than 1.5 m/s and the touching point closes at up to 1 m/s, the dock arrests the inward motion at that point. The hull can slide along the face or pivot as one end touches. Triton can also brush the anchored Eclipse where their hulls meet at the current depth. Recovery still requires settling in the pickup circle. Harder strikes use the regular collision response.

The model doubles the hull's estimated yaw inertia to account for water moved in a turn. This allowance, windage, engine response, effective submerged area (0.055 m²), normal coefficient (1.25 times the sine of incidence), ±80° lock, reverse thrust fraction and hull damping are estimates. The drag curve approximates the transition onto plane. The model omits trim, propeller ventilation and detailed flow separation.

## Server

The server is a relay. It does not keep a sailor list, a room directory, or anyone's position. The only memory is on the open socket: which code that connection asked to join, and whether it claimed the host seat, so a disconnect can be announced and a guest cannot publish the room. That dies with the connection. SignalR groups are how a message reaches the other sockets, not a roster the game consults.

- `GET /api/health`, `GET /api/world`
- SignalR hub at `/hubs/game`: `Host`, `Join`, `Leave`, `Present`, `CloseRoom`, `Dismiss`, `Room`, `Ship`, `Wind`, `Ping`

`Room` (roster and breeze) and `Wind` are accepted only from the socket that hosted. `Ship` is restamped with that socket's own sailor id, then forwarded. Nothing is stored.
