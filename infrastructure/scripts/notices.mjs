// SPDX-License-Identifier: Apache-2.0
// Writes the licence texts of everything shipped in the web app and the API.
// Run after changing dependencies: pnpm notices
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';

const run = (command, ...args) =>
  JSON.parse(execFileSync(command, args, { encoding: 'utf8', maxBuffer: 2 ** 28 }));

function licenceTexts(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .filter((f) => f.isFile() && /^(licen[cs]e|copying|notice|copyright|ofl)/i.test(f.name))
    .map((f) => f.name)
    .sort()
    .map((name) => readFileSync(join(directory, name), 'utf8').replace(/\r/g, '').trim());
}

/** Texts that differ only in spacing are printed once, under every package that uses them. */
function write(file, packages) {
  const groups = new Map();
  for (const { id, license, directory } of packages) {
    const found = licenceTexts(directory);
    for (const text of found.length > 0 ? found : [`Licence: ${license}`]) {
      const key = text.replace(/\s+/g, ' ');
      const group = groups.get(key) ?? { text, ids: [] };
      group.ids.push(`${id} (${license})`);
      groups.set(key, group);
    }
  }
  const line = '='.repeat(79);
  const sections = [...groups.values()]
    .map(({ text, ids }) => ({ text, ids: [...new Set(ids)].sort() }))
    .sort((a, b) => (a.ids[0] < b.ids[0] ? -1 : 1))
    .map(({ text, ids }) => `${line}\n${ids.join('\n')}\n${line}\n\n${text}\n`);
  writeFileSync(file, `Third-party software included in this build\n\n${sections.join('\n')}`);
  process.stdout.write(`${file}: ${packages.length} packages, ${groups.size} texts\n`);
}

const licences = run('pnpm', 'licenses', 'list', '--prod', '--json');
const web = Object.values(licences)
  .flat()
  .filter((p) => !p.name.startsWith('@musical-sketch/'))
  .flatMap((p) =>
    p.paths.map((directory, i) => ({
      id: `${p.name} ${p.versions[i] ?? p.versions[0]}`,
      license: p.license,
      directory,
    })),
  );
write('apps/web/public/third-party-notices.txt', web);

const metadata = run(
  'cargo',
  ...['metadata', '--locked', '--format-version', '1'],
  ...['--filter-platform', 'x86_64-unknown-linux-gnu'],
);
const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]));
const reached = new Set();
const visit = (id) => {
  if (reached.has(id)) return;
  reached.add(id);
  // Build and test dependencies are not part of the program.
  for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) visit(d.pkg);
};
metadata.workspace_members.forEach(visit);
const api = metadata.packages
  .filter((p) => reached.has(p.id) && p.source)
  .map((p) => ({
    id: `${p.name} ${p.version}`,
    license: p.license ?? 'see text',
    directory: dirname(p.manifest_path),
  }));
write('apps/api/third-party-notices.txt', api);
