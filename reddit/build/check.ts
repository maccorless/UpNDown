import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtinModules } from 'node:module';
import { Ajv2020 } from 'ajv/dist/2020.js';

// What must be true of a build before it goes to Reddit.
const root = fileURLToPath(new URL('..', import.meta.url));
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

export async function checkBuild(lines: readonly string[]): Promise<string[]> {
  const wrong: string[] = [];
  const config = JSON.parse(readFileSync(path.join(root, 'devvit.json'), 'utf8')) as { $schema: string; post: { entrypoints: Record<string, { entry: string }> } };
  const client = walk(path.join(root, 'dist/client'));
  const server = readFileSync(path.join(root, 'dist/server/index.cjs'), 'utf8');
  for (const { entry } of Object.values(config.post.entrypoints)) if (!existsSync(path.join(root, 'dist/client', entry))) wrong.push(`${entry} was not built`);

  // An address elsewhere, or a puzzle, in what players' browsers get.
  for (const file of [...client, path.join(root, 'dist/server/index.cjs')]) {
    if (/\.(woff2|png)$/.test(file)) continue;
    const text = readFileSync(file, 'utf8');
    if (/upndown\.cloud/i.test(text)) wrong.push(`${path.relative(root, file)} mentions the game's web address`);
    if (file.endsWith('.html') && /<script(?![^>]*\bsrc=)|<style|\son\w+=/i.test(text)) wrong.push(`${path.relative(root, file)} has a script or style inside it`);
    if (client.includes(file)) for (const line of lines) if (text.includes(line)) { wrong.push(`${path.relative(root, file)} holds a puzzle`); break; }
  }
  // One self-contained CommonJS file.
  const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
  for (const [, name] of server.matchAll(/\brequire\(["']([^"']+)["']\)/g)) {
    if (!builtins.has(name!)) wrong.push(`the server needs ${name}, which will not be there`);
    if (/^(node:)?fs(\/|$)/.test(name!)) wrong.push('the server uses fs, which Reddit does not have');
  }
  if (client.some((file) => file.endsWith('.map')) || /sourceMappingURL=data/.test(server)) wrong.push('source maps would be uploaded');

  const load = async (url: string): Promise<object> => (await fetch(url)).json() as Promise<object>;
  const ajv = new Ajv2020({ strict: false, validateFormats: false, loadSchema: load });
  const fits = await load(config.$schema).then((schema) => ajv.compileAsync(schema)).catch(() => null);
  if (!fits) console.warn('Reddit\'s schema could not be fetched, so devvit.json was not checked.');
  else if (fits(config)) console.log('devvit.json fits Reddit\'s current schema.');
  else wrong.push(...(fits.errors ?? []).map((e) => `devvit.json ${e.instancePath}: ${e.message}`));
  const size = (files: string[]): string => `${Math.round(files.reduce((n, f) => n + statSync(f).size, 0) / 1024)} KB`;
  console.log(`Client ${size(client)} in ${client.length} files; server ${size([path.join(root, 'dist/server/index.cjs')])}.`);
  return wrong;
}
