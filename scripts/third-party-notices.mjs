import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const licenseFile = /^(?:licen[cs]es?|copying)(?:[._-]|$)/i;
const noticeFile = /^(?:notices?|copyright|attributions?|third[._ -]?party[._ -]?(?:licen[cs]es?|notices?))(?:[._-]|$)/i;

export function readPackage(directory) {
  const { name, version, license } = readJson(join(directory, 'package.json'));
  const files = readdirSync(directory).filter(file => licenseFile.test(file) || noticeFile.test(file)).sort();
  if (!files.some(file => licenseFile.test(file)) || typeof license !== 'string' || !license.trim()) {
    throw new Error(`Missing license for ${directory}. Review the published package.`);
  }
  const texts = files.map(file => readFileSync(join(directory, file), 'utf8'));
  return { name, version, license, texts };
}

function installedPackages(root, lock) {
  if (lock.lockfileVersion !== 3 || !lock.packages?.['']) throw new Error('Expected npm lockfile v3.');
  const result = [];
  for (const location of Object.keys(lock.packages).sort()) {
    const entry = lock.packages[location];
    if (!location || entry.dev) continue;
    if (!location.startsWith('node_modules/') || location.includes('..') || entry.link) {
      throw new Error(`Review unsupported dependency location: ${location}`);
    }

    const pkg = readPackage(join(root, location));
    const name = entry.name ?? location.split('node_modules/').at(-1);
    if (pkg.name !== name || pkg.version !== entry.version || pkg.license !== entry.license) {
      throw new Error(`${location} differs from package-lock.json. Run npm ci.`);
    }
    result.push(pkg);
  }
  return result;
}

function codeBlock(text) {
  // A Markdown license may itself contain fenced examples.
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), m => m[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}text\n${text}\n${fence}`;
}

export function generate(root) {
  const lock = readJson(join(root, 'package-lock.json'));
  const packages = installedPackages(root, lock);
  const bundle = readJson(join(root, 'scripts/board-notices.json'));
  const board = lock.packages['node_modules/@vercel/board'];
  if (!board || board.dev || board.version !== bundle.version || board.integrity !== bundle.integrity) {
    throw new Error('Board changed. Review the bundled components and refresh scripts/board-notices.json.');
  }
  const inspector = join(root, 'node_modules/@vercel/board/dist/inspect');
  const files = readdirSync(inspector).filter(file => file.endsWith('.js')).sort();
  if (!files.length || !bundle.groups.length || files.length !== Object.keys(bundle.inspector).length) {
    throw new Error('Review the Board inspector inventory and its output files.');
  }
  for (const file of files) {
    const digest = bundle.inspector[file];
    const bytes = readFileSync(join(inspector, file));
    if (createHash('sha256').update(bytes).digest('hex') !== digest) {
      throw new Error(`Unexpected Board inspector file ${file}. Check the installation and bundled notices.`);
    }
  }

  const notices = new Map();
  function table(entries) {
    const rows = ['| Package | Version | Declared license | Text |', '| --- | --- | --- | --- |'];
    for (const { name, version, license, texts } of entries) {
      if (!name || !version || !license || !texts.length) throw new Error(`Incomplete notice for ${name}`);
      const links = texts.map(raw => {
        const text = raw.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trimEnd();
        if (!text || /[\0\uFFFD]/.test(text)) throw new Error(`Empty or invalid notice for ${name}`);
        if (!notices.has(text)) notices.set(text, { id: notices.size + 1, packages: new Set() });
        const notice = notices.get(text);
        notice.packages.add(`\`${name}@${version}\``);
        return `[${notice.id}](#notice-${notice.id})`;
      });
      rows.push(`| \`${name}\` | \`${version}\` | \`${license}\` | ${links.join(', ')} |`);
    }
    return rows.join('\n');
  }

  const included = bundle.groups.flatMap(({ packages, license, texts }) =>
    Object.entries(packages).map(([name, version]) => ({ name, version, license, texts })));
  const all = [...packages, ...included];
  for (const credit of readJson(join(root, 'scripts/package-attributions.json'))) {
    for (const id of credit.packages) {
      const entries = all.filter(pkg => `${pkg.name}@${pkg.version}` === id);
      if (!entries.length) throw new Error(`Review outdated attribution for ${id} in scripts/package-attributions.json.`);
      for (const pkg of entries) pkg.texts = [...pkg.texts, credit.text];
    }
  }
  const byName = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  const sections = [
    '# Third-party notices',
    'These terms apply to the third-party components listed below. They grant no license to easy-board’s own code.',
    'Generated by `npm run notices:generate` from the npm lockfile, installed production packages, the reviewed Board inventory and additional source credits. Identical texts share a link. Development tools and the host runtime are outside this inventory.',
    '## Production dependencies',
    table(packages.sort(byName)),
    `## Components bundled in @vercel/board ${bundle.version}`,
    `Board’s [build configuration](https://github.com/vercel/board/blob/${bundle.commit}/packages/board/tsdown.config.ts) embeds parts of \`experimental-a2\` in the server and ships a prebuilt inspector. The inspector includes the Rolldown runtime and the UI packages listed below. These components can differ from separately installed npm packages.`,
    bundle.note,
    table(included.sort(byName)),
    '## License and attribution texts',
  ];
  for (const [text, { id, packages }] of notices) {
    sections.push(`### Notice ${id}`, [...packages].join(', '), codeBlock(text));
  }
  return sections.join('\n\n') + '\n';
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '..');
  const output = join(root, 'THIRD_PARTY_NOTICES.md');
  const mode = process.argv[2];
  if (!['--check', '--write'].includes(mode)) throw new Error('Specify --check or --write.');
  const expected = generate(root);
  if (mode === '--write') {
    writeFileSync(output, expected);
    console.log('Updated THIRD_PARTY_NOTICES.md');
  } else if (!existsSync(output) || readFileSync(output, 'utf8').replace(/\r\n/g, '\n') !== expected) {
    console.error('THIRD_PARTY_NOTICES.md is missing or stale. Run npm run notices:generate and review the diff.');
    process.exitCode = 1;
  } else {
    console.log('THIRD_PARTY_NOTICES.md is up to date.');
  }
}
