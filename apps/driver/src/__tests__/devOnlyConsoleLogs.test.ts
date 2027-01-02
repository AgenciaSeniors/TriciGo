/**
 * Debug logs of the driver app run only in development builds (TG-88).
 *
 * Sentry React Native keeps every console.* call of a release build as a
 * breadcrumb of the next error, so a debug log in production sends what it
 * prints (the driver's GPS fix, the profile id, the day's earnings) to Sentry.
 * Every console.log / info / debug in app/ and src/ has to sit behind __DEV__,
 * which the release bundle replaces with false and strips. Warnings and errors
 * (console.warn / console.error) are reports of a failure and stay.
 *
 * logger.info is the channel for breadcrumbs kept on purpose: a ride event, a
 * reconnection. A log on a timer goes through logger.debug, which is __DEV__
 * only: the heartbeat's every 2 minutes filled Sentry's 100 breadcrumbs with
 * the profile id and pushed out the ones worth reading.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const DRIVER = path.resolve(__dirname, '../..');
const DEBUG_METHODS = new Set(['log', 'info', 'debug']);

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** True when the expression can only be truthy in a development build. */
function requiresDev(expr: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(expr)) return requiresDev(expr.expression);
  if (ts.isIdentifier(expr)) return expr.text === '__DEV__';
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    return requiresDev(expr.left) || requiresDev(expr.right);
  }
  return false;
}

/** True when some ancestor of `node` runs it only under a __DEV__ condition. */
function guardedByDev(node: ts.Node): boolean {
  let child: ts.Node = node;
  for (let parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isIfStatement(parent) && parent.thenStatement === child && requiresDev(parent.expression)) return true;
    if (ts.isConditionalExpression(parent) && parent.whenTrue === child && requiresDev(parent.condition)) return true;
    if (
      ts.isBinaryExpression(parent) &&
      parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      parent.right === child &&
      requiresDev(parent.left)
    ) {
      return true;
    }
  }
  return false;
}

/** `file:line` of every console.log/info/debug not behind __DEV__. */
function unguardedDebugLogs(fileName: string, source: string): string[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'console' &&
      DEBUG_METHODS.has(node.expression.name.text) &&
      !guardedByDev(node)
    ) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      found.push(`${fileName}:${line + 1}`);
    }
    node.forEachChild(visit);
  };
  visit(sf);
  return found;
}

describe('driver debug logs stay out of release builds', () => {
  it('finds unguarded logs and accepts the __DEV__ forms', () => {
    const sample = [
      "console.log('a');",
      "if (__DEV__) console.log('b');",
      "if (__DEV__ && verbose) { console.info('c'); }",
      "__DEV__ && console.debug('d');",
      "const x = __DEV__ ? console.log('e') : null;",
      "if (__DEV__) {} else console.log('f');",
      "if (!__DEV__) console.log('g');",
      "if (__DEV__ || verbose) console.log('h');",
      "console.warn('i'); console.error('j');",
    ].join('\n');
    expect(unguardedDebugLogs('sample.ts', sample)).toEqual([
      'sample.ts:1',
      'sample.ts:6',
      'sample.ts:7',
      'sample.ts:8',
    ]);
  });

  it('every console.log/info/debug of the driver app sits behind __DEV__', () => {
    const files = [...walk(path.join(DRIVER, 'app')), ...walk(path.join(DRIVER, 'src')), path.join(DRIVER, 'index.ts')];
    expect(files.length).toBeGreaterThan(50);
    const found = files.flatMap((file) =>
      unguardedDebugLogs(path.relative(DRIVER, file), fs.readFileSync(file, 'utf8')),
    );
    expect(found).toEqual([]);
  });

  it('the heartbeat, every 2 minutes, logs only in development', () => {
    const file = path.join(DRIVER, 'app/(tabs)/index.tsx');
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const levels: string[] = [];
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'logger' &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0]) &&
        node.arguments[0].text === '[Heartbeat] Sent'
      ) {
        levels.push(node.expression.name.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    expect(levels).toEqual(['debug']);
  });
});
