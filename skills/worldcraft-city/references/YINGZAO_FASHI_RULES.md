# 《营造法式》& 清《工程做法》Classical Architecture Rules Reference

Zero-hallucination engineering reference for agents authoring, auditing, and repairing classical Chinese cities (`chinese_ancient_city` or custom fortified capitals) in WorldCraft Next V3.

All formulas below match `src/core/pcg/yingzao.ts`, `src/core/pcg/validate.ts`, and `worldcraft inspect --audit-yingzao` / `worldcraft validate --strict`.

---

## 1. Song 《营造法式》 8-Grade `材份制` (Cai-Fen Modular Table)

- Base length unit: **1 Song `尺` = `0.312 m`** (`SONG_CHI_METERS = 0.312`).
- **1 `材` (Cai)** = `15 分°` height × `10 分°` width (`分° = (caiCun × 0.1 × 0.312) / 15`).
- All structural dimensions (bay span, column diameter/height, `斗拱` bracket height, eave overhang `出檐`, podium `台基`) derive proportionally from `分°`.

| Cai Grade | Rank & Building Typology | `单材` (`寸`) | `1 分°` (m) | Typical Odd Bays (`开间`) | Default Roof Style | `铺作` (`斗拱`) | `走兽` / `鸱吻` | Plinth / Col Ratio | Base `举高/进深` |
| ---: | --- | ---: | ---: | --- | --- | ---: | --- | ---: | ---: |
| **1** | 一等材 — 皇城正殿 (`imperial_hall`) | `9.00` | `0.01872` | `7, 9` | `double_wudian` (重檐庑殿) | `8` | `9` / Yes | `0.56` | `0.335` |
| **2** | 二等材 — 鼓楼 / 大城门楼 / 宫殿配殿 | `8.25` | `0.01716` | `5, 7` | `double_xieshan` (重檐歇山) | `7` | `7` / Yes | `0.50` | `0.325` |
| **3** | 三等材 — 坛庙大殿 / 角楼 / 礼制厅堂 | `7.50` | `0.01560` | `5` | `xieshan` (歇山) | `6` | `5` / Yes | `0.42` | `0.310` |
| **4** | 四等材 — 州府官署 / 牌坊楼阁 | `7.20` | `0.01498` | `5, 3` | `xieshan` (歇山) | `5` | `5` / Yes | `0.36` | `0.300` |
| **5** | 五等材 — 府第四合院正房 / 垂花门 | `6.60` | `0.01373` | `3, 5` | `xuanshan` (悬山) | `4` | `3` / No | `0.28` | `0.285` |
| **6** | 六等材 — 合院正房 / 东西厢房 (`siheyuan_compound`) | `6.00` | `0.01248` | `3` | `yingshan` (硬山) | `0` | `0` / No | `0.22` | `0.270` |
| **7** | 七等材 — 坊巷民居 / 倒座房 / 坊门 | `5.25` | `0.01092` | `3` | `yingshan` (硬山) | `0` | `0` / No | `0.17` | `0.255` |
| **8** | 八等材 — 抄手游廊 / 耳房 / 小门楼 | `4.50` | `0.00936` | `1, 3` | `juanpeng` (卷棚) | `0` | `0` / No | `0.14` | `0.245` |

### Strict Hierarchy Bounds
- `imperialCaiGrade` must be `1 | 2 | 3` (`imperial_hall`, `pagoda`, monumental landmarks).
- `residentialCaiGrade` must be `5 | 6 | 7 | 8` (`siheyuan_compound`, `pitched_old_town`).

---

## 2. Plan & Column Proportions

1. **Odd Bay Symmetry (`YINGZAO_ODD_BAYS`)**:
   - `bays ∈ {1, 3, 5, 7, 9}` (always odd — never 2, 4, 6, 8).
   - Strictly monotonic width taper from center outward: **`明间 (mingJian) > 次间 (ciJian) > 梢间 (shaoJian)`**.
2. **Column Rules (`YINGZAO_COL_PROPORTION`)**:
   - Classical maxim **「柱高不过明间广」**: `colHeight <= 1.02 * mingJian`.
   - Column slenderness ratio: `8.0 <= colHeight / colDiam <= 15.0`.
   - Subtle structural refinements: inward column lean `侧脚 (ceJiao)` and corner column rise `生起 (shengQi)`.
3. **Podiums & Bracket Bands**:
   - Grade 1–3 imperial halls receive sculpted waisted Sumi plinths (`xumizuo_plinth`), carved balustrades (`balustrade` — `勾栏望柱`), central carved imperial stone ramps (`danbi_ramp` — `丹陛御路`), and multi-tier `dougong_band` bracket belts.

---

## 3. Concave Curved Roofs: Song `举折` vs. Qing `举架`

Both dynasties guarantee **strictly monotonically increasing slope** from eave `(0, 0)` to ridge `(1, 1)` across `>= 4` purlin stations (`YINGZAO_JUZHE_CONCAVE`):

- **`song_yingzao` (宋《营造法式》举折)**:
  - Starts from full ridge height `(1, 1)` and iteratively drops each lower purlin from the straight chord to the eave `(0, 0)`: `Δ_1 = 0.10 × s`, `Δ_k = Δ_{k-1} / 2`, producing a graceful, broad Song concave curve with pronounced `斗拱` and corner `翼角起翘/冲出`.
- **`ming_qing` (明清《工程做法》举架)**:
  - Progressive rafter pitches from eave to ridge (`五举 → 六五举 → 八举 → 九五举`), creating a sharper upper roof rise with classic Ming-Qing palace/Siheyuan proportions.
- Controlled via `ancientStandards.dynasty` (`'song_yingzao' | 'ming_qing'`) and `ancientStandards.juzheStrength` (`0..1`, default `0.75`).

---

## 4. Authentic `坐北朝南` Siheyuan & `里坊` Urban Fabric

- **Orientation (`YINGZAO_SOUTH_FACING`)**: When `strictSouthFacing: true` on a fortified ancient city, `>= 85%` (target `100%`) of `siheyuan_compound` and `imperial_hall` main axes orient **North-to-South (`坐北朝南`)**.
- **Complete Siheyuan Compound Parts (`courtyardMode: "authentic_siheyuan"` or `"auto"`)**:
  - Main north hall (`正房`) + flanking side rooms (`ear_room` — `耳房`)
  - East & West side wings (`东西厢房`) linked by covered corridors (`corridor_veranda` — `抄手游廊`)
  - Inner festooned gate (`chuihua_gate` — `垂花门`)
  - South reverse hall (`倒座房`), Southeast `巽位` entry gate (`gatehouse`), and spirit screen wall (`yingbi_screen` — `影壁`)
- **Li-Fang Ward Walls (`lifangWallEnabled: true`)**: Perimeter ward enclosure walls (`lifang_wall`) and ward gates (`fangmen_gate`) dividing residential wards from major cardinal stone-flag avenues.

---

## 5. Fortified City Walls, `瓮城` Barbicans, `护城马道` & Stone Arch Bridges

- **Asymmetric Wall Batter (`FORTIFICATION_MOAT_BUFFER`)**:
  - Outer wall face is steeper than inner wall face (`outerBatter < innerBatter`, `baseWidth > topWidth` — **「外坡陡、内坡缓」**).
- **Military Berm (`护城马道`)**: Clear `horsePathWidth >= 8.0 m` (default `~12 m`) between outer wall/barbican toe and inner moat embankment.
- **Barbicans (`barbicanEnabled: true`)**: 4 defensive enclosures (`barbicans[]`, `barbicanShape: "square" | "semicircular"`) guarding the North, South, East, and West cardinal gates, each with its own arrow-tower gate (`箭楼`).
- **Corner Towers (`角楼`)**: Multi-eave cruciform hip-and-gable roofs (`cruciform_xieshan`).
- **Stone Arch Bridges**: Moat and inner canal crossings emit arched masonry spans (`bridgeStyle: "stone_arch"`) with stone parapets.

---

## 6. Strict Audit Codes & Repair Recipes

| Code | What Failed | Recommended Repair Op |
| --- | --- | --- |
| `YINGZAO_ODD_BAYS` | Even bay count or non-monotonic `mingJian > ciJian > shaoJian` | Verify `ancientStandards.enabled: true` and re-compile |
| `YINGZAO_CAI_GRADE_MATCH` | Imperial building > Grade 3 or residential < Grade 5 | `{"op":"set_ancient_standards","patch":{"imperialCaiGrade":1,"residentialCaiGrade":6}}` |
| `YINGZAO_COL_PROPORTION` | Column violates `柱高不过明间广` or slenderness `8..15` | Keep standard `ancientStandards` enabled |
| `YINGZAO_JUZHE_CONCAVE` | Roof purlins not strictly concave eave → ridge | `{"op":"set_ancient_standards","patch":{"juzheStrength":0.75}}` |
| `YINGZAO_SOUTH_FACING` | `< 85%` classical compounds south-facing | `{"op":"set_ancient_standards","patch":{"strictSouthFacing":true}}` |
| `FORTIFICATION_MOAT_BUFFER` | Wall lacks asymmetric batter, `horsePathWidth < 8m`, or missing barbicans | `{"op":"set_fortifications","patch":{"wallRadiusX":244,"wallRadiusZ":244,"moatWidth":22}}` |

### Agent CLI Verification & Tuning Recipe

```bash
# 1. Inspect city-wide Yingzao compliance
worldcraft inspect ancient.json --audit-yingzao

# 2. Inspect one classical building's exact Cai-Fen / bay / purlin numbers
worldcraft inspect ancient.json --building <buildingId>

# 3. Upgrade to Song Grade 1 Imperial Hall + semicircular barbicans + strict south-facing
worldcraft patch ancient.json --op '{"op":"set_ancient_standards","patch":{"dynasty":"song_yingzao","imperialCaiGrade":1,"juzheStrength":0.82,"dougongEnabled":true,"xumizuoEnabled":true,"barbicanEnabled":true,"barbicanShape":"semicircular","strictSouthFacing":true,"lifangWallEnabled":true}}' --out ancient.json

# 4. Run strict engineering validation
worldcraft validate ancient.json --strict
```
