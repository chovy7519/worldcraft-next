---
name: worldcraft-city
description: >
  使用 WorldCraft Next CLI（worldcraft）无头生成、检查、事务式修改、形态与工程校核并导出 2.5D/3D 城市（含芝加哥卢普区滨水旗舰城 `modern_coastal_city` / `chicago_loop`：密歇根湖冰川平原 + Y 形芝加哥河峡谷与石灰岩 Riverwalk + 13 座开合钢桁架桥 + 环形高架 "L" 轻轨与 CTA 车站 + 格兰特公园喷泉 + 芝加哥学派/装饰艺术/密斯/威利斯捆束筒摩天群；以及宋《营造法式》/明清《工程做法》中式古城、Joan Busquets《Urban Grids》12 大城市形态原型与反单调算法、实体锁回滚及带内嵌相机与 PBR 材质的 .glb 导出）。
  Procedural 2.5D/3D city generation for the Chicago Loop Waterfront Metropolis (`modern_coastal_city`, alias `chicago_loop`) and Song/Qing Chinese Ancient City (`chinese_ancient_city`), Urban Grids morphology archetypes (`worldcraft archetypes`), quantitative audits (`--audit-morphology`, `--audit-yingzao`, `--audit-roads`, `--intersection`, `--building`), 17-code strict validation (`validate --strict` with auto-repair `suggestedOps`), transactional 19-op patching (`+ set_morphology`), and headless PBR GLB export with embedded glTF 2.0 cameras via the `worldcraft` CLI.
---

# WorldCraft Next — Agent City-Building Skill (`worldcraft-city`)

This manual instructs AI agents (Antigravity, Claude Code, Codex, OpenClaw, Cursor, etc.) how to author, inspect, transactionally edit, strictly audit, and export 3D cities using the **WorldCraft Next V4** CLI (`worldcraft`).

---

## 1. Quick Installation & Invocation

From the `worldcraft-next` repository root:

```bash
# 1. Install dependencies & build the standalone Node >= 18 CLI bundle (dist-cli/worldcraft.mjs)
npm install
npm run build:cli

# 2a. Invoke directly via Node (zero TS transpilation overhead)
node bin/worldcraft.mjs presets
node bin/worldcraft.mjs archetypes

# 2b. Or via npm script
npm run cli -- presets

# 2c. Optional: link globally so any agent/terminal can invoke `worldcraft` directly
npm link
worldcraft presets
```

Locate this skill file programmatically at any time:

```bash
worldcraft skill-path
```

---

## 2. Core CLI Design Rules for Agents

- **JSON-First**: Every data command (`presets`, `archetypes`, `init`, `inspect`, `patch`, `generate`, `validate`, `schema`) emits deterministic JSON to `stdout` by default (accepts `--json` explicitly or `--human` for concise text).
- **Zero Interactive Prompts**: Every command runs non-interactively and is safe inside automated tool calls and CI pipelines.
- **Semantic Exit Codes**:
  - `0` — Success (`ok: true`)
  - `1` — Usage, IO, JSON, `WorldSpec` schema, or `CityScene` spatial/engineering/morphology validation error (`ok: false`)
  - `2` — **Transactional Lock Conflict (`ENTITY_LOCKED`)**: the entire patch batch rolled back atomically and **neither the input file nor `--out` was modified**
- **Self-Discovery**: Run `worldcraft schema` (`--target spec|patch|audit|all`) to retrieve live JSON Schemas for `WorldSpec`, all **19 `PatchOp`s**, all **17 strict audit codes**, all **12 Busquets archetypes**, all **20 `BuildingTypology`s**, **18 `FacadeStyle`s**, **9 `RoadTier`s** (`+ elevated_rail`), `cityLayoutMode`, `branchMode`, `elevatedLoop`, and exit codes without reading source code.

---

## 3. Standard 6-Step Engineering & Morphology-Verified Agent Loop

Always follow this closed-loop workflow when building or modifying a city:

```text
1. presets / archetypes / init
   -> 2. inspect (IDs, locks, spatialSummary)
   -> 3. patch (--dry-run -> apply across 19 PatchOps incl. set_morphology)
   -> 4. inspect --audit-morphology / --audit-yingzao / --audit-roads (or --intersection / --building)
   -> 5. validate --strict (all 17 classical + road + anti-monotony gates; auto-repair via suggestedOps[])
   -> 6. generate --out-glb --embed-cameras --camera-presets-out
```

### Step 1: Discover Presets, Busquets Archetypes & Initialize a `WorldSpec`

```bash
worldcraft presets
worldcraft archetypes
worldcraft archetypes --id manhattan_avenues

worldcraft init --preset chicago_loop --out chicago.json   # alias for modern_coastal_city ("芝加哥卢普区 · 滨水城")
# Or initialize directly from natural language (offline parser):
worldcraft init --prompt "中式古城，开启红灯笼夜景" --seed 6188 --out ancient.json
```

### Step 2: Inspect Spatial Context Before Editing

**Never guess district IDs or ignore active locks.** Run `inspect` first to read `districts[].id`, `landmarks[].id`, `locks[]`, `standards.morphology`, `sampleEntityIds`, and `spatialSummary`:

```bash
worldcraft inspect city.json
worldcraft inspect city.json --selection d_coastal_cbd
```

### Step 3: Preview & Apply Transactional Patches (19 `PatchOp`s)

Preview with `--dry-run` (writes nothing), then apply to `--out`:

```bash
worldcraft patch city.json --ops-file edits.json --dry-run
worldcraft patch city.json --ops-file edits.json --out city.json

# Tune Urban Grids anti-monotony morphology (Vancouverism tower separation, skyline contrast, pocket parks):
worldcraft patch city.json \
  --op '{"op":"set_morphology","patch":{"archetypeId":"vancouver_false_creek","skylineContrast":0.88,"typologyMixing":0.86,"voidRatio":0.20,"towerSeparationM":42}}' \
  --out city.json

# Deterministic offline natural-language editing:
worldcraft patch city.json --prompt "参考温哥华塔楼间距拉开西岸CBD天际线层次，参考萨凡纳增加街区口袋公园" --out city.json

# Live OpenAI-compatible LLM mode (reads OPENAI_API_KEY / OPENAI_BASE_URL / OPENAI_MODEL):
worldcraft patch ancient.json --prompt "按宋代营造法式一等材重建皇城正殿并加修瓮城" --llm --out ancient.json
```

> **Windows PowerShell tip**: Prefer `--ops-file edits.json` over inline `--ops '...'` for complex nested JSON to avoid shell quote-escaping issues.

### Step 4: Quantitative Morphology & Engineering Audits

Audit Urban Grids anti-monotony metrics, classical 《营造法式》 ratios, or CS2 road engineering before export:

```bash
# Busquets Urban Grids anti-monotony audit (frontage CV, height CV, p90/median, H_typo, facade diversity, coverage, pocket parks, tower spacing, coastal step-up, ancient roles)
worldcraft inspect city.json --audit-morphology

# City-wide 《营造法式》 audit (Cai-Fen grades, odd bays, Juzhe curve, south-facing %, barbicans, horse path, Li-Fang)
worldcraft inspect ancient.json --audit-yingzao

# City-wide CS2 road engineering audit (trimmed arms, fillet radii, roundabouts, crosswalks, ramps, retaining walls, parking)
worldcraft inspect city.json --audit-roads

# Micro-inspect one specific intersection or building (includes skylineTier, eraPalette & Yingzao fields)
worldcraft inspect city.json --intersection <intersectionId>
worldcraft inspect ancient.json --building <buildingId>
```

### Step 5: Strict 17-Code Validation & Auto-Repair

Run `--strict` to enforce all **17 strict gates** (6 《营造法式》 + 6 CS2 Road Engineering + 5 V4 Urban Grids Anti-Monotony gates) plus 4-corner footprint collision safety:

```bash
worldcraft validate city.json --strict
```

If `validate --strict` exits `1`, read `suggestedOps[]` from stdout JSON, review them, apply via `worldcraft patch --ops ...`, and re-validate until exit code `0`.

### Step 6: Compile & Export Headless PBR `.glb` with Embedded Cameras

```bash
worldcraft generate city.json \
  --out-glb city.glb \
  --embed-cameras \
  --camera-presets-out city-cameras.json \
  --out-scene city-scene.json
```

Reports exact `{ glbPath, bytes, meshes, triangles, cameras, compileMs, validationOk, cameraPresetsPath }`.

---

## 4. Flagship Recipe 1: 《营造法式》+ 5-Role Stratified 中式古城 (`chinese_ancient_city`)

**Built-in V4 archetype**: 800m fortified square capital combining Song 《营造法式》 / Qing 《工程做法》 standards (`100%` odd-bay, `举折`, `>= 90%` south-facing, battered walls, `12m 护城马道`, 4 cardinal `瓮城`, `里坊` walls, stone arch bridges) with **5-role urban stratification**: `qilou_shophouse` (`前店后宅` 2–3F avenue shophouses), `mansion_multi_court` (G5 `二进/三进` noble mansions), luminous `suzhou_white_plaster` (`粉墙黛瓦`) canal houses, Beijing `siheyuan_compound`, and G3–4 ward temples/guildhalls + Savannah/Suzhou pocket gardens.

```bash
worldcraft init --preset chinese_ancient_city --name "盛宋长安古城" --out ancient.json
worldcraft inspect ancient.json --audit-yingzao
worldcraft inspect ancient.json --audit-morphology
worldcraft validate ancient.json --strict
worldcraft generate ancient.json --out-glb ancient.glb --embed-cameras
```

---

## 5. Flagship Recipe 2: 芝加哥卢普区 · 滨水城 (`modern_coastal_city`, alias `chicago_loop`)

**Built-in V5 Flagship (Default)**: 800m **Chicago Loop Waterfront Metropolis** set on a flat glacial Lake Michigan plain (`elev ≈ 7.6 m`, `waterLevel = 4.5 m`, `3.1 m` vertical river canyon drop):
- **Y-Confluence Chicago River (`branchMode: 'chicago_y'`) & Stepped Riverwalk**: `44 m` Main Branch meeting the South & North Branches at Wolf Point, lined with `5` continuous `6.5 m` stepped limestone Riverwalk esplanades + bulkheads + iron railings.
- **13 Steel Bascule Truss Bridges & Elevated Steel `"L"` Loop**: `13` double-leaf Pratt truss bascule bridges with twin limestone bridgehouses (`chicago_bascule`), closed elevated steel `"L"` viaduct (`tier: 'elevated_rail'`, `clearanceY: 5.8 m`) with `4` CTA stations (`State/Lake`, `Adams/Wabash`, `LaSalle/Van Buren`, `Quincy/Wells`), Jefferson grid + `6 m` mid-block alleys, and Grant/Millennium Park with Buckingham Fountain (`14.5 m` radius).
- **100% Grounded Multi-Era Chicago Architecture**: `80` paved `isUrbanGround` downtown blocks (zero grass under downtown buildings) combining `bundled_tube_supertall` (Willis 3×3 stepped bundled-tube + twin white spires), `art_deco_setback`, `miesian_plaza_tower`, and `chicago_school_block` across `18` PBR facade palettes (`miesian_dark_steel`, `chicago_terracotta`, `art_deco_limestone`, `bronze_curtain`, `warm_limestone`, `coastal_glass`, etc.).

```bash
worldcraft init --preset chicago_loop --out chicago.json
worldcraft inspect chicago.json --audit-roads
worldcraft inspect chicago.json --audit-morphology
worldcraft validate chicago.json --strict
worldcraft generate chicago.json --out-glb chicago.glb --embed-cameras --camera-presets-out chicago-cameras.json
```

---

## 6. Entity Locks & Transactional Rollback Rules (Exit Code `2`)

`WorldSpec.locks` protects key districts or landmarks (`scope: "all" | "geometry" | "style"`).

- **Atomic All-or-Nothing**: If ANY op in a batch collides with a lock, all ops roll back, nothing is written to disk, `stdout` prints `"code": "ENTITY_LOCKED"` + `"conflicts": [...]`, and the CLI exits with **code `2`**.
- **Agent Etiquette**: Never silently emit `unlock_entity` to bypass a user lock. Surface the conflict to the user first, and only send `unlock_entity` + mutation after explicit approval.

---

## 7. Coordinate System, Determinism & 3D Handoff (Blender / UE5 / Godot)

- **World Space**: Square extent `[-size/2, +size/2]` centered at `(0, 0)` (default `800m`), `1 unit = 1 meter`, Y-up (`+X = East`, `-X = West`, `-Z = North`, `+Z = South`, `+Y = Up`).
- **Embedded glTF 2.0 `cameras[]` (`--embed-cameras`, default `true`)**: Every exported `.glb` embeds 4 curated perspective cameras (`overview`, `intersection_closeup`, `ancient_eaves`, `waterfront_low`) alongside embedded procedural 5-map PBR textures (**18 `FacadeStyle`s** + surfaces) — ready for Blender, Unreal Engine 5, and Godot 4.

---

## 8. Detailed Reference Manuals & Knowledge Base

- **Busquets *Urban Grids* Morphology & Anti-Monotony Targets**: [`references/URBAN_GRIDS_MORPHOLOGY.md`](references/URBAN_GRIDS_MORPHOLOGY.md)
- **Song《营造法式》& Qing《工程做法》Rules**: [`references/YINGZAO_FASHI_RULES.md`](references/YINGZAO_FASHI_RULES.md)
- **CS2 Municipal Road & Intersection Engineering**: [`references/CS2_ROAD_ENGINEERING.md`](references/CS2_ROAD_ENGINEERING.md)
- **Full CLI Flags, Audit Schemas & Exit Codes**: [`references/CLI_REFERENCE.md`](references/CLI_REFERENCE.md)
- **WorldSpec (V4) & All 19 `PatchOp`s**: [`references/WORLD_SPEC_AND_PATCHES.md`](references/WORLD_SPEC_AND_PATCHES.md)
- **Full Research Knowledge Base Corpus**: `docs/knowledge-base/urban-grids/README.md` (`01`–`05` + `grid-archetypes.json`)
