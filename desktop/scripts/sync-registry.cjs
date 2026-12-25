const fs = require('node:fs');
const path = require('node:path');

const src = path.resolve(__dirname, '..', '..', 'shared', 'panelRegistry.ts');
const dest = path.resolve(__dirname, '..', 'src', 'panelRegistry.ts');

const content = fs.readFileSync(src, 'utf8');
const existing = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : null;
if (existing !== content) {
  fs.writeFileSync(dest, content, 'utf8');
}
