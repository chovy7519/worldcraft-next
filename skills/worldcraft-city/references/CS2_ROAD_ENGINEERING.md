# CS2 Municipal Road & Intersection Engineering Reference

Concrete engineering lookup manual for agents designing, inspecting, and validating modern road networks, tangent-arc curb fillets, roundabouts, expressway ramps, terrain grading, and parcel hardscapes in WorldCraft Next V3.

All defaults and thresholds match `src/core/pcg/intersections.ts`, `src/core/pcg/grading.ts`, `src/core/pcg/validate.ts`, and `worldcraft inspect --audit-roads` / `worldcraft validate --strict`.

---

## 1. Tangent-Arc Curb Fillet Radii by Road Tier

At every degree `>= 2` ground junction, incident road arms are sorted counter-clockwise (CCW) by heading angle. Adjacent offset curb edges are joined with smooth tangent circular fillet arcs and concentric outer sidewalk arcs, while road arm polylines are trimmed back (`trimStart` / `trimEnd`) to end flush against the simple `junctionPolygon` (zero overlapping rectangles or circular stamps).

| Road Tier | Default Fillet Radius `R` (m) | Allowed Override Range (`filletRadiiByTier`) | Typical Role |
| --- | ---: | ---: | --- |
| `avenue` | `12.0 m` | `4.0 .. 20.0 m` | 4-lane tree-lined median boulevard |
| `arterial` | `10.5 m` | `4.0 .. 18.0 m` | Major urban trunk arterial |
| `collector` | `7.8 m` | `3.0 .. 14.0 m` | District collector street |
| `waterfront` | `6.5 m` | `2.5 .. 12.0 m` | Coastal/riverfront promenade road |
| `local` | `5.0 m` | `2.0 .. 10.0 m` | Neighborhood local street |
| `alley` | `2.6 m` | `1.5 .. 6.0 m` | Fine-grain back lane / hutong |
| *(Ancient cities)* | `2.8 m` | scaled by `filletScale` (`1.8 .. 5.0 m`) | Historic stone-flag / cobble corners |

### Analytical Safety Clamping
- Global multiplier: `roadEngineering.filletScale` (`0.6 .. 1.4`, default `1.0`).
- On acute angles or short blocks, the fillet trim-back distance is analytically clamped to `t_fillet <= 0.42 * L_arm` and `R_safe >= 1.5 m` so `trimStart + trimEnd` NEVER exceeds `rawLength` (`ROAD_ARM_NO_JUNCTION_OVERLAP`) and `junctionPolygon` always remains simple (`INTERSECTION_FILLET_VALID`).

---

## 2. Crosswalks, Stop Lines, Lane Arrows & Modern Roundabouts

- **Crosswalk Setback (`CROSSWALK_OUTSIDE_FILLET`)**:
  - Every zebra crosswalk sits strictly outside the curb fillet tangent zone at `distFromNode >= armTrim + crosswalkSetback` (default `crosswalkSetback = 1.8 m`, range `1.0 .. 4.5 m`, hard validator minimum `armTrim + 0.6 m`).
- **Traffic Markings**:
  - Recessed white `stopLines[]` placed behind crosswalks on signalized approaches.
  - `laneArrows[]` (`straight`, `left`, `right`, `straight_right`) aligned to approach lanes.
  - Rounded `medianNoses[]` on median avenues and optional painted `bikeLaneEnabled` strips.
- **Modern Roundabouts (`roundaboutEnabled: true`)**:
  - Qualifying major 4-way modern avenue/arterial hubs promote to `kind: "roundabout"` with a landscaped `centralIsland` (`roundaboutRadius`: `14 .. 32 m`, default `18 m`).

---

## 3. Elevated Expressway Ramps & Terrain Road Grading

- **Expressway On/Off Ramps (`expresswayRamps: true`)**:
  - Cubic-Bezier sloped `tier: "ramp"` viaducts connect elevated coastal/ring expressways smoothly down to surface avenues/arterials.
  - **Longitudinal Grade Limit (`RAMP_GRADE_LIMIT`)**: default `maxRoadGrade = 0.07` (`7%`, range `0.04 .. 0.12`). Strict validator enforces `maxRoadGrade + 0.8%` tolerance (`+1.5%` in default mode).
  - **Zero Footprint Collisions (`BUILDING_ON_EXPRESSWAY`, `BUILDING_ON_RAMP`)**: All 4 building footprint corners and center must stay outside `width / 2 + 1.8 m` clearance corridors.
- **Post-Road Terrain Grading & Retaining Walls (`roadGradingCutFill: true`)**:
  - Runs as DAG stage 2.5 (`terrain -> roads -> grading -> parcels -> buildings`).
  - Smoothly levels terrain vertices inside road carriageways and Hermite-blends a `13.0 m` roadside shoulder into eroded hillsides.
  - Emits stone/concrete `retainingWalls[]` (`cut` or `fill`) wherever hillside height difference exceeds `1.8 m`.
  - **Flush Invariant (`ROAD_TERRAIN_FLUSH`)**: All ground road vertices stay flush with the graded heightfield (`meanErr <= 0.15 m`, `maxErr <= 0.35 m`).

---

## 4. Modern Parcel Hardscape Detail (`ParcelDetailSpec`)

Eliminates buildings sitting naked on raw grass by synthesizing per-parcel ground layers (`scene.parcelHardscapes[]`):

| Field | Range / Default | Effect |
| --- | --- | --- |
| `hardscapeCoverage` | `0..1` (`0.78`) | Controls paved apron / courtyard stone / plaza coverage around footprints |
| `parkingEnabled` | `boolean` (`true`) | Generates painted `parkingBays[]` on commercial/civic lots strictly outside building footprints |
| `drivewayEnabled` | `boolean` (`true`) | Generates curb-cut `driveway` aprons linking parcels to `frontEdge` |
| `courtyardMode` | `'authentic_siheyuan' \| 'simple_block' \| 'auto'` | Controls classical courtyard complexity (`auto` enables full Siheyuan in ancient styles) |
| `fencingEnabled` | `boolean` (`true`) | Adds perimeter `hedgeSegments[]` / low walls and urban `tree_grate` street props |

---

## 5. Strict Audit Codes & Repair Recipes

| Code | What Failed | Recommended Repair Op |
| --- | --- | --- |
| `INTERSECTION_FILLET_VALID` | Non-simple `junctionPolygon` or fillet radius `< 1.5m` | `{"op":"set_road_engineering","patch":{"filletScale":0.85}}` |
| `ROAD_ARM_NO_JUNCTION_OVERLAP` | Over-trimmed arm (`trimStart + trimEnd >= rawLength`) | `{"op":"set_road_engineering","patch":{"filletScale":0.8}}` |
| `CROSSWALK_OUTSIDE_FILLET` | Crosswalk intrudes inside curb fillet tangent arc | `{"op":"set_road_engineering","patch":{"crosswalkSetback":2.0}}` |
| `RAMP_GRADE_LIMIT` | Expressway ramp exceeds `maxRoadGrade` | `{"op":"set_road_engineering","patch":{"maxRoadGrade":0.07}}` |
| `BUILDING_ON_RAMP` | Building footprint inside ramp clearance corridor | Re-compile with `expresswayRamps: true` or widen district spacing |
| `ROAD_TERRAIN_FLUSH` | Ground road Y drifted from graded terrain (`> 0.35m`) | `{"op":"set_road_engineering","patch":{"roadGradingCutFill":true}}` |

### Agent CLI Verification & Tuning Recipe

```bash
# 1. Run full municipal road engineering audit
worldcraft inspect coastal.json --audit-roads

# 2. Inspect one specific intersection's fillet arcs, trim-backs, crosswalks & arrows
worldcraft inspect coastal.json --intersection <intersectionId>

# 3. Enlarge arterial/avenue fillet radii, enable 20m roundabouts, ramps, grading & parking
worldcraft patch coastal.json --ops '[
  {"op":"set_road_engineering","patch":{"filletRadiiByTier":{"avenue":14,"arterial":12},"roundaboutEnabled":true,"roundaboutRadius":20,"expresswayRamps":true,"roadGradingCutFill":true,"crosswalkSetback":2.0}},
  {"op":"set_parcel_detail","patch":{"hardscapeCoverage":0.85,"parkingEnabled":true,"drivewayEnabled":true}}
]' --out coastal.json

# 4. Run strict validation (exit 0 = all 12 V3 engineering checks green)
worldcraft validate coastal.json --strict
```
