import { authorizeSpaceAction, type BoardSpaceRights, type VerifiedSubject } from '../access.js';
import type { AccessConfig, InstallationScope } from '../config.js';
import { BoardReadError, checkLocalSpace, type BoardReadBatch, type BoardTaskFacts } from './read-model.js';

type Scope = Readonly<InstallationScope & { boardId: string }>;

/** Caller-owned completed local reads and independently current policy, not request fields. */
export type LocalDependencyContext = Readonly<{
  binding: Scope & Readonly<{ source: object }>;
  config: AccessConfig;
  subject: VerifiedSubject;
  rightsBySpace: ReadonlyMap<string, BoardSpaceRights>;
  batches: readonly BoardReadBatch[];
}>;

export type LocalDependencyDraft = Readonly<{
  target: Readonly<{ spaceId: string; rootId: string; version: number }>;
  needs: readonly string[];
}>;

type Predecessor = Readonly<LocalDependencyDraft['target'] & { state: string }>;

export type LocalDependencyResult =
  | Readonly<{ kind: 'invalid-draft' }>
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'cycle-in-observations' }>
  | Readonly<{
    kind: 'checked';
    scope: Scope;
    target: Predecessor & Readonly<{ thread: string }>;
    needs: readonly string[];
    predecessors: readonly Predecessor[];
  }>;

const invalid = Object.freeze({ kind: 'invalid-draft' } as const);
const unavailable = Object.freeze({ kind: 'unavailable' } as const);
const cyclic = Object.freeze({ kind: 'cycle-in-observations' } as const);

type BoardRecord = BoardReadBatch['records'] extends ReadonlyMap<string, infer Row> ? Row : never;
type LiveRoot = Extract<BoardRecord, { deleted: false }> & { task: BoardTaskFacts };

function isObject(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRef(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function hasFields(value: unknown, ...fields: string[]): value is Record<string, unknown> {
  return isObject(value) && Reflect.ownKeys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field));
}

function isArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function isEdges(value: unknown, unique?: Set<string>): value is readonly string[] {
  if (!isArray(value)) return false;
  for (let i = 0; i < value.length; i++) {
    if (!Object.hasOwn(value, i)) return false;
    const id: unknown = value[i];
    if (!isRef(id) || unique?.has(id)) return false;
    unique?.add(id);
  }
  return true;
}

function isDraft(value: unknown): value is LocalDependencyDraft {
  if (!hasFields(value, 'target', 'needs')) return false;
  const { target, needs } = value;
  return hasFields(target, 'spaceId', 'rootId', 'version') && isRef(target.spaceId) &&
    isRef(target.rootId) && isVersion(target.version) && isEdges(needs, new Set());
}

function admittedBatches({ binding, config, subject, rightsBySpace, batches }: LocalDependencyContext) {
  if (!isObject(binding) || !isRef(binding.tenantId) || !isRef(binding.installationId) ||
      !isRef(binding.boardId) || binding.tenantId !== config.tenantId || binding.tenantId !== subject.tenantId ||
      binding.installationId !== config.installationId || binding.installationId !== subject.installationId ||
      binding.boardId !== config.boardId ||
      ((typeof binding.source !== 'object' || binding.source === null) && typeof binding.source !== 'function') ||
      !isArray(batches)) return undefined;

  const bySpace = new Map<string, BoardReadBatch>();
  for (const batch of batches) {
    if (!isObject(batch) || batch.source !== binding.source || !isObject(batch.space) ||
        !isRef(batch.space.id) || bySpace.has(batch.space.id)) return undefined;
    try {
      checkLocalSpace(batch.space.id);
    } catch (error) {
      if (error instanceof BoardReadError && error.kind === 'invalid-scope') return undefined;
      throw error;
    }
    bySpace.set(batch.space.id, batch);
  }
  for (const spaceId of bySpace.keys()) {
    if (!authorizeSpaceAction(config, subject, { action: 'read', spaceId }, rightsBySpace.get(spaceId)).allowed) {
      bySpace.delete(spaceId);
    }
  }
  return bySpace;
}

function indexRoots(batches: ReadonlyMap<string, BoardReadBatch>) {
  const rowsById = new Map<string, BoardRecord>();
  const rowsByRoot = new Map<string, BoardRecord>();
  const rootByThread = new Map<string, string>();
  const roots = new Map<string, BoardRecord>();
  for (const [spaceId, { records, selectedRootIds }] of batches) {
    if (typeof records?.[Symbol.iterator] !== 'function' || typeof records.get !== 'function' ||
        typeof selectedRootIds?.has !== 'function') return undefined;
    for (const entry of records) {
      if (!Array.isArray(entry) || entry.length !== 2) return undefined;
      const [id, row] = entry;
      if (!isObject(row) || !isRef(id) || id !== row.id || !isRef(row.rootId) ||
          !isRef(row.thread) || row.channel !== spaceId) return undefined;
      const sameId = rowsById.get(id);
      const sameRoot = rowsByRoot.get(row.rootId);
      const threadRoot = rootByThread.get(row.thread);
      if ((sameId && (sameId.rootId !== row.rootId || sameId.thread !== row.thread || sameId.channel !== spaceId)) ||
          (sameRoot && (sameRoot.thread !== row.thread || sameRoot.channel !== spaceId)) ||
          (threadRoot !== undefined && threadRoot !== row.rootId)) return undefined;
      if (!sameId) rowsById.set(id, row);
      if (!sameRoot) rowsByRoot.set(row.rootId, row);
      if (threadRoot === undefined) rootByThread.set(row.thread, row.rootId);
      if (id === row.rootId && row.replyTo === null && selectedRootIds.has(id)) roots.set(id, row);
    }
  }
  return roots;
}

function isLiveRoot(row: BoardRecord | undefined): row is LiveRoot {
  return row?.deleted === false && isVersion(row.version) && isObject(row.task) &&
    isRef(row.task.owner) && isRef(row.task.state);
}

function predecessor({ channel, rootId, version, task }: LiveRoot): Predecessor {
  return { spaceId: channel, rootId, version, state: task.state };
}

/** Checks only the proposed reachable graph in the supplied reads; not write authority or Board validation. */
export function validateLocalDependencyDraft(context: LocalDependencyContext, draft: unknown): LocalDependencyResult {
  if (!isDraft(draft)) return invalid;
  const batches = admittedBatches(context);
  if (!batches) return unavailable;
  const roots = indexRoots(batches);
  if (!roots) return unavailable;
  const { target: { spaceId, rootId, version }, needs } = draft;
  const target = roots.get(rootId);
  if (!isLiveRoot(target) || target.channel !== spaceId || target.version !== version) return unavailable;

  type Visit = { root: LiveRoot; active: boolean };
  type Frame = { visit: Visit; edges: readonly string[]; next: number };
  const first = { root: target, active: true };
  const visits = new Map<string, Visit>([[rootId, first]]);
  const stack: Frame[] = [{ visit: first, edges: needs, next: 0 }];
  let sawCycle = false;
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (frame.next === frame.edges.length) {
      frame.visit.active = false;
      stack.pop();
      continue;
    }
    const id = frame.edges[frame.next++]!;
    const known = visits.get(id);
    if (known) {
      // A cycle does not waive completeness in any remaining branch.
      sawCycle ||= known.active;
      continue;
    }
    const root = roots.get(id);
    if (!isLiveRoot(root)) return unavailable;
    const edges = root.task.needs;
    if (!isEdges(edges)) return unavailable;
    const visit = { root, active: true };
    visits.set(id, visit);
    stack.push({ visit, edges, next: 0 });
  }
  if (sawCycle) return cyclic;

  const proposedIds: string[] = [];
  const predecessors: Predecessor[] = [];
  for (let i = 0; i < needs.length; i++) {
    const id = needs[i]!;
    proposedIds.push(id);
    predecessors.push(Object.freeze(predecessor(visits.get(id)!.root)));
  }
  const { tenantId, installationId, boardId } = context.binding;
  return Object.freeze({
    kind: 'checked',
    scope: Object.freeze({ tenantId, installationId, boardId }),
    target: Object.freeze({ ...predecessor(target), thread: target.thread }),
    needs: Object.freeze(proposedIds),
    predecessors: Object.freeze(predecessors),
  });
}
