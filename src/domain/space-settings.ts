type TemplateKind = 'bug' | 'feature' | 'security' | 'question';

export type SpaceSettingsTemplate = {
  [Kind in TemplateKind]: {
    readonly version: 1;
    readonly scenario: Kind;
    readonly defaultKind: Kind;
    readonly exampleText: string;
  };
}[TemplateKind];

export interface SpaceSettingsValue {
  readonly schemaVersion: 1;
  readonly displayName: string;
  readonly template: SpaceSettingsTemplate | null;
}

export interface SpaceSettingsRef {
  readonly settingsId: string;
  readonly revision: bigint;
}

export interface SpaceSettings extends SpaceSettingsValue, SpaceSettingsRef {
  readonly spaceId: string;
}

export function isSpaceSettingsPath(value: string): boolean {
  return typeof value === 'string' && value.length <= 2048 &&
    /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*$/u.test(value);
}

export function nextSpaceSettingsRevision(revision: bigint): bigint | undefined {
  return revision >= 1n && revision < 0x7fff_ffff_ffff_ffffn ? revision + 1n : undefined;
}

function fields(value: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).length !== keys.length) return undefined;
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    if (!Object.hasOwn(descriptors, key)) return undefined;
    const descriptor = descriptors[key];
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) return undefined;
    result[key] = descriptor.value;
  }
  return result;
}

export function parseSpaceSettingsValue(input: unknown): SpaceSettingsValue | undefined {
  const value = fields(input, ['schemaVersion', 'displayName', 'template']);
  if (value?.schemaVersion !== 1 || typeof value.displayName !== 'string' || value.displayName.length === 0) {
    return undefined;
  }
  const { displayName, template } = value;
  if (template === null) return Object.freeze({ schemaVersion: 1, displayName, template });
  const draft = fields(template, ['version', 'scenario', 'defaultKind', 'exampleText']);
  const kind = draft?.scenario;
  if (draft?.version !== 1 || draft.defaultKind !== kind ||
      (kind !== 'bug' && kind !== 'feature' && kind !== 'security' && kind !== 'question') ||
      typeof draft.exampleText !== 'string' || draft.exampleText.length === 0 || draft.exampleText.length > 10_000) {
    return undefined;
  }
  const { exampleText } = draft;
  // Narrow both discriminants together instead of admitting independent unions.
  const templateValue = <K extends TemplateKind>(scenario: K) =>
    Object.freeze({ version: 1 as const, scenario, defaultKind: scenario, exampleText });
  switch (kind) {
    case 'bug': return Object.freeze({ schemaVersion: 1, displayName, template: templateValue(kind) });
    case 'feature': return Object.freeze({ schemaVersion: 1, displayName, template: templateValue(kind) });
    case 'security': return Object.freeze({ schemaVersion: 1, displayName, template: templateValue(kind) });
    case 'question': return Object.freeze({ schemaVersion: 1, displayName, template: templateValue(kind) });
  }
}
