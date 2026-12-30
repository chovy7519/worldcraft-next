# WorldCraft Next CLI Reference (V5 Chicago Loop & Urban Grids)

Complete flag-by-flag reference, JSON contracts, morphology & engineering audit schemas, environment variables, and exit codes for `worldcraft` (`bin/worldcraft.mjs`).

## Invocation

```bash
worldcraft <command> [options]          # After `npm link`
node bin/worldcraft.mjs <command> ...   # Direct Node >= 18 invocation
npm run cli -- <command> ...            # Via package.json script
```

Build or rebuild the bundled CLI entrypoint (`dist-cli/worldcraft.mjs`):

```bash
npm run build:cli
```

## Global Conventions & Exit Codes

- **Output Mode**: Data commands (`presets`, `archetypes`, `init`, `inspect`, `patch`, `generate`, `validate`, `schema`) emit deterministic JSON to `stdout` by default; pass `--json` explicitly or `--human` for concise text.
- **Exit Codes**:
  | Code | Meaning | Output File Mutation |
  | ---: | --- | --- |
  | `0` | Command succeeded (`ok: true`) | Written if requested (unless `--dry-run`) |
  | `1` | Usage error, missing/corrupt file, invalid JSON, Zod schema failure, entity/archetype not found, or `validateCityScene` (`--strict`) error | Never written on pre-write errors |
  | `2` | Transactional lock conflict (`ENTITY_LOCKED`) | **Guaranteed untouched** (neither `<spec.json>` nor `--out` is written) |

## Environment Variables (`patch --prompt --llm`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | *(unset)* | Bearer API key for direct OpenAI-compatible chat completions |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Upstream API base URL (`/chat/completions` appended automatically if absent) |
| `OPENAI_MODEL` | `gpt-4o-mini` | Model ID (`gpt-4o-mini`, `gpt-4o`, `deepseek-chat`, `qwen-plus`, `gemini-2.5-flash`) |
| `WORLDCRAFT_PROXY_URL` | *(unset)* | Optional local proxy URL (e.g. `http://127.0.0.1:5191/api/llm`) used when `OPENAI_API_KEY` is unset |

---

## Subcommands

### 1. `worldcraft presets`

Lists all 5 built-in presets (`modern_coastal_city` [alias: `chicago_loop`, `"芝加哥卢普区 · 滨水城"`], `chinese_ancient_city`, `binjiang_mountain_city`, `valley_ancient_town`, `coastal_future_city`) including `layout(...)`, `elevatedLoop(...)`, `river(chicago_y, ...)`, `yingzao(...)`, `roadEng(...)`, and `morphology(...)` highlights.

```bash
worldcraft presets [--json] [--human]
```

---

### 2. `worldcraft archetypes`

Lists all **12 canonical Joan Busquets / Dingliang Yang Urban Grid archetypes** from `grid-archetypes.json`, or prints the complete quantitative profile for one archetype via `--id <archetypeId>`.

```bash
worldcraft archetypes [--id <archetypeId>] [--json] [--human]
```

**Example JSON Output (`--id vancouver_false_creek`):**
```json
{
  "ok": true,
  "command": "archetypes",
  "schemaVersion": "1.0.0",
  "archetype": {
    "id": "vancouver_false_creek",
    "name": "Vancouver Downtown & False Creek (Vancouverism)",
    "region": "North America (Pacific Northwest Coastal)",
    "category": "Podium-and-Point-Tower Coastal Grid",
    "blockSizeM": { "widthMin": 65, "widthTypical": 70, "widthMax": 85, "depthMin": 120, "depthTypical": 150, "depthMax": 170, "shapeNote": "..." },
    "figureGroundCoverage": { "min": 0.38, "target": 0.45, "max": 0.55 },
    "heightDistribution": { "distributionType": "bimodal_podium_plus_point_towers", "streetwallFloors": 4, "medianFloors": 6, "p90Floors": 28, "peakFloors": 42, "landmarkRatio": 0.14, "targetHeightCV": 0.72 },
    "typologyMix": { "...": 1 },
    "materialPaletteMix": { "...": 1 }
  }
}
```

---

### 3. `worldcraft init`

Creates a schema-validated `WorldSpec` JSON file from a preset (including `--preset chicago_loop` alias for `modern_coastal_city` `"芝加哥卢普区 · 滨水城"`) and/or natural-language prompt.

```bash
worldcraft init [--preset <id|chicago_loop>] [--seed <n>] [--prompt <text>] [--atmosphere day|golden|night] [--name <str>] --out <spec.json> [--json] [--human]
```

---

### 4. `worldcraft inspect`

Compiles `<spec.json>` and emits full city telemetry, single-entity micro-inspection, or V3/V4 quantitative audits.

```bash
worldcraft inspect <spec.json> \
  [--selection <entityId>] \
  [--intersection <intersectionId>] \
  [--building <buildingId>] \
  [--audit-yingzao] \
  [--audit-roads] \
  [--audit-morphology] \
  [--json] [--human]
```

| Flag | Description |
| --- | --- |
| `--selection <id>`, `-s` | Focus `spatialSummary` on a district, landmark, block, parcel, or building ID |
| `--intersection <id>` | Micro-inspect one intersection (`arms`, `curbArcs`, `trimBack`, `crosswalks`, `stopLines`, `laneArrows`, `isRoundabout`, `centralIsland`) |
| `--building <id>` | Micro-inspect one building (`footprint`, `plinthBands`, `plinthEmbedDepthM`, `skylineTier`, `eraPalette`, `yingzao`, `parts`, `hardscape`, `locked`) |
| `--audit-yingzao` | City-wide 《营造法式》 & fortification compliance audit |
| `--audit-roads` | City-wide CS2 filleted intersections, roundabouts, ramps, retaining walls, hardscapes & Chicago Loop infrastructure (`basculeBridgeCount`, `elevatedRailCount`, `transitStationCount`, `riverwalkCount`, `urbanGroundBlockCount`, `fountainCount`) |
| `--audit-morphology` | City-wide & per-district Busquets *Urban Grids* anti-monotony audit (`frontageWidthCV`, `heightCV`, `p90ToMedian`, `typologyShannonEntropy`, `dominantTypologyShare`, `distinctFacadeStyles`, `dominantFacadeShare`, `builtCoverage`, `pocketParkCount`, `tallTowerCount`, `minTowerSeparationM`, `waterfrontStepUpRatio`, `basculeBridgeCount`, `elevatedRailCount`, `transitStationCount`, `riverwalkCount`, `urbanGroundBlockCount`, `fountainCount`, `chicagoEraCounts`, `ancientRoleCounts`, `districts[]`, `strictOk`, `strictIssues`) |

**Example: `worldcraft inspect chicago.json --audit-morphology`**
```json
{
  "ok": true,
  "command": "inspect",
  "mode": "audit-morphology",
  "city": { "name": "芝加哥卢普区 · 滨水城", "seed": 5208, "fingerprint": "..." },
  "morphology": {
    "archetypeId": "manhattan_avenues",
    "buildingCount": 260,
    "frontageWidthCV": 0.44,
    "heightCV": 0.72,
    "p90ToMedian": 2.72,
    "typologyShannonEntropy": 1.7,
    "dominantTypologyShare": 0.34,
    "distinctFacadeStyles": 12,
    "dominantFacadeShare": 0.24,
    "builtCoverage": 0.44,
    "pocketParkCount": 8,
    "tallTowerCount": 28,
    "minTowerSeparationM": 43.9,
    "basculeBridgeCount": 13,
    "elevatedRailCount": 1,
    "transitStationCount": 4,
    "riverwalkCount": 5,
    "urbanGroundBlockCount": 80,
    "fountainCount": 1,
    "chicagoEraCounts": {
      "chicago_school_block": 85,
      "art_deco_setback": 22,
      "miesian_plaza_tower": 18,
      "bundled_tube_supertall": 2
    },
    "districts": [
      { "id": "d_coastal_cbd", "heightCV": 0.899, "p90ToMedian": 2.72, "typologyShannonEntropy": 1.7, "distinctFacadeStyles": 11, "builtCoverage": 0.442, "pocketParkCount": 3 }
    ],
    "strictOk": true,
    "strictIssues": []
  }
}
```

---

### 5. `worldcraft patch`

Applies transactional patches across all **19 `PatchOp`s** (including `set_morphology`) via structured ops or natural-language prompts. Strictly enforces locks (exit code `2` + atomic rollback on `ENTITY_LOCKED`).

```bash
worldcraft patch <spec.json> \
  (--op <json> | --ops <json-array> | --ops-file <path> | --prompt <text>) \
  [--selection <entityId>] [--llm] [--out <next.json>] [--dry-run] [--json] [--human]
```

---

### 6. `worldcraft generate`

Compiles full 2.5D `CityScene` and writes scene JSON, camera presets JSON, and/or headless binary PBR `.glb` with embedded glTF 2.0 `cameras[]`.

```bash
worldcraft generate <spec.json> \
  [--out-scene <scene.json>] \
  [--out-glb <city.glb>] \
  [--embed-cameras | --no-embed-cameras] \
  [--camera-presets-out <cameras.json>] \
  [--json] [--human]
```

---

### 7. `worldcraft validate`

Runs `WorldSpecSchema` validation + full 5-stage `compileCity` + `validateCityScene` invariant checks.

```bash
worldcraft validate <spec.json> [--strict] [--json] [--human]
```

- `--strict` enforces all **17 strict gates** (6 《营造法式》 + 6 CS2 Road Engineering + 5 V4 Urban Grids Anti-Monotony gates) and emits deduplicated top-level `suggestedOps[]` repair patches. Exits `0` on zero errors, `1` otherwise.

---

### 8. `worldcraft schema`

Outputs the complete JSON Schema catalog for `WorldSpec`, all **19 `PatchOp`s**, all **17 strict audit codes**, all **12 Busquets archetypes**, all **20 `BuildingTypology`s**, **18 `FacadeStyle`s**, **9 `RoadTier`s** (`+ elevated_rail`), `cityLayoutMode`, `branchMode`, `elevatedLoop`, and exit codes.

```bash
worldcraft schema [--target spec|patch|audit|all]
```

---

### 9. `worldcraft skill-path` & Help

```bash
worldcraft skill-path [--json]
worldcraft --help
worldcraft <command> --help
worldcraft --version
```
