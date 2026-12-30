# WorldCraft Next (V5 — Chicago Loop Waterfront & Urban Grids Edition)

**2.5D/3D Procedural City Engine, Conversational "文字造城" Studio & Agent-First CLI featuring the Flagship Chicago Loop Waterfront Metropolis, Song 《营造法式》 Chinese Ancient Capital & Joan Busquets' *Urban Grids***

WorldCraft Next compiles declarative urban specs (`WorldSpec` + Chicago Loop waterfront infrastructure + V3 classical/road engineering + V4 *Urban Grids* morphological diversity) into deterministic 2.5D/3D cities—accessible both through an interactive **Web 3D Studio** and a **first-class Agent CLI + Skill Manual** so any AI agent can browse 12 canonical Busquets archetypes, micro-inspect, run 17-code strict audits, patch transactionally, and export `.glb` cities with embedded cameras without opening a browser.

---

## Flagship City Archetypes & Presets

| Preset ID | Name | Atmosphere | Size | Flagship Morphological & Engineering Highlights |
| --- | --- | --- | ---: | --- |
| `modern_coastal_city` *(Default; alias `chicago_loop`)* | **芝加哥卢普区 · 滨水城** | `day` | 800m | Flat glacial Lake Michigan plain (`elev ≈ 7.6 m`, `3.1 m` river canyon drop), **Y-confluence Chicago River (`chicago_y`) + `5` stepped limestone Riverwalk esplanades**, **`13` steel Pratt-truss bascule bridges** with twin limestone bridgehouses, **closed Elevated Steel `"L"` Loop + `4` CTA stations**, Grant & Millennium Park + Buckingham Fountain, **`80` 100%-paved `isUrbanGround` downtown blocks (zero grass)**, and multi-era grounded Chicago architecture (`bundled_tube_supertall` Willis Tower, `art_deco_setback`, `miesian_plaza_tower`, `chicago_school_block`, `18` PBR facade palettes) |
| `chinese_ancient_city` | **中式古城** | `golden` | 800m | Song **《营造法式》** / Qing **《工程做法》** 8-grade `材份制`, concave `举折` flying-eave roofs + `鸱吻`, `斗拱`/`须弥座`/`丹陛`, battered walls + `12m 护城马道` + **4 `瓮城` barbicans** + `里坊` walls + **5-role urban stratification** (`前店后宅` 2–3F shophouses, G5 `二进/三进` noble mansions, Suzhou `粉墙黛瓦` white-plaster canal houses, Beijing Siheyuan, ward temples & pocket scholar gardens) |
| `binjiang_mountain_city` | **滨江山城** | `day` | 700m | Steep river valley dividing multimodal west-bank CBD from organic hillside east-bank old town with hillside road grading & retaining walls |
| `valley_ancient_town` | **山谷古镇** | `day` | 650m | High-relief mountain gorge, meandering creek with arched bridges, hillside terraces & timber old town |
| `coastal_future_city` | **滨海未来城** | `night` | 800m | Illuminated nighttime skyline hub with radial avenues, roundabouts, elevated ring highway & ramps |

---

## 1. Web 3D Studio & Optional LLM Proxy

```bash
npm install
npm run dev       # Web 3D Studio at http://127.0.0.1:5190

# Optional local OpenAI-compatible LLM proxy (http://127.0.0.1:5191):
# PowerShell: $env:OPENAI_API_KEY="sk-..."; npm run proxy
```

---

## 2. First-Class Agent CLI (`worldcraft`)

```bash
npm run build:cli
node bin/worldcraft.mjs --help
# Or link globally: npm link -> worldcraft ...
```

### 6-Step Engineering & Morphology-Verified Agent Workflow

```bash
# 1. Discover presets & all 12 canonical Busquets Urban Grid archetypes
worldcraft presets
worldcraft archetypes
worldcraft archetypes --id vancouver_false_creek

# 2. Initialize a city from preset (incl. `chicago_loop` alias) or Chinese/English prompt
worldcraft init --preset chicago_loop --out chicago.json
worldcraft init --preset chinese_ancient_city --out ancient.json

# 3. Inspect spatial context & patch transactionally across all 19 PatchOps (lock conflict -> exit 2)
worldcraft inspect chicago.json
worldcraft patch chicago.json --op '{"op":"set_morphology","patch":{"archetypeId":"vancouver_false_creek","skylineContrast":0.88,"towerSeparationM":42,"voidRatio":0.20}}' --out chicago.json

# 4. Run quantitative morphology, Yingzao Fashi & CS2/Chicago road audits + single-entity micro-inspection
worldcraft inspect chicago.json --audit-morphology
worldcraft inspect chicago.json --audit-roads
worldcraft inspect ancient.json --audit-yingzao
worldcraft inspect chicago.json --intersection <intersectionId>
worldcraft inspect ancient.json --building <buildingId>

# 5. Strict 17-code validation (6 Yingzao + 6 Roads + 5 Urban Grids anti-monotony gates + suggestedOps[])
worldcraft validate chicago.json --strict
worldcraft validate ancient.json --strict

# 6. Export headless binary PBR GLB with embedded glTF 2.0 cameras[] + camera presets JSON
worldcraft generate chicago.json --out-glb chicago.glb --embed-cameras --camera-presets-out chicago-cameras.json

# 7. Machine-readable schema & audit self-discovery (19 PatchOps + 17 strict codes + 20 typologies + 18 facades + 9 road tiers)
worldcraft schema --target all
worldcraft schema --target audit
```

---

## 3. Agent Skill Manual & *Urban Grids* Knowledge Base

- **Agent Skill Package** (`worldcraft skill-path`):
  - [`skills/worldcraft-city/SKILL.md`](skills/worldcraft-city/SKILL.md) — 6-step engineering & morphology-verified agent workflow
  - [`skills/worldcraft-city/references/URBAN_GRIDS_MORPHOLOGY.md`](skills/worldcraft-city/references/URBAN_GRIDS_MORPHOLOGY.md) — 12 Busquets archetypes, 8 anti-monotony targets & 5 V4 strict gates
  - [`skills/worldcraft-city/references/YINGZAO_FASHI_RULES.md`](skills/worldcraft-city/references/YINGZAO_FASHI_RULES.md) — Song 《营造法式》 & Qing 《工程做法》 rules
  - [`skills/worldcraft-city/references/CS2_ROAD_ENGINEERING.md`](skills/worldcraft-city/references/CS2_ROAD_ENGINEERING.md) — Curb fillets, roundabouts, ramps, road grading & hardscape
  - [`skills/worldcraft-city/references/CLI_REFERENCE.md`](skills/worldcraft-city/references/CLI_REFERENCE.md) & [`WORLD_SPEC_AND_PATCHES.md`](skills/worldcraft-city/references/WORLD_SPEC_AND_PATCHES.md)
- **Research Knowledge Base Corpus**:
  - [`docs/knowledge-base/urban-grids/README.md`](docs/knowledge-base/urban-grids/README.md) — 6 research manuals (`01`–`05`) + machine-readable `grid-archetypes.json`

---

## 4. Development, Build & Verification

```bash
npm run typecheck   # tsc --noEmit
npm test            # vitest run (PCG, Yingzao, Intersections, Morphology-V4, LLM, GLB, CLI)
npm run build:cli   # bundle dist-cli/worldcraft.mjs via esbuild
npm run build       # build CLI bundle + Vite web bundle
```
