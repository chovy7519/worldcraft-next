/**
 * Floating Bottom-Left 3D Selection Inspector Card (V3 《营造法式》 Telemetry Edition).
 *
 * Displays semantic & geometric telemetry for any clicked building, parcel, block,
 * landmark, or district — including 《营造法式》 `材等`/`面阔开间`/`屋顶举折`/`朝向礼制`
 * when inspecting classical Chinese architecture — with instant Lock/Unlock & Chat Focus.
 */
import { Building2, Compass, Lock, MapPin, MessageSquarePlus, Unlock, X } from 'lucide-react';
import {
  DISTRICT_STYLE_LABELS,
  ROAD_PATTERN_LABELS,
  type AncientDynasty,
  type LockTargetKind,
} from '../core/schema/worldSpec';
import type {
  BuildingSkylineTier,
  ClassicalRoofStyle,
  FacadeStyle,
} from '../core/schema/scene';
import { useStudioStore } from '../state/store';

export interface SelectionInspectorProps {
  onFocusChatForRegion: () => void;
}

const KIND_LABELS: Record<string, string> = {
  building: '建筑单体',
  parcel: '街区地块',
  block: '城市街区',
  district: '城市分区',
  landmark: '城市地标',
};

const TYPOLOGY_LABELS: Record<string, string> = {
  podium_tower: '裙房摩天塔',
  courtyard_block: '围合院落',
  pitched_old_town: '坡屋顶老街建筑',
  midrise_slab: '中层板式建筑',
  hillside_villa: '山地台地宅院',
  civic_landmark: '公共地标建筑',
  pagoda: '传统重檐古塔',
  siheyuan_compound: '中式四合院',
  imperial_hall: '古建重檐厅堂',
  coastal_skyscraper: '海滨摩天大厦',
  oceanfront_terrace: '海景退台公寓',
  slender_point_tower: '纤细点式塔楼',
  perimeter_courtyard: '围合院落街区',
  qilou_shophouse: '临街骑楼商铺',
  civic_pavilion: '公共文化展馆',
  mansion_multi_court: '多进大宅院',
  chicago_school_block: '芝加哥学派街墙楼',
  art_deco_setback: '装饰艺术退台摩天楼',
  miesian_plaza_tower: '密斯广场幕墙塔',
  bundled_tube_supertall: '束筒超高层地标',
};

const FACADE_STYLE_LABELS: Record<FacadeStyle, string> = {
  glass_curtain: '现代玻璃幕墙',
  stone_modern: '现代石材立面',
  plaster_timber: '抹灰木构老街',
  brick_courtyard: '红砖围合院落',
  warm_stucco: '暖色灰泥立面',
  civic_stone: '公共石材殿堂',
  coastal_glass: '海滨浅蓝幕墙',
  coastal_white_concrete: '海滨白混凝土',
  ancient_grey_brick: '古城青砖灰瓦',
  ancient_vermilion_wood: '朱红木构彩画',
  fortress_stone: '城防砖石垛口',
  bronze_curtain: '古铜金属幕墙',
  terracotta_brick: '陶土红砖立面',
  suzhou_white_plaster: '苏式粉墙黛瓦',
  warm_limestone: '暖色石灰岩',
  miesian_dark_steel: '密斯暗黑钢构幕墙',
  chicago_terracotta: '芝加哥陶土飘窗立面',
  art_deco_limestone: '装饰艺术凹槽石灰岩',
};

const SKYLINE_TIER_LABELS: Record<BuildingSkylineTier, string> = {
  landmark_tower: '地标塔楼',
  avenue_midrise: '干道中高层',
  streetwall: '连续街墙',
  low_civic: '低层公共',
  mansion: '多进大宅',
  shophouse: '前店后宅',
  courtyard: '合院民居',
};

const ERA_PALETTE_LABELS: Record<string, string> = {
  contemporary_coastal_glass: '当代海滨玻璃',
  anodized_bronze_tower: '现代古铜金属',
  modern_stone_highrise: '现代石材高层',
  art_deco_limestone_tower: '经典石灰岩塔楼',
  cerda_limestone_court: '塞尔达暖石合院',
  mediterranean_stucco_court: '地中海灰泥庭院',
  heritage_brick_court: '历史红砖围合院',
  contemporary_perimeter: '现代围合街区',
  terracotta_perimeter: '陶土砖围合街区',
  midrise_limestone_avenue: '干道石灰岩中层',
  midrise_modern_white: '现代白色中高层',
  midrise_stone_office: '现代石材办公',
  midrise_terracotta_loft: '陶土红砖街区',
  historic_brick_streetwall: '历史红砖街墙',
  limestone_commercial_arcade: '石灰岩商业骑楼',
  terracotta_retail_streetwall: '陶土商业街墙',
  heritage_timber_infill: '历史木构嵌合楼',
  limestone_coastal_terrace: '暖石海景退台',
  white_coastal_terrace: '纯白海景退台',
  coastal_terracotta_cottage: '海滨陶土红瓦屋',
  coastal_limestone_villa: '海滨暖石洋房',
  hillside_stucco_villa: '山地灰泥洋房',
  badaguan_red_tile_villa: '八大关红瓦洋楼',
  brick_courtyard_block: '红砖围合街区',
  stucco_midrise: '暖灰泥板式楼',
  traditional_pitched_old_town: '传统坡屋顶老街',
  sculptural_civic_pavilion: '现代公共展馆',
  signature_landmark: '城市标志地标',
  imperial_vermilion_hall: '官式朱红宫殿',
  imperial_quarter_courtyard: '皇城礼制院落',
  beijing_sanjin_mansion: '京师三进大宅',
  jiangnan_merchant_mansion: '江南徽商大宅',
  song_avenue_shophouse: '宋式临街铺面',
  jiangnan_water_shophouse: '江南水巷商铺',
  green_glaze_guildhall: '绿琉璃会馆殿堂',
  ward_temple_hall: '坊内庙宇厅堂',
  suzhou_white_plaster_canal: '苏式粉墙黛瓦',
  timber_hutong_house: '胡同木构民居',
  beijing_grey_brick_siheyuan: '北方青砖合院',
  beijing_grey_siheyuan: '北方青砖合院',
  willis_bundled_tube_steel: '威利斯束筒暗黑钢构',
  chicago_riverfront_supertall_glass: '芝加哥滨河超高层玻璃',
  chicago_bronze_supertall: '芝加哥古铜超高层',
  board_of_trade_art_deco: '芝加哥期货大厦装饰艺术',
  palmolive_limestone_deco: '帕尔默石灰岩装饰艺术',
  carbide_carbon_bronze_gold: '碳化大楼黑金装饰艺术',
  mies_federal_center_steel: '密斯联邦中心暗黑钢构',
  mies_bronze_plaza_prism: '密斯古铜广场方塔',
  chicago_modern_curtain_prism: '芝加哥现代滨水玻璃塔',
  sullivan_chicago_terracotta: '沙利文陶土芝加哥窗',
  burnham_limestone_block: '伯纳姆石灰岩街墙楼',
  monadnock_masonry_block: '莫纳德诺克砖石街墙',
  rookery_stone_block: '鲁克里暖石街墙楼',
};

const DYNASTY_LABELS: Record<AncientDynasty, string> = {
  song_yingzao: '宋《营造法式》',
  ming_qing: '明清官式',
};

const CLASSICAL_ROOF_LABELS: Record<ClassicalRoofStyle, string> = {
  double_wudian: '重檐庑殿',
  double_xieshan: '重檐歇山',
  wudian: '单檐庑殿',
  xieshan: '单檐歇山',
  xuanshan: '悬山顶',
  yingshan: '硬山顶',
  juanpeng: '卷棚顶',
  cruciform_xieshan: '十字脊歇山',
};

export function SelectionInspector({ onFocusChatForRegion }: SelectionInspectorProps) {
  const selection = useStudioStore((s) => s.selection);
  const spec = useStudioStore((s) => s.spec);
  const scene = useStudioStore((s) => s.scene);
  const setSelection = useStudioStore((s) => s.setSelection);
  const toggleLock = useStudioStore((s) => s.toggleLock);

  if (!selection) return null;

  const building =
    selection.kind === 'building'
      ? scene.buildings.find((b) => b.id === selection.id)
      : selection.kind === 'landmark'
        ? scene.buildings.find((b) => b.landmarkId === selection.id)
        : undefined;

  const parcel =
    selection.kind === 'parcel'
      ? scene.parcels.find((p) => p.id === selection.id)
      : building
        ? scene.parcels.find((p) => p.id === building.parcelId)
        : undefined;

  const landmark =
    selection.kind === 'landmark'
      ? spec.landmarks.find((l) => l.id === selection.id)
      : building?.landmarkId
        ? spec.landmarks.find((l) => l.id === building.landmarkId)
        : undefined;

  const resolvedDistrictId =
    selection.districtId ??
    building?.districtId ??
    parcel?.districtId ??
    landmark?.districtId ??
    (selection.kind === 'district' ? selection.id : undefined);

  const district = resolvedDistrictId
    ? spec.districts.find((d) => d.id === resolvedDistrictId)
    : undefined;

  const lockTargetKind: LockTargetKind = landmark ? 'landmark' : 'district';
  const lockTargetId = landmark ? landmark.id : district?.id ?? selection.id;
  const lockTargetLabel = landmark
    ? `地标「${landmark.name}」`
    : `分区「${district?.name ?? lockTargetId}」`;
  const isLocked = spec.locks.some((l) => l.entityId === lockTargetId);

  const elevation = parcel?.elevation ?? building?.center.y;
  const slopePct = parcel ? parcel.slope * 100 : undefined;
  const yz = building?.yingzao;

  return (
    <section className="selection-inspector" aria-label="选中区域属性">
      <div className="inspector-header">
        <div className="inspector-title-group">
          <span className="inspector-kind-pill">
            {selection.kind === 'building' ? <Building2 size={11} /> : <MapPin size={11} />}
            <span>{KIND_LABELS[selection.kind] ?? selection.kind}</span>
          </span>
          <h3 className="inspector-title">
            {landmark?.name ?? district?.name ?? selection.label ?? selection.id}
          </h3>
        </div>
        <button
          type="button"
          className="hud-icon-btn"
          onClick={() => setSelection(null)}
          aria-label="关闭检视卡"
        >
          <X size={13} />
        </button>
      </div>

      <div className="inspector-grid">
        {district && (
          <>
            <div className="inspector-metric">
              <span className="metric-label">所属分区</span>
              <span className="metric-value">{district.name}</span>
            </div>
            <div className="inspector-metric">
              <span className="metric-label">建筑风格</span>
              <span className="metric-value">{DISTRICT_STYLE_LABELS[district.style]}</span>
            </div>
            <div className="inspector-metric">
              <span className="metric-label">路网骨架</span>
              <span className="metric-value">{ROAD_PATTERN_LABELS[district.roadPattern]}</span>
            </div>
            <div className="inspector-metric">
              <span className="metric-label">分区层高</span>
              <span className="metric-value mono-num">
                {district.minFloors}–{district.maxFloors} F
              </span>
            </div>
          </>
        )}

        {building && (
          <>
            <div className="inspector-metric">
              <span className="metric-label">单体形态</span>
              <span className="metric-value">
                {TYPOLOGY_LABELS[building.typology] ?? building.typology} ·{' '}
                <b className="mono-num">{building.floors}F</b> ({Math.round(building.totalHeight)}m)
              </span>
            </div>
            <div className="inspector-metric">
              <span className="metric-label">立面材质</span>
              <span className="metric-value">
                {FACADE_STYLE_LABELS[building.facadeStyle] ?? building.facadeStyle}
              </span>
            </div>
            {building.skylineTier && (
              <div className="inspector-metric">
                <span className="metric-label">天际线层级</span>
                <span className="metric-value">
                  {SKYLINE_TIER_LABELS[building.skylineTier] ?? building.skylineTier}
                </span>
              </div>
            )}
            {building.eraPalette && (
              <div className="inspector-metric">
                <span className="metric-label">时代色板</span>
                <span className="metric-value">
                  {ERA_PALETTE_LABELS[building.eraPalette] ?? building.eraPalette}
                </span>
              </div>
            )}
          </>
        )}

        {elevation !== undefined && (
          <div className="inspector-metric">
            <span className="metric-label">高程 / 坡度</span>
            <span className="metric-value mono-num">
              {elevation.toFixed(1)}m
              {slopePct !== undefined ? ` · ${slopePct.toFixed(1)}%` : ''}
            </span>
          </div>
        )}

        {parcel && (
          <div className="inspector-metric">
            <span className="metric-label">临街面宽 / 面积</span>
            <span className="metric-value mono-num">
              {parcel.frontageWidth.toFixed(1)}m · {Math.round(parcel.area)}m²
            </span>
          </div>
        )}
      </div>

      {yz && (
        <div className="inspector-yingzao-box" aria-label="营造法式模数参数">
          <div className="inspector-yingzao-head">
            <span className="yingzao-title">
              <Compass size={11} />
              <span>《营造法式》模数</span>
            </span>
            <span className={`yingzao-facing-badge ${yz.southFacing ? 'is-south' : ''}`}>
              {yz.southFacing ? '坐北朝南' : '非正南向'}
            </span>
          </div>
          <div className="yingzao-grid">
            <div className="inspector-metric">
              <span className="metric-label">材等 / 时代</span>
              <span className="metric-value">
                <b className="mono-num">第{yz.caiGrade}等材</b> · {DYNASTY_LABELS[yz.dynasty]}
              </span>
            </div>
            <div className="inspector-metric">
              <span className="metric-label">面阔开间</span>
              <span className="metric-value mono-num">
                {yz.bays}间 · 明间 {yz.mingJian.toFixed(1)}m
              </span>
            </div>
            <div className="inspector-metric">
              <span className="metric-label">屋顶形制</span>
              <span className="metric-value">
                {CLASSICAL_ROOF_LABELS[yz.roofStyle] ?? yz.roofStyle}
              </span>
            </div>
            <div className="inspector-metric">
              <span className="metric-label">举折 / 出檐</span>
              <span className="metric-value mono-num">
                {yz.juzheRatio.toFixed(2)} · 檐 {yz.eaveOverhang.toFixed(1)}m
              </span>
            </div>
          </div>
        </div>
      )}

      <div className="inspector-actions">
        <button
          type="button"
          className={`inspector-lock-btn ${isLocked ? 'is-locked' : ''}`}
          onClick={() => toggleLock(lockTargetKind, lockTargetId, `保护${lockTargetLabel}`)}
          title={isLocked ? `解除锁定 ${lockTargetLabel}` : `锁定 ${lockTargetLabel}，防止对话误改`}
        >
          {isLocked ? <Lock size={13} /> : <Unlock size={13} />}
          <span>{isLocked ? '已锁定 · 点击解锁' : `锁定此${landmark ? '地标' : '分区'}`}</span>
        </button>

        <button type="button" className="inspector-chat-btn" onClick={onFocusChatForRegion}>
          <MessageSquarePlus size={13} />
          <span>对话修改此区域</span>
        </button>
      </div>
    </section>
  );
}
