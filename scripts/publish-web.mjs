// Builds the browser version and publishes it to GitHub Pages (the gh-pages branch of origin).
// Usage: npm run publish:web
import { execSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const run = (cmd, cwd) => execSync(cmd, { cwd, stdio: 'inherit' });
const remote = execSync('git remote get-url origin').toString().trim();
const commit = execSync('git rev-parse --short HEAD').toString().trim();

run('npx tsc --noEmit');
run('npx vitest run');
run('npx vite build');

const dir = mkdtempSync(path.join(tmpdir(), 'doable-pages-'));
try {
  cpSync('dist', dir, { recursive: true });
  writeFileSync(path.join(dir, '.nojekyll'), '');
  const name = execSync('git config user.name').toString().trim();
  const email = execSync('git config user.email').toString().trim();
  run('git init -q -b gh-pages', dir);
  run('git add -A', dir);
  run(`git -c user.name="${name}" -c user.email="${email}" commit -q -m "Publish web version (${commit})"`, dir);
  run(`git push -q --force "${remote}" gh-pages`, dir);
  console.log('Published. The site updates within a minute or two.');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
