# Lake Windermere — Sailing & Docking Simulator

Browser-based 3D sailing game targeting older tablets (≈5-year-old iPad) as the performance floor.
Multiplayer-ready from the start: ASP.NET Core + SignalR on the server, Vite + React + three.js on the client.

<img width="1993" height="1363" alt="image" src="https://github.com/user-attachments/assets/9b4c2c51-f1c9-434b-a8f4-1e2926ec8794" />
<img width="1993" height="1363" alt="image" src="https://github.com/user-attachments/assets/b10a23a8-6853-4c36-8f4c-457a2305b33b" />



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
| Terrain | One static mesh displaced on the CPU from a 16-bit heightmap; Lambert + hemisphere lighting; painted colour texture + tiling detail noise; slope-based rock tint | 1 draw, 100k–400k tris by quality |
| Water | One plane with gentle vertex swell. Fragment: 3 scrolling normal-map taps + 2 directional sine waves, Schlick Fresnel, analytic sky reflection (no render target), sun glitter with distance-dependent roughness, depth-driven colour/transparency and shoreline foam from an 8-bit depth texture | 1 draw |
| Sky | Analytic gradient dome shared with the water reflection + a 2-tap cloud layer | 1 draw |
| Trees | Two instanced meshes, ~7k instances along shorelines. Full palm (58 tris) within 650 m, simple palm (22 tris) beyond it | 2 draws |
| Buoys / harbours | Instanced primitives; buoys bob with the swell | 5 draws |

Other decisions aimed at old hardware:

- No MSAA; device pixel ratio capped per quality level (1 / 1.5 / 2) — the biggest lever on tile-based GPUs.
- No shadow maps, no post-processing, no reflection/refraction render targets.
- Exponential fog hides distant detail and gives the haze that a 24 km lake actually has.
- Three quality presets (`client/src/scene/quality.ts`). The HUD exposes them; sustained < 24 fps steps the
  level down automatically.

## Map pipeline (`tools/mapgen`)

The chart image is classified per pixel (deep water / shoal / land; chart UI, buoy glyphs and channel lines
are detected and inpainted). From the classification:

- `heightmap.png` — land rises with distance from shore plus fractal noise; lakebed deepens with distance
  from shore, with shoals held to ~3 m. Encoded 16-bit in R/G, class in B.
- `waterdepth.png` — 8-bit depth for the water shader (GPU-filterable).
- `landcolor.jpg` — the painting itself, cleaned of overlays, with beach/lakebed colouring.
- `waternormal.png`, `detail.png` — tileable procedural textures.
- `mapdata.json` — scale (23.3 m/px from the chart's scale bar), 26 detected lateral buoys, harbours.
- `trees.json` — tree instances sampled from forest pixels, weighted toward the shoreline.

World units are metres; origin at the map centre, +x east, +z south, water at y = 0.

## Play

The first screen is the menu. Pick a sailboat or a vehicle ferry before you leave it. The ferry is a double-ended hull with one bow pod and one stern pod; its bridge is a single panel, not the engine and sailing tabs. Each pod is one lever on a dome: where you place it is the direction and the amount of thrust. The pod takes a couple of seconds to turn onto that heading, and a mark on the dome shows where it is pointing while it catches up. A gamepad does the same thing, the left stick for the bow pod and the right stick for the stern. Active throttles make each stick the lever, and centred is stop. Turn that off and the sticks walk the levers and leave them where you let go. The same switch is on the sailboat's engine levers. Zooming the camera onto the ferry puts you in the captain's chair. The cabin is drawn only from the outside, so from that seat you see the deck and the lake, and the view can turn a full circle. Zooming out steps just outside the hull and then further away. The ferry docks run along the shore opposite each harbour inlet. The sailboat's challenge is still one package. The ferry's is three cars.

The small clock beside the speed shows lake time. Each new solo outing or hosted room starts at a random time of day. Each real minute advances the clock by one hour, so a full day takes **24 minutes**. The sun rises in the east at 06:00 and sets in the west at 18:00. Guests join at the host's time of day.

At dusk, warm lamps mark the dock walkways and the ends of the fingers. Underway, boats carry red on the port rail (left) and green on the starboard rail (right). Both lights stay on as you move the camera, though the boat can block your view of either lamp. A white light faces astern. The ferry and a sloop using its engines also show a forward-facing white mast light. Running lights switch off when moored.

The breeze starts at 18 knots and varies between 6 and 25 knots. Both boats coast and drift with the breeze and swell. When a suitable dock is within reach, **dockable** appears in orange below the speed.

- **Sloop** — Approach any wooden dock. Centre both throttles, furl the main, jib and spinnaker, and slow to 1.2 knots or less.
- **Ferry** — Approach a ferry terminal bow or stern first, or lie alongside a terminal wall. Centre both pod levers and slow to about 0.4 knots or less. To load or unload cars, bring a ramp up to the marked landing.

Keep the boat in range with little turn for the **3.5-second countdown**. The lines go on automatically, and cargo can then move. Leaving range, speeding up or turning too quickly resets the countdown. Applying thrust or raising a sail resets the countdown or casts off if already tied up.

- **Sail alone** never opens a socket. The boat, the breeze, and the chart stay on this device.
- **Host a room** picks a 4-character code. That browser is the source of truth for the room: who is in it, and the breeze. It is also the source of truth for the host's own boat.
- **Join** uses the code. Each guest is the source of truth for their own boat and publishes it into the room. Up to 8 sailors.

Leaving the menu from the HUD closes a hosted room. If the host's connection drops, guests keep the last roster for a few seconds in case it reconnects, then return to the menu.

## Server

The server is a relay. It does not keep a sailor list, a room directory, or anyone's position. The only memory is on the open socket: which code that connection asked to join, and whether it claimed the host seat, so a disconnect can be announced and a guest cannot publish the room. That dies with the connection. SignalR groups are how a message reaches the other sockets, not a roster the game consults.

- `GET /api/health`, `GET /api/world`
- SignalR hub at `/hubs/game`: `Host`, `Join`, `Leave`, `Present`, `CloseRoom`, `Dismiss`, `Room`, `Ship`, `Wind`, `Ping`

`Room` (roster and breeze) and `Wind` are accepted only from the socket that hosted. `Ship` is restamped with that socket's own sailor id, then forwarded. Nothing is stored.
