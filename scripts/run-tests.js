const { spawnSync } = require('node:child_process');

const result = spawnSync(process.execPath, [
  '--test',
  'test/mahjong.test.js',
  'test/flow.test.js',
  'test/server.test.js',
], { stdio: 'inherit' });

process.exit(result.status ?? 1);
