/**
 * Generic deterministic stage DAG runner with topological ordering,
 * runtime `ctx.upstream()` dependency guards, optional dirty-stage caching,
 * and per-stage execution timing.
 */

export class DagDependencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DagDependencyError';
  }
}

export interface StageContext<
  TInput,
  TOutputs extends object,
  K extends keyof TOutputs & string = keyof TOutputs & string,
> {
  readonly stageId: K;
  readonly input: TInput;
  /** Reads a declared upstream stage output; throws DagDependencyError if undeclared. */
  upstream: <D extends keyof TOutputs & string>(dep: D) => TOutputs[D];
}

export interface DagStage<
  TInput,
  TOutputs extends object,
  K extends keyof TOutputs & string = keyof TOutputs & string,
> {
  id: K;
  label: string;
  deps: ReadonlyArray<keyof TOutputs & string>;
  run: (ctx: StageContext<TInput, TOutputs, K>) => TOutputs[K];
}

/**
 * Union of strongly-typed stage definitions across all keys of `TOutputs`.
 * Enables heterogeneous stage output interfaces (e.g. `{ terrain: TerrainGrid; roads: RoadOutput }`)
 * to live in a single typed stage array with full per-stage return-type inference.
 */
export type StageDefinition<TInput, TOutputs extends object> = {
  [K in keyof TOutputs & string]: DagStage<TInput, TOutputs, K>;
}[keyof TOutputs & string];

export interface DagRunOptions<TOutputs extends object> {
  /** Previously computed stage outputs for incremental partial rebuilds. */
  previousOutputs?: Partial<TOutputs>;
  /** Stage IDs whose inputs changed (downstream dependents auto-invalidate). */
  dirtyStages?: ReadonlySet<string>;
}

export interface DagRunResult<TOutputs extends object> {
  outputs: TOutputs;
  order: Array<keyof TOutputs & string>;
  stageMs: Record<string, number>;
  cachedStages: Array<keyof TOutputs & string>;
  totalMs: number;
}

/** Deterministic Kahn topological sort preserving declaration order among ready stages. */
export function topologicalSort<TInput, TOutputs extends object>(
  stages: ReadonlyArray<StageDefinition<TInput, TOutputs>>,
): Array<StageDefinition<TInput, TOutputs>> {
  const byId = new Map<string, StageDefinition<TInput, TOutputs>>();
  const declIndex = new Map<string, number>();

  for (let i = 0; i < stages.length; i++) {
    const s = stages[i];
    if (byId.has(s.id)) {
      throw new DagDependencyError(`Duplicate DAG stage id "${s.id}"`);
    }
    byId.set(s.id, s);
    declIndex.set(s.id, i);
  }

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const s of stages) {
    inDegree.set(s.id, s.deps.length);
    dependents.set(s.id, []);
  }

  for (const s of stages) {
    for (const dep of s.deps) {
      if (!byId.has(dep)) {
        throw new DagDependencyError(`Stage "${s.id}" depends on unknown stage "${dep}"`);
      }
      dependents.get(dep)!.push(s.id);
    }
  }

  const ready: string[] = stages
    .filter((s) => (inDegree.get(s.id) ?? 0) === 0)
    .map((s) => s.id);

  const ordered: Array<StageDefinition<TInput, TOutputs>> = [];
  while (ready.length > 0) {
    ready.sort((a, b) => (declIndex.get(a) ?? 0) - (declIndex.get(b) ?? 0));
    const currentId = ready.shift()!;
    ordered.push(byId.get(currentId)!);

    for (const nextId of dependents.get(currentId) ?? []) {
      const nextDeg = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) ready.push(nextId);
    }
  }

  if (ordered.length !== stages.length) {
    const stuck = stages
      .filter((s) => !ordered.includes(s))
      .map((s) => s.id)
      .join(', ');
    throw new DagDependencyError(`Cycle detected in DAG stages: [${stuck}]`);
  }

  return ordered;
}

/**
 * Executes a deterministic stage DAG with runtime upstream guards and per-stage timing.
 * Supports incremental partial rebuilds via `previousOutputs` + `dirtyStages`.
 */
export function runDag<TInput, TOutputs extends object>(
  stages: ReadonlyArray<StageDefinition<TInput, TOutputs>>,
  input: TInput,
  options?: DagRunOptions<TOutputs>,
): DagRunResult<TOutputs> {
  const ordered = topologicalSort(stages);
  const outputs = {} as TOutputs;
  const stageMs: Record<string, number> = {};
  const cachedStages: Array<keyof TOutputs & string> = [];
  const recomputed = new Set<string>();
  const startAll = performance.now();

  for (const stage of ordered) {
    const stageId = stage.id;
    const declaredDeps = new Set<string>(stage.deps);
    const prev = options?.previousOutputs;
    const dirty = options?.dirtyStages;
    const anyDepRecomputed = stage.deps.some((d) => recomputed.has(d));
    const canReuse =
      prev !== undefined &&
      dirty !== undefined &&
      !dirty.has(stageId) &&
      !anyDepRecomputed &&
      Object.prototype.hasOwnProperty.call(prev, stageId);

    const t0 = performance.now();
    if (canReuse) {
      outputs[stageId] = prev[stageId] as TOutputs[typeof stageId];
      cachedStages.push(stageId);
    } else {
      const ctx: StageContext<TInput, TOutputs, typeof stageId> = {
        stageId,
        input,
        upstream: (dep) => {
          if (!declaredDeps.has(dep)) {
            throw new DagDependencyError(
              `Stage "${stageId}" attempted undeclared upstream read of "${dep}" (declared: [${stage.deps.join(', ')}])`,
            );
          }
          if (!Object.prototype.hasOwnProperty.call(outputs, dep)) {
            throw new DagDependencyError(
              `Stage "${stageId}" read upstream "${dep}" before it was produced`,
            );
          }
          return outputs[dep];
        },
      };
      const runner = stage.run as (
        c: StageContext<TInput, TOutputs, typeof stageId>,
      ) => TOutputs[typeof stageId];
      outputs[stageId] = runner(ctx);
      recomputed.add(stageId);
    }
    stageMs[stageId] = Math.round((performance.now() - t0) * 1000) / 1000;
  }

  return {
    outputs,
    order: ordered.map((s) => s.id),
    stageMs,
    cachedStages,
    totalMs: Math.round((performance.now() - startAll) * 1000) / 1000,
  };
}
