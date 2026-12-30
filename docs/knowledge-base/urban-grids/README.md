# Urban Grids Knowledge Base (`docs/knowledge-base/urban-grids/`)

> **Mission**: Establish a rigorous, quantitative urban-design knowledge base — anchored in **Joan Busquets, Dingliang Yang & Michael Keller's *Urban Grids: Handbook for Regular City Design* (ORO Editions / Harvard GSD, 2019)** and established typomorphology scholarship — **before** modifying WorldCraft's PCG engine, so WorldCraft V4 solves uniform density, copy-pasted building styles, and flat skylines from first principles.

---

## 1. Knowledge Base Index

| File | Scope & Core Contents | Primary Audience |
|---|---|---|
| [`01-framework-and-taxonomy.md`](./01-framework-and-taxonomy.md) | Book architecture (6 parts, 101 historical + 48 contemporary projects), theoretical framework of the grid as an open adaptable matrix, and master grid taxonomy table. | Urban designers, AI planners, PCG architects |
| [`02-metropolitan-and-coastal-grids.md`](./02-metropolitan-and-coastal-grids.md) | Quantitative case profiles of Western, coastal & modern metropolitan grids: **Barcelona Eixample**, **Savannah Wards**, **Manhattan 1811**, **San Francisco**, **Vancouver False Creek**, Chicago, Buenos Aires, Melbourne, Milton Keynes. | Road/block designers, coastal PCG tuning |
| [`03-east-asian-and-chinese-grids.md`](./03-east-asian-and-chinese-grids.md) | Quantitative profiles of East Asian & Chinese grids: **Tang Chang'an**, **Ming-Qing Beijing Hutong/Siheyuan**, **Suzhou Pingjiang**, **Pingyao**, **Kyoto Machiya**, **Tokyo**, and **Modern Chinese Coastal Grids** (Qingdao, Xiamen, Shanghai, Shenzhen). | Ancient-city & Chinese coastal PCG designers |
| [`04-density-height-and-typology-grammar.md`](./04-density-height-and-typology-grammar.md) | The urban-design science solving V3.1's 3 core flaws: multi-grain parcel consolidation/fragmentation, multimodal skyline height distributions, intra-district typology & era mixing, and Noli figure-ground void hierarchy. | PCG algorithm engineers & LLM prompt designers |
| [`05-worldcraft-pcg-diagnosis-and-mapping.md`](./05-worldcraft-pcg-diagnosis-and-mapping.md) | **Line-by-line autopsy of current `worldcraft-next` V3.1** (`roads.ts`, `parcels.ts`, `buildings.ts`, `worldSpec.ts`, `buildingsBuilder.ts`) with empirical telemetry proving why current outputs look uniform, plus the prioritized **V4 Refactor Blueprint**. | Core PCG & 3D rendering engineers |
| [`grid-archetypes.json`](./grid-archetypes.json) | **Machine-readable JSON dataset** of **12 canonical urban grid archetypes** (`blockSizeM`, `streetWidthM`, `parcelGrainM`, `lotConsolidationProb`, `figureGroundCoverage`, `heightDistribution`, `typologyMix`, `materialPaletteMix`, `voidStrategy`). | V4 PCG compiler, `validate.ts`, CLI & LLM Agents |

---

## 2. Why This Knowledge Base Exists (V3.1 Failure Summary → V4 Goals)

Empirical telemetry from compiled V3.1 cities (see [`05-worldcraft-pcg-diagnosis-and-mapping.md`](./05-worldcraft-pcg-diagnosis-and-mapping.md)) exposed why technically clean roads still yielded artificial-looking cities:

| Morphological Dimension | V3.1 Empirical Actual (`modern_coastal_city` / `chinese_ancient_city`) | V4 Target (Derived from *Urban Grids* KB) |
|---|---|---|
| **Skyline Height Variation (`CV`)** | `0.146` in West CBD (0 buildings `< 20F`!); `0.17` in Ancient civilian wards | `>= 0.52` in CBD (multimodal streetwall + mid-rise + sparse towers); `>= 0.32` in Ancient wards |
| **Typological Heterogeneity** | `1` typology in West CBD (`100%` skyscraper), `1` in Resort (`100%` white terrace) | `4–5` coexisting typologies per urban district keyed to `landUse`, lot grain, corner status & frontage |
| **Material / Era Diversity** | `100%` single `FacadeStyle` in Marina, Resort, Hills & all 4 Ancient wards; `45%` whitewash lerp | `3–5` facade eras/materials per urban district (`<= 60%` max single style); crisp chromatic contrast |
| **Parcel Grain Diversity (`Frontage CV`)** | `0.21–0.32` (uniform `0.44–0.56` recursive bisection) | `>= 0.42` via asymmetric splits (`8–14 m` narrow infill alongside `45–75 m` consolidated mega-lots) |
| **Figure-Ground Cellular Voids** | **`0 / 44`** park blocks across coastal urban plain; secret `density + 0.08` bloat (`96%` fill) | `1` Savannah-style square per `6–10` urban blocks + Cerdà interior block courtyards (`35%–52%` coverage) |
| **Ancient City Street Life** | Blank inward courtyard walls along grand avenues; `maxFloors` hardcoded to `1–2F` | `前店后宅` 2F timber shophouses fronting avenues/canals, `二进/三进` noble yards, `2–3F` `酒楼/会馆/寺观` accents |

---

## 3. How to Use This Knowledge Base

### A. For Human Designers & Engineers
1. Start with [`05-worldcraft-pcg-diagnosis-and-mapping.md`](./05-worldcraft-pcg-diagnosis-and-mapping.md) to see exact `file:line` causes and the 4-wave V4 roadmap (`V4.1`–`V4.4`).
2. Cross-reference [`04-density-height-and-typology-grammar.md`](./04-density-height-and-typology-grammar.md) when designing new height curves, parcel splitters, or building grammars.
3. Consult [`02-metropolitan-and-coastal-grids.md`](./02-metropolitan-and-coastal-grids.md) and [`03-east-asian-and-chinese-grids.md`](./03-east-asian-and-chinese-grids.md) for historical & coastal architectural precedents.

### B. For AI Agents & LLM World Planners
1. **Archetype Selection**: Parse [`grid-archetypes.json`](./grid-archetypes.json) to select a canonical urban archetype matching the user's natural-language prompt (e.g., `"Qingdao bayfront"` → `qingdao_fushan_bay`, `"Song-Ming walled capital"` → `beijing_hutong_siheyuan` + `changan_lifang`, `"Vancouver seawall skyline"` → `vancouver_false_creek`, `"Barcelona perimeter blocks"` → `barcelona_eixample`).
2. **Constraint Grounding**: Never author flat single-typology or narrow-range (`minFloors: 10, maxFloors: 14`) districts for major urban zones. Use `heightDistribution`, `figureGroundCoverage`, `typologyMix`, and `materialPaletteMix` from `grid-archetypes.json` as quantitative targets.
3. **Audit Verification**: Once V4 validation gates land in `src/core/pcg/validate.ts`, verify compiled scenes against `SKYLINE_FLATNESS`, `TYPOLOGY_MONOCULTURE`, `FACADE_MONOCULTURE`, and `FIGURE_GROUND_VOID_DEFICIT`.

### C. For V4 PCG Compiler Integration
The keys in `grid-archetypes.json` map directly onto WorldCraft's 5-stage DAG:
- `blockSizeM`, `streetWidthM`, `coastalOrTopographyAdaptation` → **`roads` stage** (`src/core/pcg/roads.ts`)
- `parcelGrainM`, `lotConsolidationProb`, `voidStrategy`, `figureGroundCoverage` → **`parcels` stage** (`src/core/pcg/parcels.ts`)
- `heightDistribution`, `typologyMix`, `materialPaletteMix` → **`buildings` stage** (`src/core/pcg/buildings.ts`, `src/core/pcg/skyline.ts`)
- `targetHeightCV`, `figureGroundCoverage`, `typologyMix` entropy → **`validate` stage** (`src/core/pcg/validate.ts`)

---

## 4. Copyright, Source Provenance & Licensed Local Book Ingestion

- **Transparent Provenance**: This Knowledge Base is synthesized strictly from **verifiable public scholarly and official sources** — including Harvard GSD public research descriptions, ORO Editions official catalog & table-of-contents metadata for *Urban Grids: Handbook for Regular City Design* (Busquets, Yang & Keller, 2019), public municipal planning archives (Plan Cerdà, Oglethorpe Plan, NYC 1811 Commissioners' Plan, San Francisco O'Farrell Survey, City of Vancouver View Protection Guidelines), and published urban-morphology / Chinese architectural history literature. **No pirated books or paywalled PDFs were accessed or copied, and no verbatim quotes or unverified page numbers are fabricated.**
- **Ingesting a User-Supplied Licensed Copy (Optional Future Extension)**: If you own a legally purchased digital copy of *Urban Grids* and want to enrich private project notes with additional case-study metrics from the book's 101 historical / 48 contemporary plates:
  1. Place your personal licensed copy in a **gitignored** local folder (e.g. `docs/knowledge-base/urban-grids/.private-sources/`, never committed to version control).
  2. Extract structured numerical measurements (block dimensions, street widths, void ratios, typology mixes) into new archetype entries inside [`grid-archetypes.json`](./grid-archetypes.json), updating each entry's `provenanceNote` accordingly while avoiding verbatim copyrighted text reproduction.
