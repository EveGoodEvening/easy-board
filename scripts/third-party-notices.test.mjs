import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import collector from './collect-board-inspector.mjs';
import { generate } from './third-party-notices.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'easy-board-notices-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function put(path, data) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  }

  const sdk = 'node_modules/@vercel/board';
  const packages = {
    '': { name: 'example' },
    [sdk]: { version: '1.0.0', license: 'Apache-2.0', integrity: 'sdk-pin' },
    [sdk + '/node_modules/example']: { version: '1.0.0', license: 'MIT' },
    'node_modules/example': { version: '2.0.0', license: 'MIT' },
    'node_modules/test-only': { version: '3.0.0', dev: true },
  };
  put('package-lock.json', { lockfileVersion: 3, packages });
  for (const [path, entry] of Object.entries(packages)) {
    if (!path || entry.dev) continue;
    put(path + '/package.json', { ...entry, name: path.split('node_modules/').at(-1) });
  }
  put(sdk + '/dist/inspect/app.js', 'bundle');
  put(sdk + '/LICENSE', 'SDK terms');
  put(sdk + '/NOTICE.txt', 'Extra attribution');
  put(sdk + '/node_modules/example/license.md', 'Shared terms\r\n');
  put('node_modules/example/COPYING', 'Shared terms\n');
  put('scripts/package-attributions.json', [{ packages: ['example@2.0.0'], text: 'Source credit' }]);
  put('scripts/board-notices.json', {
    version: '1.0.0', integrity: 'sdk-pin', commit: 'abc',
    inspector: { 'app.js': createHash('sha256').update('bundle').digest('hex') },
    groups: [{ packages: { embedded: '4.0.0' }, license: 'ISC', texts: ['Embedded terms'] }],
  });
  return { root, put, sdk, packages };
}

test('retains nested versions and additional notices, groups identical text and omits dev tools', t => {
  const { root } = fixture(t);
  const output = generate(root);
  assert.match(output, /`example` \| `1\.0\.0`/);
  assert.match(output, /`example` \| `2\.0\.0`/);
  assert.equal(output.split('Shared terms').length, 2);
  assert.match(output, /Extra attribution/);
  assert.match(output, /Embedded terms/);
  assert.match(output, /`example@2\.0\.0`\n\n```text\nSource credit/);
  assert.doesNotMatch(output, /test-only/);
  for (const [, id] of output.matchAll(/\(#notice-(\d+)\)/g)) {
    assert.ok(output.includes(`### Notice ${id}\n`));
  }
});

test('requires a review if a source credit becomes stale', t => {
  const { root, put } = fixture(t);
  put('scripts/package-attributions.json', [{ packages: ['example@0.0.1'], text: 'Old credit' }]);
  assert.throws(() => generate(root), /outdated attribution/);
});

test('the Board collector identifies rendered packages, chunks and virtual modules', t => {
  const { root, sdk } = fixture(t);
  let candidate;
  const context = { emitFile(asset) { candidate = JSON.parse(asset.source); } };
  collector.generateBundle.call(context, {}, {
    app: {
      type: 'chunk', fileName: 'app.js', code: 'bundle',
      modules: {
        [join(root, sdk, 'node_modules/example/index.js')]: { renderedLength: 3 },
        [join(root, sdk, 'index.js')]: { renderedLength: 5 },
        [join(root, 'node_modules/unused/a.js')]: { renderedLength: 0 },
        '\0runtime.js': { renderedLength: 1 },
      },
    },
  });
  assert.deepEqual(candidate.inspector, { 'app.js': createHash('sha256').update('bundle').digest('hex') });
  assert.deepEqual(candidate.virtualModules, ['\0runtime.js']);
  assert.deepEqual(candidate.groups.map(group => group.packages), [{ '@vercel/board': '1.0.0' }, { example: '1.0.0' }]);
});

test('rejects missing and empty licenses and stale local installs', t => {
  const { root, put } = fixture(t);
  rmSync(join(root, 'node_modules/example/COPYING'));
  assert.throws(() => generate(root), /Missing license/);
  put('node_modules/example/LICENSE', '  \n');
  assert.throws(() => generate(root), /Empty or invalid notice/);
  put('node_modules/example/package.json', { name: 'example', version: '1.9.9', license: 'MIT' });
  assert.throws(() => generate(root), /differs from package-lock/);
});

test('requires a new Board review when the archive or inspector changes', t => {
  const { root, put, sdk, packages } = fixture(t);
  put(sdk + '/dist/inspect/app.js', 'different');
  assert.throws(() => generate(root), /Unexpected Board inspector/);
  packages[sdk].integrity = 'changed-pin';
  put('package-lock.json', { lockfileVersion: 3, packages });
  assert.throws(() => generate(root), /Board changed/);
});

test('check is read-only and fails for missing or stale output. Regeneration is stable', t => {
  const { root, put } = fixture(t);
  const script = join(root, 'scripts/third-party-notices.mjs');
  copyFileSync(join(import.meta.dirname, 'third-party-notices.mjs'), script);
  const run = mode => spawnSync(process.execPath, [script, mode], { encoding: 'utf8' });
  const read = () => readFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  assert.match(run('--check').stderr, /missing or stale/);
  assert.equal(run('--write').status, 0);
  const expected = read();
  assert.equal(run('--check').status, 0);
  put('THIRD_PARTY_NOTICES.md', 'manual change');
  assert.equal(run('--check').status, 1);
  assert.equal(read(), 'manual change');
  assert.equal(run('--write').status, 0);
  assert.equal(read(), expected);
});
