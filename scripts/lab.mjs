import { execFileSync } from 'node:child_process';
import { unlinkSync, existsSync, readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';

const [action, name, keep] = process.argv.slice(2);
const root = process.cwd();
function requireThat(ok, message) {
  if (!ok) throw new Error(message);
}
requireThat(/^[a-z0-9][a-z0-9-]{0,39}$/.test(name ?? ''), 'Use a short lowercase experiment name');
const dir = resolve(root, '../bottle-lab-' + name);
const branch = 'lab/' + name;
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const main = (...args) => git(root, ...args);
const lab = (...args) => git(dir, ...args);
const clean = cwd => requireThat(!git(cwd, 'status', '--porcelain'), 'Commit or save changes first: ' + cwd);
// npm 12 rejects the user-level allow list when inherited as a CLI override.
delete process.env.npm_config_allow_scripts;
const npmExecPath = process.env.npm_execpath;
requireThat(Boolean(npmExecPath), 'Run via "npm run lab -- <action> <name>" (npm_execpath is not set)');
const npm = (cwd, ...args) => execFileSync(process.execPath, [npmExecPath, ...args], { cwd, stdio: 'inherit' });
const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
function gate(cwd) {
  npm(cwd, 'run', 'build');
  npm(cwd, 'test');
  clean(cwd);
}

requireThat(main('branch', '--show-current') === 'main', 'Run from main');
const record = resolve(main('rev-parse', '--absolute-git-dir'), 'bottle-lab-' + name + '.json');
if (action === 'start') {
  requireThat(keep?.trim() && !existsSync(dir), 'Specify what must survive and use an unused directory');
  clean(root);
  const base = main('rev-parse', 'HEAD');
  main('worktree', 'add', '-b', branch, dir, base);
  const info = { base, keep, gitDir: lab('rev-parse', '--absolute-git-dir') };
  writeFileSync(record, JSON.stringify(info));
  console.log(dir, base, keep);
  npm(dir, 'ci', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund');
  gate(dir);
  requireThat(lab('rev-parse', 'HEAD') === base, 'Baseline moved');
  writeFileSync(record, JSON.stringify({ ...info, green: true }));
} else {
  const { base, keep: invariant, green, gitDir } = JSON.parse(readFileSync(record, 'utf8'));
  requireThat(samePath(realpathSync(dir), dir) && samePath(lab('rev-parse', '--absolute-git-dir'), gitDir) &&
    lab('branch', '--show-current') === branch, 'Wrong worktree');
  clean(dir);
  const sha = lab('rev-parse', 'HEAD');
  console.log(sha, invariant);
  if (action === 'drop') {
    main('worktree', 'remove', dir);
    unlinkSync(record);
    console.log('Retained recovery branch', branch);
  } else {
    requireThat(green, 'Initial baseline did not pass');
    requireThat(['check', 'accept'].includes(action), 'Use start, check, accept or drop');
    clean(root);
    requireThat(main('rev-parse', 'HEAD') === base, 'Main changed. Revalidate on a fresh base.');
    lab('merge-base', '--is-ancestor', base, sha);
    const changes = lab('diff', '--name-only', '--no-renames', '--diff-filter=MDT', base, sha,
      '--', 'tests', 'scripts', 'package*.json', 'vite.config.ts', 'playwright.config.ts', 'tsconfig.json', 'idea.md');
    requireThat(!changes, 'Baseline changed: ' + changes);
    gate(dir);
    npm(dir, 'run', 'test:e2e');
    clean(dir);
    clean(root);
    requireThat(main('rev-parse', 'HEAD') === base && lab('rev-parse', 'HEAD') === sha, 'Revision changed');
    if (action === 'accept') main('merge', '--ff-only', sha);
  }
}
