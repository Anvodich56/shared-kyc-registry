const { spawn } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';

const tsxCli = path.join(root, 'backend', 'node_modules', 'tsx', 'dist', 'cli.mjs');
const viteBin = path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js');

function launchNode(name, cwd, args) {
  const child = spawn(process.execPath, args, {
    cwd,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  child.on('exit', (code) => {
    console.log(`[${name}] exited with code ${code}`);
  });
  return child;
}

console.log('=== Starting Shared KYC & Bad-Debt Registry (Backend :4000 + Frontend :5173) ===');
if (isWin) {
  console.log('Backend: http://127.0.0.1:4000 | Frontend: http://127.0.0.1:5173');
}
const backend = launchNode('backend', path.join(root, 'backend'), [tsxCli, 'watch', 'src/server.ts']);
const frontend = launchNode('frontend', path.join(root, 'frontend'), [
  viteBin,
  '--host',
  '127.0.0.1',
  '--port',
  '5173',
]);

function shutdown() {
  backend.kill();
  frontend.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
