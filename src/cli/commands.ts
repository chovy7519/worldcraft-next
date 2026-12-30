/**
 * WorldCraft Next — First-Class Agent CLI Command Engine (V4 Urban Grids, Yingzao Fashi & CS2 Engineering).
 *
 * JSON-first, deterministic stdout, zero interactive prompts, semantic exit codes:
 *   0 = success
 *   1 = validation / usage / IO / schema error
 *   2 = transactional lock conflict (ENTITY_LOCKED) — never overwrites output file
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GRID_ARCHETYPES_SCHEMA_VERSION,
  GRID_ARCHETYPE_IDS,
  GRID_ARCHETYPE_LIST,
  getGridArchetype,
} from '../core/data/gridArchetypes';
import {
  DEFAULT_LLM_MODEL,
  applyTransactionalPatch,
  buildSpatialSummary,
  executeCityChatTurn,
  parseOfflineIntent,
  type LlmConfig,
  type SelectedContext,
} from '../core/llm';
import { compileCity } from '../core/pcg/compile';
import type { CityScene } from '../core/schema/scene';
import {
  ATMOSPHERE_LABELS,
  AtmosphereSchema,
  DISTRICT_STYLE_LABELS,
  PatchOpSchema,
  ROAD_PATTERN_LABELS,
  WORLD_PRESETS,
  WORLD_PRESET_LIST,
  WORLD_SPEC_VERSION,
  WorldSpecSchema,
  type PatchOp,
  type WorldPresetId,
  type WorldSpec,
} from '../core/schema/worldSpec';
import { getBoolFlag, getStringFlag, parseArgv, type ArgSchema } from './args';
import {
  buildMorphologyAudit,
  buildRoadsAudit,
  buildYingzaoAudit,
  inspectBuildingDetail,
  inspectIntersectionDetail,
} from './audit';
import { buildSchemaContract, type SchemaTarget } from './schemaDoc';

export const CLI_VERSION = '0.4.0';

export const PRESET_ALIASES: Record<string, WorldPresetId> = {
  chicago_loop: 'modern_coastal_city',
};

function resolvePresetId(raw: string): { id: WorldPresetId; alias?: string } | null {
  if (raw in WORLD_PRESETS) return { id: raw as WorldPresetId };
  const normalized = raw.trim().toLowerCase();
  if (normalized in WORLD_PRESETS) return { id: normalized as WorldPresetId };
  if (normalized in PRESET_ALIASES) {
    return { id: PRESET_ALIASES[normalized], alias: normalized };
  }
  return null;
}

export interface GlbExportOptions {
  embedCameras?: boolean;
}

export interface GlbExportSummary {
  buffer: ArrayBuffer;
  bytes: number;
  meshes: number;
  triangles: number;
  cameras?: number;
}

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd: string;
  env: Record<string, string | undefined>;
  exportGlb?: (scene: CityScene, options?: GlbExportOptions) => Promise<GlbExportSummary>;
}

function defaultIo(): CliIo {
  return {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    cwd: process.cwd(),
    env: process.env,
  };
}

/** Locates the worldcraft-next repository root whether running from `dist-cli/` or `src/cli/`. */
export function resolveRepoRoot(fallbackCwd: string = process.cwd()): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, '..'),
    resolve(here, '../..'),
    resolve(here, '../../..'),
    resolve(fallbackCwd),
  ];
  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'skills', 'worldcraft-city', 'SKILL.md'))) {
      return dir;
    }
  }
  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'package.json'))) {
      return dir;
    }
  }
  return resolve(fallbackCwd);
}

function writeJson(io: CliIo, payload: unknown): void {
  io.stdout(`${JSON.stringify(payload, null, 2)}\n`);
}

function writeError(
  io: CliIo,
  human: boolean,
  exitCode: 1 | 2,
  payload: Record<string, unknown>,
  humanMessage: string,
): number {
  if (human) {
    io.stderr(`Error: ${humanMessage}\n`);
  } else {
    writeJson(io, { ok: false, exitCode, ...payload });
  }
  return exitCode;
}

function ensureParentDir(filePath: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
}

function readSpecFile(
  filePath: string,
):
  | { ok: true; spec: WorldSpec; resolvedPath: string }
  | { ok: false; code: string; message: string; issues?: Array<{ path: string; message: string }> } {
  const resolvedPath = filePath;
  if (!existsSync(resolvedPath)) {
    return {
      ok: false,
      code: 'FILE_NOT_FOUND',
      message: `Spec file not found: ${resolvedPath}`,
    };
  }
  let rawText: string;
  try {
    rawText = readFileSync(resolvedPath, 'utf8');
  } catch (err) {
    return {
      ok: false,
      code: 'FILE_READ_ERROR',
      message: `Failed to read spec file "${resolvedPath}": ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch (err) {
    return {
      ok: false,
      code: 'INVALID_JSON',
      message: `Invalid JSON in "${resolvedPath}": ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const validated = WorldSpecSchema.safeParse(parsedJson);
  if (!validated.success) {
    return {
      ok: false,
      code: 'SCHEMA_INVALID',
      message: `WorldSpec validation failed with ${validated.error.issues.length} issue(s)`,
      issues: validated.error.issues.map((issue) => ({
        path: issue.path.join('.') || 'root',
        message: issue.message,
      })),
    };
  }
  return { ok: true, spec: validated.data, resolvedPath };
}

function describePresetFeatures(spec: WorldSpec): string[] {
  const features: string[] = [];
  if (spec.geography.cityLayoutMode) {
    features.push(`layout(${spec.geography.cityLayoutMode})`);
  }
  if (spec.geography.coast?.enabled) {
    const c = spec.geography.coast;
    const extras: string[] = [];
    if (c.beachWidth > 0) extras.push(`beach ${c.beachWidth}m`);
    if (c.hasSeawall) extras.push('seawall');
    if (c.hasMarina) extras.push('yacht marina');
    features.push(`coast(${c.side}${extras.length ? `: ${extras.join(', ')}` : ''})`);
  }
  if (spec.geography.elevatedLoop?.enabled) {
    features.push(`elevatedLoop("L" rail, clearance ${spec.geography.elevatedLoop.clearanceY}m)`);
  }
  if (spec.geography.fortifications?.enabled) {
    const f = spec.geography.fortifications;
    const barb = spec.ancientStandards?.barbicanEnabled !== false ? ', barbicans' : '';
    const lifang = spec.ancientStandards?.lifangWallEnabled !== false ? ', lifang' : '';
    features.push(
      `fortifications(${f.gates.length} gates, wall ${f.wallHeight}m, moat ${f.moatWidth}m${barb}${lifang})`,
    );
  }
  if (spec.geography.expressway?.enabled) {
    const e = spec.geography.expressway;
    const ramps = spec.roadEngineering?.expresswayRamps !== false ? ', ramps' : '';
    features.push(`expressway(${e.style}, ${e.lanes}-lane${e.elevated ? ' elevated' : ''}${ramps})`);
  }
  if (spec.ancientStandards?.enabled) {
    const a = spec.ancientStandards;
    features.push(
      `yingzao(${a.dynasty}, imperial G${a.imperialCaiGrade}, residential G${a.residentialCaiGrade})`,
    );
  }
  if (spec.roadEngineering) {
    const re = spec.roadEngineering;
    const flags: string[] = ['fillets'];
    if (re.roundaboutEnabled) flags.push('roundabouts');
    if (re.roadGradingCutFill) flags.push('grading');
    features.push(`roadEng(${flags.join(', ')})`);
  }
  if (spec.morphology) {
    const m = spec.morphology;
    features.push(
      `morphology(${m.archetypeId ?? 'custom'}, skyline=${m.skylineContrast}, void=${m.voidRatio}, sep=${m.towerSeparationM}m)`,
    );
  }
  if (spec.geography.river.enabled) {
    const r = spec.geography.river;
    const branch = r.branchMode === 'chicago_y' ? 'chicago_y, ' : '';
    features.push(`river(${branch}${r.width}m wide, ${r.bridges} bridges)`);
  }
  features.push(
    `terrain(relief ${spec.geography.relief}m, hilliness ${spec.geography.hilliness})`,
  );
  const styles = Array.from(new Set(spec.districts.map((d) => d.style)));
  features.push(`styles(${styles.join(', ')})`);
  return features;
}

function resolveSelectionContext(
  spec: WorldSpec,
  selectionId: string | undefined,
  scene?: CityScene,
): SelectedContext | null {
  if (!selectionId) return null;
  const trimmed = selectionId.trim();
  if (!trimmed) return null;

  const district = spec.districts.find((d) => d.id === trimmed);
  if (district) {
    return {
      kind: 'district',
      id: district.id,
      districtId: district.id,
      label: district.name,
    };
  }

  const landmark = spec.landmarks.find((l) => l.id === trimmed);
  if (landmark) {
    return {
      kind: 'landmark',
      id: landmark.id,
      ...(landmark.districtId ? { districtId: landmark.districtId } : {}),
      label: landmark.name,
    };
  }

  if (scene) {
    const building = scene.buildings.find((b) => b.id === trimmed);
    if (building) {
      return {
        kind: 'building',
        id: building.id,
        districtId: building.districtId,
      };
    }
    const parcel = scene.parcels.find((p) => p.id === trimmed);
    if (parcel) {
      return {
        kind: 'parcel',
        id: parcel.id,
        districtId: parcel.districtId,
      };
    }
    const block = scene.blocks.find((b) => b.id === trimmed);
    if (block) {
      return {
        kind: 'block',
        id: block.id,
        districtId: block.districtId,
      };
    }
  }

  return {
    kind: 'district',
    id: trimmed,
    districtId: trimmed,
  };
}

function detectFallbackPresetFromPrompt(prompt: string): WorldPresetId | null {
  if (/中式古城|中国古城|古代城池|长安|平遥|古都|帝都|chinese[\s_-]*ancient/i.test(prompt)) {
    return 'chinese_ancient_city';
  }
  if (/芝加哥|卢普区|密歇根湖|威利斯|现代海滨|海滨城市|天际线|海湾城市|游艇港湾|chicago[\s_-]*loop|modern[\s_-]*coastal/i.test(prompt)) {
    return 'modern_coastal_city';
  }
  if (/滨海未来|未来城|coastal[\s_-]*future/i.test(prompt)) {
    return 'coastal_future_city';
  }
  if (/山谷古镇|古镇|valley[\s_-]*ancient/i.test(prompt)) {
    return 'valley_ancient_town';
  }
  if (/滨江山城|山城|binjiang/i.test(prompt)) {
    return 'binjiang_mountain_city';
  }
  return null;
}

function collectSuggestedOps(issues: ReadonlyArray<{ suggestedOps?: PatchOp[] }>): PatchOp[] {
  const out: PatchOp[] = [];
  const seen = new Set<string>();
  for (const issue of issues) {
    if (!issue.suggestedOps) continue;
    for (const op of issue.suggestedOps) {
      const key = JSON.stringify(op);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(op);
      }
    }
  }
  return out;
}

function buildRootHelp(): string {
  return `WorldCraft Next CLI v${CLI_VERSION} — Agent-First Procedural 2.5D/3D City Engine (WorldSpec v${WORLD_SPEC_VERSION})

Usage:
  worldcraft <command> [options]

Commands:
  presets                 List all 5 city presets with features, size, and atmosphere
  archetypes              List all 12 Busquets Urban Grid archetypes (or inspect one via --id <id>)
  init                    Create a validated WorldSpec JSON file from preset or prompt
  inspect <spec.json>     Compile city and emit telemetry, micro-details, or Yingzao/Road/Morphology audits
  patch <spec.json>       Apply transactional PatchOps (19 ops) or natural-language edits (strict lock rollback)
  generate <spec.json>    Compile CityScene and export scene JSON, camera presets, and/or headless binary GLB
  validate <spec.json>    Validate WorldSpec schema and compiled spatial/engineering/morphology invariants (--strict)
  schema                  Emit machine-readable WorldSpec, 19 PatchOp & 17 strict audit JSON Schema catalog
  skill-path              Print absolute path to skills/worldcraft-city/SKILL.md

Global Options:
  --json                  Emit deterministic JSON to stdout (default for data commands)
  --human                 Emit concise human-readable text output
  -h, --help              Show help for CLI or a specific subcommand
  -v, --version           Print CLI version

Exit Codes:
  0  Success
  1  Usage, IO, schema validation, or scene validation error
  2  Transactional lock conflict (ENTITY_LOCKED) — output file NOT modified

Examples:
  worldcraft presets
  worldcraft archetypes
  worldcraft archetypes --id vancouver_false_creek
  worldcraft init --preset chicago_loop --out chicago.json
  worldcraft inspect chicago.json --audit-morphology
  worldcraft inspect chicago.json --audit-roads
  worldcraft inspect ancient.json --audit-yingzao
  worldcraft validate chicago.json --strict
  worldcraft generate chicago.json --out-glb chicago.glb --embed-cameras --camera-presets-out cameras.json
`;
}

function buildCommandHelp(cmd: string): string | null {
  switch (cmd) {
    case 'presets':
      return `Usage: worldcraft presets [--json] [--human]

List all 5 built-in WorldCraft presets (modern_coastal_city [alias: chicago_loop],
chinese_ancient_city, binjiang_mountain_city, valley_ancient_town, coastal_future_city)
with metadata and highlights.
`;
    case 'archetypes':
      return `Usage: worldcraft archetypes [--id <archetypeId>] [--json] [--human]

List all 12 canonical Joan Busquets / Dingliang Yang Urban Grid archetypes from the
Urban Grids Knowledge Base (grid-archetypes.json), or inspect one archetype's full
quantitative profile (blockSizeM, streetWidthM, parcelGrainM, figureGroundCoverage,
heightDistribution, typologyMix, materialPaletteMix, voidStrategy).

Options:
  --id <archetypeId>      Print the complete quantitative profile for one archetype
  --json / --human        Output format (default: JSON)
`;
    case 'init':
      return `Usage: worldcraft init [--preset <id>] [--seed <n>] [--prompt <text>] [--atmosphere day|golden|night] [--name <str>] --out <spec.json> [--json] [--human]

Create a schema-validated WorldSpec JSON file.
Defaults to --preset modern_coastal_city when neither --preset nor --prompt selects another city.

Options:
  --preset <id>           Preset ID (modern_coastal_city [alias: chicago_loop] | chinese_ancient_city | binjiang_mountain_city | valley_ancient_town | coastal_future_city)
  --prompt <text>         Initialize directly from Chinese/English description via offline intent parser
  --seed <n>              Override deterministic PRNG seed (integer 1..999999999)
  --atmosphere <mode>     Override atmosphere (day | golden | night)
  --name <str>            Override city display name (1..80 chars)
  --out <spec.json>       (Required) Output WorldSpec JSON file path
  --json / --human        Output format (default: JSON)
`;
    case 'inspect':
      return `Usage: worldcraft inspect <spec.json> [--selection <id>] [--intersection <id>] [--building <id>] [--audit-yingzao] [--audit-roads] [--audit-morphology] [--json] [--human]

Compile <spec.json> and report structured city telemetry, single-entity micro-inspection,
or classical 《营造法式》 / CS2 municipal road / Busquets Urban Grids morphology audits.

Options:
  --selection <id>        Focus spatialSummary on a specific district, landmark, block, parcel, or building ID
  --intersection <id>     Emit micro-telemetry for one intersection (arms, curbArcs, trimBack, crosswalks, stopLines, laneArrows, roundabout)
  --building <id>         Emit micro-telemetry for one building (footprint, plinths, skylineTier, eraPalette, Yingzao Cai-Fen/bay/purlin data, parts, hardscape, lock)
  --audit-yingzao         Emit city-wide 《营造法式》 & fortification compliance audit
  --audit-roads           Emit city-wide CS2 filleted intersections, roundabouts, ramps, retaining walls & hardscape audit
  --audit-morphology      Emit city-wide & per-district Busquets Urban Grids anti-monotony audit (frontage CV, height CV, p90/median, H_typo, facade diversity, coverage, pocket parks, tower separation, coastal step-up, ancient roles)
  --json / --human        Output format (default: JSON)
`;
    case 'patch':
      return `Usage: worldcraft patch <spec.json> (--op <json> | --ops <json-array> | --ops-file <path> | --prompt <text>) [--selection <id>] [--llm] [--out <next.json>] [--dry-run] [--json] [--human]

Apply transactional semantic patches (all 19 PatchOps incl. set_morphology) to <spec.json>.
Enforces entity locks strictly: on ENTITY_LOCKED conflict, rolls back completely, NEVER modifies --out,
prints conflict JSON, and exits with code 2.

Patch Input (exactly one required):
  --op <json>             Single PatchOp JSON object
  --ops <json-array>      JSON array of PatchOp objects (or {"ops":[...]})
  --ops-file <path>       Path to JSON file containing PatchOp, PatchOp[], or {"ops":[...]}
  --prompt <text>         Natural-language edit (offline parser by default; live LLM with --llm)

Options:
  --selection <id>        Ground deictic prompts ("这里/当前分区") to this district/entity ID
  --llm                   Use live OpenAI-compatible LLM (reads OPENAI_API_KEY, OPENAI_BASE_URL, OPENAI_MODEL, or WORLDCRAFT_PROXY_URL)
  --out <next.json>       Destination file path (defaults to overwriting <spec.json> unless --dry-run)
  --dry-run               Validate and preview patch without writing any file
  --json / --human        Output format (default: JSON)
`;
    case 'generate':
      return `Usage: worldcraft generate <spec.json> [--out-scene <scene.json>] [--out-glb <city.glb>] [--embed-cameras | --no-embed-cameras] [--camera-presets-out <cameras.json>] [--json] [--human]

Compile full 2.5D CityScene and optionally write scene JSON, showcase camera presets JSON,
and/or headless PBR binary GLB (with embedded glTF 2.0 cameras[] by default).

Options:
  --out-scene <file>          Write compiled CityScene JSON to <file>
  --out-glb <file>            Build headless Three.js scene and write glTF 2.0 binary (.glb) to <file>
  --embed-cameras             Embed scene.cameraPresets into glTF 2.0 cameras[] (default: true)
  --no-embed-cameras          Exclude preset cameras from exported .glb
  --camera-presets-out <file> Write deterministic camera presets JSON to <file>
  --json / --human            Output format (default: JSON)
`;
    case 'validate':
      return `Usage: worldcraft validate <spec.json> [--strict] [--json] [--human]

Run WorldSpecSchema validation, full 2.5D city compilation, and validateCityScene invariant checks.
Exits 0 if zero errors; exits 1 if schema or geometry errors are detected.

Options:
  --strict                Enable all 17 strict V3/V4 《营造法式》, CS2 road & Urban Grids morphology gates with suggestedOps[] repair hints
  --json / --human        Output format (default: JSON)
`;
    case 'schema':
      return `Usage: worldcraft schema [--target spec|patch|audit|all] [--json]

Emit machine-readable JSON Schema & contract catalog for WorldSpec v${WORLD_SPEC_VERSION},
all 19 PatchOp types with examples, all 17 strict audit codes, all 12 Busquets archetypes,
enum lists, coordinate conventions, and exit codes.
`;
    case 'skill-path':
      return `Usage: worldcraft skill-path [--json]

Print the absolute path to skills/worldcraft-city/SKILL.md.
`;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Subcommand Implementations
// ---------------------------------------------------------------------------

function cmdPresets(argv: ReadonlyArray<string>, io: CliIo): number {
  const schema: ArgSchema = {
    booleans: new Set(['json', 'human', 'help']),
    values: new Set(),
    aliases: { h: 'help' },
  };
  const parsed = parseArgv(argv, schema);
  if (getBoolFlag(parsed.flags, 'help')) {
    io.stdout(buildCommandHelp('presets')!);
    return 0;
  }
  const human = getBoolFlag(parsed.flags, 'human') && !getBoolFlag(parsed.flags, 'json');
  if (parsed.errors.length > 0) {
    return writeError(io, human, 1, { command: 'presets', code: 'USAGE_ERROR', error: parsed.errors.join('; ') }, parsed.errors.join('; '));
  }

  const presets = WORLD_PRESET_LIST.map(({ id, spec }) => ({
    id,
    aliases: id === 'modern_coastal_city' ? ['chicago_loop'] : [],
    name: spec.name,
    isDefault: id === 'modern_coastal_city',
    cityLayoutMode: spec.geography.cityLayoutMode ?? null,
    atmosphere: spec.atmosphere,
    atmosphereLabel: ATMOSPHERE_LABELS[spec.atmosphere],
    size: spec.size,
    seed: spec.seed,
    districtCount: spec.districts.length,
    landmarkCount: spec.landmarks.length,
    lockCount: spec.locks.length,
    features: describePresetFeatures(spec),
    districts: spec.districts.map((d) => ({
      id: d.id,
      name: d.name,
      style: d.style,
      roadPattern: d.roadPattern,
      ...(d.archetypeId ? { archetypeId: d.archetypeId } : {}),
      floors: [d.minFloors, d.maxFloors],
    })),
  }));

  if (human) {
    const lines = ['WorldCraft Next Presets:'];
    for (const p of presets) {
      const tags: string[] = [];
      if (p.isDefault) tags.push('default');
      if (p.aliases.length > 0) tags.push(`alias: ${p.aliases.join(', ')}`);
      const tagStr = tags.length > 0 ? ` [${tags.join(', ')}]` : '';
      lines.push(
        `  - ${p.id}「${p.name}」${tagStr} | ${p.size}m | ${p.atmosphere} | seed=${p.seed}`,
      );
      lines.push(`      ${p.features.join(' | ')}`);
    }
    io.stdout(`${lines.join('\n')}\n`);
    return 0;
  }

  writeJson(io, {
    ok: true,
    command: 'presets',
    count: presets.length,
    presets,
  });
  return 0;
}

function cmdArchetypes(argv: ReadonlyArray<string>, io: CliIo): number {
  const schema: ArgSchema = {
    booleans: new Set(['json', 'human', 'help']),
    values: new Set(['id']),
    aliases: { h: 'help' },
  };
  const parsed = parseArgv(argv, schema);
  if (getBoolFlag(parsed.flags, 'help')) {
    io.stdout(buildCommandHelp('archetypes')!);
    return 0;
  }
  const human = getBoolFlag(parsed.flags, 'human') && !getBoolFlag(parsed.flags, 'json');
  if (parsed.errors.length > 0) {
    return writeError(io, human, 1, { command: 'archetypes', code: 'USAGE_ERROR', error: parsed.errors.join('; ') }, parsed.errors.join('; '));
  }

  const targetId = getStringFlag(parsed.flags, 'id') ?? parsed.positionals[0];
  if (targetId !== undefined) {
    const profile = getGridArchetype(targetId);
    if (!profile) {
      return writeError(
        io,
        human,
        1,
        {
          command: 'archetypes',
          code: 'UNKNOWN_ARCHETYPE',
          error: `Unknown archetype "${targetId}". Valid IDs: ${GRID_ARCHETYPE_IDS.join(', ')}`,
          validArchetypes: [...GRID_ARCHETYPE_IDS],
        },
        `Unknown archetype "${targetId}". Valid IDs: ${GRID_ARCHETYPE_IDS.join(', ')}`,
      );
    }

    if (human) {
      const lines = [
        `${profile.id} — ${profile.name} (${profile.region} | ${profile.category})`,
        `  Block: ${profile.blockSizeM.widthTypical}×${profile.blockSizeM.depthTypical}m | Coverage: ${(profile.figureGroundCoverage.target * 100).toFixed(0)}% (${(profile.figureGroundCoverage.min * 100).toFixed(0)}–${(profile.figureGroundCoverage.max * 100).toFixed(0)}%)`,
        `  Heights: streetwall ${profile.heightDistribution.streetwallFloors}F, median ${profile.heightDistribution.medianFloors}F, p90 ${profile.heightDistribution.p90Floors}F, peak ${profile.heightDistribution.peakFloors}F (targetCV=${profile.heightDistribution.targetHeightCV})`,
        `  Typologies: ${Object.entries(profile.typologyMix).map(([k, v]) => `${k}=${Math.round(v * 100)}%`).join(', ')}`,
        `  Materials: ${Object.entries(profile.materialPaletteMix).map(([k, v]) => `${k}=${Math.round(v * 100)}%`).join(', ')}`,
      ];
      io.stdout(`${lines.join('\n')}\n`);
      return 0;
    }

    writeJson(io, {
      ok: true,
      command: 'archetypes',
      schemaVersion: GRID_ARCHETYPES_SCHEMA_VERSION,
      archetype: profile,
    });
    return 0;
  }

  const summaries = GRID_ARCHETYPE_LIST.map((a) => ({
    id: a.id,
    name: a.name,
    region: a.region,
    category: a.category,
    blockSizeM: {
      typical: [a.blockSizeM.widthTypical, a.blockSizeM.depthTypical],
      shapeNote: a.blockSizeM.shapeNote,
    },
    streetWidthM: a.streetWidthM,
    parcelGrainM: a.parcelGrainM,
    lotConsolidationProb: a.lotConsolidationProb,
    figureGroundCoverage: a.figureGroundCoverage,
    heightDistribution: a.heightDistribution,
    typologyCount: Object.keys(a.typologyMix).length,
    materialCount: Object.keys(a.materialPaletteMix).length,
    voidStrategy: a.voidStrategy,
  }));

  if (human) {
    const lines = [`Busquets Urban Grid Archetypes (${summaries.length}):`];
    for (const a of summaries) {
      lines.push(
        `  - ${a.id} (${a.name}) | ${a.region} | block ${a.blockSizeM.typical[0]}×${a.blockSizeM.typical[1]}m | cov ${(a.figureGroundCoverage.target * 100).toFixed(0)}% | ${a.heightDistribution.streetwallFloors}–${a.heightDistribution.peakFloors}F`,
      );
    }
    io.stdout(`${lines.join('\n')}\n`);
    return 0;
  }

  writeJson(io, {
    ok: true,
    command: 'archetypes',
    schemaVersion: GRID_ARCHETYPES_SCHEMA_VERSION,
    count: summaries.length,
    archetypes: summaries,
  });
  return 0;
}

function cmdInit(argv: ReadonlyArray<string>, io: CliIo): number {
  const schema: ArgSchema = {
    booleans: new Set(['json', 'human', 'help']),
    values: new Set(['preset', 'seed', 'prompt', 'atmosphere', 'name', 'out']),
    aliases: { h: 'help', o: 'out', p: 'preset' },
  };
  const parsed = parseArgv(argv, schema);
  if (getBoolFlag(parsed.flags, 'help')) {
    io.stdout(buildCommandHelp('init')!);
    return 0;
  }
  const human = getBoolFlag(parsed.flags, 'human') && !getBoolFlag(parsed.flags, 'json');
  if (parsed.errors.length > 0) {
    return writeError(io, human, 1, { command: 'init', code: 'USAGE_ERROR', error: parsed.errors.join('; ') }, parsed.errors.join('; '));
  }

  const outRaw = getStringFlag(parsed.flags, 'out');
  if (!outRaw) {
    return writeError(
      io,
      human,
      1,
      { command: 'init', code: 'MISSING_OUT', error: 'Missing required --out <spec.json> option' },
      'Missing required --out <spec.json> option',
    );
  }

  const presetRaw = getStringFlag(parsed.flags, 'preset');
  const promptRaw = getStringFlag(parsed.flags, 'prompt');
  const seedRaw = getStringFlag(parsed.flags, 'seed');
  const atmosphereRaw = getStringFlag(parsed.flags, 'atmosphere');
  const nameRaw = getStringFlag(parsed.flags, 'name');

  let presetId: WorldPresetId = 'modern_coastal_city';
  let presetAliasUsed: string | undefined;
  if (presetRaw !== undefined) {
    const resolvedPreset = resolvePresetId(presetRaw);
    if (!resolvedPreset) {
      const valid = [...Object.keys(WORLD_PRESETS), ...Object.keys(PRESET_ALIASES)].join(', ');
      return writeError(
        io,
        human,
        1,
        {
          command: 'init',
          code: 'UNKNOWN_PRESET',
          error: `Unknown preset "${presetRaw}". Valid presets/aliases: ${valid}`,
          validPresets: Object.keys(WORLD_PRESETS),
          validAliases: { ...PRESET_ALIASES },
        },
        `Unknown preset "${presetRaw}". Valid presets/aliases: ${valid}`,
      );
    }
    presetId = resolvedPreset.id;
    presetAliasUsed = resolvedPreset.alias;
  }

  let spec: WorldSpec = structuredClone(WORLD_PRESETS[presetId]);
  let promptSummary: string | undefined;

  if (promptRaw && promptRaw.trim().length > 0) {
    const intent = parseOfflineIntent(promptRaw.trim(), spec);
    if (intent.mode === 'replace_spec' && intent.nextSpec) {
      spec = structuredClone(intent.nextSpec);
      promptSummary = intent.summary;
    } else if (intent.ops.length > 0) {
      if (presetRaw === undefined) {
        const fallbackPreset = detectFallbackPresetFromPrompt(promptRaw);
        if (fallbackPreset && fallbackPreset !== presetId) {
          presetId = fallbackPreset;
          spec = structuredClone(WORLD_PRESETS[presetId]);
        }
      }
      const patched = applyTransactionalPatch(spec, intent.ops);
      if (!patched.ok) {
        const hasLockConflict = patched.conflicts.some((c) => c.code === 'ENTITY_LOCKED');
        const msg = patched.conflicts.map((c) => c.message).join('; ');
        return writeError(
          io,
          human,
          hasLockConflict ? 2 : 1,
          {
            command: 'init',
            code: hasLockConflict ? 'ENTITY_LOCKED' : (patched.conflicts[0]?.code ?? 'PATCH_FAILED'),
            error: msg,
            conflicts: patched.conflicts,
          },
          msg,
        );
      }
      spec = patched.spec;
      promptSummary = patched.diffSummary.join('；') || intent.summary;
    } else if (presetRaw === undefined) {
      const fallbackPreset = detectFallbackPresetFromPrompt(promptRaw);
      if (fallbackPreset) {
        presetId = fallbackPreset;
        spec = structuredClone(WORLD_PRESETS[presetId]);
        promptSummary = `按预设「${spec.name}」初始化城市`;
      } else {
        promptSummary = intent.summary;
      }
    } else {
      promptSummary = intent.summary;
    }
  }

  if (seedRaw !== undefined) {
    const seedNum = Number(seedRaw);
    if (!Number.isInteger(seedNum) || seedNum < 1 || seedNum > 999_999_999) {
      return writeError(
        io,
        human,
        1,
        { command: 'init', code: 'INVALID_SEED', error: `Invalid --seed "${seedRaw}": must be an integer between 1 and 999999999` },
        `Invalid --seed "${seedRaw}": must be an integer between 1 and 999999999`,
      );
    }
    spec = { ...spec, seed: seedNum };
  }

  if (atmosphereRaw !== undefined) {
    const atmCheck = AtmosphereSchema.safeParse(atmosphereRaw);
    if (!atmCheck.success) {
      return writeError(
        io,
        human,
        1,
        {
          command: 'init',
          code: 'INVALID_ATMOSPHERE',
          error: `Invalid --atmosphere "${atmosphereRaw}": expected day | golden | night`,
        },
        `Invalid --atmosphere "${atmosphereRaw}": expected day | golden | night`,
      );
    }
    spec = { ...spec, atmosphere: atmCheck.data };
  }

  if (nameRaw !== undefined) {
    const trimmedName = nameRaw.trim();
    if (trimmedName.length < 1 || trimmedName.length > 80) {
      return writeError(
        io,
        human,
        1,
        { command: 'init', code: 'INVALID_NAME', error: 'Invalid --name: must be 1..80 characters' },
        'Invalid --name: must be 1..80 characters',
      );
    }
    spec = { ...spec, name: trimmedName };
  }

  const validated = WorldSpecSchema.safeParse(spec);
  if (!validated.success) {
    return writeError(
      io,
      human,
      1,
      {
        command: 'init',
        code: 'SCHEMA_INVALID',
        error: 'Initialized WorldSpec failed schema validation',
        issues: validated.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
      'Initialized WorldSpec failed schema validation',
    );
  }

  const outPath = resolve(io.cwd, outRaw);
  try {
    ensureParentDir(outPath);
    writeFileSync(outPath, `${JSON.stringify(validated.data, null, 2)}\n`, 'utf8');
  } catch (err) {
    return writeError(
      io,
      human,
      1,
      {
        command: 'init',
        code: 'FILE_WRITE_ERROR',
        error: `Failed to write "${outPath}": ${err instanceof Error ? err.message : String(err)}`,
      },
      `Failed to write "${outPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const finalSpec = validated.data;
  if (human) {
    io.stdout(
      `Initialized "${finalSpec.name}" (${finalSpec.size}m, seed=${finalSpec.seed}, atmosphere=${finalSpec.atmosphere}) -> ${outPath}\n`,
    );
    return 0;
  }

  writeJson(io, {
    ok: true,
    command: 'init',
    outPath,
    preset: presetId,
    ...(presetAliasUsed ? { presetAlias: presetAliasUsed } : {}),
    ...(promptSummary ? { promptSummary } : {}),
    spec: {
      version: finalSpec.version,
      name: finalSpec.name,
      seed: finalSpec.seed,
      size: finalSpec.size,
      atmosphere: finalSpec.atmosphere,
      districts: finalSpec.districts.length,
      landmarks: finalSpec.landmarks.length,
      locks: finalSpec.locks.length,
    },
  });
  return 0;
}

function cmdInspect(argv: ReadonlyArray<string>, io: CliIo): number {
  const schema: ArgSchema = {
    booleans: new Set(['json', 'human', 'help', 'audit-yingzao', 'audit-roads', 'audit-morphology']),
    values: new Set(['selection', 'intersection', 'building']),
    aliases: { h: 'help', s: 'selection' },
  };
  const parsed = parseArgv(argv, schema);
  if (getBoolFlag(parsed.flags, 'help')) {
    io.stdout(buildCommandHelp('inspect')!);
    return 0;
  }
  const human = getBoolFlag(parsed.flags, 'human') && !getBoolFlag(parsed.flags, 'json');
  if (parsed.errors.length > 0) {
    return writeError(io, human, 1, { command: 'inspect', code: 'USAGE_ERROR', error: parsed.errors.join('; ') }, parsed.errors.join('; '));
  }

  const specArg = parsed.positionals[0];
  if (!specArg) {
    return writeError(io, human, 1, { command: 'inspect', code: 'MISSING_SPEC', error: 'Missing required <spec.json> positional argument' }, 'Missing required <spec.json> positional argument');
  }

  const loaded = readSpecFile(resolve(io.cwd, specArg));
  if (!loaded.ok) {
    return writeError(
      io,
      human,
      1,
      {
        command: 'inspect',
        code: loaded.code,
        error: loaded.message,
        ...(loaded.issues ? { issues: loaded.issues } : {}),
      },
      loaded.message,
    );
  }

  const spec = loaded.spec;
  const scene = compileCity(spec);

  const intersectionId = getStringFlag(parsed.flags, 'intersection');
  const buildingId = getStringFlag(parsed.flags, 'building');
  const auditYingzao = getBoolFlag(parsed.flags, 'audit-yingzao');
  const auditRoads = getBoolFlag(parsed.flags, 'audit-roads');
  const auditMorphology = getBoolFlag(parsed.flags, 'audit-morphology');

  // 1. Single-Intersection Micro-Inspection
  if (intersectionId !== undefined) {
    const detail = inspectIntersectionDetail(scene, intersectionId);
    if (!detail) {
      const sampleIds = scene.intersections.slice(0, 8).map((ix) => ix.id);
      return writeError(
        io,
        human,
        1,
        {
          command: 'inspect',
          code: 'NOT_FOUND',
          error: `Intersection "${intersectionId}" not found`,
          availableSampleIds: sampleIds,
        },
        `Intersection "${intersectionId}" not found (sample IDs: ${sampleIds.join(', ')})`,
      );
    }
    if (human) {
      io.stdout(
        `Intersection ${detail.id} (${detail.kind}, tier=${detail.tier}, r=${detail.radius}m, arms=${detail.armCount}, fillets=${detail.curbArcs.length}, crosswalks=${detail.crosswalks.length}, stopLines=${detail.stopLines.length}, arrows=${detail.laneArrows.length})\n`,
      );
      return 0;
    }
    writeJson(io, {
      ok: true,
      command: 'inspect',
      mode: 'intersection',
      specPath: loaded.resolvedPath,
      city: { name: spec.name, seed: spec.seed },
      intersection: detail,
    });
    return 0;
  }

  // 2. Single-Building Micro-Inspection
  if (buildingId !== undefined) {
    const detail = inspectBuildingDetail(scene, buildingId);
    if (!detail) {
      const sampleIds = scene.buildings.slice(0, 8).map((b) => b.id);
      return writeError(
        io,
        human,
        1,
        {
          command: 'inspect',
          code: 'NOT_FOUND',
          error: `Building "${buildingId}" not found`,
          availableSampleIds: sampleIds,
        },
        `Building "${buildingId}" not found (sample IDs: ${sampleIds.join(', ')})`,
      );
    }
    if (human) {
      const yzText = detail.yingzao
        ? ` | Yingzao G${detail.yingzao.caiGrade} ${detail.yingzao.bays}-bay (${detail.yingzao.roofStyle}, southFacing=${detail.yingzao.southFacing})`
        : '';
      const tierText = detail.skylineTier ? ` | tier=${detail.skylineTier}` : '';
      io.stdout(
        `Building ${detail.id} (${detail.typology}/${detail.facadeStyle}, ${detail.floors}F, h=${detail.totalHeight}m, parts=${detail.partCount}, embed=${detail.plinthEmbedDepthM}m${tierText}${yzText})\n`,
      );
      return 0;
    }
    writeJson(io, {
      ok: true,
      command: 'inspect',
      mode: 'building',
      specPath: loaded.resolvedPath,
      city: { name: spec.name, seed: spec.seed },
      building: detail,
    });
    return 0;
  }

  // 3. Classical 《营造法式》, CS2 Roads, and/or Busquets Urban Grids Morphology Audits
  if (auditYingzao || auditRoads || auditMorphology) {
    const yingzao = auditYingzao ? buildYingzaoAudit(spec, scene) : undefined;
    const roads = auditRoads ? buildRoadsAudit(spec, scene) : undefined;
    const morphology = auditMorphology ? buildMorphologyAudit(spec, scene) : undefined;

    if (human) {
      const lines: string[] = [];
      if (yingzao) {
        lines.push(
          `[Yingzao Audit] "${spec.name}" dynasty=${yingzao.dynasty} ancientBuildings=${yingzao.totalAncientBuildings} oddBay=${(yingzao.oddBayComplianceRate * 100).toFixed(1)}% colProp=${(yingzao.colProportionComplianceRate * 100).toFixed(1)}% juzhe=${(yingzao.juzheConcaveComplianceRate * 100).toFixed(1)}% south=${(yingzao.southFacingComplianceRate * 100).toFixed(1)}% barbicans=${yingzao.barbicanCount} horsePath=${yingzao.horsePathWidth}m lifang=${yingzao.lifangWallCount} archBridges=${yingzao.stoneArchBridgeCount} strict=${yingzao.strictOk ? 'PASS' : 'FAIL'}`,
        );
      }
      if (roads) {
        const chicagoExtras =
          roads.basculeBridgeCount > 0 || roads.elevatedRailCount > 0
            ? ` bascule=${roads.basculeBridgeCount} L-rail=${roads.elevatedRailCount} stations=${roads.transitStationCount} riverwalks=${roads.riverwalkCount} urbanBlocks=${roads.urbanGroundBlockCount} fountains=${roads.fountainCount}`
            : '';
        lines.push(
          `[Roads Audit] "${spec.name}" roads=${roads.totalRoads} trimmed=${roads.trimmedArms} ix=${roads.intersectionsTotal} roundabouts=${roads.roundaboutCount} fillets=${roads.filletArcCount}(min=${roads.minFilletRadius}m, avg=${roads.avgFilletRadius}m) cw=${roads.crosswalkCount} stopLines=${roads.stopLineCount} arrows=${roads.laneArrowCount} ramps=${roads.rampCount}(maxGrade=${(roads.maxRampGrade * 100).toFixed(1)}%) retWalls=${roads.retainingWallCount} hardscapes=${roads.parcelHardscapeCount}(parking=${roads.parkingBayTotal})${chicagoExtras} strict=${roads.strictOk ? 'PASS' : 'FAIL'}`,
        );
      }
      if (morphology) {
        const chicagoTag =
          morphology.basculeBridgeCount > 0 || morphology.elevatedRailCount > 0
            ? ` bascule=${morphology.basculeBridgeCount} L-rail=${morphology.elevatedRailCount} stations=${morphology.transitStationCount} riverwalks=${morphology.riverwalkCount} urbanBlocks=${morphology.urbanGroundBlockCount} fountains=${morphology.fountainCount}`
            : '';
        lines.push(
          `[Morphology Audit] "${spec.name}" arch=${morphology.archetypeId ?? 'default'} blds=${morphology.buildingCount} frontCV=${morphology.frontageWidthCV} heightCV=${morphology.heightCV} p90/p50=${morphology.p90ToMedian}x H_typo=${morphology.typologyShannonEntropy} facades=${morphology.distinctFacadeStyles} cov=${(morphology.builtCoverage * 100).toFixed(1)}% pocketParks=${morphology.pocketParkCount} towers=${morphology.tallTowerCount}(minSep=${morphology.minTowerSeparationM ?? '-'}m) stepUp=${morphology.waterfrontStepUpRatio ?? '-'}x${chicagoTag} strict=${morphology.strictOk ? 'PASS' : 'FAIL'}`,
        );
      }
      io.stdout(`${lines.join('\n')}\n`);
      return 0;
    }

    const enabledCount = [auditYingzao, auditRoads, auditMorphology].filter(Boolean).length;
    const mode =
      enabledCount > 1
        ? 'audit-all'
        : auditYingzao
          ? 'audit-yingzao'
          : auditRoads
            ? 'audit-roads'
            : 'audit-morphology';

    writeJson(io, {
      ok: true,
      command: 'inspect',
      mode,
      specPath: loaded.resolvedPath,
      city: {
        name: spec.name,
        seed: spec.seed,
        fingerprint: scene.fingerprint,
      },
      ...(yingzao ? { yingzao } : {}),
      ...(roads ? { roads } : {}),
      ...(morphology ? { morphology } : {}),
    });
    return 0;
  }

  // 4. Standard City Inspection Telemetry
  const selection = resolveSelectionContext(spec, getStringFlag(parsed.flags, 'selection'), scene);
  const spatialSummary = buildSpatialSummary(spec, scene, selection);

  const crosswalkCount = scene.intersections.reduce((sum, ix) => sum + ix.crosswalks.length, 0);
  const filletArcCount = scene.intersections.reduce((sum, ix) => sum + ix.curbArcs.length, 0);
  const roundaboutCount = scene.intersections.filter((ix) => ix.kind === 'roundabout').length;
  const elevatedRoadCount = scene.roadEdges.filter((r) => r.elevated || r.tier === 'expressway').length;
  const elevatedRailCount = scene.roadEdges.filter((r) => r.tier === 'elevated_rail').length;
  const basculeBridgeCount = scene.bridges.filter((br) => br.bridgeStyle === 'chicago_bascule').length;
  const transitStationCount = scene.transitStations?.length ?? 0;
  const riverwalkCount = scene.riverwalks?.length ?? 0;
  const urbanGroundBlockCount = scene.blocks.filter((blk) => blk.isUrbanGround).length;
  const fountainCount = scene.fountains?.length ?? 0;
  const rampCount = scene.roadEdges.filter((r) => r.tier === 'ramp').length;
  const pocketParkCount = scene.blocks.filter((blk) => blk.isPocketPark).length;
  const buildingsPerDistrict = new Map<string, number>();
  for (const b of scene.buildings) {
    buildingsPerDistrict.set(b.districtId, (buildingsPerDistrict.get(b.districtId) ?? 0) + 1);
  }

  const districts = spec.districts.map((d) => {
    const lock = spec.locks.find((l) => l.entityId === d.id);
    return {
      id: d.id,
      name: d.name,
      center: d.center,
      radius: d.radius,
      shape: d.shape,
      style: d.style,
      styleLabel: DISTRICT_STYLE_LABELS[d.style],
      ...(d.archetypeId ? { archetypeId: d.archetypeId } : {}),
      roadPattern: d.roadPattern,
      roadPatternLabel: ROAD_PATTERN_LABELS[d.roadPattern],
      minFloors: d.minFloors,
      maxFloors: d.maxFloors,
      density: d.density,
      greenery: d.greenery,
      locked: Boolean(lock),
      ...(lock ? { lockScope: lock.scope, lockReason: lock.reason } : {}),
      buildingCount: buildingsPerDistrict.get(d.id) ?? 0,
    };
  });

  const landmarks = spec.landmarks.map((lm) => {
    const lock = spec.locks.find((l) => l.entityId === lm.id);
    return {
      ...lm,
      locked: Boolean(lock),
      ...(lock ? { lockScope: lock.scope } : {}),
    };
  });

  const payload = {
    ok: true,
    command: 'inspect',
    specPath: loaded.resolvedPath,
    city: {
      name: spec.name,
      version: spec.version,
      seed: spec.seed,
      size: spec.size,
      atmosphere: spec.atmosphere,
      atmosphereLabel: ATMOSPHERE_LABELS[spec.atmosphere],
      fingerprint: scene.fingerprint,
    },
    geography: {
      cityLayoutMode: spec.geography.cityLayoutMode ?? null,
      hilliness: spec.geography.hilliness,
      ridgeAngle: spec.geography.ridgeAngle,
      relief: spec.geography.relief,
      erosionIterations: spec.geography.erosionIterations ?? 24,
      terrain: {
        resolution: scene.terrain.resolution,
        cellSize: scene.terrain.cellSize,
        minElevation: Math.round(scene.terrain.minElevation * 100) / 100,
        maxElevation: Math.round(scene.terrain.maxElevation * 100) / 100,
        waterLevel: Math.round(scene.terrain.waterLevel * 100) / 100,
      },
      river: {
        ...spec.geography.river,
        branchCount: scene.river.branches?.length ?? 0,
        bridgeCount: scene.bridges.length,
        basculeBridgeCount,
        riverwalkCount,
      },
      coast: spec.geography.coast?.enabled
        ? {
            ...spec.geography.coast,
            pierCount: scene.coast?.piers.length ?? 0,
            beachStripCount: scene.coast?.beachStrip.length ?? 0,
            seawallCount: scene.coast?.seawallPolylines.length ?? 0,
          }
        : { enabled: false },
      fortifications: spec.geography.fortifications?.enabled
        ? {
            ...spec.geography.fortifications,
            wallSegmentCount: scene.cityWalls?.wallSegments.length ?? 0,
            bastionCount: scene.cityWalls?.bastions.length ?? 0,
            gatehouseCount: scene.cityWalls?.gatehouses.length ?? 0,
            cornerTowerCount: scene.cityWalls?.cornerTowers.length ?? 0,
            barbicanCount: scene.cityWalls?.barbicans?.length ?? 0,
            horsePathWidth: scene.cityWalls?.horsePathWidth ?? 0,
            lifangWallCount: scene.lifangWalls?.length ?? 0,
            moatPolygonCount: scene.cityWalls?.moatPolygon?.length ?? 0,
          }
        : { enabled: false },
      expressway: spec.geography.expressway?.enabled
        ? {
            ...spec.geography.expressway,
            elevatedRoadCount,
            rampCount,
          }
        : { enabled: false },
      elevatedLoop: spec.geography.elevatedLoop?.enabled
        ? {
            ...spec.geography.elevatedLoop,
            elevatedRailCount,
            transitStationCount,
          }
        : { enabled: false },
      fountainCount,
    },
    standards: {
      ancientStandards: spec.ancientStandards ?? null,
      roadEngineering: spec.roadEngineering ?? null,
      parcelDetail: spec.parcelDetail ?? null,
      morphology: spec.morphology ?? null,
    },
    districts,
    landmarks,
    locks: spec.locks,
    counts: {
      districts: scene.metrics.counts.districts,
      roadNodes: scene.metrics.counts.roadNodes,
      roadEdges: scene.metrics.counts.roadEdges,
      ramps: rampCount,
      elevatedRailSegments: elevatedRailCount,
      transitStations: transitStationCount,
      bridges: scene.metrics.counts.bridges,
      basculeBridges: basculeBridgeCount,
      riverwalks: riverwalkCount,
      fountains: fountainCount,
      intersections: scene.intersections.length,
      roundabouts: roundaboutCount,
      filletArcs: filletArcCount,
      crosswalks: crosswalkCount,
      retainingWalls: scene.retainingWalls.length,
      blocks: scene.metrics.counts.blocks,
      urbanGroundBlocks: urbanGroundBlockCount,
      pocketParks: pocketParkCount,
      parcels: scene.metrics.counts.parcels,
      parcelHardscapes: scene.parcelHardscapes.length,
      buildings: scene.metrics.counts.buildings,
      buildingParts: scene.metrics.counts.buildingParts,
      props: scene.metrics.counts.props,
    },
    sampleEntityIds: {
      intersections: scene.intersections.slice(0, 5).map((ix) => ix.id),
      buildings: scene.buildings.slice(0, 5).map((b) => b.id),
    },
    cameraPresets: scene.cameraPresets.map((c) => ({ id: c.id, label: c.label })),
    metrics: {
      compileMs: scene.metrics.totalMs,
      stageMs: scene.metrics.stageMs,
    },
    validation: scene.validation,
    selection,
    spatialSummary,
  };

  if (human) {
    io.stdout(`${spatialSummary}\n`);
    return 0;
  }

  writeJson(io, payload);
  return 0;
}

function parsePatchOpsInput(
  raw: unknown,
  sourceLabel: string,
): { ok: true; ops: PatchOp[] } | { ok: false; message: string } {
  let list: unknown[];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === 'object' && 'ops' in raw && Array.isArray((raw as { ops: unknown }).ops)) {
    list = (raw as { ops: unknown[] }).ops;
  } else if (raw && typeof raw === 'object' && 'op' in raw) {
    list = [raw];
  } else {
    return {
      ok: false,
      message: `${sourceLabel} must be a PatchOp object, a PatchOp[] array, or { "ops": [...] }`,
    };
  }

  if (list.length === 0) {
    return { ok: false, message: `${sourceLabel} contains zero patch operations` };
  }

  const validated: PatchOp[] = [];
  for (let i = 0; i < list.length; i++) {
    const check = PatchOpSchema.safeParse(list[i]);
    if (!check.success) {
      const detail = check.error.issues
        .map((issue) => `${issue.path.join('.') || 'op'}: ${issue.message}`)
        .join('; ');
      return {
        ok: false,
        message: `${sourceLabel}[${i}] schema error: ${detail}`,
      };
    }
    validated.push(check.data);
  }
  return { ok: true, ops: validated };
}

async function cmdPatch(argv: ReadonlyArray<string>, io: CliIo): Promise<number> {
  const schema: ArgSchema = {
    booleans: new Set(['json', 'human', 'help', 'dry-run', 'llm']),
    values: new Set(['op', 'ops', 'ops-file', 'prompt', 'selection', 'out']),
    aliases: { h: 'help', o: 'out', s: 'selection' },
  };
  const parsed = parseArgv(argv, schema);
  if (getBoolFlag(parsed.flags, 'help')) {
    io.stdout(buildCommandHelp('patch')!);
    return 0;
  }
  const human = getBoolFlag(parsed.flags, 'human') && !getBoolFlag(parsed.flags, 'json');
  if (parsed.errors.length > 0) {
    return writeError(io, human, 1, { command: 'patch', code: 'USAGE_ERROR', error: parsed.errors.join('; ') }, parsed.errors.join('; '));
  }

  const specArg = parsed.positionals[0];
  if (!specArg) {
    return writeError(io, human, 1, { command: 'patch', code: 'MISSING_SPEC', error: 'Missing required <spec.json> positional argument' }, 'Missing required <spec.json> positional argument');
  }

  const opRaw = getStringFlag(parsed.flags, 'op');
  const opsRaw = getStringFlag(parsed.flags, 'ops');
  const opsFileRaw = getStringFlag(parsed.flags, 'ops-file');
  const promptRaw = getStringFlag(parsed.flags, 'prompt');
  const dryRun = getBoolFlag(parsed.flags, 'dry-run');
  const useLlm = getBoolFlag(parsed.flags, 'llm');

  const modesProvided = [opRaw, opsRaw, opsFileRaw, promptRaw].filter((v) => v !== undefined).length;
  if (modesProvided !== 1) {
    return writeError(
      io,
      human,
      1,
      {
        command: 'patch',
        code: 'INVALID_PATCH_INPUT',
        error: 'Specify exactly one of --op, --ops, --ops-file, or --prompt',
      },
      'Specify exactly one of --op, --ops, --ops-file, or --prompt',
    );
  }

  const loaded = readSpecFile(resolve(io.cwd, specArg));
  if (!loaded.ok) {
    return writeError(
      io,
      human,
      1,
      {
        command: 'patch',
        code: loaded.code,
        error: loaded.message,
        ...(loaded.issues ? { issues: loaded.issues } : {}),
      },
      loaded.message,
    );
  }

  const spec = loaded.spec;
  const outRaw = getStringFlag(parsed.flags, 'out');
  const outPath = outRaw ? resolve(io.cwd, outRaw) : loaded.resolvedPath;
  const selection = resolveSelectionContext(spec, getStringFlag(parsed.flags, 'selection'));

  let nextSpec: WorldSpec = spec;
  let appliedOps: PatchOp[] = [];
  let diffSummary: string[] = [];
  let summary = '';
  let modeUsed: 'structured-ops' | 'offline-intent' | 'llm-direct' | 'llm-proxy' | 'offline-fallback' =
    'structured-ops';
  let warning: string | undefined;

  if (promptRaw !== undefined) {
    if (useLlm) {
      const apiKey = io.env.OPENAI_API_KEY?.trim();
      const proxyUrl = io.env.WORLDCRAFT_PROXY_URL?.trim();
      const rawBase = (io.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
      const endpoint = rawBase.endsWith('/chat/completions')
        ? rawBase
        : `${rawBase}/chat/completions`;
      const model = io.env.OPENAI_MODEL?.trim() || DEFAULT_LLM_MODEL;

      const llmConfig: LlmConfig =
        !apiKey && proxyUrl
          ? { mode: 'proxy', proxyUrl, model }
          : { mode: 'direct', endpoint, apiKey: apiKey ?? '', model };

      const scene = compileCity(spec);
      const chatResult = await executeCityChatTurn({
        prompt: promptRaw,
        spec,
        scene,
        history: [],
        selection,
        config: llmConfig,
      });

      modeUsed = chatResult.modeUsed;
      warning = chatResult.warning;

      if (!chatResult.ok) {
        const hasLockConflict = chatResult.conflicts.some((c) => c.code === 'ENTITY_LOCKED');
        const exitCode: 1 | 2 = hasLockConflict ? 2 : 1;
        return writeError(
          io,
          human,
          exitCode,
          {
            command: 'patch',
            code: hasLockConflict ? 'ENTITY_LOCKED' : (chatResult.conflicts[0]?.code ?? 'PATCH_FAILED'),
            rolledBack: true,
            written: false,
            dryRun,
            modeUsed,
            specPath: loaded.resolvedPath,
            outPath,
            summary: chatResult.summary,
            conflicts: chatResult.conflicts,
            ...(warning ? { warning } : {}),
          },
          chatResult.summary,
        );
      }

      nextSpec = chatResult.nextSpec;
      appliedOps = chatResult.appliedOps;
      summary = chatResult.summary;
      diffSummary = [chatResult.summary];
    } else {
      modeUsed = 'offline-intent';
      const intent = parseOfflineIntent(promptRaw, spec, selection);
      if (intent.mode === 'replace_spec' && intent.nextSpec) {
        const checked = WorldSpecSchema.safeParse(intent.nextSpec);
        if (!checked.success) {
          return writeError(
            io,
            human,
            1,
            {
              command: 'patch',
              code: 'SCHEMA_INVALID',
              rolledBack: true,
              written: false,
              dryRun,
              modeUsed,
              error: 'Generated replacement WorldSpec failed schema validation',
              issues: checked.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
            },
            'Generated replacement WorldSpec failed schema validation',
          );
        }
        nextSpec = checked.data;
        appliedOps = [];
        summary = intent.summary;
        diffSummary = [intent.summary];
      } else if (intent.ops.length === 0) {
        return writeError(
          io,
          human,
          1,
          {
            command: 'patch',
            code: 'NO_OP_PARSED',
            rolledBack: true,
            written: false,
            dryRun,
            modeUsed,
            error: intent.summary,
          },
          intent.summary,
        );
      } else {
        const patched = applyTransactionalPatch(spec, intent.ops);
        if (!patched.ok) {
          const hasLockConflict = patched.conflicts.some((c) => c.code === 'ENTITY_LOCKED');
          const exitCode: 1 | 2 = hasLockConflict ? 2 : 1;
          const msg = patched.conflicts.map((c) => c.message).join('; ');
          return writeError(
            io,
            human,
            exitCode,
            {
              command: 'patch',
              code: hasLockConflict ? 'ENTITY_LOCKED' : (patched.conflicts[0]?.code ?? 'PATCH_FAILED'),
              rolledBack: true,
              written: false,
              dryRun,
              modeUsed,
              specPath: loaded.resolvedPath,
              outPath,
              error: msg,
              conflicts: patched.conflicts,
            },
            msg,
          );
        }
        nextSpec = patched.spec;
        appliedOps = patched.appliedOps;
        diffSummary = patched.diffSummary;
        summary = patched.diffSummary.join('；') || intent.summary;
      }
    }
  } else {
    let rawJson: unknown;
    let sourceLabel = '--op';
    try {
      if (opRaw !== undefined) {
        sourceLabel = '--op';
        rawJson = JSON.parse(opRaw);
      } else if (opsRaw !== undefined) {
        sourceLabel = '--ops';
        rawJson = JSON.parse(opsRaw);
      } else {
        sourceLabel = '--ops-file';
        const opsPath = resolve(io.cwd, opsFileRaw!);
        if (!existsSync(opsPath)) {
          return writeError(
            io,
            human,
            1,
            { command: 'patch', code: 'FILE_NOT_FOUND', error: `Ops file not found: ${opsPath}` },
            `Ops file not found: ${opsPath}`,
          );
        }
        rawJson = JSON.parse(readFileSync(opsPath, 'utf8'));
      }
    } catch (err) {
      return writeError(
        io,
        human,
        1,
        {
          command: 'patch',
          code: 'INVALID_JSON',
          error: `Failed to parse ${sourceLabel} JSON: ${err instanceof Error ? err.message : String(err)}`,
        },
        `Failed to parse ${sourceLabel} JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const parsedOps = parsePatchOpsInput(rawJson, sourceLabel);
    if (!parsedOps.ok) {
      return writeError(
        io,
        human,
        1,
        {
          command: 'patch',
          code: 'SCHEMA_INVALID',
          rolledBack: true,
          written: false,
          dryRun,
          error: parsedOps.message,
        },
        parsedOps.message,
      );
    }

    const patched = applyTransactionalPatch(spec, parsedOps.ops);
    if (!patched.ok) {
      const hasLockConflict = patched.conflicts.some((c) => c.code === 'ENTITY_LOCKED');
      const exitCode: 1 | 2 = hasLockConflict ? 2 : 1;
      const msg = patched.conflicts.map((c) => c.message).join('; ');
      return writeError(
        io,
        human,
        exitCode,
        {
          command: 'patch',
          code: hasLockConflict ? 'ENTITY_LOCKED' : (patched.conflicts[0]?.code ?? 'PATCH_FAILED'),
          rolledBack: true,
          written: false,
          dryRun,
          modeUsed,
          specPath: loaded.resolvedPath,
          outPath,
          error: msg,
          conflicts: patched.conflicts,
        },
        msg,
      );
    }

    nextSpec = patched.spec;
    appliedOps = patched.appliedOps;
    diffSummary = patched.diffSummary;
    summary = patched.diffSummary.join('；') || `Applied ${appliedOps.length} patch op(s)`;
  }

  let written = false;
  if (!dryRun) {
    try {
      ensureParentDir(outPath);
      writeFileSync(outPath, `${JSON.stringify(nextSpec, null, 2)}\n`, 'utf8');
      written = true;
    } catch (err) {
      return writeError(
        io,
        human,
        1,
        {
          command: 'patch',
          code: 'FILE_WRITE_ERROR',
          error: `Failed to write "${outPath}": ${err instanceof Error ? err.message : String(err)}`,
        },
        `Failed to write "${outPath}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (human) {
    const tag = dryRun ? '[dry-run] ' : '';
    io.stdout(`${tag}${summary}${written ? ` -> ${outPath}` : ''}\n`);
    if (warning) io.stderr(`Warning: ${warning}\n`);
    return 0;
  }

  writeJson(io, {
    ok: true,
    command: 'patch',
    modeUsed,
    dryRun,
    written,
    specPath: loaded.resolvedPath,
    outPath: written ? outPath : null,
    appliedCount: appliedOps.length,
    appliedOps,
    diffSummary,
    summary,
    ...(warning ? { warning } : {}),
    nextSpec: {
      name: nextSpec.name,
      seed: nextSpec.seed,
      atmosphere: nextSpec.atmosphere,
      districts: nextSpec.districts.length,
      landmarks: nextSpec.landmarks.length,
      locks: nextSpec.locks.length,
      ...(nextSpec.morphology ? { morphology: nextSpec.morphology } : {}),
    },
  });
  return 0;
}

async function cmdGenerate(argv: ReadonlyArray<string>, io: CliIo): Promise<number> {
  const schema: ArgSchema = {
    booleans: new Set(['json', 'human', 'help', 'embed-cameras', 'no-embed-cameras']),
    values: new Set(['out-scene', 'out-glb', 'camera-presets-out']),
    aliases: { h: 'help' },
  };
  const parsed = parseArgv(argv, schema);
  if (getBoolFlag(parsed.flags, 'help')) {
    io.stdout(buildCommandHelp('generate')!);
    return 0;
  }
  const human = getBoolFlag(parsed.flags, 'human') && !getBoolFlag(parsed.flags, 'json');
  if (parsed.errors.length > 0) {
    return writeError(io, human, 1, { command: 'generate', code: 'USAGE_ERROR', error: parsed.errors.join('; ') }, parsed.errors.join('; '));
  }

  const specArg = parsed.positionals[0];
  if (!specArg) {
    return writeError(io, human, 1, { command: 'generate', code: 'MISSING_SPEC', error: 'Missing required <spec.json> positional argument' }, 'Missing required <spec.json> positional argument');
  }

  const loaded = readSpecFile(resolve(io.cwd, specArg));
  if (!loaded.ok) {
    return writeError(
      io,
      human,
      1,
      {
        command: 'generate',
        code: loaded.code,
        error: loaded.message,
        ...(loaded.issues ? { issues: loaded.issues } : {}),
      },
      loaded.message,
    );
  }

  const scene = compileCity(loaded.spec);
  const outSceneRaw = getStringFlag(parsed.flags, 'out-scene');
  const outGlbRaw = getStringFlag(parsed.flags, 'out-glb');
  const cameraPresetsOutRaw = getStringFlag(parsed.flags, 'camera-presets-out');
  const embedCameras =
    parsed.flags['no-embed-cameras'] === true
      ? false
      : parsed.flags['embed-cameras'] === false
        ? false
        : true;

  let scenePath: string | undefined;
  let sceneBytes: number | undefined;
  if (outSceneRaw) {
    scenePath = resolve(io.cwd, outSceneRaw);
    try {
      ensureParentDir(scenePath);
      const serialized = JSON.stringify(scene);
      writeFileSync(scenePath, serialized, 'utf8');
      sceneBytes = Buffer.byteLength(serialized, 'utf8');
    } catch (err) {
      return writeError(
        io,
        human,
        1,
        {
          command: 'generate',
          code: 'FILE_WRITE_ERROR',
          error: `Failed to write scene JSON "${scenePath}": ${err instanceof Error ? err.message : String(err)}`,
        },
        `Failed to write scene JSON "${scenePath}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  let cameraPresetsPath: string | undefined;
  if (cameraPresetsOutRaw) {
    cameraPresetsPath = resolve(io.cwd, cameraPresetsOutRaw);
    try {
      ensureParentDir(cameraPresetsPath);
      const camPayload = {
        city: loaded.spec.name,
        seed: loaded.spec.seed,
        fingerprint: scene.fingerprint,
        count: scene.cameraPresets.length,
        cameras: scene.cameraPresets,
      };
      writeFileSync(cameraPresetsPath, `${JSON.stringify(camPayload, null, 2)}\n`, 'utf8');
    } catch (err) {
      return writeError(
        io,
        human,
        1,
        {
          command: 'generate',
          code: 'FILE_WRITE_ERROR',
          error: `Failed to write camera presets JSON "${cameraPresetsPath}": ${err instanceof Error ? err.message : String(err)}`,
        },
        `Failed to write camera presets JSON "${cameraPresetsPath}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  let glbPath: string | undefined;
  let glbMeta: { bytes: number; meshes: number; triangles: number; cameras: number } | undefined;
  if (outGlbRaw) {
    glbPath = resolve(io.cwd, outGlbRaw);
    try {
      const exporter =
        io.exportGlb ??
        ((await import('../core/export/buildHeadlessCity')).exportSceneToGlbBuffer as (
          s: CityScene,
          opts?: GlbExportOptions,
        ) => Promise<GlbExportSummary>);
      const exported = await exporter(scene, { embedCameras });
      ensureParentDir(glbPath);
      writeFileSync(glbPath, Buffer.from(exported.buffer));
      glbMeta = {
        bytes: exported.bytes,
        meshes: exported.meshes,
        triangles: exported.triangles,
        cameras: exported.cameras ?? (embedCameras ? scene.cameraPresets.length : 0),
      };
    } catch (err) {
      return writeError(
        io,
        human,
        1,
        {
          command: 'generate',
          code: 'GLB_EXPORT_ERROR',
          error: `Headless GLB export failed: ${err instanceof Error ? err.message : String(err)}`,
        },
        `Headless GLB export failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const validationOk = scene.validation.ok;
  const result = {
    ok: validationOk,
    command: 'generate',
    specPath: loaded.resolvedPath,
    city: {
      name: loaded.spec.name,
      seed: loaded.spec.seed,
      atmosphere: loaded.spec.atmosphere,
      fingerprint: scene.fingerprint,
    },
    compileMs: scene.metrics.totalMs,
    validationOk,
    validation: scene.validation,
    counts: {
      ...scene.metrics.counts,
      intersections: scene.intersections.length,
      crosswalks: scene.intersections.reduce((s, ix) => s + ix.crosswalks.length, 0),
    },
    embedCameras,
    cameraPresetCount: scene.cameraPresets.length,
    ...(cameraPresetsPath ? { cameraPresetsPath } : {}),
    ...(scenePath ? { scenePath, sceneBytes } : {}),
    ...(glbPath && glbMeta
      ? {
          glbPath,
          bytes: glbMeta.bytes,
          meshes: glbMeta.meshes,
          triangles: glbMeta.triangles,
          cameras: glbMeta.cameras,
        }
      : {}),
  };

  if (human) {
    const parts = [
      `Compiled "${loaded.spec.name}" in ${scene.metrics.totalMs.toFixed(1)} ms`,
      `buildings=${scene.buildings.length}`,
      `validation=${validationOk ? 'PASS' : 'FAIL'}`,
    ];
    if (scenePath) parts.push(`scene=${scenePath}`);
    if (cameraPresetsPath) parts.push(`cameras=${cameraPresetsPath}`);
    if (glbPath && glbMeta) {
      parts.push(
        `glb=${glbPath} (${(glbMeta.bytes / (1024 * 1024)).toFixed(2)} MB, ${glbMeta.meshes} meshes, ${glbMeta.triangles} tris, ${glbMeta.cameras} cams)`,
      );
    }
    io.stdout(`${parts.join(' | ')}\n`);
    return validationOk ? 0 : 1;
  }

  writeJson(io, result);
  return validationOk ? 0 : 1;
}

function cmdValidate(argv: ReadonlyArray<string>, io: CliIo): number {
  const schema: ArgSchema = {
    booleans: new Set(['json', 'human', 'help', 'strict']),
    values: new Set(),
    aliases: { h: 'help' },
  };
  const parsed = parseArgv(argv, schema);
  if (getBoolFlag(parsed.flags, 'help')) {
    io.stdout(buildCommandHelp('validate')!);
    return 0;
  }
  const human = getBoolFlag(parsed.flags, 'human') && !getBoolFlag(parsed.flags, 'json');
  const strict = getBoolFlag(parsed.flags, 'strict');
  if (parsed.errors.length > 0) {
    return writeError(io, human, 1, { command: 'validate', code: 'USAGE_ERROR', error: parsed.errors.join('; ') }, parsed.errors.join('; '));
  }

  const specArg = parsed.positionals[0];
  if (!specArg) {
    return writeError(io, human, 1, { command: 'validate', code: 'MISSING_SPEC', error: 'Missing required <spec.json> positional argument' }, 'Missing required <spec.json> positional argument');
  }

  const loaded = readSpecFile(resolve(io.cwd, specArg));
  if (!loaded.ok) {
    const schemaIssues = loaded.issues
      ? loaded.issues.map((i) => ({
          code: loaded.code,
          severity: 'error' as const,
          message: `${i.path}: ${i.message}`,
        }))
      : [{ code: loaded.code, severity: 'error' as const, message: loaded.message }];

    return writeError(
      io,
      human,
      1,
      {
        command: 'validate',
        strict,
        stage: 'schema',
        specPath: resolve(io.cwd, specArg),
        errorCount: schemaIssues.length,
        warningCount: 0,
        issues: schemaIssues,
        suggestedOps: [],
      },
      loaded.message,
    );
  }

  const scene = compileCity(loaded.spec, { strictValidation: strict });
  const { ok, errorCount, warningCount, issues } = scene.validation;
  const suggestedOps = collectSuggestedOps(issues);

  if (human) {
    io.stdout(
      `${ok ? 'PASS' : 'FAIL'}${strict ? ' [strict]' : ''} "${loaded.spec.name}" (${errorCount} errors, ${warningCount} warnings, ${scene.metrics.totalMs.toFixed(1)} ms)\n`,
    );
    for (const issue of issues) {
      io.stdout(`  [${issue.severity.toUpperCase()}] ${issue.code}: ${issue.message}${issue.advice ? ` — ${issue.advice}` : ''}\n`);
    }
    return ok ? 0 : 1;
  }

  writeJson(io, {
    ok,
    command: 'validate',
    strict,
    stage: 'complete',
    specPath: loaded.resolvedPath,
    city: {
      name: loaded.spec.name,
      seed: loaded.spec.seed,
      fingerprint: scene.fingerprint,
    },
    compileMs: scene.metrics.totalMs,
    errorCount,
    warningCount,
    issues,
    suggestedOps,
    counts: {
      ...scene.metrics.counts,
      intersections: scene.intersections.length,
    },
  });
  return ok ? 0 : 1;
}

function cmdSchema(argv: ReadonlyArray<string>, io: CliIo): number {
  const schema: ArgSchema = {
    booleans: new Set(['json', 'help']),
    values: new Set(['target']),
    aliases: { h: 'help', t: 'target' },
  };
  const parsed = parseArgv(argv, schema);
  if (getBoolFlag(parsed.flags, 'help')) {
    io.stdout(buildCommandHelp('schema')!);
    return 0;
  }
  if (parsed.errors.length > 0) {
    return writeError(io, false, 1, { command: 'schema', code: 'USAGE_ERROR', error: parsed.errors.join('; ') }, parsed.errors.join('; '));
  }

  const rawTarget = getStringFlag(parsed.flags, 'target') ?? 'all';
  if (rawTarget !== 'spec' && rawTarget !== 'patch' && rawTarget !== 'audit' && rawTarget !== 'all') {
    return writeError(
      io,
      false,
      1,
      {
        command: 'schema',
        code: 'INVALID_TARGET',
        error: `Invalid --target "${rawTarget}": expected spec | patch | audit | all`,
      },
      `Invalid --target "${rawTarget}": expected spec | patch | audit | all`,
    );
  }

  writeJson(io, buildSchemaContract(rawTarget as SchemaTarget));
  return 0;
}

function cmdSkillPath(argv: ReadonlyArray<string>, io: CliIo): number {
  const schema: ArgSchema = {
    booleans: new Set(['json', 'help']),
    values: new Set(),
    aliases: { h: 'help' },
  };
  const parsed = parseArgv(argv, schema);
  if (getBoolFlag(parsed.flags, 'help')) {
    io.stdout(buildCommandHelp('skill-path')!);
    return 0;
  }
  if (parsed.errors.length > 0) {
    return writeError(io, false, 1, { command: 'skill-path', code: 'USAGE_ERROR', error: parsed.errors.join('; ') }, parsed.errors.join('; '));
  }

  const repoRoot = resolveRepoRoot(io.cwd);
  const skillDir = resolve(repoRoot, 'skills', 'worldcraft-city');
  const skillPath = resolve(skillDir, 'SKILL.md');
  const referencesDir = resolve(skillDir, 'references');
  const exists = existsSync(skillPath);

  if (getBoolFlag(parsed.flags, 'json')) {
    writeJson(io, {
      ok: exists,
      command: 'skill-path',
      skillPath,
      skillDir,
      referencesDir,
      exists,
    });
    return exists ? 0 : 1;
  }

  io.stdout(`${skillPath}\n`);
  return exists ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Root CLI Dispatcher
// ---------------------------------------------------------------------------

export async function runCli(
  argv: ReadonlyArray<string>,
  ioOverrides?: Partial<CliIo>,
): Promise<number> {
  const io: CliIo = { ...defaultIo(), ...ioOverrides };

  if (argv.length === 0) {
    io.stdout(buildRootHelp());
    return 0;
  }

  const first = argv[0];
  if (first === '--help' || first === '-h' || first === 'help') {
    const sub = argv[1];
    if (sub) {
      const subHelp = buildCommandHelp(sub);
      if (subHelp) {
        io.stdout(subHelp);
        return 0;
      }
      return writeError(io, false, 1, { code: 'UNKNOWN_COMMAND', error: `Unknown command: ${sub}` }, `Unknown command: ${sub}`);
    }
    io.stdout(buildRootHelp());
    return 0;
  }

  if (first === '--version' || first === '-v') {
    io.stdout(`${CLI_VERSION}\n`);
    return 0;
  }

  const rest = argv.slice(1);
  switch (first) {
    case 'presets':
      return cmdPresets(rest, io);
    case 'archetypes':
      return cmdArchetypes(rest, io);
    case 'init':
      return cmdInit(rest, io);
    case 'inspect':
      return cmdInspect(rest, io);
    case 'patch':
      return cmdPatch(rest, io);
    case 'generate':
      return cmdGenerate(rest, io);
    case 'validate':
      return cmdValidate(rest, io);
    case 'schema':
      return cmdSchema(rest, io);
    case 'skill-path':
      return cmdSkillPath(rest, io);
    default:
      return writeError(
        io,
        false,
        1,
        {
          code: 'UNKNOWN_COMMAND',
          error: `Unknown command "${first}". Run "worldcraft --help" to list available commands.`,
        },
        `Unknown command "${first}". Run "worldcraft --help" to list available commands.`,
      );
  }
}
