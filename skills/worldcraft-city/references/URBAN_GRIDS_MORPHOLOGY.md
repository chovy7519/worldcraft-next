# Busquets *Urban Grids* Morphology & Anti-Monotony Reference (V4)

Concise, quantitative agent lookup manual distilled from the WorldCraft *Urban Grids* Knowledge Base (`docs/knowledge-base/urban-grids/`, grounded in Joan Busquets, Dingliang Yang & Michael Keller, *Urban Grids: Handbook for Regular City Design*, ORO Editions / Harvard GSD, 2019).

Use this manual alongside `worldcraft archetypes`, `worldcraft inspect --audit-morphology`, `worldcraft patch --op '{"op":"set_morphology",...}'`, and `worldcraft validate --strict` to eliminate uniform density, flat tabletop skylines, and copy-pasted building clones.

---

## 1. All 12 Canonical `archetypeId` Profiles (`worldcraft archetypes`)

Query any archetype's complete JSON profile (including exact `typologyMix`, `materialPaletteMix`, `voidStrategy`, and `provenanceNote`) via:

```bash
worldcraft archetypes
worldcraft archetypes --id vancouver_false_creek
```

| `archetypeId` | City / Tradition | Region | Block Scale (`W × D m`) | Coverage Target | Heights (`Streetwall → Peak`) | Signature Anti-Monotony Mechanism |
| --- | --- | --- | --- | ---: | --- | --- |
| `qingdao_fushan_bay` | Qingdao Fushan Bay | East Asia (Coastal) | `95 × 125` | `46%` | `4F → 34F` | Bayfront scenic promenade, sea-view corridors, coastal amphitheater step-up, foothill expressway & hillside contour loops |
| `xiamen_huandao` | Xiamen Huandao & Siming | East Asia (Coastal) | `90 × 120` | `48%` | `4F → 26F` | Perimeter coastal parkway, `骑楼` shaded retail arcades, courtyard mid-rises & sparse lagoon towers |
| `vancouver_false_creek` | Vancouver Downtown / False Creek | North America (Coastal) | `70 × 150` | `45%` | `4F → 42F` | **Vancouverism**: continuous `3–5F` townhouse podiums + slender `550–600 m²` point towers separated `>= 24–40 m` + Seawall |
| `barcelona_eixample` | Barcelona Cerdà Eixample | Western Europe | `113 × 113` | `58%` | `6F → 10F` | Chamfered `45°` corners, hollow green interior block courtyards (*interiors d'illa*), parcel-by-parcel facade variety |
| `savannah_wards` | Savannah Oglethorpe Wards | North America | `65 × 90` *(ward 183m)* | `42%` | `3F → 6F` | Cellular green public square every ~180 m flanked by civic "Trust" landmarks & fine rowhouse "Tything" blocks |
| `manhattan_avenues` | Manhattan 1811 Commissioners' Plan | North America | `61 × 210` | `60%` | `5F → 60F` | Differential lot consolidation: narrow `7.6 m` brownstone holdouts right next to consolidated mega-lot setback towers |
| `san_francisco_embarcadero` | San Francisco Dual-Grid & Embarcadero | North America (Coastal) | `84 × 126` / `168 × 252` | `55%` | `3F → 48F` | `~45°` dual-grid collision across Market St creating triangular flatiron landmarks + low Embarcadero waterfront |
| `shanghai_lujiazui_hybrid` | Shanghai Lujiazui / Concession Hybrid | East Asia (Metro) | `120 × 160` | `46%` | `4F → 54F` | Historic *lilong* / masonry streetwalls juxtaposed with sculpted supertalls & landscaped riverfront setbacks |
| `changan_lifang` | Tang Chang'an `里坊制` Capital | East Asia (Classical) | `160 × 200` *(scaled)* | `54%` | `1F → 4F` | Monumental cardinal imperial axes, walled wards (`里坊`), civic temples/markets & stratified ceremonial halls |
| `beijing_hutong_siheyuan` | Beijing Yuan/Ming-Qing Hutong & Siheyuan | East Asia (Classical) | `70 × 140` | `56%` | `1F → 3F` | `坐北朝南` courtyards stratified into `一进` homes, `二进/三进` noble mansions, and active `前店后宅` street shophouses |
| `suzhou_water_grid` | Suzhou Pingjiang `水陆双棋盘` | East Asia (Classical) | `65 × 120` | `54%` | `1F → 3F` | Parallel street + canal double grid, luminous `粉墙黛瓦` (`suzhou_white_plaster` + dark slate) & scholar-garden voids |
| `kyoto_machiya` | Kyoto *Heian-kyō* *Chō* & *Machiya* | East Asia (Classical) | `120 × 120` | `58%` | `2F → 4F` | Narrow-deep wooden townhouses (`5–6 m` front) wrapping hidden interior *tsuboniwa* gardens & *roji* alleys |

---

## 2. The 8 Quantitative Anti-Monotony Targets (`inspect --audit-morphology`)

| # | Metric Field | Modern Coastal Target | Ancient Capital Target | What It Measures |
| ---: | --- | --- | --- | --- |
| 1 | `frontageWidthCV` | `>= 0.28` | `>= 0.25` | Asymmetric Conzen/Busquets parcel grain (narrow infill + standard + consolidated corner lots) |
| 2 | `heightCV` | `>= 0.45` (CBD) / `>= 0.25` (all) | `>= 0.25` (wards) | Non-flat vertical skyline rhythm (ends tabletop towers & pancake wards) |
| 3 | `p90ToMedian` | `>= 2.0×` (CBD) | `>= 1.35×` | Multimodal contrast between continuous low/mid streetwalls and sparse tall peaks |
| 4 | `typologyShannonEntropy` (`H_typo`) | `>= 1.15` (CBD/Marina) / `>= 0.75` min | `>= 1.10` (wards) | Intra-district typology richness (no `> 72%` single-typology monoculture) |
| 5 | `distinctFacadeStyles` | `>= 4` (`>= 3` strict min) | `>= 3` (`>= 2` strict min) | Multi-era material contrast (no `> 70%` single-facade monoculture) |
| 6 | `builtCoverage` | `35% – 58%` | `45% – 64%` | Honest Nolli figure-ground density without solid over-packing |
| 7 | `minTowerSeparationM` | `>= 36 m` (`>= 30 m` strict min) | *(N/A)* | Vancouverism sky-gap between `>= 18F` point towers so every peak reads cleanly |
| 8 | `waterfrontStepUpRatio` | `>= 2.0×` | *(N/A)* | Coastal amphitheater stepping: low `1–5F` waterfront foreground stepping UP inland |

---

## 3. V4/V5 Architectural Typologies & Multi-Era Facade Palettes

### Chicago Loop Iconic Typologies & Materials (V5 Flagship `modern_coastal_city` / `chicago_loop`)
- `bundled_tube_supertall` — Willis Tower–inspired `3×3` stepped bundled-tube supertalls (`36–52F`, spaced `>= 70 m`) with twin white broadcast spires
- `art_deco_setback` — Board-of-Trade / Carbide-and-Carbon ziggurat stepped towers (`18–32F`) in fluted `art_deco_limestone` + bronze spandrels
- `miesian_plaza_tower` — Federal Center / Seagram–style `miesian_dark_steel` rectangular glass-and-steel towers (`16–30F`) set on open travertine plazas
- `chicago_school_block` — Grounded `6–15F` `chicago_terracotta` / masonry streetwall blocks with 2-floor arched storefront bases, projecting cornices & interior U-courts
- **3 Chicago PBR `FacadeStyle`s (18 Total)**: `miesian_dark_steel`, `chicago_terracotta`, `art_deco_limestone`
- **Audit Telemetry (`--audit-morphology` & `--audit-roads`)**: Reports `basculeBridgeCount` (`13`), `elevatedRailCount` (`"L"` loop), `transitStationCount` (`4` CTA stations), `riverwalkCount` (`5` limestone canyon esplanades), `urbanGroundBlockCount` (`80` zero-grass downtown blocks), `fountainCount` (`1` Buckingham Fountain), and `chicagoEraCounts`.

### 5 Core V4 `BuildingTypology` Values (20 Total)
- `slender_point_tower` — Vancouverism `3–5F` full-lot streetwall podium + recessed slender `18–38F` shaft (greedy `>= towerSeparationM` spacing)
- `perimeter_courtyard` — Cerdà/Barcelona-inspired `4–8F` perimeter block wrapping a lush open interior courtyard
- `qilou_shophouse` — Traditional `前店后宅` 2–3F avenue/market shophouse with projecting upper timber veranda + rear yard
- `civic_pavilion` — Low `1–3F` glazed/stone cultural pavilion, waterfront café, or park hall providing human-scale foreground relief
- `mansion_multi_court` — Grade-5 noble `二进/三进` multi-courtyard compound (`垂花门`, raised `正房`, rear garden court)

### 4 Core V4 `FacadeStyle` Values (18 Total with Chicago PBRs)
- `bronze_curtain` — Brushed bronze/champagne mullions + tinted smoked reflective glass
- `terracotta_brick` — Warm kiln-fired red-ochre masonry + recessed cornice bands
- `suzhou_white_plaster` — Luminous Jiangnan lime-white `粉墙` plaster contrasting sharply against dark slate roofs (`粉墙黛瓦`)
- `warm_limestone` — Dressed honey/travertine ashlar stone for historic podiums, cultural pavilions & promenades

### 5-Role Chinese Ancient City Stratification (`ancientRoleCounts`)
Authentic ancient capitals never stamp 360 identical grey boxes. `chinese_ancient_city` stratifies into 5 clear roles while maintaining `100%` 《营造法式》 compliance:
1. `qilou_shophouse` (`前店后宅`, 2–3F along major stone avenues & markets)
2. `mansion_multi_court` (`二进/三进大宅院`, G5材 on consolidated ward lots)
3. `suzhou_white_plaster` (`粉墙黛瓦`, luminous white-plaster canal & southern ward houses)
4. `siheyuan_compound` (`一进四合院`, G6–G7材 grey-brick residential fabric)
5. `civic_anchors` (`imperial_hall`, `civic_landmark` ward temples/guildhalls, `pagoda`) + Savannah/Suzhou pocket squares & scholar gardens (`pocketParkCount`)

---

## 4. All 5 V4 Strict Morphology Validation Codes (`validate --strict`)

| Code | Trigger Condition | Auto-Repair Op (`suggestedOps`) |
| --- | --- | --- |
| `SKYLINE_FLATNESS` | Major district (`>= 12` blds) `heightCV < 0.25`, or CBD `p90/median < 1.75` | `{"op":"set_morphology","patch":{"skylineContrast":0.88}}` |
| `TYPOLOGY_MONOCULTURE` | Major district dominant typology `> 72%` OR `H_typo < 0.75` | `{"op":"set_morphology","patch":{"typologyMixing":0.88}}` |
| `FACADE_MONOCULTURE` | Major district dominant facade `> 70%` OR `< 3` modern / `< 2` ancient styles | `{"op":"set_morphology","patch":{"typologyMixing":0.88}}` |
| `FIGURE_GROUND_VOID_DEFICIT` | Zero pocket parks/plazas across `>= 10` urban blocks | `{"op":"set_morphology","patch":{"voidRatio":0.18}}` |
| `TOWER_WALL_CLUSTERING` | Two `>= 18F` towers closer than `30.0 m` center-to-center | `{"op":"set_morphology","patch":{"towerSeparationM":40}}` |

---

## 5. Ready-to-Use `set_morphology` CLI Recipes

```bash
# 1. Inspect available Busquets archetypes & audit current city morphology
worldcraft archetypes
worldcraft inspect coastal.json --audit-morphology

# 2. Apply Vancouverism wide tower spacing + high skyline contrast + Savannah pocket squares
worldcraft patch coastal.json --op '{"op":"set_morphology","patch":{"archetypeId":"vancouver_false_creek","parcelGrainDiversity":0.84,"skylineContrast":0.9,"typologyMixing":0.88,"voidRatio":0.22,"towerSeparationM":44}}' --out coastal.json

# 3. Override one district's archetype (e.g. Barcelona perimeter courtyards in East Marina)
worldcraft patch coastal.json --op '{"op":"update_district","id":"d_marina_promenade","patch":{"archetypeId":"barcelona_eixample"}}' --out coastal.json

# 4. Verify all 17 strict classical + road + morphology gates pass (exit 0)
worldcraft inspect coastal.json --audit-morphology
worldcraft validate coastal.json --strict
```

Full deep-dive research corpus: `docs/knowledge-base/urban-grids/README.md` (`01`–`05` + `grid-archetypes.json`).
