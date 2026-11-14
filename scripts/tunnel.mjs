import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Keep an open stdin pipe: CloudPub stops its agent when a detached launcher
// closes stdin. This small supervisor lives until stop-demo.cmd stops its child.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = path.join(root, '.runtime', 'cloudpub.toml');
const exe = path.join(root, '.tools', 'cloudpub', 'clo.exe');
const action = process.argv.includes('--publish')
  ? ['publish', '--auth', 'none', '--name', 'ozon-fresh', 'http', '127.0.0.1:3000']
  : ['run'];
const child = spawn(exe, ['--conf', config, ...action], {
  cwd: root,
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'pipe'],
});
child.stdout.pipe(process.stdout);
child.stderr.pipe(process.stderr);
child.on('error', () => {
  console.error('CloudPub could not start. Check the CLI path and account sign-in.');
  process.exitCode = 1;
});
child.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
function stop() {
  child.kill();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
