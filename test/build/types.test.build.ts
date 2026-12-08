import { describe, it, expect } from 'vitest';
import path from 'path';
import ts from 'typescript';

describe('bundled type declarations', function () {
  it('should export the public types', function () {
    const consumer = path.resolve(__dirname, 'types/consumer.ts');
    const program = ts.createProgram([consumer], {
      noEmit: true,
      strict: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler
    });

    const errors = ts.getPreEmitDiagnostics(program)
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));

    expect(errors).toEqual([]);
  });
});
