// Use only in a local copy of Board's inspector build. See docs/third-party-notices.md.
import { createHash } from 'node:crypto';
import { readPackage } from './third-party-notices.mjs';

export default {
  name: 'collect-board-inspector-notices',
  generateBundle(_options, bundle) {
    const inspector = {};
    const directories = new Set();
    const virtualModules = new Set();
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== 'chunk') continue;
      inspector[chunk.fileName] = createHash('sha256').update(chunk.code).digest('hex');
      for (const [id, info] of Object.entries(chunk.modules)) {
        if (!info.renderedLength) continue;
        if (id.startsWith('\0')) virtualModules.add(id);
        const match = id.replaceAll('\\', '/').match(/^.*\/node_modules\/(?:@[^/]+\/)?[^/]+/);
        if (match) directories.add(match[0]);
      }
    }

    const groups = [];
    for (const directory of [...directories].sort()) {
      const { name, version, license, texts } = readPackage(directory);
      let group = groups.find(item => item.license === license &&
        JSON.stringify(item.texts) === JSON.stringify(texts) && !Object.hasOwn(item.packages, name));
      if (!group) {
        group = { packages: {}, license, texts };
        groups.push(group);
      }
      group.packages[name] = version;
    }
    const candidate = { inspector, virtualModules: [...virtualModules].sort(), groups };
    this.emitFile({
      type: 'asset',
      fileName: 'inspector-notices.json',
      source: JSON.stringify(candidate, null, 2) + '\n',
    });
  },
};
