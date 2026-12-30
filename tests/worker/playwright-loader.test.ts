import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolvePlaywrightModule } from '../../worker/render';

describe('worker resolvePlaywrightModule', () => {
  it('resolves playwright from NODE_PATH and PLAYWRIGHT_MODULE_PATH under ESM', async () => {
    const tempRoot = mkdtempSync(path.join(tmpdir(), 'tch-pw-test-'));
    try {
      const nodeModulesDir = path.join(tempRoot, 'node_modules');
      const pwDir = path.join(nodeModulesDir, 'playwright');
      mkdirSync(pwDir, { recursive: true });
      writeFileSync(
        path.join(pwDir, 'index.js'),
        `module.exports = {
          chromium: {
            launch: async () => ({
              newPage: async () => { throw new Error('unused'); },
              close: async () => {},
            }),
          },
        };`,
        'utf8',
      );

      const fromNodePath = await resolvePlaywrightModule({
        NODE_PATH: nodeModulesDir,
      });
      expect(typeof fromNodePath.chromium.launch).toBe('function');

      const fromExplicit = await resolvePlaywrightModule({
        PLAYWRIGHT_MODULE_PATH: pwDir,
      });
      expect(typeof fromExplicit.chromium.launch).toBe('function');
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
