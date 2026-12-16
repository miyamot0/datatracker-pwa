// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import vercel from '../../../vercel.json';
import tauri from '../../../src-tauri/tauri.conf.json';

type CspOptions = {
  policy: Record<string, string[]>;
  build: { sri: boolean };
};

const captured = vi.hoisted(() => ({ options: [] as CspOptions[] }));

vi.mock('vite-plugin-csp-guard', () => ({
  default: (options: CspOptions) => {
    captured.options.push(options);
    return { name: 'test-csp-guard' };
  },
}));

async function getCspOptions(desktop: boolean): Promise<CspOptions> {
  vi.resetModules();
  vi.stubEnv('VITE_DESKTOP_PILOT', desktop ? 'true' : undefined);
  captured.options.length = 0;
  await import('../../../vite.config.ts');
  expect(captured.options).toHaveLength(1);
  return captured.options[0];
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('build content security policy', () => {
  it('allows hosted module dependencies through the same origins as the Vercel header', async () => {
    const { policy, build } = await getCspOptions(false);
    const header = vercel.headers[0].headers.find(({ key }) => key === 'Content-Security-Policy')?.value;
    const scriptSources = header?.match(/(?:^|;)\s*script-src\s+([^;]+)/)?.[1].split(/\s+/);

    expect(scriptSources).toBeDefined();
    expect(policy['script-src-elem']).toEqual(scriptSources);
    expect(policy['script-src-elem']).not.toContain("'strict-dynamic'");
    expect(policy['script-src-elem']).not.toContain("'unsafe-inline'");
    expect(build.sri).toBe(true);
  });

  it('keeps desktop scripts restricted to the application origin', async () => {
    const { policy, build } = await getCspOptions(true);

    expect(policy['script-src-elem']).toEqual(["'self'"]);
    expect(policy['connect-src']).toEqual(["'self'", 'ipc:', 'http://ipc.localhost']);
    expect(tauri.app.security.csp).toContain("script-src 'self'");
    expect(tauri.app.security.csp).toContain("connect-src 'self' ipc: http://ipc.localhost");
    expect(build.sri).toBe(true);
  });

  it('selects and exposes island mode without an environment file', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_MODE', '');
    const { default: config } = await import('../../../vite.config.ts');
    if (typeof config !== 'function') throw new Error('Expected Vite config function');
    const result = await config({ command: 'build', mode: 'island', isSsrBuild: false, isPreview: false });
    expect(result.build?.outDir).toBe('dist-island');
    expect(result.define?.['import.meta.env.VITE_MODE']).toBe('"island"');
  });
});
