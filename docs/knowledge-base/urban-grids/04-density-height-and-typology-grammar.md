# 04 — The Urban Design Science of Density Gradients, Skyline Rhythm & Architectural Heterogeneity

> **Direct Mission**: Solve the three root morphological failures diagnosed in WorldCraft V3.1 — **(1) uniform density (`同质密度`)**, **(2) copy-pasted identical building styles (`完全一致的建筑风格`)**, and **(3) nearly flat uniform heights (`高度几乎一致`)** — using verified urban design theory and quantitative urban science.
>
> **Epistemic Provenance**: Synthesizes the publicly documented "open form" and morphological-variation framework of Joan Busquets, Dingliang Yang, and Michael Keller (*Urban Grids: Handbook for Regular City Design*, ORO Editions / Harvard GSD, 2019) with foundational urban morphology (M.R.G. Conzen, Anne Vernez Moudon, Philippe Panerai, Léon Krier, Colin Rowe & Fred Koetter, J.W.R. Whitehand & Kai Gu) and quantitative urban science (Markus Schläpfer, Joey Lee & Luís M. A. Bettencourt, 2015; Geoff Boeing, 2019; Vancouverism & coastal regulatory urban design standards). All numerical targets below are synthesized from these published sources as actionable PCG design specifications; no invented quotes or unverified page citations are used.

---

## 1. Why Naive Procedural Grids Look Artificial

In *Urban Grids*, Busquets, Yang, and Keller emphasize that the historical success of the regular city lies in its capacity as an **open form**: the street grid stays geometrically legible, while **parcelization, height, building typology, era, and public-space voids vary continuously** across and within blocks.

Naive procedural city generators invert this relationship:
- They subdivide every block into equal-area rectangles (**zero grain variance**).
- They map `1 district → 1 typology → 1 facade material` (**zero stylistic heterogeneity**).
- They sample heights uniformly or flatly inside a narrow `[minFloors, maxFloors]` band (**zero skyline rhythm**).
- They extrude every parcel to similar lot coverage without carving civic squares, interior block courtyards, or low-rise pavilions (**suffocating or barren figure-ground**).

Fixing all four requires **four coupled morphological pillars**, each backed by quantitative distributions and clear PCG rules.

---

## 2. Pillar 1 — Parcel Grain, Lot Consolidation & Fragmentation (Fixing Uniform Density)

### 2.1 Urban Morphology Foundation
Anne Vernez Moudon defines urban form through three interdependent physical elements studied **diachronically** (across time): **streets, plots/lots (parcels), and buildings with open spaces**. M.R.G. Conzen's **Burgage Cycle** and Philippe Panerai's studies of the urban block show that even inside a strictly orthogonal grid, parcels never remain uniform:

- **Subdivision (Fragmentation)** splits deep or high-rent street frontages into fine-grained narrow plots (e.g., historic retail strips, shophouses, townhomes, Kyoto *machiya*, Manhattan brownstones).
- **Lot Consolidation (Assemblage)** merges 2–6 adjacent plots — preferentially at **arterial corners, avenue frontages, and transit intersections** — into coarse-grained mega-lots capable of holding podium-towers, hotels, or cultural institutions.

### 2.2 The Three-Tier Intra-Block Parcel Grain Rule

A believable urban block **holds multiple parcel sizes inside the SAME block**:

| Grain Tier | Frontage Width (`W`) | Parcel Depth (`D`) | Spatial Preference Inside Block | Typical Architectural Result | Target Share (Mixed Urban Core) |
| :--- | :---: | :---: | :--- | :--- | :---: |
| **Fine-Grain Historic / Infill** | `8–15 m` | `18–30 m` | Mid-block local streets, historic secondary frontages, commercial strips | Narrow retail shophouses, rowhouses, boutique infill (`2–6F`), narrow pencil offices | `30–45%` |
| **Standard Urban Lot** | `20–35 m` | `28–45 m` | Collector/avenue mid-block, waterfront promenades, residential collectors | Perimeter courtyard apartments, mid-rise office slabs, stepped coastal housing (`5–14F`) | `35–50%` |
| **Consolidated Mega-Lot** | `45–75 m` | `40–65 m` | **Arterial/avenue corners**, roundabout edges, transit/diagonal nodes | Podium-and-point-tower skyscrapers (`20–50F`), civic museums, mixed-use complexes | `10–20%` |

```text
  ===================== MAJOR AVENUE (24–36 m) =====================
  +-----------------------+------------+---------+-----------------+
  |  CONSOLIDATED CORNER  |  STANDARD  |  FINE   |  CONSOLIDATED   |
  |  MEGA-LOT (55 x 45 m) | (24x38 m)  |(12x34 m)|  PLAZA / CIVIC  |
  |  [Podium + 36F Tower] | [10F Slab] | [4F Inf]|  [2F Pavilion]  |
  +-----------------------+---+--------+---------+-----------------+
  | FINE  |  FINE   |  [INTERIOR BLOCK COURTYARD / GREEN VOID]     |
  |(11m)  | (13m)   |           (35–50% Open Area)                 |
  | [3F]  |  [4F]   +------------+------------+--------------------+
  +-------+---------+  STANDARD  |   FINE     |    STANDARD        |
  | STANDARD CORNER | (26x32 m)  |  (12x32 m) |   (28x32 m)        |
  | [6F Courtyard]  |  [7F Apt]  |  [3F Shop] |   [8F Terrace]     |
  +-----------------+------------+------------+--------------------+
  ----------------------- LOCAL STREET (12 m) ----------------------
```

### 2.3 Actionable PCG Rules for Parcel Grain
1. **Replace Equal-Split Bisection with Stochastic Heavy-Tailed Frontage Sampling**: When subdividing a block edge, draw lot frontage widths from a mixture distribution conditioned on `frontRoadTier` and `isCornerLot` rather than `Math.round(length / targetWidth)`.
2. **Explicit Post-Subdivision Lot Consolidation Pass**: After initial fine/medium parcelization, run a deterministic consolidation pass (`lotConsolidationProb`: `0.25–0.45` at arterial/avenue corners in CBD/marina districts; `0.05–0.12` in historic/old-town districts) merging 2–3 adjacent parcels into one consolidated mega-lot (`45–75 m` wide).
3. **Explicit Micro-Fragmentation Pass**: Along commercial spines and historic quarters, split 20–30% of medium frontage parcels into narrow `8–14 m` strip lots so pedestrians experience rich rhythmic storefront cadence.

---

## 3. Pillar 2 — Multimodal Height Distributions & Skyline Composition (Fixing Flat Uniform Heights)

### 3.1 Quantitative Urban Science: Heavy-Tailed Skew, Never Uniform Flatness

Empirical analysis of global city skylines by **Markus Schläpfer, Joey Lee, and Luís M. A. Bettencourt (2015)** (*"Urban Skylines: building heights and shapes as measures of city size"*, arXiv:1512.00946) — alongside urban scaling research by Michael Batty — establishes a fundamental statistical law of real urban skylines:

- Building heights across a real city are **strongly right-skewed**: the bulk of buildings follow a **log-normal distribution** concentrated in low-to-mid rises, while the extreme upper tail exhibits **power-law scaling** (a tiny fraction of tall landmark towers rising dramatically above the surrounding fabric).
- **Why V3.1 looked flat**: Sampling `floors` uniformly or linearly across `[10, 32]` in a CBD produces a dense tabletop plateau (`median ≈ 21F`, `p90 ≈ 29F`, ratio `p90/median ≈ 1.38×`), visually reading as an oppressive solid block wall! In contrast, real metropolitan cores exhibit **`p90 / median >= 2.2–3.5×`** and **`peak / median >= 4.0–6.0×`**.

### 3.2 The Four-Tier Multimodal Skyline Grammar

To sculpt skylines that feel unmistakably real, urban districts with vertical ambition must synthesize heights from **four distinct functional tiers** rather than a single continuous slider:

| Skyline Tier | Floor Range | Share of Parcels (CBD / Mixed Coastal Core) | Massing & Proportions | Spatial Placement Logic |
| :--- | :---: | :---: | :--- | :--- |
| **Tier A — Streetwall Base** | `3–6F` (`10–22 m`) | `35–50%` | High lot coverage (`60–80%`), continuous sidewalk alignment, warm stone/brick/retail bases | Historic infill lots, secondary streets, retail corridors, and podium skirts |
| **Tier B — Avenue Mid-Rises** | `8–16F` (`26–54 m`) | `25–35%` | Perimeter blocks, stepped slabs, chamfered mid-rise offices (`1:2`–`1:4` aspect) | Boulevards, avenues, transit corridors, and midground rows behind coastal edges |
| **Tier C — Sparse Landmark Point Towers** | `25–55F` (`85–190 m`) | **`5–12%` ONLY** | Slender point towers (`1:5–1:8` typical, up to `1:10+` super-slender) perched atop `3–5F` podiums; **minimum `35–60 m` tower-to-tower separation** | Strictly on **consolidated mega-lots (`>= 1,400 m²`)** at transit/arterial peaks and inland skyline focal clusters |
| **Tier D — Civic Pavilions & Plazas** | `0–2F` (`0–12 m`) | `10–15%` | Sculptural cultural halls, museums, market halls, transit pavilions, open squares | Deliberately placed **immediately adjacent to Tier C towers** and along waterfront promenades for maximum vertical contrast |

### 3.3 Vancouverism & The Coastal "Amphitheater" Step-Up Principle

Both **Vancouverism** (slender point towers on human-scale `3–5F` streetwall podiums with protected mountain view cones) and modern Chinese coastal urban design codes (**Qingdao Fushan Bay, Xiamen Huandao, Shenzhen Bay**) solve the waterfront-wall problem through two geometric rules:

1. **Amphitheater Step-Up from Water**:
   - *Row 1 (0–90 m from coastline / bay park)*: Low-rise cultural pavilions, waterfront retail, and strict height caps (`1–6F`, `<= 24–50 m`) so the shoreline stays sunlit, walkable, and permeable.
   - *Row 2 (90–200 m inland)*: Mid-rise stepped terraces, courtyard blocks, and secondary towers (`7–16F`).
   - *Row 3 (Inland Core / Transit Nodes)*: Sparse clustered landmark towers (`25–48F+`) forming a readable silhouette against hills and sky.
2. **Tower Spacing & Podium-Tower Separation**:
   - Even inside the densest CBD, **at most 1–2 point towers per block** should exceed `20F`, with a minimum center-to-center tower separation of **`35–55 m`** (preventing the "fused blue-glass wall" failure mode).
   - Above `5–6F`, tower floorplates shrink to **`25%–40%`** of parcel area (small point-tower footprints `20×20 m` to `30×30 m`), exposing roofs, sky gaps, and terraced setbacks between shafts.

### 3.4 Concrete PCG Height Synthesis Formula (V4 Target)

Instead of `floors = lerp(minFloors, maxFloors, rand)`, compute parcel height using a **gated multimodal accessibility model**:

```text
1. Compute continuous Accessibility & Landmark Peak Field A(x, z) in [0, 1]:
   - Peaks at major arterial/avenue intersections, transit hubs, and inland CBD focal points
   - Attenuates smoothly near beaches/waterfront edge (amphitheater factor W(x, z) in [0.15, 1.0])
   - Respects protected view corridors from inland axes to ocean/landmarks

2. Gate by Parcel Area & Frontage (LotSizeGate):
   - Small lot (< 450 m² or width < 15 m):    capped at Tier A (2–6F)
   - Medium lot (450–1,350 m²):               eligible for Tier A or Tier B (4–16F)
   - Consolidated mega-lot (>= 1,350 m²) AND distance to nearest tower >= 42 m:
     eligible for Tier C landmark point tower (22–48F) with probability p_tower ~ 0.25 * A(x,z)^2

3. Inject Tier D Contrast Voids/Pavilions (10–15% of parcels, esp. waterfront & tower-adjacent):
   - Assign 0F plaza/park or 1–2F civic/cultural pavilion right beside high-A(x,z) peaks

4. Within each tier, sample log-normal height jitter so adjacent buildings never share identical rooflines!
```

---

## 4. Pillar 3 — Intra-District Typological & Multi-Era Stylistic Heterogeneity (Fixing Copy-Pasted Styles)

### 4.1 The Cardinal Rule: Zero `1-District = 1-Style` Mapping

In real cities analyzed by Busquets, Panerai, and Conzen, a single district accumulates structures across **multiple construction eras, ownership types, and architectural programs**. A district's identity comes from its **composition palette (weighted mix of typologies and materials)** — NEVER from repeating one identical prefab 80 times.

However, heterogeneity must NOT degenerate into chaotic random noise ("architectural soup"). In real grids, **typology correlates with urban position** (`frontRoadTier`, `parcelArea`, `isCornerLot`, `waterProximity`, and local **sub-cluster era seeds** so 2–4 neighboring buildings occasionally share a historic row while contrasting with the next block!).

### 4.2 Reference Intra-District Composition Palettes

#### A. Modern Coastal CBD (`coastal_cbd`) — Replaces "50 Identical Blue-Glass Boxes"

| Sub-Typology | Share | Height Tier | Facade / Material Palette | Preferred Lot Context |
| :--- | :---: | :---: | :--- | :--- |
| **Articulated Point Tower on Stone/Retail Podium** | `14%` | `24–46F` | Curtain glass (cool silver-blue **or** warm bronze-tinted) atop warm limestone/granite colonnade podium | Consolidated arterial corners (`>= 1,400 m²`), spaced `>= 42 m` apart |
| **Stepped Stone-Fin / Terracotta Mid-Rise Office** | `28%` | `9–18F` | Warm travertine/sandstone piers, recessed glazing, terracotta or dark-bronze spandrels | Avenue & collector mid-block standard lots |
| **Historic Masonry / Brick Streetwall Block** | `22%` | `3–7F` | Heritage red/buff brick, carved stone cornice, active ground-floor arcades | Fine-grain unmerged infill lots (`8–16 m`), secondary streets |
| **Mixed-Use Perimeter Courtyard Block** | `22%` | `6–11F` | Light coastal concrete + warm timber-louver balconies wrapping a green interior court | Collector & side-street standard lots |
| **Low-Rise Cultural Pavilion / Civic Plaza** | `14%` | `0–2F` | Cantilevered white concrete/glass pavilion, sculptural roof, public stone plaza | Waterfront edge, roundabout frontages, immediately adjacent to landmark towers |

#### B. Coastal Marina & Waterfront Living (`coastal_marina` / `coastal_resort`) — Replaces "80 Identical White Wedding Cakes"

| Sub-Typology | Share | Height Tier | Facade / Material Palette | Preferred Lot Context |
| :--- | :---: | :---: | :--- | :--- |
| **Perimeter Courtyard Coastal Apartments** | `30%` | `4–8F` | Warm sandstone/stucco + pitched or pergola roofs + lush central garden court | Standard blocks set 1–2 rows back from seawall |
| **Staggered Terraced Sea-View Slabs** | `20%` | `6–13F` | Crisp coastal white concrete + teak/timber soffits + deep stepped ocean balconies | Sloped hillside & mid-row sea-facing lots |
| **Fine-Grain Harbor Townhouses / Boutique Shophouses** | `25%` | `2–4F` | Varied Mediterranean/coastal stucco hues (warm cream, muted terracotta, pale sage, sand) + gable/hip roofs | Narrow fine-grain `8–14 m` lots along marina lanes |
| **Corner Landmark Hotel / Marina Anchor** | `10%` | `14–22F` | Sculpted glass-and-limestone vertical fin tower | Major coastal avenue corners (sparse, `>= 55 m` apart) |
| **Waterfront Market Hall / Pier Pavilion & Lawn** | `15%` | `0–2F` | Timber-truss open pavilion, boardwalk promenade, shaded palm plaza | First row facing beach, seawall, and yacht piers |

#### C. Chinese Walled Ancient Capital (`chinese_ancient_city`) — Replaces "360 Identical Dark-Brown Rectangles"
*(Full morphological breakdown in [03-east-asian-and-chinese-grids.md](./03-east-asian-and-chinese-grids.md) §4)*:
- **5–8%** Monumental Imperial/Temple/Yamen Compounds (vermilion + carved white marble *xumizuo* + glazed/dark double-eave roofs + stone forecourts)
- **20–25%** Active `前店后宅` Commercial Shophouses along primary *dajie* avenues (`2F` timber galleries, narrow `5–8 m` bays, warm plaster/brick/wood)
- **12–15%** Deep Multi-Entry Noble Mansions (`三进院`, 2× parcel depth, inner garden courts)
- **35–40%** Standard & Humble *Hutong* Courtyards (`一进`/`二进` *siheyuan*, weathered grey brick `青砖` + varied ridge heights)
- **15–20%** Southern Canal Houses (`粉墙黛瓦` crisp white lime walls + dark charcoal roofs) + pocket market squares & scholar-garden ponds.

### 4.3 Correlated Palette & Roof Variation Rules
1. **Per-District Multi-Material Bank (3–5 Distinct Facades)**: Every urban district specifies a weighted distribution over **at least 3–5 distinct facade styles/albedos**, not 1.
2. **Sub-Block Architectural Coherence (No Confetti)**: Use low-frequency spatial hashing or frontage-series grouping so fine-grain rowhouses/shophouses form legible 2–4 building runs of compatible scale while each individual building still varies in cornice height (`±1–2F`), window rhythm, roof form (flat parapet vs. stepped penthouse vs. gable/hip vs. pergola), and subtle albedo tint (`±6–10%` luminance/hue shift).
3. **Distinct Roofscape Silhouettes**: Roofs are the primary geometry seen from aerial 3D cameras! Vary crown treatments deliberately: stepped setbacks, architectural fins, pitched gable/hip roofs, landscaped green roofs, courtyard pergolas, skylights, and recessed mechanical penthouses — never identical flat caps on every building.

---

## 5. Pillar 4 — Figure-Ground (Nolli Plan) & Void Hierarchy (Letting the City Breathe)

In Colin Rowe and Fred Koetter's *Collage City* figure-ground tradition (rooted in Giambattista Nolli's 1748 Rome map) and Léon Krier's theory of compact urban blocks, **public and semi-public voids are not leftover scraps — they are carved architectural rooms** that give solids meaning.

### 5.1 Target Figure-Ground Coverage Ratios (`GSI`)

| Urban Tissue Type | Ground-Level Built Coverage (Inside Block) | Upper-Level (`>6F`) Tower Coverage | Open Void Composition |
| :--- | :---: | :---: | :--- |
| **Historic Dense Courtyard / Lane Fabric** (Beijing *hutong*, Suzhou, Pingyao) | `55%–68%` | `0%` | `32%–45%` internal private courtyards, *tianjing* lightwells, temple yards & canal edges |
| **Metropolitan Perimeter Block Grid** (Barcelona Eixample, European urban blocks) | `42%–58%` | `0%–10%` | `42%–58%` planted interior block courtyards, chamfered corners & neighborhood squares |
| **Modern High-Rise Coastal / Mixed CBD** (Vancouverism, Shenzhen Bay) | `35%–50%` (podium + base) | **`15%–25%`** (slender towers) | `50%–65%` plazas, mid-block arcades, setback parks, roof terraces & sky gaps |
| **Waterfront Promenade / Hillside Resort** | `20%–38%` | `0%–8%` | `62%–80%` coastal lawns, beach transitions, terraced gardens & view corridors |

### 5.2 Four Mandatory Void Mechanisms for Regular Grids

1. **Savannah-Style Cellular Civic Squares**: On a rhythmic cadence across the grid (roughly 1 void per 6–10 urban blocks), replace a full or half block with a landscaped public square framed by civic/cultural buildings (`1–3F`) and perimeter trees.
2. **Cerdà / Conzenian Interior Block Courtyards**: On standard and large urban blocks (`> 65 m` deep), arrange buildings along the street perimeter so **35%–50% of the block core remains an open courtyard** (green lawn, paved stone court, or sunken garden) instead of filling the block solid.
3. **Mid-Block Pedestrian Passages & Pocket Plazas**: Any block face exceeding `~110–130 m` should include at least one `5–8 m` pedestrian cut-through, covered arcade, or corner pocket plaza (`15×15 m` to `25×25 m`) that breaks wall monotony and exposes the block interior.
4. **Waterfront Setbacks & Protected View Corridors**: Keep a continuous unbuilt park/promenade buffer (`25–60 m`) along ocean bays and major rivers, and hold inland sightline corridors aligned with primary avenues so viewers at street and aerial levels read clear **foreground → midground → background** depth layers.

---

## 6. Quantitative Anti-Monotony Acceptance Rubric for WorldCraft V4 PCG

To make this knowledge base directly verifiable by automated tests (`validate.ts`) and Agent CLI audits, any V4 city preset or generated urban district should be measured against these quantitative diversity & figure-ground metrics:

| Metric | Formula / Measurement | V3.1 Failure Pattern | V4 Target Threshold |
| :--- | :--- | :--- | :--- |
| **Parcel Frontage Grain Dispersion (`CV_width`)** | `stddev(frontageWidth) / mean(frontageWidth)` per urban district | `~0.10–0.18` (near-identical splits) | **`>= 0.28`** (coexistence of fine, standard & consolidated lots) |
| **Skyline Skew (`p90 / median` floors)** | `percentile90(floors) / median(floors)` in CBD / mixed coastal core | `~1.2–1.4×` (flat uniform plateau) | **`>= 2.2×`** (`peak / median >= 3.5×` in CBD cores) |
| **Tower Sparsity & Separation** | Share of parcels `>= 20F` & minimum spacing between `>= 20F` towers | `> 60%` of CBD lots at high rise, packed tightly | **`<= 18%`** of CBD parcels `>= 20F`; min tower spacing **`>= 35 m`** |
| **Intra-District Typology Diversity (`H_typo`)** | Shannon entropy `-Σ p_i ln(p_i)` over building typologies in each urban district | `0.0–0.4` (1 dominant stamp) | **`>= 1.05`** (at least 3–5 active typologies, no single type `> 55%` in modern cores) |
| **Intra-District Facade / Material Diversity** | Distinct facade styles / material palettes with `>= 8%` share per urban district | `1` facade style per district | **`>= 3`** distinct facade/material palettes per urban district |
| **Figure-Ground Block Coverage (`GSI`)** | `Σ buildingFootprintArea / Σ buildableBlockArea` | Over-packed uniform slabs or barren gaps | **`0.35–0.58`** (modern urban), **`0.48–0.66`** (historic courtyard/lane) |
| **Civic / Public Void Rhythm** | Share of urban blocks dedicated to plazas, squares, parks, or low civic pavilions | Ad-hoc single landmark plaza | **`>= 10%`** distributed across cellular squares, block courts & waterfront |
| **Waterfront Step-Up Ratio** | `meanFloors(inlandCore) / meanFloors(waterfrontRow_0_90m)` in coastal cities | Flat wall reaching shoreline | **`>= 2.0×`** clear amphitheater rise away from the bay |

---

## 7. Verified References & Sources

1. **Busquets, Joan, Dingliang Yang, & Michael Keller (2019).** *Urban Grids: Handbook for Regular City Design*. Novato, CA: ORO Editions / Harvard GSD (Grid as "open form", overcoming monotony through alterations, exceptions, transgressions, typological turnover, and multi-scale regular design tools).
2. **Schläpfer, Markus, Joey Lee, & Luís M. A. Bettencourt (2015).** "Urban Skylines: building heights and shapes as measures of city size." *arXiv preprint* `arXiv:1512.00946` (`https://doi.org/10.48550/arXiv.1512.00946`) (Empirical scaling of building height distributions — log-normal bulk and heavy power-law upper tails).
3. **Conzen, M. R. G. (1960).** *Alnwick, Northumberland: A Study in Town-Plan Analysis*. Institute of British Geographers Publication No. 27 (Townscape plan triad, Burgage cycle, Conzenian block, fixation lines, lot subdivision and consolidation).
4. **Moudon, Anne Vernez (1997).** "Urban morphology as an emerging interdisciplinary field." *Urban Morphology*, 1(1), 3–10, `urbanform.org` (Streets, plots/lots, buildings & open spaces analyzed diachronically; fine- vs. coarse-grain fabric).
5. **Panerai, Philippe, Jean Castex, Jean-Charles Depaule, & Ivor Samuels (2004).** *Urban Forms: The Death and Life of the Urban Block*. Oxford: Architectural Press (Evolution of the perimeter urban block, courtyard voids, and typological diversity).
6. **Boeing, Geoff (2019).** "Urban Spatial Order: Street Network Orientation, Configuration, and Entropy." *Applied Network Science*, 4(1), 67, `https://geoffboeing.com` (Quantitative orientation entropy and grid-order indicator $\phi$).
7. **Krier, Léon (2009).** *The Architecture of Community*. Washington, DC: Island Press (Compact urban block dimensions, perimeter public-realm definition, civic vs. vernacular building hierarchy).
8. **Rowe, Colin, & Fred Koetter (1978).** *Collage City*. Cambridge, MA: MIT Press (Figure-ground / Nolli solid-void urban analysis).
9. **Vancouverism & Coastal Urban Design Guidelines.** City of Vancouver Planning (`vancouver.ca`) & Trevor Boddy's analyses of Vancouverism (slender point towers on `3–6F` streetwall podiums, view-cone protection, transit-oriented clustering), alongside statutory Chinese coastal urban design codes (Qingdao Fushan Bay, Xiamen Huandao, Shenzhen Bay, Shanghai Lujiazui) for waterfront step-up height profiles and `40–60 m` tower separation.
10. **Whitehand, J. W. R., & Kai Gu (2007).** "Extending the compass of plan analysis: a Chinese exploration." *Urban Morphology*, 11(2), 91–109, `urbanform.org`.
