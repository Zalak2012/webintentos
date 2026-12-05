import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

if (!existsSync('dist')) {
  mkdirSync('dist', { recursive: true });
} else {
  for (const entry of readdirSync('dist')) {
    rmSync(join('dist', entry), { recursive: true, force: true });
  }
}

const contentWatch = spawn('npx', ['vite', 'build', '--watch', '--mode', 'development'], {
  stdio: 'inherit',
  shell: false,
  env: {
    ...process.env,
    WEBINTENTOS_NO_EMPTY: '1',
  },
});

const backgroundWatch = spawn(
  'npx',
  ['vite', 'build', '--config', 'vite.background.config.ts', '--watch', '--mode', 'development'],
  {
    stdio: 'inherit',
    shell: false,
    env: {
      ...process.env,
      WEBINTENTOS_NO_EMPTY: '1',
    },
  },
);

const shutdown = () => {
  contentWatch.kill('SIGTERM');
  backgroundWatch.kill('SIGTERM');
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
