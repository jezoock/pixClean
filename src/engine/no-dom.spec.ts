import { describe, expect, it } from 'vitest';
import ts from 'typescript';

describe('engine isolation', () => {
  it('compiles with src/engine/tsconfig.json (lib ES2022 only, no DOM, no ambient types)', () => {
    const configPath = decodeURIComponent(new URL('./tsconfig.json', import.meta.url).pathname);
    const read = ts.readConfigFile(configPath, ts.sys.readFile);
    expect(read.error).toBeUndefined();
    const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, configPath.replace(/\/[^/]+$/, ''));
    expect(parsed.errors).toEqual([]);
    expect(parsed.options.lib?.some(l => /dom|webworker/i.test(l))).toBeFalsy();

    const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
    const diagnostics = ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    expect(diagnostics).toEqual([]);
  });

  it('would catch DOM usage (the config really lacks the DOM lib)', () => {
    const configPath = decodeURIComponent(new URL('./tsconfig.json', import.meta.url).pathname);
    const read = ts.readConfigFile(configPath, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, configPath.replace(/\/[^/]+$/, ''));
    const virtual = 'dom-probe.ts';
    const host = ts.createCompilerHost(parsed.options);
    const readFile = host.readFile.bind(host);
    const fileExists = host.fileExists.bind(host);
    host.readFile = f => (f.endsWith(virtual) ? 'export const x = new ImageData(1, 1); export const y = document.title;' : readFile(f));
    host.fileExists = f => f.endsWith(virtual) || fileExists(f);
    const program = ts.createProgram({ rootNames: [virtual], options: parsed.options, host });
    const messages = ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    expect(messages.some(m => m.includes("'ImageData'"))).toBe(true);
    expect(messages.some(m => m.includes("'document'"))).toBe(true);
  });
});
