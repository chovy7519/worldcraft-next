# WorldSpec (V4 Urban Grids Upgrade) & All 19 PatchOp Reference

Complete semantic contract for authoring `WorldSpec` JSON files (backward-compatible `version: "2.0.0"` with optional V3 classical/road blocks and V4 Busquets `morphology` block) and composing transactional `PatchOp` batches with `worldcraft patch`.

---

## 1. Enum Reference

### 10 `DistrictStyle` Values

| `style` | Chinese Label | Urban Role & Character |
| --- | --- | --- |
| `coastal_cbd` | 滨海摩天商务区 | Multimodal Vancouverism/Qingdao CBD mixing `3–7F` masonry/retail streetwalls, `8–16F` avenue mid-rises, sparse `20–35F` slender point towers (`>= 38 m` spacing), and civic pavilions |
| `coastal_marina` | 游艇港湾新城 | Multi-typology bayfront mixing waterfront pavilions, oceanfront terraces, perimeter courtyards, and sparse rear-corner accent towers |
| `coastal_resort` | 海滨度假台地 | Amphitheater coastal resort villas, terraced residences, courtyard blocks, and shaded pocket plazas |
| `ancient_imperial` | 皇城礼制中轴 | Grade 1–3 Song/Qing imperial halls on `须弥座` terraces, `勾栏望柱`, `丹陛`, `斗拱`, `重檐庑殿/歇山` roofs |
| `ancient_canal` | 江南水巷古坊 | Suzhou `粉墙黛瓦` white-plaster canal houses (`suzhou_white_plaster`), willow lanes, `前店后宅` shophouses & scholar gardens |
| `old_town` | 传统老城坊巷 | Stratified traditional ward mixing `一进四合院`, `二进/三进` noble mansions, `前店后宅` avenue shophouses & ward temples |
| `courtyard` | 中式合院住区 | Authentic south-facing courtyard compounds with perimeter walls, gatehouses & inner gardens |
| `cbd` | 现代商务区 (CBD) | Multimodal metropolitan downtown blending podium towers, mid-rise slabs, perimeter blocks & civic squares |
| `waterfront_park` | 滨水生态公园 | Open greenbelt, civic pavilions, plazas, dense trees & waterfront boardwalks |
| `residential_hill` | 坡地台地住宅 | Sloped hillside terraced villas anchored with deep 3-band stepped plinths |

### 20 `BuildingTypology`, 18 `FacadeStyle` & 9 `RoadTier` Values
- **`BuildingTypology` (20)**: `podium_tower`, `courtyard_block`, `pitched_old_town`, `midrise_slab`, `hillside_villa`, `civic_landmark`, `pagoda`, `siheyuan_compound`, `imperial_hall`, `coastal_skyscraper`, `oceanfront_terrace`, `slender_point_tower`, `perimeter_courtyard`, `qilou_shophouse`, `civic_pavilion`, `mansion_multi_court`, **`chicago_school_block`**, **`art_deco_setback`**, **`miesian_plaza_tower`**, **`bundled_tube_supertall`**
- **`FacadeStyle` (18)**: `glass_curtain`, `stone_modern`, `plaster_timber`, `brick_courtyard`, `warm_stucco`, `civic_stone`, `coastal_glass`, `coastal_white_concrete`, `ancient_grey_brick`, `ancient_vermilion_wood`, `fortress_stone`, `bronze_curtain`, `terracotta_brick`, `suzhou_white_plaster`, `warm_limestone`, **`miesian_dark_steel`**, **`chicago_terracotta`**, **`art_deco_limestone`**
- **`RoadTier` (9)**: `expressway`, **`elevated_rail`**, `ramp`, `avenue`, `arterial`, `collector`, `local`, `alley`, `waterfront`
- **`BuildingSkylineTier` (7)**: `landmark_tower`, `avenue_midrise`, `streetwall`, `low_civic`, `mansion`, `shophouse`, `courtyard`

### Other Enums
- `CityLayoutMode`: `'coastal_hills' | 'chicago_loop' | 'ancient_capital' | 'mountain_river'`
- `RiverBranchMode`: `'single' | 'chicago_y'`
- `BridgeStyle`: `'modern_girder' | 'stone_arch' | 'chicago_bascule'`
- `RoadPattern`: `'grid' | 'organic' | 'radial' | 'waterfront'`
- `Atmosphere`: `'day' | 'golden' | 'night'`
- `AncientDynasty`: `'song_yingzao'` | `'ming_qing'`
- `BarbicanShape`: `'square' | 'semicircular'`
- `CourtyardMode`: `'authentic_siheyuan' | 'simple_block' | 'auto'`
- `CoastSide`: `'south' | 'east' | 'west' | 'bay'`
- `CardinalGate`: `'north' | 'south' | 'east' | 'west'`
- `ExpresswayStyle`: `'coastal_viaduct' | 'ring_highway' | 'valley_bypass'`
- `LandmarkKind`: `'plaza' | 'tower' | 'pagoda' | 'museum' | 'bridge_plaza' | 'park_pavilion'`
- `LockTargetKind`: `'district' | 'landmark' | 'block' | 'parcel' | 'building' | 'bridge'`
- `LockScope`: `'geometry' | 'style' | 'all'`
- `GridArchetypeId` (12): `barcelona_eixample`, `savannah_wards`, `manhattan_avenues`, `san_francisco_embarcadero`, `vancouver_false_creek`, `qingdao_fushan_bay`, `xiamen_huandao`, `shanghai_lujiazui_hybrid`, `changan_lifang`, `beijing_hutong_siheyuan`, `suzhou_water_grid`, `kyoto_machiya`

---

## 2. V3/V4 Engineering & Morphology Config Blocks

### `UrbanMorphologySpec` (`spec.morphology?`) — New in V4

| Field | Type / Range | Default | Description |
| --- | --- | --- | --- |
| `archetypeId` | `GridArchetypeId?` | *(optional)* | Canonical Busquets archetype ID from `grid-archetypes.json` (also supported per-district on `DistrictSpec.archetypeId`) |
| `parcelGrainDiversity` | `number` (`0..1`) | `0.75` | Asymmetric lot splitting, narrow infill & corner consolidation intensity |
| `skylineContrast` | `number` (`0..1`) | `0.80` | Multimodal height contrast (streetwalls vs. mid-rises vs. sparse landmark towers) |
| `typologyMixing` | `number` (`0..1`) | `0.80` | Intra-district multi-typology & multi-era facade palette mixing |
| `voidRatio` | `number` (`0..0.38`) | `0.18` | Target Savannah cellular pocket parks, plazas & interior block voids |
| `towerSeparationM` | `number` (`24..65`) | `38` | Minimum center-to-center spacing (m) enforced between `>= 18F` point towers |

### `AncientStandardsSpec` (`spec.ancientStandards?`)
`enabled`, `dynasty` (`song_yingzao` | `ming_qing`), `imperialCaiGrade` (`1..3`), `residentialCaiGrade` (`5..8`), `juzheStrength` (`0..1`), `dougongEnabled`, `xumizuoEnabled`, `barbicanEnabled`, `barbicanShape` (`square` | `semicircular`), `strictSouthFacing`, `lifangWallEnabled`.

### `RoadEngineeringSpec` (`spec.roadEngineering?`)
`filletScale` (`0.6..1.4`), `filletRadiiByTier` (`avenue`, `arterial`, `collector`, `local`, `alley`, `waterfront`), `roundaboutEnabled`, `roundaboutRadius` (`14..32`), `expresswayRamps`, `maxRoadGrade` (`0.04..0.12`), `roadGradingCutFill`, `crosswalkSetback` (`1.0..4.5`), `bikeLaneEnabled`.

### `ParcelDetailSpec` (`spec.parcelDetail?`)
`hardscapeCoverage` (`0..1`), `parkingEnabled`, `drivewayEnabled`, `courtyardMode` (`authentic_siheyuan` | `simple_block` | `auto`), `fencingEnabled`.

---

## 3. All 19 `PatchOp` Schemas

Every op belongs to `PatchOpSchema` (discriminated by `"op"`). Pass via `--op`, `--ops`, or `--ops-file`.

| # | `op` | Required Fields | Patch / Payload Fields |
| ---: | --- | --- | --- |
| 1 | `set_geography` | `patch` | `{ cityLayoutMode?, hilliness?, ridgeAngle?, relief?, erosionIterations?, elevatedLoop?: { enabled?, clearanceY? } }` |
| 2 | `set_river` | `patch` | `{ enabled?, width?, meander?, angle?, offset?, bridges? (0..14), branchMode?: 'single'\|'chicago_y' }` |
| 3 | `set_coast` | `patch` | `{ enabled?, side?, shorelineOffset?, coveDepth?, beachWidth?, hasSeawall?, hasMarina? }` |
| 4 | `set_fortifications` | `patch` | `{ enabled?, wallRadiusX?, wallRadiusZ?, wallHeight?, wallWidth?, moatWidth?, gates? }` |
| 5 | `set_expressway` | `patch` | `{ enabled?, style?, lanes?, elevated? }` |
| 6 | `set_ancient_standards` | `patch` | Partial `AncientStandardsSpec` |
| 7 | `set_road_engineering` | `patch` | Partial `RoadEngineeringSpec` |
| 8 | `set_parcel_detail` | `patch` | Partial `ParcelDetailSpec` |
| 9 | **`set_morphology`** | `patch` | Partial `UrbanMorphologySpec` (`archetypeId`, `parcelGrainDiversity`, `skylineContrast`, `typologyMixing`, `voidRatio`, `towerSeparationM`) |
| 10 | `add_district` | `district` | Full `DistrictSpec` (with optional `archetypeId`; max 12 districts) |
| 11 | `update_district` | `id`, `patch` | Partial `DistrictSpec` (preserves `maxFloors >= minFloors`; enforces locks) |
| 12 | `remove_district` | `id` | Blocked if locked or if only 1 district remains |
| 13 | `set_atmosphere` | `atmosphere` | `'day' \| 'golden' \| 'night'` |
| 14 | `add_landmark` | `landmark` | `{ id, name, kind, position, radius?, height?, districtId? }` (max 12 landmarks) |
| 15 | `remove_landmark` | `id` | Blocked if locked (`ENTITY_LOCKED`) |
| 16 | `lock_entity` | `lock` | `{ entityId, kind, scope?: 'all'\|'geometry'\|'style', reason? }` |
| 17 | `unlock_entity` | `entityId` | Releases lock on `entityId` |
| 18 | `set_seed` | `seed` | Integer `1..999999999` |
| 19 | `rename_world` | `name` | String `1..80` chars |

---

## 4. V4 Multi-Op Transactional JSON Cookbook

### A. Vancouverism Coastal Skyline + Barcelona East Marina + Savannah Cellular Squares

```json
{
  "ops": [
    {
      "op": "set_morphology",
      "patch": {
        "archetypeId": "vancouver_false_creek",
        "parcelGrainDiversity": 0.85,
        "skylineContrast": 0.9,
        "typologyMixing": 0.88,
        "voidRatio": 0.22,
        "towerSeparationM": 44
      }
    },
    {
      "op": "update_district",
      "id": "d_marina_promenade",
      "patch": { "archetypeId": "barcelona_eixample" }
    },
    { "op": "set_atmosphere", "atmosphere": "golden" }
  ]
}
```

### B. Stratified Ancient Capital (Song 《营造法式》 + Suzhou Canal Contrast + Scholar Gardens)

```json
{
  "ops": [
    {
      "op": "set_ancient_standards",
      "patch": {
        "dynasty": "song_yingzao",
        "imperialCaiGrade": 1,
        "residentialCaiGrade": 6,
        "juzheStrength": 0.82,
        "barbicanEnabled": true,
        "strictSouthFacing": true,
        "lifangWallEnabled": true
      }
    },
    {
      "op": "set_morphology",
      "patch": {
        "archetypeId": "beijing_hutong_siheyuan",
        "parcelGrainDiversity": 0.8,
        "skylineContrast": 0.82,
        "typologyMixing": 0.85,
        "voidRatio": 0.2
      }
    },
    {
      "op": "update_district",
      "id": "d_south_canal",
      "patch": { "archetypeId": "suzhou_water_grid" }
    }
  ]
}
```
