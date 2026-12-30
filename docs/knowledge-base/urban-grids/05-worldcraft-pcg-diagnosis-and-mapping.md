# WorldCraft V3.1 PCG Morphology Autopsy & V4 Refactor Mapping

> **Purpose**: A brutally honest, line-by-line engineering autopsy of `worldcraft-next` (V3.1) measured against Joan Busquets, Dingliang Yang & Michael Keller's *Urban Grids: Handbook for Regular City Design* (ORO Editions / Harvard GSD, 2019) and established urban-morphology science.  
> **Scope**: Strictly read-only diagnostic & V4 refactor blueprint — zero changes made to `src/` or `tests/` during Knowledge Base construction.  
> **Empirical Basis**: All measurements below were collected directly by compiling `WORLD_PRESETS` (`modern_coastal_city` seed `5208`, `chinese_ancient_city` seed `6180`, `binjiang_mountain_city` seed `4201`) with `compileCity(spec, { strictValidation: true })` and inspecting every block, parcel, building, height, typology, facade style, and vertex color.

---

## 1. Executive Summary: Why V3.1 Looks Unnaturally Uniform

V3.1 solved **engineering geometry** (0 buried roads, 0 clipped deck triangles, tangent-arc curb fillets, 100% Song 《营造法式》 structural compliance, clean estuary hydrography). Yet visually, a human urban designer immediately spots **three fatal morphological flaws**:

1. **Uniform Density ("同质密度")**: Urban blocks are packed at a monotonous `52%–58%` building-footprint coverage with `92%–96%` parcel fill, **zero** cellular neighborhood squares (`0 / 44` park blocks across the coastal urban plain), uniform parcel sizes (`frontage CV = 0.21–0.32`), and zero interior block courtyards or mid-block pedestrian passages.
2. **Copy-Pasted Building Styles ("完全一致的建筑风格")**: Every urban district funnels 96%–100% of its parcels through a **single architectural grammar** and **1–2 nearly identical facade styles** — producing 50 identical 7-part blue-glass towers in West CBD, 79 identical white wedding-cake terraces across East Marina & Resort, and 360 near-identical dark-roofed single-yard stamps in Ancient City.
3. **Tabletop Flat Skylines ("高度几乎一致")**: West CBD has **`CV = 0.140`** (every single tower is `20–32F` / `81–128 m`, with **zero** buildings below 20 floors despite `minFloors: 10`), while non-imperial Ancient City has **`CV = 0.168–0.176`** (all 321 civilian buildings clamped to `6.1–9.6 m` because `district.maxFloors` is ignored in code).

In Busquets' *Urban Grids* framework, a great regular city succeeds **precisely because the orthogonal/regular matrix acts as an open, resilient armature for heterogeneous urban form** — hosting lot consolidation & narrow infill side-by-side, continuous low-to-mid streetwalls punctuated by sparse vertical landmarks, cellular open-space voids, and layered architectural eras. V3.1 built the **armature** (streets, intersections, embankments), then filled every cell of the matrix with an **identical rubber stamp**.

---

## 2. Empirical Telemetry Audit (V3.1 Actuals vs. *Urban Grids* Targets)

Measured directly from compiled V3.1 `CityScene` outputs (`src/core/pcg/compile.ts`):

| Preset & District | Buildings | Built Coverage (Built Blocks) | Park Blocks | Parcel Frontage `p10 / p50 / p90` (`CV`) | Floors `min / p50 / p90 / max` | Height `CV` (Real Target) | Typologies Count (Dominant Share) | FacadeStyles Count (Dominant Share) |
|---|---:|---:|---:|---|---|---:|---|---|
| **Coastal** `d_coastal_cbd` | 50 | 52.2% | **0 / 25** | `19.9 / 28.1 / 35.8 m` (`0.317`) | `20 / 25 / 31 / 39` | **`0.146`** (`0.55–0.85`) | **1** (`coastal_skyscraper` **100%**) | **2** (`coastal_glass` **78%**) |
| **Coastal** `d_marina_promenade` | 30 | 54.3% | **0 / 8** | `15.6 / 20.5 / 23.8 m` (`0.285`) | `4 / 10 / 13 / 14` | **`0.276`** (`0.45–0.70`) | **2** (`oceanfront_terrace` **96.7%**) | **1** (`coastal_white_concrete` **100%**) |
| **Coastal** `d_bay_resort` | 50 | 54.4% | **0 / 11** | `16.8 / 20.8 / 25.8 m` (`0.210`) | `3 / 7 / 8 / 8` | **`0.249`** (`0.40–0.65`) | **1** (`oceanfront_terrace` **100%**) | **1** (`coastal_white_concrete` **100%**) |
| **Coastal** `d_north_hills` | 48 | 6.0% | 1 / 9 | `10.2 / 15.2 / 22.4 m` (`0.370`) | `2 / 4 / 5 / 5` | **`0.209`** (`0.35–0.55`) | **1** (`hillside_villa` **100%**) | **1** (`warm_stucco` **100%**) |
| **Coastal** `d_bay_park` | **0** | 0.0% | 1 / 3 | `43.1 / 53.7 / 54.5 m` (`0.140`) | `—` | `—` | **0** (zero park pavilions!) | **0** |
| **Ancient** `d_imperial_axis` | 39 | 48.6% | **0 / 18** | `26.2 / 32.9 / 57.6 m` (`0.350`) | `1 / 3 / 3 / 12` | `0.537`* (`0.45–0.75`) | **3** (`imperial_hall` **89.7%**) | **1** (`ancient_vermilion_wood` **100%**) |
| **Ancient** `d_west_siheyuan` | 103 | 58.3% | 1 / 48 | `16.1 / 26.3 / 30.2 m` (`0.209`) | `1 / 1 / 2 / 2` | **`0.176`** (`0.35–0.55`) | **2** (`pitched_old_town` 59% / `siheyuan` 41%) | **1** (`ancient_grey_brick` **100%**) |
| **Ancient** `d_east_hutong` | 66 | 56.8% | 1 / 39 | `15.5 / 25.2 / 31.0 m` (`0.228`) | `1 / 1 / 2 / 2` | **`0.170`** (`0.35–0.55`) | **2** (`siheyuan` 64% / `pitched` 36%) | **1** (`ancient_grey_brick` **100%**) |
| **Ancient** `d_south_canal` | 152 | 57.9% | 3 / 92 | `14.5 / 24.6 / 28.9 m` (`0.242`) | `1 / 1 / 2 / 2` | **`0.168`** (`0.35–0.55`) | **2** (`siheyuan` 64% / `pitched` 36%) | **1** (`plaster_timber` **100%**) |
| **Binjiang** `d_cbd_west` | 57 | 50.0% | **0 / 10** | `14.4 / 20.5 / 36.3 m` (`0.368`) | `12 / 16 / 21 / 26` | **`0.202`** (`0.55–0.85`) | **1** (`podium_tower` **100%**) | **2** (`glass_curtain` **82.5%**) |
| **Binjiang** `d_old_town_east` | 99 | 19.8% | 1 / 12 | `8.9 / 14.4 / 19.9 m` (`0.429`) | `2 / 4 / 5 / 10` | `0.322` (`0.35–0.55`) | **2** (`pitched_old_town` **99%**) | **1** (`plaster_timber` **100%**) |

*\*Note: `d_imperial_axis` CV is artificially inflated solely by 1 single 58.6 m Pagoda outlier; excluding the pagoda, the remaining 38 buildings cluster tightly at `11.0–14.5 m` (`CV ≈ 0.12`).*

---

## 3. Line-by-Line Code Autopsy (Exact Root Causes)

### Autopsy A — West CBD (`d_coastal_cbd`): Why It Generates a Flat Wall of 50 Identical Blue-Glass Towers

1. **1-to-1 District-Style→Grammar Lock (`src/core/pcg/buildings.ts:1732-1734`)**:
   ```ts
   if (district.style === 'coastal_cbd') {
     return buildCoastalSkyscraperGrammar(parcel, district, cx, cz, w, d, slabY, rotY, seed);
   }
   ```
   Even though `d_coastal_cbd` defines `targetUseMix: { commercial: 0.72, residential: 0.16, civic: 0.07, park: 0.05 }` (`src/core/schema/worldSpec.ts:763`) and `parcels.ts` faithfully tags `13` residential and `4` civic parcels inside the CBD, `buildDistrictMassing` **completely ignores `parcel.landUse`, `parcel.area`, `parcel.frontageWidth`, and road tier**. Every buildable lot — whether `620 m²` mid-block or `2,520 m²` avenue corner — runs the exact same `buildCoastalSkyscraperGrammar`.
2. **Compressed Additive Linear Height Formula Kills Low/Mid-Rise Variation (`src/core/pcg/buildings.ts:1054-1062`)**:
   ```ts
   const distToCenter = Math.hypot(cx - district.center[0], cz - district.center[1]);
   const centerFactor = clamp(1 - distToCenter / Math.max(60, district.radius * 1.15), 0, 1);
   const cornerBonus = parcel.isCornerLot ? 0.14 : 0;
   const floorRange = Math.max(1, district.maxFloors - district.minFloors);
   const rawFloors =
     district.minFloors +
     floorRange * (0.22 + 0.52 * centerFactor + cornerBonus + 0.3 * sample(seed, 'ccbd_fl', pid));
   ```
   - With `minFloors = 10`, `maxFloors = 32` (`worldSpec.ts:760-761`), and `radius = 200` covering a `355 m` polygon, `centerFactor` rarely drops below `0.45`.
   - Minimum multiplier becomes `0.22 + 0.52 * 0.45 = 0.454` → **`10 + 22 * 0.454 = 20 floors (80.7 m)`**!
   - **Result**: **0 buildings between 1–19 floors** in the entire CBD! All 50 buildings sit in a thick wall from `80.7 m` to `128.2 m` (`std = 15.9 m`, `CV = 0.146`). Notice the identical bug also cripples `binjiang_mountain_city`'s `cbd` (`buildings.ts:1745-1750`: `minFloors = 8` → actual `min = 12F`, `CV = 0.202`, `57/57` `podium_tower` with `std(parts) = 0`).
3. **Chunky Identical 7-Part Stamp (`src/core/pcg/buildings.ts:1073-1232`)**:
   - Every single CBD building emits the exact same 7 parts (`PartCountPerBldg: mean = 7.0, std = 0.1, CV = 0.020`): `colonnade_base` → `podium` → `chamfered_tower` (lower, `68%`) → `parapet_roof` (mechanical shadow band) → `chamfered_tower` (upper, `82%` inset) → `crown_fins` → `helipad`/`spire`.
   - Shaft width/depth is `sw = w * [0.62..0.78]` (`buildings.ts:1112-1113`). On `28 m × 28 m` lots, this creates fat `19 m × 19 m` shafts (`slenderness ~ 1:4`) spaced tightly across uniform `67 m × 35 m` blocks (`roads.ts:1280-1324`) — forming a solid visual wall instead of Vancouverism's continuous `3–5F` human-scale streetwall punctuated by slender (`1:6–1:8`) view-preserving point towers.
4. **Monoculture Glass Palette (`src/core/pcg/buildings.ts:407-408, 1065-1070`)**:
   - `78%` (`39/50`) use `coastal_glass` drawn from 5 virtually identical cyan-blue shades (`#69a0c7`, `#7ab2d6`, `#5a90b8`, `#83bad9`, `#6e9ec2`), while `22%` use `coastal_white_concrete`. Zero bronze/charcoal anodized shafts, zero warm travertine/limestone mid-rises, zero terracotta/brick heritage infill, zero low cultural glass pavilions.

---

### Autopsy B — East Marina & Golden Beach Resort (`d_marina_promenade`, `d_bay_resort`): Why They Generate 79 Copy-Pasted White Wedding-Cake Terraces

1. **Both Districts Funnel Into One Single Function (`src/core/pcg/buildings.ts:1736-1738`)**:
   ```ts
   if (district.style === 'coastal_marina' || district.style === 'coastal_resort') {
     return buildOceanfrontTerraceGrammar(pid, district, cx, cz, w, d, slabY, rotY, seed);
   }
   ```
   Two nominally distinct districts (`游艇港湾新城` and `金沙海滨度假区`) produce **79 / 80 (98.8%) `oceanfront_terrace`** and **80 / 80 (100.0%) `coastal_white_concrete`**!
2. **Hardcoded Single Facade & Rigid Ziggurat Geometry (`src/core/pcg/buildings.ts:1235-1310`)**:
   - Always emits `facadeStyle: 'coastal_white_concrete'` (line `1307`) tinted by 5 near-identical whites (`#edf0f2`, `#e4e9ed`, `#f2efe9`, `#dce5ec`, `#e8e5df`).
   - Always builds `tierCount = totalFloors >= 6 ? 3 : 2` backward-stepping layers (`depthFrac = 1 - t * 0.22`, `widthFrac = 1 - t * 0.08`, lines `1256-1265`). Every single building in East Marina and Bay Resort is a white wedding cake — zero perimeter courtyard blocks, zero waterfront promenade arcade shops, zero pitched-roof boutique coastal villas, zero timber/stone resort hotels, zero slender marina landmark towers at the roundabout (`ix.rn.238`)!
3. **Flat Uniform Floor Roll Ignoring Waterfront View Cones (`src/core/pcg/buildings.ts:1247-1251`)**:
   ```ts
   const totalFloors = clamp(
     Math.round(sampleRange(seed, 'oterr_fl', district.minFloors, district.maxFloors + 0.99, pid)),
     district.minFloors,
     district.maxFloors,
   );
   ```
   - Pure uniform random noise across `[5, 14]` (Marina) and `[3, 8]` (Resort).
   - Real coastal cities (Qingdao Fushan Bay, Xiamen Huandao, Vancouver False Creek, Miami/Barcelona Barceloneta) enforce **sea-view stepping** (low `1–3F` beachfront retail/restaurants & open lawns along the waterfront boulevard, `5–10F` mid-rise perimeter blocks in the 2nd band, and sparse `16–26F` high-rise residential/hotel towers anchored inland near transit/roundabout nodes). V3.1 places 8-story slabs right on the sand and 3-story boxes right behind them at random, flattening the coastal profile (`CV = 0.249–0.276`).
4. **Uniform Lot Dimensions (`src/core/pcg/parcels.ts:187-190`, `roads.ts:1326-1365`)**:
   - East radial spacing (`68 m` centers) × concentric band spacing (`62–64 m`) stamps identical `53 × 80 m` blocks (`parcels.ts:187-190` targets `680 m²` / `660 m²`), yielding `ParcelFrontage p10 = 16.8 m, p50 = 20.8 m, p90 = 25.8 m` (`CV = 0.210`). Zero narrow boutique beachfront lots (`9–13 m`) and zero consolidated resort-hotel mega-blocks (`2,000–3,500 m²`) with internal pools/courtyards.

---

### Autopsy C — Chinese Ancient City (`chinese_ancient_city`): Why It Generates 360 Near-Identical Courtyard Stamps

1. **`buildChineseSiheyuanGrammar` Ignores `parcel.landUse`, Road Frontage & `district.maxFloors` (`src/core/pcg/buildings.ts:426-1037`)**:
   - Function signature does **not even accept `parcel` or `frontRoadId` or road tier** (lines `426-439`).
   - **Commercial avenues look like blank backyard walls**: `d_west_siheyuan` (`31` commercial parcels), `d_east_hutong` (`11` commercial parcels), and `d_south_canal` (`53` commercial parcels) all face major avenues (`朱雀大街`, `东西大街`, canal quays) with blank inward-facing residential courtyard screen walls instead of historic **`前店后宅` (front-shop / back-residence) 2-story timber arcaded shophouses (`商业铺面/骑楼/茶楼酒肆`)**!
   - **Hardcoded floor collapse (`buildings.ts:765-767, 1003`)**:
     ```ts
     // Lines 765-767:
     const mainFloors = isImperial
       ? clamp(Math.round(sampleRange(seed, 'imp_fl', 2, 3.2, pid)), 2, 3)
       : 1;
     // Line 1003:
     const floors = clamp(Math.round(sampleRange(seed, 'sh_fl', 1, 2.4, pid)), 1, 2);
     ```
     Even though `worldSpec.ts:968, 982, 996` specifies `maxFloors: 3` for West Siheyuan, East Hutong, and South Canal, **NOT A SINGLE NON-IMPERIAL BUILDING IN THE ENTIRE ANCIENT CITY EXCEEDS 2 FLOORS (`9.6 m`)**! Every residential/commercial ward is a flat `6.1–9.6 m` carpet (`CV = 0.168–0.176`).
2. **Single-Courtyard Stamp Instead of Multi-Entry Hierarchy (`src/core/pcg/buildings.ts:471-990`)**:
   - Every parcel `>= 11.5 × 11.5 m` executes one rigid 1-courtyard template (`courtyard_wall` + `gatehouse` + `yingbi_screen` + 1 `colonnade_bay` + 2 `wing`s).
   - In authentic Chang'an / Beijing / Pingyao / Suzhou urban grids:
     - Noble mansions on consolidated lots (`25–45 m × 40–65 m`) form **multi-entry `二进 / 三进` sequential courtyard compounds** with deeper gardens (`后花园`) and rear `后罩楼` (2F rear chambers).
     - Ordinary hutong / canal lots (`8–14 m × 16–24 m`) form compact L-shaped `三合院` or narrow deep **water-facing `水巷排屋` rowhouses** (`5–8 m` wide × `18–26 m` deep) with whitewashed horse-head walls (`马头墙`).
     - Wards contain **focal vertical civic accents**: 2–3F corner `酒楼` (taverns), `会馆` (guildhalls), `戏台` (opera stages), neighborhood `寺观/祠堂` (temples/ancestral halls), and open-air market yards (`东西市`)!
3. **100% Single Facade Style per District (`src/core/pcg/buildings.ts:463-468`)**:
   - `d_imperial_axis`: `39/39` (100%) `ancient_vermilion_wood` (`37/39` literally hex `#8e382e`) — even its `22` residential and `10` commercial parcels are stamped as vermilion imperial palaces!
   - `d_west_siheyuan` + `d_east_hutong`: `169/169` (100%) `ancient_grey_brick`, all perimeter walls hardcoded `#9c978e` (lines `524-736`), all roofs dark slate `#333a42..#4c5057`.
   - `d_south_canal`: `152/152` (100%) `plaster_timber` — zero grey-brick merchant guildhalls or vermilion-columned waterside tea pavilions mixing along the canal!
4. **Uniform Ward Subdivision (`src/core/pcg/roads.ts:1543-1600`, `parcels.ts:191-198`)**:
   - All 36 Lifang sub-wards get identically bisected into `~30×28 m` sub-blocks with uniform `targetArea: 540–580 m²`, giving `ParcelFrontage CV = 0.21–0.24` (destroying the dramatic scale contrast between `50 m` guildhall/temple complexes, `24 m` noble courtyards, and `7 m` canal shophouses).

---

### Autopsy D — Figure-Ground Void Collapse, Parcel Uniformity & Renderer Whitewash

1. **Uniform Recursive Bisection Destroys Parcel Grain Diversity (`src/core/pcg/parcels.ts:228-281`, `jitter` at line `250`)**:
   ```ts
   const jitter = 0.44 + sample(seed, 'parcel_split', blockId, depth, Math.round(area)) * 0.12;
   ```
   - Every split cuts almost dead-center (`44%–56%`), stopping as soon as `area <= targetArea * 1.35`.
   - Real Busquets grids rely on **asymmetric lot consolidation & fragmentation inside the SAME block**: narrow `8–14 m` infill lots sit immediately beside consolidated `40–65 m` corner/avenue lots, naturally generating `3×–6×` footprint-size diversity and organic massing contrast without breaking the street grid!
2. **Secret Occupancy Bloat (`+0.08`) & Park-Block Nerf (`* 0.2`) Suffocate Figure-Ground Rhythm**:
   - `src/core/pcg/buildings.ts:3068`: `const effectiveDensity = clamp(district.density + 0.08, 0.15, 0.96);` silently pushes `d_coastal_cbd` to **`96%`** and `d_marina_promenade` to **`96%`** lot fill!
   - `src/core/pcg/parcels.ts:489-494` (exact `* 0.2` at line `494`): `parkRoll < district.targetUseMix.park * 0.2` divides the district's requested park ratio by **5** (making `park: 0.05` yield a `1%` chance of a park block!). Result: **`0 / 44` cellular squares/parks** across all coastal urban districts (`d_coastal_cbd`, `d_marina_promenade`, `d_bay_resort`), and **`0 / 10`** in `binjiang_mountain_city`'s CBD!
   - Meanwhile, `d_bay_park` (`modern_coastal_city`) and `d_waterfront` (`binjiang_mountain_city`) end up with **`0` buildings** because `parcels.ts:492` turns `72%` of blocks into `isParkBlock` and `buildings.ts:3053` skips `park`/`plaza` parcels entirely — leaving waterfront parks devoid of low cultural pavilions, boat clubs, or tea kiosks.
   - And `d_north_hills` (`modern_coastal_city`) has giant unsubdivided outer polygon slivers (`maxParcelArea = 43,223 m²`, `coverage = 4.2%`) alongside `48` identical `warm_stucco` villas.
3. **Renderer-Side Chromatic Whitewash (`src/render/builders/buildingsBuilder.ts:1298`)**:
   ```ts
   const facadeTint = baseColor.clone().lerp(new THREE.Color('#ffffff'), 0.45);
   ```
   - Every single building's vertex color is **blended 45% toward pure white (`#ffffff`)** before multiplying against the shared per-`FacadeStyle` PBR albedo map!
   - Combined with narrow 5-color arrays per style (`#dce5ec..#f2efe9` in `COASTAL_WHITE_COLORS`), all subtle tonal variation between neighboring facades collapses into a uniform bright pastel sheet under daylight/golden-hour lighting.
   - Furthermore, all 30–50 buildings sharing a single `FacadeStyle` reuse the exact same procedural window-grid texture (`pbrSpec.tileWidthMeters`, `pbrSpec.tileFloors`), so neighboring towers exhibit identical mullion spacing, identical floor-band rhythm, and identical specular reflectivity.

---

## 4. Prioritized V4 Morphological Refactor Blueprint

Directly grounded in Busquets' *Urban Grids* (Part 5: *Projective Design Tools — Compositional Strategies, Alterations, Exceptions & Transgressions*) and the 12 machine-readable profiles in [`grid-archetypes.json`](./grid-archetypes.json):

### P0 — Break Height Monotony: Accessibility-Field & Multimodal Skyline Engine
- **Target files**: `src/core/pcg/buildings.ts` (new helper `src/core/pcg/skyline.ts`), `src/core/schema/worldSpec.ts` (optional `heightProfile` / `archetype` on `DistrictSpec`).
- **Mechanism**:
  1. Replace the compressed linear `0.22 + 0.52 * centerFactor` formula with a **3-tier multimodal height model** driven by:
     - **Streetwall Base Tier** (`35%–55%` of parcels): `3–6F` (CBD) or `2–4F` (Marina/Resort) continuous human-scale frontage, honoring `district.minFloors` and dipping below it for low retail/civic infill!
     - **Mid-Rise Transition Tier** (`30%–45%` of parcels): `7–16F` (CBD) or `5–10F` (Marina) along collectors and secondary avenues.
     - **Sparse Landmark Tower Tier** (`10%–20%` of parcels): log-normal / Pareto peaks (`22–48F`) **strictly concentrated at high-accessibility nodes** (roundabouts, avenue×avenue corners, transit plazas, consolidated mega-lots `>= 1,400 m²`, and landmark radii), NOT spread evenly across every mid-block lot!
  2. **Coastal View-Cone Stepping**: Multiply height ceiling by a smooth `seaViewEnvelope(coastSignedDist)` in coastal districts so front-row shoreline lots stay low/transparent (`1–4F` pavilions, cafes, promenade arcades, `25%–35%` view gaps) while inland rows step up dramatically toward the skyline ridge.
  3. **Ancient City Vertical Punctuation**: Respect `district.maxFloors` (`1–3F`) — keep interior courtyard residences at `1F` (`6.5–7.5 m`), elevate avenue-fronting `前店后宅` shophouses to `2F` (`9.5–11 m`), and place sparse `2–3F` timber `酒楼/会馆/阁楼` (`13–18 m`) at ward-gate (`坊门`) intersections and canal bridgeheads!
- **Quantified V4 Target**: CBD height `CV >= 0.52` (up from `0.146`); Marina/Resort `CV >= 0.42` (up from `0.25`); Ancient civilian wards `CV >= 0.32` (up from `0.17`).

### P0 — Break Typology & Style Monoculture: Multi-Typology + Multi-Era Composer
- **Target files**: `src/core/pcg/buildings.ts`, `src/core/schema/scene.ts`, `src/render/builders/buildingsBuilder.ts`, `src/render/textures.ts`.
- **Mechanism**:
  1. **Kill 1-to-1 `DistrictStyle → SingleGrammar` dispatch**. Introduce a weighted **Morphological Typology Matrix** keyed by `(archetype/districtStyle, parcel.landUse, parcel.area, parcel.frontageWidth, parcel.isCornerLot, frontRoadTier, isWaterfront)`:
     - **`coastal_cbd` (4–5 typologies, 4 facade eras)**:
       - Consolidated corner/avenue lots (`>= 1,350 m²`): **Vancouverism Slender Point Tower on Streetwall Podium** (`sw = 0.42–0.56 * w`, slenderness `1:6–1:8`, glass OR dark bronze curtain wall over warm stone podium).
       - Standard avenue commercial lots: **Stepped Stone-Fin / Terracotta Mid-Rise Office (`8–16F`)** OR **Cantilevered Modernist Slab**.
       - Narrow infill / mid-block lots (`frontage < 18 m`): **Historic Masonry / Brick Streetwall Infill (`3–6F`)** with ground-floor retail colonnade.
       - Civic / waterfront edge lots: **Low Sculptural Cultural Pavilion (`1–3F`)** or **Glass Atrium Gallery**.
     - **`coastal_marina` & `coastal_resort` (4–5 typologies, 4 facade eras)**:
       - Front-row bayfront parcels: **Low Beachfront Retail Arcade / Timber-Glass Boathouse Pavilion (`1–3F`)** + open decks.
       - Mid-block residential lots: **Cerdà/Mediterranean Perimeter Courtyard Block (`4–7F`)** with planted interior courtyard + warm terracotta/stucco/sandstone walls.
       - Corner/collector lots: **Cascading Oceanfront Terrace (`5–10F`)** (now only `~25%–30%` of the district, NOT `100%`!).
       - Inland roundabout/arterial anchor lots: **Slender Coastal Boutique Hotel / Residential Point Tower (`12–20F`)** framing the marina skyline!
     - **`chinese_ancient_city` (5 distinct classical typologies across 4 material palettes)**:
       - Major avenue & canal-facing commercial lots: **`前店后宅` 2F Timber Shophouse Row / `骑楼` Market Arcade** (open ground-floor wooden shopfronts facing the street, warm plaster/timber upper story, gable/xuanshan roofs — breaking the monotonous inward blank walls!).
       - Consolidated large lots (`>= 1,100 m²`): **Multi-Entry `二进/三进` Noble Courtyard Mansion** (sequential front gate → outer yard → `垂花门` → inner main hall → rear garden/`后罩楼`).
       - Standard hutong lots: **Authentic `一进` Siheyuan** & compact L-shaped **`三合院`** with varied wall hues (grey brick, rammed-earth ochre, whitewashed lime plaster with dark timber trim) and varied tile tones (charcoal grey, weathered slate, warm clay-brown).
       - Narrow canal lots (`6–11 m` frontage): **Jiangnan `水巷排屋` White-Wall / Black-Tile Rowhouses** with stepped `马头墙` gable walls.
       - Ward-gate (`坊门`) & civic lots: **2–3F Timber Guildhalls (`会馆`), Taverns (`酒楼`), & Neighborhood Temple Enclaves (`寺观`)** with green-glazed or clay-tiled flying-eave xieshan roofs!
  2. **De-Whitewash Renderer & Expand Material Contrast (`buildingsBuilder.ts:1298`, `textures.ts`)**:
     - Reduce the whitewash lerp from `0.45` to `0.14–0.18` so architectural color temperatures (cool blue-grey glass, warm champagne/bronze metal, limestone/travertine, terracotta brick, whitewashed stucco, charcoal timber) read crisply against each other!
     - Add 3–4 contrasting procedural `FacadeStyle` textures (e.g., `bronze_curtain`, `terracotta_midrise`, `limestone_streetwall`, `coastal_timber_glass`) while staying strictly inside the existing batched-mesh GLB draw-call and triangle budget (`<= 10 MB / 160k tris` coastal; `<= 16 MB / 240k tris` ancient).

### P1 — Multi-Grain Parcel Subdivision, Lot Consolidation & Block-Interior Voids
- **Target files**: `src/core/pcg/parcels.ts`, `src/core/pcg/roads.ts`.
- **Mechanism**:
  1. **Asymmetric Grain Splitting + Stochastic Lot Consolidation (`parcels.ts:228-281`)**:
     - Replace `jitter ∈ [0.44, 0.56]` with archetype-driven **asymmetric split ratios** (`[0.28..0.42]` vs `[0.58..0.72]`) and **lot consolidation probability** (`lotConsolidationProb` from `grid-archetypes.json`: e.g., `0.18–0.32` in CBDs, `0.08` in historic quarters).
     - Stop subdividing consolidated corner/avenue mega-lots early (`1,500–3,200 m²` for landmark podium-towers, hotels, or `三进` noble mansions), while subdividing selected mid-block strips one extra depth level into **narrow `8–14 m` infill/shophouse lots**!
     - Target `ParcelFrontage CV >= 0.42` (up from `0.21–0.32`).
  2. **Cerdà Interior Block Courtyards & Mid-Block Pedestrian Passages**:
     - On large urban blocks (`area >= 2,400 m²`), carve an explicit **open interior courtyard void** (`18%–30%` of block area) or a `4–6 m` pedestrian cross-passage (`弄堂 / arcade`) rather than packing solid buildings edge-to-edge across the block center.
  3. **Subdivide Oversized Hillside Blocks (`d_north_hills`)**:
     - Cap perimeter mountain buildable strips (`<= 28 m` depth along hillside serpentine roads) so mountain villas hug contour lanes cleanly instead of creating `43,000 m²` phantom parcels.

### P2 — Figure-Ground Rhythm & Cellular Open Spaces (Savannah / Barcelona Principle)
- **Target files**: `src/core/pcg/parcels.ts`, `src/core/pcg/buildings.ts`.
- **Mechanism**:
  1. **Remove Secret Occupancy Bloat & Park Nerf**:
     - Remove `+ 0.08` in `buildings.ts:3068` (`effectiveDensity = district.density` directly, modulated by urban-gradient falloff!).
     - Replace `parkRoll < district.targetUseMix.park * 0.2` (`parcels.ts:494`) with deterministic **Savannah-style cellular square placement**: guarantee `1` dedicated pocket plaza / green square block per `6–10` urban blocks (`~10%–16%` urban blocks as structured public voids with perimeter trees, paving, and focal civic pavilion/fountain — never `0/44`!).
  2. **Activate Waterfront Parks**: Allow `1–3` low-footprint (`< 8%` coverage) cultural pavilions / boat-club kiosks / tea houses inside `waterfront_park` blocks (`d_bay_park`, `d_waterfront`) instead of hard-skipping all buildings (`0` buildings in V3.1).
  3. **Target Figure-Ground Built Coverage**: `38%–48%` in coastal CBD (down from choked `52.2%`), `32%–44%` in marina/resort (down from `54.4%`), `42%–54%` in ancient residential wards with visible planted courtyard greens!

### P3 — Automated Morphological Quality Gates (`src/core/pcg/validate.ts`)
Add 4 quantitative urban-morphology checks to `validateCityScene` (emitting structured `ValidationIssue` + `suggestedOps` so both AI Agents and CI catch regressions immediately):

| Proposed Check Code | Condition Checked (per non-park district with `>= 12` buildings) | Threshold | Prevents |
|---|---|---|---|
| `SKYLINE_FLATNESS` | `std(heights) / mean(heights)` (`Height CV`) | `>= 0.35` (modern CBD `>= 0.48`, ancient civilian `>= 0.28`) | Tabletop flat skylines (`CV = 0.14`) |
| `TYPOLOGY_MONOCULTURE` | Max single typology share within an urban district | `<= 0.65` (at least `3` distinct typologies when `N >= 15`) | 50/50 identical towers or 50/50 identical terraces |
| `FACADE_MONOCULTURE` | Max single `facadeStyle` share within a modern urban district | `<= 0.60` (at least `3` facade styles when `N >= 15`) | 100% single-color white/cyan districts |
| `FIGURE_GROUND_VOID_DEFICIT` | Ratio of open/park/plaza blocks + interior courtyard voids in urban plain | `>= 0.08` of urban blocks (`>= 1` pocket square per `12` blocks) | `0 / 44` choked urban figure-ground |

---

## 5. V4 Implementation Roadmap & GLB Budget Guardrails

| Wave | Primary Files | Deliverables | GLB / Perf Guardrail |
|---|---|---|---|
| **V4.1** | `src/core/pcg/parcels.ts`, `src/core/pcg/roads.ts` | Asymmetric lot splits, `lotConsolidationProb`, narrow infill lots (`8–14 m`), Savannah cellular squares (`~1/8` blocks), Cerdà interior block courtyards, hillside parcel depth cap | Compile `< 800 ms`; 0 road/water overlap |
| **V4.2** | `src/core/pcg/skyline.ts` (new), `src/core/pcg/buildings.ts`, `src/core/schema/worldSpec.ts` | Multimodal height distribution + coastal view-cone stepping; multi-typology / multi-era dispatcher for `coastal_cbd`, `coastal_marina`, `coastal_resort`; ancient `前店后宅` shophouses, `二进/三进` noble yards, `酒楼/会馆/寺观` accents | Coastal GLB `<= 10 MB / <= 160k tris`; Ancient GLB `<= 16 MB / <= 240k tris` |
| **V4.3** | `src/render/builders/buildingsBuilder.ts`, `src/render/textures.ts` | De-whitewash `facadeTint` (`lerp 0.15`), add 3–4 contrasting procedural PBR facade styles (`bronze_curtain`, `terracotta_midrise`, `limestone_streetwall`, `coastal_timber_glass`), stepped `马头墙` gables | Keep total meshes `<= 65`, 0 shader errors |
| **V4.4** | `src/core/pcg/validate.ts`, `tests/pcg.test.ts` | Add `SKYLINE_FLATNESS`, `TYPOLOGY_MONOCULTURE`, `FACADE_MONOCULTURE`, `FIGURE_GROUND_VOID_DEFICIT` checks + multi-seed regression tests | 100% strict pass across all 5 `WORLD_PRESETS` |

> **GLB Triangle Budget Note**: Because V4 *reduces* excessive uniform wall-to-wall coverage (`54% → 42%`), swaps chunky 7-part skyscrapers on low/mid-rise lots for leaner `2–4`-part streetwall/courtyard buildings, and replaces half of 21-part Siheyuan stamps on avenue fronts with crisp `3–5`-part `前店后宅` shophouses, **V4 will actually INCREASE visual richness while STAYING COMFORTABLY UNDER or EVEN REDUCING the V3.1 triangle & MB budgets!**
