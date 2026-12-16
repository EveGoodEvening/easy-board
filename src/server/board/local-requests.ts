import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual, types } from 'node:util';
import { BoardError, type Attachment, type Board, type Me, type MessageView, type NewTaskOptions } from '@vercel/board';
import { compileAccess, PERMISSIONS, type Permission } from '@vercel/board/access';
import { authorizeInstallationRead, authorizeSpaceAction, type BoardSpaceRights, type VerifiedSubject } from '../access.js';
import type { AuthenticatedIdentity } from '../auth.js';
import type { AccessConfig } from '../config.js';

type Installation = Pick<AccessConfig, 'tenantId' | 'installationId' | 'boardId'>;
/** Provision the actual local SDK handle, or a fault wrapper over that same handle. Never hosted. */
export type LocalRequestSource = Pick<Board, 'actors' | 'me' | 'posted' | 'reply' | 'thread' | 'upload'> & {
  tasks: { create(channel: string, input: NewTaskOptions): Promise<{ task: MessageView }> };
};
type Publication = {
  readonly source: LocalRequestSource;
  readonly config: AccessConfig;
  readonly rights: ReadonlyMap<string, BoardSpaceRights>;
};
type Authority = {
  readonly auth: {
    authenticate(session: string | undefined): Promise<AuthenticatedIdentity | undefined>;
    authenticateMutation(session: string | undefined, action: string, csrf: string | undefined):
      Promise<AuthenticatedIdentity | undefined>;
  };
  /** Synchronous live reads. Publications are immutable and replaced, never edited or reused. */
  readonly publication: () => Publication | undefined;
  readonly teamMember: (caller: AuthenticatedIdentity) => boolean;
};
type Credential = Readonly<{ session?: string; csrf?: string }>;
type Target = Readonly<{ spaceId: string; operation: 'create' | 'reply' }>;
type ReplyTarget = Readonly<{ operation: 'reply'; spaceId: string; rootId: string }>;
export type CommandTarget = Readonly<{ operation: 'create'; spaceId: string }> | ReplyTarget;
type CommandIntent = Readonly<{ text: string; noSync: boolean; needs?: readonly string[] }>;
export type CommandPhase =
  | Readonly<{ phase: 'prepare'; intent: CommandIntent }>
  | Readonly<{ phase: 'send'; submissionId: string; intent: CommandIntent }>
  | Readonly<{ phase: 'reconcile'; submissionId: string }>;
type CommandStatus = 'busy' | 'idle-dispatchable' | 'terminal-not-entered' | 'changed' |
  'unsettled' | 'terminal-receipt-contradiction' | 'remaining-dispatchable' | 'files-unresolved';
type CommandResult = ({ kind: 'prepared'; submissionId: string } | { kind: 'invalid' | 'unsupported' } |
  { kind: 'confirmed'; submissionId: string; id: string } | { kind: CommandStatus; submissionId: string }) & Partial<Effects>;
type CommandCandidate = { result: CommandResult; isCurrent: () => boolean; closeWriter?: () => Promise<boolean> };
type CommandAcquire = <T>(read: () => T) => Promise<Awaited<T>>;
type ObservedNeed = Readonly<{ spaceId: string; thread: string }>;
type Readiness = 'ready' | 'denied' | 'indeterminate';
type Identity = readonly [issuer: string, subject: string];
type Invocation = {
  readonly credential: Credential;
  readonly target: Partial<Target & Pick<ReplyTarget, 'rootId'>>;
  identity: Identity | undefined;
  publication: Publication | undefined;
  readonly routeCurrent?: () => boolean;
  readonly entryCurrent?: ((caller: AuthenticatedIdentity) => Readiness) | undefined;
  readonly needs?: Map<string, ObservedNeed> | undefined;
  readonly routed?: RoutedCommand | undefined;
  stopAware?: boolean;
  denied?: boolean;
};
type Hidden = { kind: 'denied' } | { kind: 'indeterminate' };
class AuthorityStop {
  constructor(readonly kind: Hidden['kind']) {}
}
type ReadableFile = Readonly<{ data: Blob; name: string; type?: string }>;
type SelectedFile = ReadableFile & Readonly<{ size: number; dataMime: string }>;
type Selection = readonly SelectedFile[];
type Captured = { files: Selection } | { oversized: number };
type FileInput = { kind: 'capture'; captured: Captured | undefined }
  | { kind: 'recovery'; submissionId: string; attempt: WeakRef<Attempt> };
type Draft<Files = Selection> = Readonly<{ spaceId: string; text: string; noSync: boolean; files?: Files }> & (
  | Readonly<{ operation: 'create'; needs: readonly string[] }>
  | Readonly<{ operation: 'reply'; rootId: string }>
);
type ReadableDraft = Draft<readonly ReadableFile[]>;
type SdkIdentity = Pick<Me, 'actor' | 'principal' | 'profile' | 'can'>;
type Association = Pick<MessageView, 'id' | 'thread'>;
type Attempt = {
  draft: Draft;
  storedText: string;
  identity: Identity;
  sdkIdentity: SdkIdentity;
  state: 'ready' | 'no-write' | 'stopped';
  writerInvalidated: boolean;
  messageState: MessageState;
  files: FileObservation[];
  busy: boolean;
  reservation: number;
  routedFile?: FileLease;
  rootThread?: string;
  association?: Association;
};
type FileObservation =
  | Readonly<{ state: 'not-invoked' | 'invoked' | 'uncertain' }>
  | Readonly<{ state: 'acknowledged'; attachment: Readonly<Attachment> }>;
type MessageState = 'not-invoked' | 'uncertain' | 'contradicted' | 'confirmed';
type Effects = {
  messageState: MessageState;
  fileEffects: readonly (Readonly<{ slot: number }> & FileObservation)[];
};
type Preparation = (
  | { kind: 'prepared'; submissionId: string; draft?: ReadableDraft }
  | { kind: 'unsupported'; reason: 'data-block' | 'unfrozen-mentions' | 'local-inline-limit'; draft?: ReadableDraft }
  | { kind: 'invalid' } | Hidden
) & Partial<Effects>;
type Confirmation = Readonly<{ kind: 'confirmed'; id: string; rootId: string; owner: string | null; technical: Readonly<{
  labels: Readonly<MessageView['labels']>; readCommand: string; scope: 'only on a CLI connected to the same Board';
}> }>;
type Outcome = (Confirmation
  | { kind: 'indeterminate'; draft?: ReadableDraft }
  | { kind: 'no-write'; draft: ReadableDraft }
  | { kind: 'denied' | 'changed' }
) & Partial<Effects>;
type Retained = { kind: 'no-write' | 'indeterminate' } & Partial<Effects>;

type AdmissionFailure = { kind: 'contradicted' } | { kind: 'inconclusive' };
type Admission = AdmissionFailure | Confirmation;
const contradicted = { kind: 'contradicted' } as const;
const inconclusive = { kind: 'inconclusive' } as const;

function isMissingMessage(error: unknown): boolean {
  return error instanceof BoardError && error.origin === 'board' && error.status === 404
    && error.code === 'message_not_found';
}

// Local SDK 0.57.0 returns decimal message refs. Reject aliases and non-message operands.
function messageRef(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9]\d{0,15}$/.test(value)) return false;
  const number = Number(value);
  return Number.isSafeInteger(number) && String(number) === value;
}

// Board 0.57.0 doesn't expose its mention parser or settling preview. Match its prose
// handle syntax here; leave exact actor mentions and code byte-for-byte. Data-block
// parsing and context-dependent resolution are outside this local preparation cut.
const handleName = '[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?';
const handleMention = new RegExp(
  `(?<![\\w@.-])@(${handleName}(?:/${handleName})?)(?!:\\S|[a-z0-9_/-]|\\.(?=[a-z0-9]))`,
  'gi',
);

function proseHandles(text: string) {
  const blank = (match: string) => ' '.repeat(match.length);
  return text.replace(/```[\s\S]*?```/g, blank).replace(/`[^`\n]*`/g, blank)
    .replace(/(?<![\w@.-])@\[[^\]\s]+\]/g, blank).matchAll(handleMention);
}

async function freezeStoredText(text: string, readActors: LocalRequestSource['actors']): Promise<string | undefined> {
  if (!/@[a-z0-9]/i.test(text)) return text;
  const tokens = proseHandles(text);
  let token = tokens.next();
  if (token.done) return text;

  const actors = new Map<string, string | null>();
  for (const { id, handle } of await readActors()) {
    if (!/^[^\]\s]+$/.test(id)) continue;
    const key = handle.toLowerCase();
    actors.set(key, actors.has(key) ? null : id);
  }
  let stored = '';
  let offset = 0;
  for (; !token.done; token = tokens.next()) {
    const match = token.value;
    const handle = match[1]!.toLowerCase();
    const actorId = actors.get(handle);
    if (!actorId || /[`#]/.test(actorId)) return;
    stored += `${text.slice(offset, match.index)}@[${actorId}]`;
    offset = match.index + match[0].length;
  }
  stored += text.slice(offset);
  // An unresolved handle or length fallback would put the live directory back on the
  // write path. Send only stable text that can't be settled again by the local SDK.
  if (stored.length <= 10_000 && proseHandles(stored).next().done) return stored;
}

const inlineLimit = 4_194_304;
const retainedByteLimit = 83_886_080;
let retainedCount = 0, retainedBytes = 0;

export type CommandOwnership = Readonly<{
  event: 'lane' | 'reserved' | 'allocated' | 'captured' | 'installed' | 'released' | 'settled';
  size: number;
  count: number;
  bytes: number;
}>;

class FileLease {
  state: 'reserved' | 'installed' | 'released' = 'reserved';

  constructor(readonly size: number, private readonly observe: RoutedCommand['observe']) {
    retainedCount++;
    retainedBytes += size;
  }

  release() {
    if (this.state === 'released') return;
    this.state = 'released';
    retainedCount--;
    retainedBytes -= this.size;
    this.observe('released', this.size);
  }
}

/** One foreground invocation. A stop closes admission, never settles an entered call. */
class RoutedCommand {
  static #framedLane: RoutedCommand | undefined;
  readonly #stop = new AbortController();
  #captured: Captured | undefined;
  #lease: FileLease | undefined;
  #candidate: Pick<CommandCandidate, 'isCurrent' | 'closeWriter'> | undefined;
  #settled = false;
  #entered = false;

  constructor(readonly framed: boolean, private readonly borrow: (lease?: FileLease) => void,
    private readonly settled: (lease?: FileLease) => void,
    private readonly notify?: (entry: CommandOwnership) => void) {}

  observe = (event: CommandOwnership['event'], size = 0) => {
    this.notify?.({ event, size, count: retainedCount, bytes: retainedBytes });
  };

  get signal() { return this.#stop.signal; }
  stop() { this.#stop.abort(); }

  takeLane() {
    if (!this.framed || this.signal.aborted || RoutedCommand.#framedLane) return false;
    RoutedCommand.#framedLane = this;
    this.observe('lane');
    return true;
  }

  reserve(size: number) {
    if (RoutedCommand.#framedLane !== this || this.signal.aborted || this.#lease ||
        retainedCount >= 8 || size > retainedByteLimit - retainedBytes) return false;
    this.#lease = new FileLease(size, this.observe);
    this.borrow(this.#lease);
    this.observe('reserved', size);
    return true;
  }

  capture(files: readonly (CommandFile & { data: Uint8Array<ArrayBuffer> })[]) {
    if (RoutedCommand.#framedLane !== this || this.signal.aborted || this.#captured || this.#entered) return false;
    if (files.some(({ size, data }) => size !== data.byteLength) ||
      (this.#lease && files.reduce((sum, file) => sum + file.size, 0) !== this.#lease.size)) return false;
    this.#captured = captureSelection(files.map(({ name, dataMime, data }) => ({ name, dataMime, data })));
    if (this.#captured && 'files' in this.#captured) this.observe('captured');
    return !!this.#captured && 'files' in this.#captured && this.#captured.files.length > 0;
  }

  enter() {
    if (this.#entered || this.signal.aborted || (this.framed && RoutedCommand.#framedLane !== this)) throw new AuthorityStop('indeterminate');
    this.#entered = true;
    const captured = this.#captured;
    this.#captured = undefined;
    return captured;
  }

  install(): FileLease {
    if (RoutedCommand.#framedLane !== this || this.signal.aborted || this.#lease?.state !== 'reserved')
      throw new AuthorityStop('indeterminate');
    this.#lease.state = 'installed';
    return this.#lease;
  }

  own(result: CommandResult, candidate: Pick<CommandCandidate, 'isCurrent' | 'closeWriter'>): CommandCandidate {
    this.#candidate = candidate;
    return {
      result,
      isCurrent: () => !this.signal.aborted && this.#candidate?.isCurrent() === true,
      ...(candidate.closeWriter && { closeWriter: () => this.#candidate?.closeWriter?.() ?? Promise.resolve(false) }),
    };
  }

  dispose() {
    if (this.#settled) return;
    this.#settled = true;
    this.stop();
    this.#captured = this.#candidate = undefined;
    if (RoutedCommand.#framedLane === this) RoutedCommand.#framedLane = undefined;
    const lease = this.#lease;
    this.#lease = undefined;
    this.settled(lease);
    this.observe('settled');
  }
}
const unsafeMetadata = /[\x00-\x1f\x7f\p{Cf}\u2028\u2029]/u;
const mimeToken = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const attachmentId = /^(?:[A-Za-z0-9_-]{22}|att_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const blobSize = Object.getOwnPropertyDescriptor(Blob.prototype, 'size')!.get!;
const blobSlice = Blob.prototype.slice;
const blobArrayBuffer = Blob.prototype.arrayBuffer;
const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype) as object;
const viewBuffer = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'buffer')!.get!;
const viewOffset = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteOffset')!.get!;
const viewLength = Object.getOwnPropertyDescriptor(typedArrayPrototype, 'byteLength')!.get!;
const arrayBufferPrototype = ArrayBuffer.prototype;
const nativeSlice = ArrayBuffer.prototype.slice;
const nativeSpecies = Object.getOwnPropertyDescriptor(ArrayBuffer, Symbol.species)!.get!;
const bufferDetached = Object.getOwnPropertyDescriptor(arrayBufferPrototype, 'detached')!.get!;

function blobView({ data, size, dataMime }: SelectedFile): Blob {
  return blobSlice.call(data, 0, size, dataMime);
}

function facade(draft: Draft): ReadableDraft {
  const { files, ...fields } = draft;
  if (!files) return draft;
  return Object.freeze({ ...fields, files: Object.freeze(files.map((file) => {
    const { name, type } = file;
    return Object.freeze({ name, ...(type === undefined ? {} : { type }), get data() { return blobView(file); } });
  })) });
}

function safeMetadata(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 255 && value.isWellFormed() && !unsafeMetadata.test(value);
}

// @vercel/board 0.57.0 chooses a type from the original name, then normalizes it at storage.
const extensionTypes = new Map(Object.entries({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', mp4: 'video/mp4',
  webm: 'video/webm', mov: 'video/quicktime', pdf: 'application/pdf', txt: 'text/plain',
  log: 'text/plain', md: 'text/markdown', json: 'application/json', csv: 'text/csv',
  html: 'text/html', zip: 'application/zip',
}));
const defaultType = 'application/octet-stream';

function storedName(name: string): string {
  return name.split(/[\\/]/).at(-1)!.trim() || 'file';
}

export type CommandFile = Readonly<{ name: string; dataMime: string; size: number }>;

export function commandFile(value: unknown): value is CommandFile {
  if (!record(value) || Object.keys(value).length !== 3) return false;
  const { name, dataMime, size } = value;
  return safeMetadata(name) && !!name && !storedName(name).startsWith('.') &&
    typeof dataMime === 'string' && dataMime.length <= 255 && /^[\x20-\x7e]*$/u.test(dataMime) &&
    typeof size === 'number' && Number.isSafeInteger(size) && size > 0 && size <= inlineLimit;
}

/** Shared closed projection validator. Serialized into the hashed command script with its normalizer. */
export function validFileResult(result: Record<string, unknown>, phase: string, files: readonly CommandFile[],
  normalized: (file: CommandFile) => { name: string; type: string }): boolean {
  const { kind, messageState, fileEffects, id } = result;
  if (Object.keys(result).length !== (kind === 'confirmed' ? 4 : 3) || Object.hasOwn(result, 'submissionId') ||
    (kind === 'confirmed' ? typeof id !== 'string' : Object.hasOwn(result, 'id')) ||
    !Array.isArray(fileEffects) || fileEffects.length !== files.length || files.length < 1 || files.length > 10)
    return false;
  const ids = new Set<string>();
  let acknowledged = 0, entered = '';
  for (const [slot, effect] of fileEffects.entries()) {
    if (!effect || typeof effect !== 'object' || Array.isArray(effect) || effect.slot !== slot) return false;
    if (effect.state === 'acknowledged') {
      if (acknowledged !== slot || Object.keys(effect).length !== 3) return false;
      const ack = effect.attachment;
      if (!ack || typeof ack !== 'object' || Array.isArray(ack) || Object.keys(ack).length !== 4 ||
        typeof ack.id !== 'string' || !/^(?:[A-Za-z0-9_-]{22}|att_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?![^])/u.test(ack.id) ||
        ids.has(ack.id) || ack.size !== files[slot]!.size) return false;
      const expected = normalized(files[slot]!);
      if (ack.name !== expected.name || ack.type !== expected.type) return false;
      ids.add(ack.id);
      acknowledged++;
    } else {
      if (Object.keys(effect).length !== 2) return false;
      if (effect.state !== 'not-invoked') {
        if (slot !== acknowledged || (effect.state !== 'invoked' && effect.state !== 'uncertain')) return false;
        entered = effect.state;
      }
    }
  }
  const unentered = messageState === 'not-invoked';
  if (!unentered && (acknowledged !== files.length ||
    (messageState !== 'uncertain' && messageState !== 'contradicted' && messageState !== 'confirmed'))) return false;
  if (phase === 'prepare') return kind === 'prepared' && unentered && !acknowledged && !entered;
  switch (kind) {
    case 'busy': return true;
    case 'changed': return phase === 'send' && entered !== 'invoked';
    case 'idle-dispatchable': return phase === 'reconcile' && unentered && !acknowledged && !entered;
    case 'remaining-dispatchable': return phase === 'reconcile' && unentered && acknowledged > 0 && !entered;
    case 'files-unresolved': return unentered && entered === 'uncertain';
    case 'terminal-not-entered': return unentered && !entered;
    case 'unsettled': return messageState === 'uncertain' || messageState === 'confirmed';
    case 'terminal-receipt-contradiction': return messageState === 'contradicted';
    case 'confirmed': return messageState === 'confirmed';
    default: return false;
  }
}

export function commandFileScript() {
  return `const inlineLimit = ${inlineLimit}, unsafeMetadata = ${unsafeMetadata}, mimeToken = ${mimeToken};
  const extensionTypes = new Map(${JSON.stringify(Array.from(extensionTypes))}), defaultType = ${JSON.stringify(defaultType)};
  ${[record, safeMetadata, storedName, storedType, commandFile, validFileResult].map((fn) => fn.toString()).join('\n')}`;
}
function storedType(file: Pick<SelectedFile, 'name' | 'dataMime' | 'type'>): string {
  const dot = file.name.lastIndexOf('.');
  const fallback = dot > 0 ? extensionTypes.get(file.name.slice(dot + 1).toLowerCase()) : undefined;
  const mime = (file.type || file.dataMime || fallback || defaultType).split(';', 1)[0]!.trim().toLowerCase();
  return mime.length <= 255 && mimeToken.test(mime) ? mime : defaultType;
}

function captureSelection(input: unknown): Captured | undefined {
  if (!Array.isArray(input)) return;
  const count: unknown = Object.getOwnPropertyDescriptor(input, 'length')?.value;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > 10) return;
  const files: SelectedFile[] = [];
  let oversized = false;
  for (let slot = 0; slot < count; slot++) {
    const entry: unknown = input[slot];
    if (!record(entry) || Object.keys(entry).some((key) =>
      key !== 'data' && key !== 'name' && key !== 'type' && key !== 'dataMime')) return;
    const hasType = Object.hasOwn(entry, 'type');
    const name = entry.name;
    const type = hasType ? entry.type : '';
    const mime = Object.hasOwn(entry, 'dataMime') ? entry.dataMime : '';
    if (!safeMetadata(name) || !name || storedName(name).startsWith('.')
      || !safeMetadata(type) || typeof mime !== 'string' || mime.length > 255
      || /[^\x20-\x7e]/u.test(mime) || /[^\u0000-\u00ff]/u.test(type || mime)) return;
    const dataMime = mime.toLowerCase();
    const data = entry.data;
    if (!types.isUint8Array(data)) return;
    const buffer: unknown = viewBuffer.call(data);
    if (!types.isArrayBuffer(buffer) || Object.getPrototypeOf(buffer) !== arrayBufferPrototype
      || Object.hasOwn(buffer, 'slice') || Object.hasOwn(buffer, 'constructor')
      || Object.getOwnPropertyDescriptor(arrayBufferPrototype, 'slice')?.value !== nativeSlice
      || Object.getOwnPropertyDescriptor(arrayBufferPrototype, 'constructor')?.value !== ArrayBuffer
      || Object.getOwnPropertyDescriptor(ArrayBuffer, Symbol.species)?.get !== nativeSpecies
      || bufferDetached.call(buffer)) return;
    const offset = viewOffset.call(data) as number;
    const size = viewLength.call(data) as number;
    if (size === 0) return; // Includes out-of-bounds resizable views.
    if (size > inlineLimit) {
      oversized = true;
      files.length = 0;
    }
    if (oversized) continue;
    // The pinned Blob constructor slices the backing range; pass only a fresh native view.
    const owned = new Blob([new Uint8Array(buffer, offset, size)], { type: dataMime });
    if (blobSize.call(owned) !== size) return;
    files.push(Object.freeze({ name, ...(hasType ? { type } : {}), dataMime, size, data: owned }));
  }
  return oversized ? { oversized: count } : { files: Object.freeze(files) };
}

function targetOf(input: unknown): Partial<Target> {
  if (!record(input)) return {};
  const { operation, spaceId } = input;
  return {
    ...(operation === 'create' || operation === 'reply' ? { operation } : {}),
    ...(typeof spaceId === 'string' && spaceId ? { spaceId } : {}),
  };
}

function canonicalDraft(input: unknown, resolve: (handle: unknown) => Captured | undefined):
  { draft: Draft } | { oversized: number } | undefined {
  if (!record(input)) return;
  const { operation, spaceId, text, noSync } = input;
  if ((operation !== 'create' && operation !== 'reply') || typeof spaceId !== 'string' || !spaceId
    || typeof text !== 'string' || text.length > 10_000 || text.trim().length === 0
    || (noSync !== undefined && typeof noSync !== 'boolean')) return;
  const operand = operation === 'create' ? 'needs' : 'rootId';
  if (Object.keys(input).some((key) => key !== operand && key !== 'operation'
    && key !== 'spaceId' && key !== 'text' && key !== 'noSync' && key !== 'files')) return;
  let fields: Pick<Extract<Draft, { operation: 'reply' }>, 'operation' | 'rootId'>
    | Pick<Extract<Draft, { operation: 'create' }>, 'operation' | 'needs'>;
  if (operation === 'reply') {
    if (!messageRef(input.rootId)) return;
    fields = { operation, rootId: input.rootId };
  } else {
    const needs = input.needs === undefined ? [] : input.needs;
    if (!Array.isArray(needs) || needs.length > 20) return;
    const refs: unknown[] = [...needs];
    if (!refs.every(messageRef) || new Set(refs).size !== refs.length) return;
    fields = { operation, needs: Object.freeze(refs) };
  }
  const hasFiles = Object.hasOwn(input, 'files');
  const selection = hasFiles ? resolve(input.files) : undefined;
  if (hasFiles && !selection) return;
  if (selection && 'oversized' in selection) return selection;
  const files = selection?.files;
  // SDK and Desk count UTF-16 code units; preserve the original text and private default.
  return { draft: Object.freeze({ ...fields, spaceId, text, noSync: noSync ?? true,
    ...(files?.length ? { files } : {}),
  }) };
}

function snapshot(input: unknown, resolve: (handle: unknown) => Captured | undefined) {
  let target: Partial<Target> = {};
  try {
    target = targetOf(input);
    const selection = canonicalDraft(input, resolve);
    return { target: selection && 'draft' in selection ? selection.draft : target, selection };
  } catch {
    return { target, selection: undefined };
  }
}

async function equalBytes(a: Blob, b: Blob, size: number, running: () => void): Promise<boolean> {
  const windowSize = 65_536;
  for (let start = 0; start < size; start += windowSize) {
    const end = Math.min(start + windowSize, size);
    const left = new Uint8Array(await blobArrayBuffer.call(blobSlice.call(a, start, end)));
    running();
    const right = new Uint8Array(await blobArrayBuffer.call(blobSlice.call(b, start, end)));
    running();
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  }
  return true;
}

async function equalDraft({ files, ...original }: Draft, { files: retry, ...other }: Draft, running = () => {}): Promise<boolean> {
  if (!isDeepStrictEqual(original, other) || files?.length !== retry?.length) return false;
  if (files === retry || !files || !retry) return true;
  for (const [slot, { name, type, data, dataMime, size }] of files.entries()) {
    const next = retry[slot]!;
    if (name !== next.name || type !== next.type || dataMime !== next.dataMime || size !== next.size) return false;
    if (data !== next.data && !await equalBytes(data, next.data, size, running)) return false;
  }
  return true;
}

function admitUpload(value: unknown, file: SelectedFile, files: readonly FileObservation[]): Readonly<Attachment> | undefined {
  if (!record(value)) return;
  const { id, name, type, size } = value;
  if (typeof id !== 'string' || !attachmentId.test(id) || name !== storedName(file.name) || type !== storedType(file)
    || size !== file.size || files.some((effect) => effect.state === 'acknowledged' && effect.attachment.id === id)) return;
  return Object.freeze({ id, name, type, size }) as Readonly<Attachment>;
}

function matchesAttachments(value: unknown, files: readonly FileObservation[]): boolean {
  return Array.isArray(value) && value.length === files.length && files.every((effect, slot) => {
    const item: unknown = value[slot];
    if (effect.state !== 'acknowledged' || !record(item)) return false;
    const { id, name, type, size } = effect.attachment;
    return item.id === id && item.name === name && item.type === type && item.size === size;
  });
}

function effects(messageState: MessageState, files: readonly FileObservation[]): Effects {
  return { messageState, fileEffects: files.map((file, slot) => ({ slot, ...file })) };
}

function untouched(count: number): FileObservation[] {
  return Array.from({ length: count }, () => ({ state: 'not-invoked' }));
}

function permission(value: unknown): value is Permission {
  return PERMISSIONS.some((known) => value === known);
}

function sdkIdentity(value: unknown): SdkIdentity | undefined {
  if (!record(value)) return;
  const { actor, principal, profile, can } = value;
  if (typeof actor !== 'string' || !actor || typeof principal !== 'string' || !principal
    || (profile !== null && (typeof profile !== 'string' || !profile)) || !plainRecord(can)) return;
  const capabilities: [string, readonly Permission[]][] = [];
  for (const [pattern, permissions] of Object.entries(can)) {
    if (!pattern || !Array.isArray(permissions)) return;
    const admitted: Permission[] = [];
    for (const item of permissions as unknown[]) {
      if (!permission(item) || admitted.includes(item)) return;
      admitted.push(item);
    }
    capabilities.push([pattern, Object.freeze(admitted)]);
  }
  const owned = Object.freeze(Object.fromEntries(capabilities));
  try { compileAccess(owned); } catch { return; }
  return Object.freeze({ actor, principal, profile, can: owned });
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function plainRecord(value: unknown): value is Record<string, unknown> {
  if (!record(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function labels(value: unknown): boolean {
  return plainRecord(value) && Object.values(value).every((label) => typeof label === 'string');
}

function matches(message: unknown, { draft, storedText, sdkIdentity: sdk, rootThread, association, files }: Attempt): message is MessageView {
  if (!record(message) || !messageRef(message.id) || typeof message.thread !== 'string' || !message.thread
    || message.deleted !== false || message.editedAt !== null
    || (association && (association.id !== message.id || association.thread !== message.thread))
    || message.channel !== draft.spaceId || message.text !== storedText || message.noSync !== draft.noSync
    || !record(message.by) || message.by.actor !== sdk.actor || message.by.principal !== sdk.principal
    || message.by.profile !== sdk.profile || !labels(message.labels)
    || !matchesAttachments(message.attachments, files)) return false;

  return draft.operation === 'create'
    ? message.re === null && message.replyTo === null && record(message.task) && message.task.owner === sdk.actor
      && isDeepStrictEqual(message.task.needs, draft.needs)
    : message.re === draft.rootId && message.id !== draft.rootId && message.thread === rootThread
      && message.replyTo === null && message.task === undefined;
}

function isReplyRoot(message: unknown, draft: Extract<Draft, { operation: 'reply' }>): message is MessageView {
  return record(message) && message.id === draft.rootId && message.re === null && message.replyTo === null
    && message.deleted === false && record(message.task) && typeof message.task.owner === 'string'
    && !!message.task.owner && message.channel === draft.spaceId
    && typeof message.thread === 'string' && !!message.thread;
}

function bindCandidate(message: unknown, attempt: Attempt): message is MessageView {
  if (!matches(message, attempt)) return false;
  attempt.association ??= { id: message.id, thread: message.thread };
  return true;
}

function confirmation(detail: MessageView): Confirmation {
  const { id, re, task } = detail;
  return Object.freeze({ kind: 'confirmed', id, rootId: re ?? id, owner: task?.owner ?? null,
    technical: Object.freeze({ labels: Object.freeze({ ...detail.labels }), readCommand: `vb read '${id}'`,
      scope: 'only on a CLI connected to the same Board' as const }) });
}

/** Local command owner. Keep this instance and its backend for the correlation window. */
export class LocalRequestPreparation {
  readonly #installation: Installation;
  readonly #sdk: LocalRequestSource;
  readonly #authority: Authority;
  readonly #attempts = new Map<string, Attempt>();
  readonly #fileInputs = new WeakMap<object, FileInput>();
  readonly #routed = new Set<RoutedCommand>();
  readonly #leases = new Set<FileLease>();
  #retirement: { promise: Promise<void>; resolve: () => void } | undefined;
  #retired = false;

  retire() {
    if (!this.#retirement) {
      this.#retirement = Promise.withResolvers<void>();
      this.#retired = true;
      for (const routed of this.#routed) routed.stop();
      this.#retiredSettled();
    }
    return this.#retirement.promise;
  }

  #retiredSettled() {
    if (!this.#retirement || this.#routed.size) return;
    for (const [id, attempt] of this.#attempts) if (attempt.routedFile) this.#attempts.delete(id);
    for (const lease of this.#leases) lease.release();
    this.#leases.clear();
    this.#retirement.resolve();
  }

  beginRoute(framed: boolean, observe?: (entry: CommandOwnership) => void) {
    if (this.#retired) return;
    const routed = new RoutedCommand(framed, (lease) => { if (lease) this.#leases.add(lease); }, (lease) => {
      this.#routed.delete(routed);
      if (!this.#retired && lease?.state === 'reserved') {
        lease.release();
        this.#leases.delete(lease);
      }
      this.#retiredSettled();
    }, observe);
    this.#routed.add(routed);
    return routed;
  }

  get active() { return !this.#retired; }

  constructor({ tenantId, installationId, boardId }: Installation, sdk: LocalRequestSource, authority: Authority) {
    this.#installation = { tenantId, installationId, boardId };
    this.#sdk = sdk;
    this.#authority = authority;
  }

  /** Only trusted producers of in-memory bytes may call this synchronous boundary. */
  captureFiles(input: unknown): object {
    let captured: Captured | undefined;
    try { captured = captureSelection(input); } catch { /* invalid producer selection */ }
    const handle = Object.freeze({});
    this.#fileInputs.set(handle, { kind: 'capture', captured });
    return handle;
  }

  #selection(handle: unknown, submissionId?: string, attempt?: Attempt): Captured | undefined {
    if (typeof handle !== 'object' || handle === null) return;
    const entry = this.#fileInputs.get(handle);
    if (entry?.kind === 'capture') return entry.captured;
    if (entry?.kind === 'recovery' && attempt && !attempt.routedFile && submissionId === entry.submissionId &&
      attempt === entry.attempt.deref() && attempt.draft.files) return { files: attempt.draft.files };
  }

  #retainedDraft(submissionId: string, attempt: Attempt): ReadableDraft {
    if (attempt.routedFile) throw new AuthorityStop('indeterminate');
    const draft = facade(attempt.draft);
    if (draft.files) {
      this.#fileInputs.set(draft.files, { kind: 'recovery', submissionId, attempt: new WeakRef(attempt) });
    }
    return draft;
  }

  async prepare(credential: Credential, input: unknown): Promise<Preparation> {
    const { target, selection } = snapshot(input, (handle) => this.#selection(handle));
    const call = this.#invocation(credential, target);
    return this.#prepare(call, selection);
  }

  #prepare(call: Invocation, selection: { draft: Draft } | { oversized: number } | undefined,
    observe?: (caller: AuthenticatedIdentity) => Promise<void>): Promise<Preparation> {
    return this.#run(call, async (caller): Promise<Preparation | Attempt> => {
      if (observe) await observe(caller);
      const { identity } = caller;
      if (!selection) return { kind: 'invalid' };
      if ('oversized' in selection) return {
        kind: 'unsupported', reason: 'local-inline-limit', ...effects('not-invoked', untouched(selection.oversized)),
      };
      const { draft } = selection;
      const files = untouched(draft.files?.length ?? 0);
      // The pinned write path can rewrite Board data blocks even without mentions.
      const unsupported = (reason: 'data-block' | 'unfrozen-mentions'): Preparation => ({
        kind: 'unsupported', reason, ...(!call.routeCurrent && { draft: facade(draft) }),
        ...(files.length && !call.routeCurrent ? effects('not-invoked', files) : {}),
      });
      if (draft.text.includes('json#')) return unsupported('data-block');
      const sdk = sdkIdentity(await this.#acquire(call, () => this.#sdk.me()));
      if (!sdk) return { kind: 'indeterminate', ...(files.length && !call.routeCurrent ?
        { draft: facade(draft), ...effects('not-invoked', files) } : {}) };
      const storedText = await freezeStoredText(draft.text, () => this.#acquire(call, () => this.#sdk.actors()));
      if (storedText === undefined) return unsupported('unfrozen-mentions');
      return { draft, storedText, identity: [identity.issuer, identity.subject], sdkIdentity: sdk,
        state: 'ready', writerInvalidated: false, messageState: 'not-invoked', files, busy: false, reservation: 0 };
    }, (result, caller) => {
      if ('kind' in result) return result;
      const submissionId = randomUUID();
      if (call.routed?.framed) {
        const readiness = call.entryCurrent?.(caller);
        if (readiness && readiness !== 'ready') throw new AuthorityStop(readiness);
        result.routedFile = call.routed.install();
      }
      this.#attempts.set(submissionId, result);
      if (result.routedFile) call.routed!.observe('installed', result.routedFile.size);
      return { kind: 'prepared', submissionId,
        ...(result.files.length && !result.routedFile ?
          { draft: this.#retainedDraft(submissionId, result), ...effects(result.messageState, result.files) } : {}) };
    });
  }

  /** The URL selects authority. Visibility runs only after an existing ID has been bound. */
  async routePhase(credential: Credential, target: CommandTarget, input: CommandPhase, routeCurrent: () => boolean,
    observe: (acquire: CommandAcquire, caller: AuthenticatedIdentity, needs: readonly string[],
      bindNeed: (id: string, observed: ObservedNeed) => void) => Promise<Readiness>,
    entryCurrent?: (caller: AuthenticatedIdentity) => Readiness, routed?: RoutedCommand):
    Promise<Hidden | CommandCandidate> {
    if (routed && !this.#routed.has(routed)) return { kind: 'indeterminate' };
    let captured: Captured | undefined;
    try { captured = routed?.enter(); }
    catch { return { kind: 'indeterminate' }; }
    if (routed?.framed && (!captured || input.phase === 'reconcile')) return { kind: 'indeterminate' };
    const needs = target.operation === 'create' ? new Map<string, ObservedNeed>() : undefined;
    const call: Invocation = { ...this.#invocation(credential, target), routeCurrent, entryCurrent, needs, routed,
      stopAware: routed?.framed === true };
    const look = async (caller: AuthenticatedIdentity, draft?: Draft) => {
      const operands = draft?.operation === 'create' ? draft.needs : [];
      const visibility = await observe((read) => this.#acquire(call, read), caller, operands,
        (id, observed) => { needs?.set(id, observed); });
      if (visibility !== 'ready') throw new AuthorityStop(visibility);
    };
    const selectionOf = () => {
      if (input.phase === 'reconcile') return;
      const selected = canonicalDraft({
        ...target, text: input.intent.text, noSync: input.intent.noSync,
        ...(input.intent.needs !== undefined && { needs: input.intent.needs }),
        ...(routed?.framed && { files: true }),
      }, () => captured);
      captured = undefined;
      return selected;
    };
    if (input.phase === 'prepare') {
      const selection = selectionOf();
      const prepared = await this.#prepare(call, selection, (caller) =>
        look(caller, selection && 'draft' in selection ? selection.draft : undefined));
      if (prepared.kind === 'denied' || prepared.kind === 'indeterminate') return { kind: prepared.kind };
      if (prepared.kind !== 'prepared') return { result: { kind: prepared.kind },
        isCurrent: () => this.active && routeCurrent() };
      const attempt = this.#attempts.get(prepared.submissionId)!;
      return this.#commandCandidate(prepared, attempt, call, input.phase, 0);
    }

    const { submissionId } = input;
    let reserved: Attempt | undefined;
    const release = () => {
      if (!reserved) return;
      reserved.busy = false;
      reserved.reservation++;
      reserved = undefined;
    };
    try {
      return await this.#run(call, async (caller) => {
        const attempt = this.#attempts.get(submissionId);
        if (!attempt || attempt.identity[0] !== caller.identity.issuer || attempt.identity[1] !== caller.identity.subject
          || attempt.draft.operation !== target.operation || attempt.draft.spaceId !== target.spaceId
          || (target.operation === 'reply' && (attempt.draft.operation !== 'reply' || attempt.draft.rootId !== target.rootId))
          || (attempt.files.length && (!attempt.routedFile || !routed)) ||
          (input.phase === 'send' && attempt.routedFile && !routed?.framed)) throw new AuthorityStop('denied');
        if (input.phase === 'send' && routed?.framed && !attempt.routedFile) throw new AuthorityStop('indeterminate');
        if (attempt.routedFile) call.stopAware = true;
        await look(caller, attempt.draft);
        let selection = selectionOf();
        const same = input.phase !== 'send' || (!!selection && 'draft' in selection && (attempt.routedFile
          ? await equalDraft(attempt.draft, selection.draft, () => this.#checkRunning(call))
          : isDeepStrictEqual(selection.draft, attempt.draft)));
        selection = undefined;
        this.#checkRunning(call);
        const candidate = (result: CommandResult) => {
          // Snapshot the classified state, not a later state after final authentication.
          release();
          return this.#commandCandidate(result, attempt, call, input.phase);
        };
        const status = (kind: CommandStatus) => candidate({ kind, submissionId });
        if (attempt.busy) return status('busy');
        if (!same) return status('changed');
        const terminal = this.#commandTerminal(attempt);
        if (terminal) return status(terminal);
        const idle = attempt.messageState === 'not-invoked';
        if (input.phase === 'reconcile' && idle)
          return status(attempt.files[0]?.state === 'acknowledged' ? 'remaining-dispatchable' : 'idle-dispatchable');
        if (input.phase === 'send' && !idle) return status('unsettled');

        reserved = attempt;
        attempt.busy = true;
        attempt.reservation++;
        const confirmed = input.phase === 'send' ? await this.#advance(call, submissionId, attempt)
          : await this.#reconcile(call, submissionId, attempt);
        if (confirmed) return candidate({ kind: 'confirmed', submissionId, id: confirmed.id });
        const stopped = this.#commandTerminal(attempt);
        if (attempt.routedFile && !stopped && attempt.messageState === 'not-invoked') throw new AuthorityStop('indeterminate');
        return status(stopped ?? 'unsettled');
      }, (candidate) => candidate);
    } finally {
      release();
    }
  }

  #commandTerminal(attempt: Attempt): CommandStatus | undefined {
    if (attempt.messageState === 'contradicted') return 'terminal-receipt-contradiction';
    if (attempt.files.some(({ state }) => state === 'uncertain')) return 'files-unresolved';
    if (attempt.state !== 'ready' || attempt.writerInvalidated)
      return attempt.messageState === 'not-invoked' ? 'terminal-not-entered' : 'unsettled';
  }

  #commandCandidate(result: CommandResult, attempt: Attempt, call: Invocation, phase: CommandPhase['phase'],
    reservation = attempt.reservation): Hidden | CommandCandidate {
    const { messageState, state, writerInvalidated } = attempt;
    const slots = attempt.routedFile ? attempt.files.slice() : undefined;
    const isCurrent = () => !this.#retired && call.routeCurrent?.() === true && attempt.reservation === reservation
      && attempt.messageState === messageState && attempt.state === state && attempt.writerInvalidated === writerInvalidated
      && (!slots || (!writerInvalidated && slots.every((slot, i) => attempt.files[i] === slot)));
    if (!call.routed || !slots) return { result, isCurrent };
    const facts = effects(messageState, slots);
    const projection = { kind: result.kind, ...facts, ...(result.kind === 'confirmed' && { id: result.id }) };
    if (!validFileResult(projection, phase, attempt.draft.files!,
      (file) => ({ name: storedName(file.name), type: storedType(file) }))) return { kind: 'indeterminate' };
    return call.routed.own({ ...result, ...facts }, {
      isCurrent,
      closeWriter: async () => {
        if (!isCurrent()) return false;
        try { return await this.#observeWriter(call, attempt) === 'match'; }
        catch { return false; }
      },
    });
  }

  async submit(credential: Credential, submissionId: string, input: unknown): Promise<Outcome> {
    const attempt = this.#directAttempt(submissionId);
    const { target, selection } = snapshot(input, (handle) => this.#selection(handle, submissionId, attempt));
    const call = this.#invocation(credential, attempt?.draft ?? target, attempt?.identity);
    let ownsBusy = false;
    try {
      return await this.#run(call, async (): Promise<'changed' | 'hidden' | Retained | (Confirmation & Partial<Effects>)> => {
        if (!attempt) return 'hidden';
        ownsBusy = !attempt.busy;
        if (ownsBusy) { attempt.busy = true; attempt.reservation++; }
        if (!selection || !('draft' in selection) || !await equalDraft(attempt.draft, selection.draft)) return 'changed';
        const attachmentAttempt = attempt.files.length !== 0;
        if (attachmentAttempt && attempt.writerInvalidated) return 'hidden';
        const confirmed = ownsBusy && attempt.state === 'ready' && attempt.messageState !== 'contradicted'
          ? await this.#advance(call, submissionId, attempt) : undefined;
        if (attachmentAttempt && attempt.writerInvalidated) return 'hidden';
        const observed = attachmentAttempt ? effects(attempt.messageState, attempt.files) : {};
        const result = confirmed ? { ...confirmed, ...observed } : {
          kind: attempt.state === 'no-write' ? 'no-write' as const : 'indeterminate' as const, ...observed,
        };
        if (attachmentAttempt && await this.#observeWriter(call, attempt) !== 'match') return 'hidden';
        return result;
      }, (result): Outcome => {
        if (result === 'changed') return { kind: 'changed' };
        if (result === 'hidden' || !attempt || (attempt.files.length && attempt.writerInvalidated)) return { kind: 'indeterminate' };
        if (result.kind === 'confirmed') return result;
        return { ...result, draft: this.#retainedDraft(submissionId, attempt) };
      });
    } finally {
      if (attempt && ownsBusy) { attempt.busy = false; attempt.reservation++; }
    }
  }
  #directAttempt(submissionId: string) {
    const attempt = this.#attempts.get(submissionId);
    return attempt?.routedFile ? undefined : attempt;
  }

  #checkRunning(call: Invocation) {
    this.#checkOwner(call);
    if (call.stopAware && call.routed?.signal.aborted) throw new AuthorityStop('indeterminate');
  }

  #invocation({ session, csrf }: Credential, target: Invocation['target'], identity?: Identity): Invocation {
    return { credential: { ...(session === undefined ? {} : { session }), ...(csrf === undefined ? {} : { csrf }) },
      target, identity, publication: undefined };
  }

  #authentication({ credential: { session, csrf }, target }: Invocation) {
    return target.operation ? this.#authority.auth.authenticateMutation(session, target.operation, csrf)
      : this.#authority.auth.authenticate(session);
  }

  #checkOwner(call: Invocation) {
    if (this.#retired || (call.routeCurrent && !call.routeCurrent())) throw new AuthorityStop('denied');
  }

  #current(call: Invocation, caller: AuthenticatedIdentity | undefined) {
    this.#checkOwner(call);
    const { identity } = call;
    if (!caller || (identity && (caller.identity.issuer !== identity[0] || caller.identity.subject !== identity[1]))) {
      throw new AuthorityStop('denied');
    }
    let current;
    let teamMember;
    try {
      current = this.#authority.publication();
      teamMember = this.#authority.teamMember(caller);
    } catch {
      throw new AuthorityStop('indeterminate');
    }
    if (!teamMember) throw new AuthorityStop('denied');
    if (!current) throw new AuthorityStop('indeterminate');
    const { config, rights, source } = current;
    const { tenantId, installationId, boardId } = this.#installation;
    const { spaceId, operation } = call.target;
    const verified: VerifiedSubject = { ...caller, teamMember };
    if (current !== call.publication || source !== this.#sdk || config.tenantId !== tenantId
      || config.installationId !== installationId || config.boardId !== boardId
      || !authorizeInstallationRead(config, verified).allowed
      || (spaceId && operation && (!authorizeSpaceAction(config, verified, { spaceId, action: operation }, rights.get(spaceId)).allowed
        || !authorizeSpaceAction(config, verified, { spaceId, action: 'read' }, rights.get(spaceId)).allowed))) {
      throw new AuthorityStop('denied');
    }
    return { config, rights, verified };
  }

  async #run<T, R>(call: Invocation, work: (caller: AuthenticatedIdentity) => Promise<T>, present: (value: T, caller: AuthenticatedIdentity) => R):
    Promise<R | Hidden> {
    let result: { value: T } | undefined;
    let failure: Hidden['kind'] = 'indeterminate';
    let admitted: AuthenticatedIdentity | undefined;
    try {
      call.publication = this.#authority.publication();
      admitted = this.#current(call, await this.#authentication(call)).verified;
      if (call.routeCurrent) call.identity = [admitted.identity.issuer, admitted.identity.subject];
      this.#checkRunning(call);
      result = { value: await work(admitted) };
    } catch (error) {
      if (error instanceof AuthorityStop) failure = error.kind;
    }
    try {
      const final = this.#current(call, await this.#authentication(call)).verified;
      if (call.denied) return { kind: 'denied' };
      if (call.stopAware && call.routed?.signal.aborted) return { kind: failure };
      return result ? present(result.value, final) : { kind: failure };
    } catch (error) {
      if (call.denied) return { kind: 'denied' };
      if (failure !== 'denied' && !(error instanceof AuthorityStop)) {
        try { if (admitted) this.#current(call, admitted); else this.#checkOwner(call); }
        catch (known) { if (known instanceof AuthorityStop && known.kind === 'denied') return { kind: 'denied' }; }
      }
      return { kind: failure === 'denied' ? failure : error instanceof AuthorityStop ? error.kind : 'indeterminate' };
    }
  }

  async #acquire<T>(call: Invocation, enter: (authority: { config: AccessConfig; rights: Publication['rights'];
    verified: VerifiedSubject }) => T): Promise<Awaited<T>> {
    let caller;
    try {
      caller = await this.#authentication(call);
    } catch {
      this.#checkOwner(call);
      throw new AuthorityStop('indeterminate');
    }
    let current;
    try { current = this.#current(call, caller); }
    catch (error) {
      if (call.routeCurrent && error instanceof AuthorityStop && error.kind === 'denied') call.denied = true;
      throw error;
    }
    if (call.stopAware && call.routed?.signal.aborted) throw new AuthorityStop('indeterminate');
    // No yield between the synchronous publication/eligibility checks and SDK entry.
    return await enter(current);
  }

  async #observeWriter(call: Invocation, attempt: Attempt): Promise<'match' | 'mismatch' | 'unavailable'> {
    try {
      const binding = sdkIdentity(await this.#acquire(call, () => this.#sdk.me()));
      if (!binding) return 'unavailable';
      if (isDeepStrictEqual(binding, attempt.sdkIdentity)) return 'match';
      attempt.writerInvalidated = true;
      return 'mismatch';
    } catch (error) {
      if (error instanceof AuthorityStop) throw error;
      return 'unavailable';
    }
  }

  async #checkWriter(call: Invocation, attempt: Attempt): Promise<boolean> {
    if (attempt.files.length) {
      const writer = await this.#observeWriter(call, attempt);
      if (writer === 'unavailable') {
        if (attempt.messageState === 'not-invoked') attempt.state = 'stopped';
        throw new AuthorityStop('indeterminate');
      }
      return writer === 'match';
    }
    // I3bw: malformed/changed writer stops text attempts; rejected receipt reads remain retryable.
    let current: unknown;
    try {
      current = await this.#acquire(call, () => this.#sdk.me());
    } catch (error) {
      if (error instanceof AuthorityStop) throw error;
      if (attempt.messageState === 'not-invoked') attempt.state = 'stopped';
      else attempt.messageState = 'uncertain';
      return false;
    }
    const sdk = attempt.sdkIdentity;
    if (!record(current) || current.actor !== sdk.actor || current.principal !== sdk.principal
      || current.profile !== sdk.profile || !isDeepStrictEqual(current.can, sdk.can)) {
      attempt.state = 'stopped';
      return false;
    }
    return true;
  }

  async #beforeWrite(call: Invocation, attempt: Attempt): Promise<boolean> {
    if (attempt.writerInvalidated) return false;
    let target: 'ready' | 'denied' | 'indeterminate' = 'indeterminate';
    try {
      target = await this.#checkTargets(call, attempt) ? 'ready' : 'denied';
    } catch (error) {
      if (error instanceof AuthorityStop) throw error;
      if (call.denied) target = 'denied';
    }
    if (target !== 'ready') {
      if (call.routeCurrent && attempt.draft.operation === 'create') throw new AuthorityStop(target);
      // A newer exact target denial survives an inconclusive closing lookup.
      if (call.routeCurrent && target === 'denied') call.denied = true;
      await this.#acquire(call, () => { attempt.state = 'no-write'; });
      if (call.routeCurrent) throw new AuthorityStop(target);
      return false;
    }
    return this.#checkWriter(call, attempt);
  }

  async #advance(call: Invocation, submissionId: string, attempt: Attempt): Promise<Confirmation | undefined> {
    const { draft } = attempt;
    const reservation = attempt.reservation;
    const beforeEntry = (verified: AuthenticatedIdentity) => {
      const readiness = call.entryCurrent?.(verified);
      if (readiness && readiness !== 'ready') {
        if (readiness === 'denied') call.denied = true;
        throw new AuthorityStop(readiness);
      }
      if (!attempt.busy || attempt.reservation !== reservation || attempt.state !== 'ready' ||
          attempt.messageState !== 'not-invoked' || attempt.writerInvalidated) throw new AuthorityStop('indeterminate');
    };
    if (attempt.messageState === 'not-invoked') {
      for (const [slot, file] of (draft.files ?? []).entries()) {
        const effect = attempt.files[slot]!.state;
        if (effect === 'acknowledged') continue;
        if (effect !== 'not-invoked') return;
        if (!await this.#beforeWrite(call, attempt)) return;
        const { name, type } = file;
        const input = { name, ...(type === undefined ? {} : { type }), data: blobView(file) };
        try {
          const value = await this.#acquire(call, ({ verified }) => {
            beforeEntry(verified);
            if (attempt.files[slot]!.state !== 'not-invoked') throw new AuthorityStop('indeterminate');
            attempt.files[slot] = { state: 'invoked' };
            return this.#sdk.upload(input);
          });
          const attachment = admitUpload(value, file, attempt.files);
          if (attachment) {
            attempt.files[slot] = { state: 'acknowledged', attachment };
            continue;
          }
        } catch (error) {
          if (error instanceof AuthorityStop) throw error;
        }
        attempt.files[slot] = { state: 'uncertain' };
        attempt.state = 'stopped';
        return;
      }
      if (!await this.#beforeWrite(call, attempt)) return;
      const attachments = attempt.files.flatMap((file) => file.state === 'acknowledged' ? [file.attachment.id] : []);
      Object.freeze(attachments);
      const payload = Object.freeze({
        id: submissionId, text: attempt.storedText, noSync: draft.noSync,
        ...(attachments.length ? { attachments } : {}),
      });
      let send: () => Promise<unknown>;
      if (draft.operation === 'create') {
        const needs = [...draft.needs];
        Object.freeze(needs);
        const input = Object.freeze({ ...payload, needs });
        send = () => this.#sdk.tasks.create(draft.spaceId, input);
      } else {
        send = () => this.#sdk.reply(draft.rootId, payload);
      }
      let ack: unknown;
      try {
        ack = await this.#acquire(call, ({ verified }) => {
          beforeEntry(verified);
          // Entered calls are never replayable, including on typed rejection.
          attempt.messageState = 'uncertain';
          return send();
        });
      } catch (error) {
        if (error instanceof AuthorityStop) throw error;
        return;
      }
      if (!bindCandidate(draft.operation === 'create' && record(ack) ? ack.task : ack, attempt)) {
        attempt.messageState = 'contradicted';
        return;
      }
    } else {
      if (!await this.#checkWriter(call, attempt)) return;
      attempt.messageState = 'uncertain';
    }
    return this.#receipt(call, submissionId, attempt);
  }

  async #reconcile(call: Invocation, submissionId: string, attempt: Attempt) {
    if (!await this.#checkWriter(call, attempt)) return;
    attempt.messageState = 'uncertain';
    return this.#receipt(call, submissionId, attempt);
  }

  async #receipt(call: Invocation, submissionId: string, attempt: Attempt) {
    if (attempt.writerInvalidated) return;
    const admission = await this.#admit(call, submissionId, attempt);
    if (admission.kind === 'inconclusive') return;
    attempt.messageState = admission.kind;
    if (admission.kind === 'confirmed') return admission;
  }

  async #admit(call: Invocation, submissionId: string, attempt: Attempt): Promise<Admission> {
    const { draft } = attempt;
    // A rejected client-ID lookup (including post_not_found) is not an exact contradiction.
    let landed: unknown;
    try {
      landed = await this.#acquire(call, () => this.#sdk.posted(submissionId));
    } catch (error) {
      if (error instanceof AuthorityStop) throw error;
      return inconclusive;
    }
    if (!bindCandidate(landed, attempt)) return contradicted;

    if (draft.operation === 'create') {
      const page = await this.#readBoundDetail(call, landed.id, { limit: 1 });
      if (page.kind !== 'page') return page;
      return matches(page.message, attempt) ? confirmation(page.message) : contradicted;
    }

    // A reply operand still returns a root and reply window. Start from the bound
    // root on every reconciliation and follow message IDs, not the log cursor.
    const limit = 32;
    let after = draft.rootId;
    for (;;) {
      const page = await this.#readBoundDetail(call, draft.rootId, { after, limit });
      if (page.kind !== 'page') return page;
      if (!isReplyRoot(page.message, draft) || page.message.thread !== landed.thread) return contradicted;

      let exactDetail: Confirmation | undefined;
      const root = Number(draft.rootId);
      let previous = Number(after);
      for (const reply of page.replies) {
        if (!record(reply) || !messageRef(reply.id)) return contradicted;
        const id = Number(reply.id);
        if (id <= previous
          || reply.re !== draft.rootId || reply.channel !== draft.spaceId || reply.thread !== landed.thread
          || reply.task !== undefined
          || (reply.replyTo !== null && (!messageRef(reply.replyTo)
            || Number(reply.replyTo) <= root || Number(reply.replyTo) >= id))) return contradicted;
        previous = id;
        after = reply.id;
        if (reply.id === landed.id) {
          if (!matches(reply, attempt)) return contradicted;
          exactDetail = confirmation(reply);
        }
      }
      if (exactDetail) return exactDetail;
      if (page.replies.length < limit) return contradicted;
    }
  }

  async #readThread(call: Invocation, id: string, range: { limit: number; after?: string }) {
    const exactRouteRoot = call.routeCurrent !== undefined && call.target.rootId === id;
    try {
      const detail = await this.#acquire(call, () => this.#sdk.thread(id, range));
      if (exactRouteRoot) {
        // Record visibility separately from receipt admission and effect accounting.
        const message: unknown = detail?.message;
        if (record(message) && message.id === id && message.deleted === true) call.denied = true;
      }
      return detail;
    } catch (error) {
      if (exactRouteRoot && isMissingMessage(error)) call.denied = true;
      throw error;
    }
  }

  async #readBoundDetail(call: Invocation, id: string, range: { limit: number; after?: string }): Promise<
    AdmissionFailure | { kind: 'page'; message: unknown; replies: readonly unknown[] }
  > {
    let detail: unknown;
    try {
      detail = await this.#readThread(call, id, range);
    } catch (error) {
      if (error instanceof AuthorityStop) throw error;
      return isMissingMessage(error) ? contradicted : inconclusive;
    }
    if (!record(detail) || !Array.isArray(detail.replies) || detail.replies.length > range.limit) return contradicted;
    return { kind: 'page', message: detail.message, replies: detail.replies };
  }

  async #checkTargets(call: Invocation, attempt: Attempt): Promise<boolean> {
    const { draft } = attempt;
    if (draft.operation === 'reply') {
      const { message } = await this.#readThread(call, draft.rootId, { limit: 1 });
      if (!isReplyRoot(message, draft) || (attempt.rootThread !== undefined && attempt.rootThread !== message.thread)) return false;
      attempt.rootThread = message.thread;
      return true;
    }
    for (const target of draft.needs) {
      const observed = call.needs?.get(target);
      if (call.routeCurrent && !observed) throw new AuthorityStop('indeterminate');
      const { channel, id, re, replyTo, deleted, task, thread } = await this.#acquire(call,
        () => this.#sdk.thread(target, { limit: 1 })).then(({ message }) => message, (error: unknown) => {
          if (observed && isMissingMessage(error)) call.denied = true;
          throw error;
        });
      if (observed) {
        const exact = id === target && channel === observed.spaceId && thread === observed.thread &&
          re === null && replyTo === null;
        if (exact && (deleted === true || task?.state === 'canceled')) {
          call.denied = true;
          throw new AuthorityStop('denied');
        }
        if (!exact || deleted !== false || !task?.owner) throw new AuthorityStop('indeterminate');
      } else if (id !== target || re !== null || replyTo !== null || deleted !== false
        || !task?.owner || !thread || task.state === 'canceled') return false;
      // Authorize the channel of the admitted observation against live rights.
      const readable = await this.#acquire(call, ({ config, rights, verified }) =>
        authorizeSpaceAction(config, verified, { spaceId: channel, action: 'read' }, rights.get(channel)).allowed);
      if (!readable) return false;
    }
    return true;
  }
}
