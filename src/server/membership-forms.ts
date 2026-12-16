import type { VerifiedSubject } from './access.js';
import type { AccessConfig, SubjectId } from './config.js';
import type { DeskPage } from './desk-html.js';

export { escapeDeskHtml as h } from './desk-html.js';

/** Request-local authority. None of these handles or functions is a browser input. */
export interface MembershipFormContext {
  readonly config: AccessConfig;
  readonly caller: VerifiedSubject;
  readonly now: number;
  readonly issuer: string;
  readonly version: string;
  versionFor(action: string): string;
  access(id: string): boolean;
  eligible(person: SubjectId): boolean;
  current(): boolean;
  change(next: AccessConfig, permitted?: () => boolean): 'committed' | 'denied' | 'stale';
}
export type MembershipFormFields = ReadonlyMap<string, string>;
export type MembershipFormResult = { readonly page: DeskPage; readonly status?: 200 | 400 | 403 | 404 | 409 | 503 } |
  { readonly redirect: string };
