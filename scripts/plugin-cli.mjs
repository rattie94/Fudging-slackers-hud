import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const TEMPLATES_DIR = path.join(REPO_ROOT, 'templates', 'plugins');
const PACKAGER_PATH = path.join(REPO_ROOT, 'server', 'dist', 'plugins', 'pluginPackager.js');

function printUsage() {
  console.error(
    [
      'Usage:',
      '  npm run plugin:create -- <name> --tier <declarative|sandboxed-ui|worker> [--out <dir>]',
      '  npm run plugin:validate -- <directory>',
      '  npm run plugin:pack -- <directory> [--out <file.fshud-plugin.zip>]',
    ].join('\n')
  );
}

function getArgValue(args, flag) {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return null;
  return args[idx + 1];
}

function normalizePluginId(rawName) {
  if (typeof rawName !== 'string') return null;
  const trimmed = rawName.trim();
  if (!trimmed || trimmed.length > 64) return null;
  if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes(':') || /[\x00-\x1f]/.test(trimmed)) {
    return null;
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(trimmed)) {
    return null;
  }
  const cleaned = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!cleaned) return null;
  if (cleaned.includes('.') && /^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/.test(cleaned)) {
    return cleaned;
  }
  const slug = cleaned.replace(/\./g, '-');
  const candidate = `com.community.${slug}`;
  return /^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/.test(candidate) ? candidate : null;
}

function copyDirSync(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir)) {
    const srcPath = path.join(srcDir, entry);
    const destPath = path.join(destDir, entry);
    const st = fs.lstatSync(srcPath);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else if (st.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

async function main() {
  const [, , command, ...rest] = process.argv;
  if (!command || command === '--help' || command === '-h') {
    printUsage();
    process.exit(command ? 0 : 1);
  }

  if (!fs.existsSync(PACKAGER_PATH)) {
    console.error('Server build not found. Run `npm --prefix server run build` first.');
    process.exit(1);
  }

  const { validatePluginDirectory, packPluginDirectory } = await import(
    pathToFileURL(PACKAGER_PATH).href
  );

  if (command === 'create') {
    const nameArg = rest.find((a) => !a.startsWith('--'));
    const tier = getArgValue(rest, '--tier') || 'declarative';
    const outArg = getArgValue(rest, '--out');

    const tierMap = {
      declarative: 'tier1-declarative',
      'sandboxed-ui': 'tier2-sandboxed-ui',
      worker: 'tier3-wasm-compute',
    };
    const tplName = tierMap[tier];
    if (!nameArg || !tplName) {
      printUsage();
      process.exit(1);
    }

    const pluginId = normalizePluginId(nameArg);
    if (!pluginId) {
      console.error('Invalid plugin name/ID. Use lowercase letters, digits, hyphens, or reverse-DNS.');
      process.exit(1);
    }

    const targetDir = path.resolve(outArg || path.join(process.cwd(), pluginId));
    if (fs.existsSync(targetDir)) {
      console.error(`Target directory already exists: ${path.basename(targetDir)}`);
      process.exit(1);
    }

    copyDirSync(path.join(TEMPLATES_DIR, tplName), targetDir);
    const manifestPath = path.join(targetDir, 'fshud-plugin.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.id = pluginId;
    manifest.name = nameArg;
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    const validation = validatePluginDirectory(targetDir);
    if (!validation.valid) {
      console.error('Scaffolded plugin failed validation:', validation.errors.join('; '));
      process.exit(1);
    }

    console.log(`Created ${tier} plugin "${pluginId}" in ${path.basename(targetDir)}`);
    process.exit(0);
  }

  if (command === 'validate') {
    const dirArg = rest.find((a) => !a.startsWith('--'));
    if (!dirArg) {
      printUsage();
      process.exit(1);
    }
    const targetDir = path.resolve(dirArg);
    const res = validatePluginDirectory(targetDir);
    for (const w of res.warnings) {
      console.warn(`WARN: ${w}`);
    }
    if (!res.valid) {
      for (const e of res.errors) {
        console.error(`ERROR: ${e}`);
      }
      process.exit(1);
    }
    console.log(
      `VALID: ${res.manifest?.id} v${res.manifest?.version} (${res.manifest?.tier}, ${res.fileCount} files, ${res.totalBytes} bytes)`
    );
    process.exit(0);
  }

  if (command === 'pack') {
    const dirArg = rest.find((a) => !a.startsWith('--'));
    const outArg = getArgValue(rest, '--out');
    if (!dirArg) {
      printUsage();
      process.exit(1);
    }
    const targetDir = path.resolve(dirArg);
    const res = packPluginDirectory(targetDir);
    for (const w of res.warnings) {
      console.warn(`WARN: ${w}`);
    }
    if (!res.ok || !res.zipBuffer || !res.manifest) {
      for (const e of res.errors) {
        console.error(`ERROR: ${e}`);
      }
      process.exit(1);
    }

    const outPath = path.resolve(
      outArg || path.join(process.cwd(), `${res.manifest.id}-${res.manifest.version}.fshud-plugin.zip`)
    );
    if (fs.existsSync(outPath)) {
      const outStat = fs.lstatSync(outPath);
      if (outStat.isSymbolicLink() || outStat.isDirectory()) {
        console.error('Refusing to overwrite symlink or directory at --out path.');
        process.exit(1);
      }
      if (!rest.includes('--force')) {
        console.error(`Output file already exists: ${path.basename(outPath)} (pass --force to overwrite)`);
        process.exit(1);
      }
    }
    fs.writeFileSync(outPath, res.zipBuffer);
    console.log(
      `PACKED: ${path.basename(outPath)} (${res.zipBuffer.length} bytes, sha256=${res.sha256})`
    );
    process.exit(0);
  }

  printUsage();
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
