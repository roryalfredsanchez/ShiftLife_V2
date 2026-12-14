import fs from 'node:fs';

export interface AuthContext {
  uid: string;
  token: {
    email?: string;
    email_verified?: boolean;
  };
}

export class RulesTimestamp {
  readonly ms: number;
  constructor(ms: number) {
    this.ms = ms;
  }
  valueOf() {
    return this.ms;
  }
}

export class RulesDuration {
  readonly ms: number;
  constructor(ms: number) {
    this.ms = ms;
  }
  valueOf() {
    return this.ms;
  }
}

export type Operation = 'get' | 'list' | 'create' | 'update' | 'delete';

interface ParsedFunction {
  name: string;
  params: string[];
  body: string;
}

interface ParsedAllow {
  ops: Operation[];
  expr: string;
}

interface ParsedMatch {
  segments: string[];
  allows: ParsedAllow[];
  children: ParsedMatch[];
}

interface RulesAST {
  functions: Map<string, ParsedFunction>;
  rootMatch: ParsedMatch;
}

// ============================================================================
// PARSER FOR REAL firestore.rules FILE
// ============================================================================

function stripComments(source: string): string {
  let out = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (!inSingle && !inDouble && ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (!inSingle && !inDouble && ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i++;
      continue;
    }
    if (!inDouble && ch === "'" && source[i - 1] !== '\\') {
      inSingle = !inSingle;
      out += ch;
      continue;
    }
    if (!inSingle && ch === '"' && source[i - 1] !== '\\') {
      inDouble = !inDouble;
      out += ch;
      continue;
    }
    out += ch;
  }
  return out;
}

function findMatchingBrace(src: string, openIdx: number): number {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (!inDouble && ch === "'" && src[i - 1] !== '\\') inSingle = !inSingle;
    else if (!inSingle && ch === '"' && src[i - 1] !== '\\') inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) return i;
      }
    }
  }
  throw new Error(`Unmatched brace starting at index ${openIdx}`);
}

function expandOperations(rawOps: string[]): Operation[] {
  const result = new Set<Operation>();
  for (const op of rawOps.map((o) => o.trim())) {
    if (op === 'read') {
      result.add('get');
      result.add('list');
    } else if (op === 'write') {
      result.add('create');
      result.add('update');
      result.add('delete');
    } else if (op === 'get' || op === 'list' || op === 'create' || op === 'update' || op === 'delete') {
      result.add(op);
    }
  }
  return Array.from(result);
}

function parseMatchBody(body: string, functions: Map<string, ParsedFunction>): {
  allows: ParsedAllow[];
  children: ParsedMatch[];
} {
  const allows: ParsedAllow[] = [];
  const children: ParsedMatch[] = [];
  let i = 0;

  while (i < body.length) {
    while (i < body.length && /\s/.test(body[i])) i++;
    if (i >= body.length) break;

    if (body.startsWith('function ', i)) {
      const openParen = body.indexOf('(', i);
      const closeParen = body.indexOf(')', openParen);
      const openBrace = body.indexOf('{', closeParen);
      const closeBrace = findMatchingBrace(body, openBrace);
      const name = body.slice(i + 9, openParen).trim();
      const paramStr = body.slice(openParen + 1, closeParen).trim();
      const params = paramStr ? paramStr.split(',').map((p) => p.trim()) : [];
      const fnBodyRaw = body.slice(openBrace + 1, closeBrace).trim();
      const returnMatch = fnBodyRaw.match(/^return\s+([\s\S]+?);\s*$/);
      if (!returnMatch) {
        throw new Error(`Unsupported function body for ${name}: ${fnBodyRaw}`);
      }
      functions.set(name, { name, params, body: returnMatch[1].trim() });
      i = closeBrace + 1;
      continue;
    }

    if (body.startsWith('match ', i)) {
      let cursor = i + 6;
      while (cursor < body.length) {
        if (body[cursor] === '{') {
          // If preceded by '/', it's a wildcard segment like /{uid}; skip to its '}'
          if (body[cursor - 1] === '/') {
            cursor = body.indexOf('}', cursor) + 1;
            continue;
          }
          break;
        }
        cursor++;
      }
      const openBrace = cursor;
      const closeBrace = findMatchingBrace(body, openBrace);
      const pathRaw = body.slice(i + 6, openBrace).trim();
      const segments = pathRaw.replace(/^\/+/, '').split('/').filter(Boolean);
      const inner = parseMatchBody(body.slice(openBrace + 1, closeBrace), functions);
      children.push({
        segments,
        allows: inner.allows,
        children: inner.children,
      });
      i = closeBrace + 1;
      continue;
    }

    if (body.startsWith('allow ', i)) {
      const colonIdx = body.indexOf(':', i);
      const semiIdx = findSemicolonOutsideStrings(body, colonIdx);
      const opsRaw = body.slice(i + 6, colonIdx).split(',');
      const condRaw = body.slice(colonIdx + 1, semiIdx).trim();
      const ifMatch = condRaw.match(/^if\s+([\s\S]+)$/);
      if (!ifMatch) {
        throw new Error(`Expected 'if <expr>' in allow clause: ${condRaw}`);
      }
      allows.push({
        ops: expandOperations(opsRaw),
        expr: ifMatch[1].trim(),
      });
      i = semiIdx + 1;
      continue;
    }

    i++;
  }

  return { allows, children };
}

function findSemicolonOutsideStrings(src: string, start: number): number {
  let inSingle = false;
  let inDouble = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (!inDouble && ch === "'" && src[i - 1] !== '\\') inSingle = !inSingle;
    else if (!inSingle && ch === '"' && src[i - 1] !== '\\') inDouble = !inDouble;
    else if (!inSingle && !inDouble && ch === ';') return i;
  }
  throw new Error(`Missing semicolon after index ${start}`);
}

export function parseFirestoreRulesFile(filePath: string): RulesAST {
  const raw = fs.readFileSync(filePath, 'utf8');
  const clean = stripComments(raw);
  const dbMatchHeader = 'match /databases/{database}/documents';
  const dbMatchIdx = clean.indexOf(dbMatchHeader);
  if (dbMatchIdx === -1) {
    throw new Error('Could not find match /databases/{database}/documents block');
  }
  const openBrace = clean.indexOf('{', dbMatchIdx + dbMatchHeader.length);
  const closeBrace = findMatchingBrace(clean, openBrace);
  const functions = new Map<string, ParsedFunction>();
  const parsed = parseMatchBody(clean.slice(openBrace + 1, closeBrace), functions);
  return {
    functions,
    rootMatch: {
      segments: [],
      allows: parsed.allows,
      children: parsed.children,
    },
  };
}

// ============================================================================
// EXPRESSION EVALUATOR FOR FIRESTORE RULES LANGUAGE
// ============================================================================

type TokenType =
  | 'ident'
  | 'string'
  | 'number'
  | 'path'
  | 'op'
  | 'punct'
  | 'eof';

interface Token {
  type: TokenType;
  value: string;
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    if (/\s/.test(expr[i])) {
      i++;
      continue;
    }

    // Path literal starting with /databases/
    if (expr.startsWith('/databases/', i)) {
      let j = i;
      let parenDepth = 0;
      while (j < expr.length) {
        const c = expr[j];
        if (c === '(') parenDepth++;
        else if (c === ')') {
          if (parenDepth === 0) break;
          parenDepth--;
        } else if (parenDepth === 0 && /[\s,)\]}]/.test(c)) {
          break;
        }
        j++;
      }
      tokens.push({ type: 'path', value: expr.slice(i, j) });
      i = j;
      continue;
    }

    // Strings
    if (expr[i] === "'" || expr[i] === '"') {
      const quote = expr[i];
      let j = i + 1;
      let val = '';
      while (j < expr.length && expr[j] !== quote) {
        if (expr[j] === '\\' && j + 1 < expr.length) {
          val += expr[j + 1];
          j += 2;
        } else {
          val += expr[j];
          j++;
        }
      }
      tokens.push({ type: 'string', value: val });
      i = j + 1;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(expr[i])) {
      let j = i;
      while (j < expr.length && /[0-9.]/.test(expr[j])) j++;
      tokens.push({ type: 'number', value: expr.slice(i, j) });
      i = j;
      continue;
    }

    // Multi-char operators
    const two = expr.slice(i, i + 2);
    if (['&&', '||', '==', '!=', '<=', '>='].includes(two)) {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }

    // Single-char operators
    if ('!<>+-?:'.includes(expr[i])) {
      tokens.push({ type: 'op', value: expr[i] });
      i++;
      continue;
    }

    // Punctuation
    if ('()[].,'.includes(expr[i])) {
      tokens.push({ type: 'punct', value: expr[i] });
      i++;
      continue;
    }

    // Identifiers / keywords
    if (/[a-zA-Z_$]/.test(expr[i])) {
      let j = i;
      while (j < expr.length && /[a-zA-Z0-9_$]/.test(expr[j])) j++;
      tokens.push({ type: 'ident', value: expr.slice(i, j) });
      i = j;
      continue;
    }

    throw new Error(`Unexpected token at '${expr.slice(i, i + 20)}'`);
  }

  tokens.push({ type: 'eof', value: '' });
  return tokens;
}

class RulesSet {
  readonly items: Set<string>;
  constructor(items: Iterable<string>) {
    this.items = new Set(items);
  }
  hasAll(req: string[]): boolean {
    return req.every((k) => this.items.has(k));
  }
  hasOnly(allowed: string[]): boolean {
    const allowSet = new Set(allowed);
    for (const item of this.items) {
      if (!allowSet.has(item)) return false;
    }
    return true;
  }
}

class MapDiff {
  private readonly changedKeys: string[];
  constructor(afterObj: Record<string, unknown>, beforeObj: Record<string, unknown>) {
    const allKeys = new Set([...Object.keys(afterObj), ...Object.keys(beforeObj)]);
    this.changedKeys = [];
    for (const k of allKeys) {
      if (!deepEqual(afterObj[k], beforeObj[k])) {
        this.changedKeys.push(k);
      }
    }
  }
  affectedKeys(): RulesSet {
    return new RulesSet(this.changedKeys);
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof RulesTimestamp && b instanceof RulesTimestamp) return a.ms === b.ms;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, idx) => deepEqual(v, b[idx]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as Record<string, unknown>);
    const kb = Object.keys(b as Record<string, unknown>);
    if (ka.length !== kb.length) return false;
    return ka.every((k) =>
      deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])
    );
  }
  return false;
}

interface EvalContext {
  ast: RulesAST;
  vars: Record<string, unknown>;
  beforeDb: Map<string, Record<string, unknown>>;
  afterDb: Map<string, Record<string, unknown>>;
}

function evaluateExpression(expr: string, ctx: EvalContext): unknown {
  const tokens = tokenize(expr);
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];
  const expect = (value: string) => {
    const t = consume();
    if (t.value !== value) {
      throw new Error(`Expected '${value}' but got '${t.value}' in: ${expr}`);
    }
  };

  function parseTernary(): unknown {
    const cond = parseOr();
    if (peek().type === 'op' && peek().value === '?') {
      consume();
      const thenBranch = parseTernarySkip(Boolean(cond));
      expect(':');
      const elseBranch = parseTernarySkip(!Boolean(cond));
      return cond ? thenBranch : elseBranch;
    }
    return cond;
  }

  function parseTernarySkip(shouldEval: boolean): unknown {
    if (shouldEval) return parseTernary();
    // Skip balanced tokens until ':' or ')' or ',' or 'eof'
    let depth = 0;
    let ternaryDepth = 0;
    while (peek().type !== 'eof') {
      const t = peek();
      if (t.value === '(' || t.value === '[') depth++;
      else if (t.value === ')' || t.value === ']') {
        if (depth === 0) break;
        depth--;
      } else if (depth === 0 && t.value === '?') {
        ternaryDepth++;
      } else if (depth === 0 && t.value === ':') {
        if (ternaryDepth === 0) break;
        ternaryDepth--;
      } else if (depth === 0 && ternaryDepth === 0 && t.value === ',') {
        break;
      }
      consume();
    }
    return undefined;
  }

  function parseOr(): unknown {
    let left = parseAnd();
    while (peek().type === 'op' && peek().value === '||') {
      consume();
      if (Boolean(left)) {
        skipAnd();
        left = true;
      } else {
        left = Boolean(parseAnd());
      }
    }
    return left;
  }

  function skipAnd(): void {
    let depth = 0;
    while (peek().type !== 'eof') {
      const t = peek();
      if (t.value === '(' || t.value === '[') depth++;
      else if (t.value === ')' || t.value === ']') {
        if (depth === 0) break;
        depth--;
      } else if (depth === 0 && (t.value === '||' || t.value === '?' || t.value === ':' || t.value === ',')) {
        break;
      }
      consume();
    }
  }

  function parseAnd(): unknown {
    let left = parseComparison();
    while (peek().type === 'op' && peek().value === '&&') {
      consume();
      if (!Boolean(left)) {
        skipComparison();
        left = false;
      } else {
        left = Boolean(parseComparison());
      }
    }
    return left;
  }

  function skipComparison(): void {
    let depth = 0;
    while (peek().type !== 'eof') {
      const t = peek();
      if (t.value === '(' || t.value === '[') depth++;
      else if (t.value === ')' || t.value === ']') {
        if (depth === 0) break;
        depth--;
      } else if (
        depth === 0 &&
        (t.value === '&&' || t.value === '||' || t.value === '?' || t.value === ':' || t.value === ',')
      ) {
        break;
      }
      consume();
    }
  }

  function parseComparison(): unknown {
    let left = parseAdditive();
    while (true) {
      const t = peek();
      if (t.type === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(t.value)) {
        consume();
        const right = parseAdditive();
        switch (t.value) {
          case '==':
            left = deepEqual(left, right);
            break;
          case '!=':
            left = !deepEqual(left, right);
            break;
          case '<':
            left = (left as number | string | RulesTimestamp) < (right as number | string | RulesTimestamp);
            break;
          case '<=':
            left = (left as number | string | RulesTimestamp) <= (right as number | string | RulesTimestamp);
            break;
          case '>':
            left = (left as number | string | RulesTimestamp) > (right as number | string | RulesTimestamp);
            break;
          case '>=':
            left = (left as number | string | RulesTimestamp) >= (right as number | string | RulesTimestamp);
            break;
        }
      } else if (t.type === 'ident' && t.value === 'in') {
        consume();
        const right = parseAdditive();
        if (Array.isArray(right)) {
          left = right.some((item) => deepEqual(item, left));
        } else if (right && typeof right === 'object') {
          left = String(left) in (right as Record<string, unknown>);
        } else {
          left = false;
        }
      } else if (t.type === 'ident' && t.value === 'is') {
        consume();
        const typeName = consume().value;
        switch (typeName) {
          case 'string':
            left = typeof left === 'string';
            break;
          case 'number':
          case 'int':
          case 'float':
            left = typeof left === 'number' && !Number.isNaN(left);
            break;
          case 'bool':
            left = typeof left === 'boolean';
            break;
          case 'list':
            left = Array.isArray(left);
            break;
          case 'timestamp':
            left = left instanceof RulesTimestamp;
            break;
          case 'map':
            left = left !== null && typeof left === 'object' && !Array.isArray(left);
            break;
          default:
            throw new Error(`Unsupported type check 'is ${typeName}'`);
        }
      } else {
        break;
      }
    }
    return left;
  }

  function parseAdditive(): unknown {
    let left = parseUnary();
    while (peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseUnary();
      if (op === '+') {
        if (left instanceof RulesTimestamp && right instanceof RulesDuration) {
          left = new RulesTimestamp(left.ms + right.ms);
        } else if (typeof left === 'string' || typeof right === 'string') {
          left = `${left}${right}`;
        } else {
          left = Number(left) + Number(right);
        }
      } else {
        if (left instanceof RulesTimestamp && right instanceof RulesDuration) {
          left = new RulesTimestamp(left.ms - right.ms);
        } else {
          left = Number(left) - Number(right);
        }
      }
    }
    return left;
  }

  function parseUnary(): unknown {
    if (peek().type === 'op' && peek().value === '!') {
      consume();
      return !Boolean(parseUnary());
    }
    if (peek().type === 'op' && peek().value === '-') {
      consume();
      return -Number(parseUnary());
    }
    return parsePostfix();
  }

  function resolvePathLiteral(rawPath: string): string {
    // Replace $(expr) interpolations inside /databases/$(database)/documents/...
    let result = '';
    let i = 0;
    while (i < rawPath.length) {
      if (rawPath[i] === '$' && rawPath[i + 1] === '(') {
        let depth = 1;
        let j = i + 2;
        while (j < rawPath.length && depth > 0) {
          if (rawPath[j] === '(') depth++;
          else if (rawPath[j] === ')') depth--;
          j++;
        }
        const innerExpr = rawPath.slice(i + 2, j - 1);
        const val = evaluateExpression(innerExpr, ctx);
        result += String(val);
        i = j;
      } else {
        result += rawPath[i];
        i++;
      }
    }
    const prefix = '/databases/(default)/documents/';
    if (result.startsWith(prefix)) {
      return result.slice(prefix.length);
    }
    return result.replace(/^\/databases\/[^/]+\/documents\//, '');
  }

  function parsePostfix(): unknown {
    let val = parsePrimary();

    while (true) {
      if (peek().type === 'punct' && peek().value === '.') {
        consume();
        const prop = consume().value;
        if (peek().type === 'punct' && peek().value === '(') {
          consume();
          const args: unknown[] = [];
          if (!(peek().type === 'punct' && peek().value === ')')) {
            args.push(parseTernary());
            while (peek().type === 'punct' && peek().value === ',') {
              consume();
              args.push(parseTernary());
            }
          }
          expect(')');
          val = callMethod(val, prop, args);
        } else {
          if (val == null || typeof val !== 'object') {
            throw new Error(`Cannot access property '${prop}' on ${String(val)}`);
          }
          val = (val as Record<string, unknown>)[prop];
        }
      } else if (peek().type === 'punct' && peek().value === '[') {
        consume();
        const idx = parseTernary();
        expect(']');
        if (Array.isArray(val)) {
          val = val[Number(idx)];
        } else if (val && typeof val === 'object') {
          val = (val as Record<string, unknown>)[String(idx)];
        } else {
          throw new Error(`Cannot index into ${String(val)}`);
        }
      } else {
        break;
      }
    }

    return val;
  }

  function callMethod(target: unknown, method: string, args: unknown[]): unknown {
    if (method === 'size') {
      if (typeof target === 'string' || Array.isArray(target)) return target.length;
      if (target instanceof RulesSet) return target.items.size;
      if (target && typeof target === 'object') return Object.keys(target).length;
      throw new Error(`Cannot call size() on ${typeof target}`);
    }
    if (method === 'matches') {
      if (typeof target !== 'string' || typeof args[0] !== 'string') return false;
      const re = new RegExp(`^(?:${args[0]})$`);
      return re.test(target);
    }
    if (method === 'keys') {
      if (!target || typeof target !== 'object') throw new Error('keys() requires map');
      return new RulesSet(Object.keys(target as Record<string, unknown>));
    }
    if (method === 'hasAll') {
      if (!(target instanceof RulesSet) || !Array.isArray(args[0])) {
        throw new Error('hasAll() requires set and list');
      }
      return target.hasAll(args[0] as string[]);
    }
    if (method === 'hasOnly') {
      if (!(target instanceof RulesSet) || !Array.isArray(args[0])) {
        throw new Error('hasOnly() requires set and list');
      }
      return target.hasOnly(args[0] as string[]);
    }
    if (method === 'diff') {
      if (!target || typeof target !== 'object' || !args[0] || typeof args[0] !== 'object') {
        throw new Error('diff() requires two maps');
      }
      return new MapDiff(target as Record<string, unknown>, args[0] as Record<string, unknown>);
    }
    if (method === 'affectedKeys') {
      if (!(target instanceof MapDiff)) throw new Error('affectedKeys() requires MapDiff');
      return target.affectedKeys();
    }
    if (method === 'value' && target && typeof target === 'object' && '__isDurationNamespace' in target) {
      const amount = Number(args[0]);
      const unit = String(args[1]);
      const multipliers: Record<string, number> = {
        w: 7 * 24 * 60 * 60 * 1000,
        d: 24 * 60 * 60 * 1000,
        h: 60 * 60 * 1000,
        m: 60 * 1000,
        s: 1000,
      };
      if (!(unit in multipliers)) {
        throw new Error(`Unsupported duration unit '${unit}'`);
      }
      return new RulesDuration(amount * multipliers[unit]);
    }
    throw new Error(`Unsupported method .${method}()`);
  }

  function parsePrimary(): unknown {
    const t = peek();

    if (t.type === 'punct' && t.value === '(') {
      consume();
      const val = parseTernary();
      expect(')');
      return val;
    }

    if (t.type === 'punct' && t.value === '[') {
      consume();
      const arr: unknown[] = [];
      if (!(peek().type === 'punct' && peek().value === ']')) {
        arr.push(parseTernary());
        while (peek().type === 'punct' && peek().value === ',') {
          consume();
          arr.push(parseTernary());
        }
      }
      expect(']');
      return arr;
    }

    if (t.type === 'string') {
      consume();
      return t.value;
    }

    if (t.type === 'number') {
      consume();
      return Number(t.value);
    }

    if (t.type === 'path') {
      consume();
      return resolvePathLiteral(t.value);
    }

    if (t.type === 'ident') {
      consume();
      if (t.value === 'true') return true;
      if (t.value === 'false') return false;
      if (t.value === 'null') return null;

      // Function call
      if (peek().type === 'punct' && peek().value === '(') {
        consume();
        const args: unknown[] = [];
        if (!(peek().type === 'punct' && peek().value === ')')) {
          args.push(parseTernary());
          while (peek().type === 'punct' && peek().value === ',') {
            consume();
            args.push(parseTernary());
          }
        }
        expect(')');

        if (t.value === 'exists') {
          return ctx.beforeDb.has(String(args[0]));
        }
        if (t.value === 'get') {
          const data = ctx.beforeDb.get(String(args[0]));
          if (!data) throw new Error(`get() missing document: ${String(args[0])}`);
          return { data };
        }
        if (t.value === 'existsAfter') {
          return ctx.afterDb.has(String(args[0]));
        }
        if (t.value === 'getAfter') {
          const data = ctx.afterDb.get(String(args[0]));
          if (!data) throw new Error(`getAfter() missing document: ${String(args[0])}`);
          return { data };
        }

        const fn = ctx.ast.functions.get(t.value);
        if (!fn) {
          throw new Error(`Unknown function '${t.value}'`);
        }
        const childVars: Record<string, unknown> = { ...ctx.vars };
        fn.params.forEach((p, idx) => {
          childVars[p] = args[idx];
        });
        return evaluateExpression(fn.body, { ...ctx, vars: childVars });
      }

      if (t.value in ctx.vars) {
        return ctx.vars[t.value];
      }
      throw new Error(`Unknown identifier '${t.value}'`);
    }

    throw new Error(`Unexpected token '${t.value}' in expression: ${expr}`);
  }

  return parseTernary();
}

// ============================================================================
// PATH MATCHING & IN-MEMORY MULTI-USER FIRESTORE SIMULATOR
// ============================================================================

interface MatchedRule {
  expr: string;
  params: Record<string, string>;
}

function collectMatchingRules(
  node: ParsedMatch,
  pathSegments: string[],
  op: Operation,
  params: Record<string, string>,
  out: MatchedRule[]
): void {
  for (const child of node.children) {
    const segs = child.segments;
    // Wildcard recursive match {document=**}
    if (segs.length === 1 && segs[0].endsWith('=**}')) {
      for (const a of child.allows) {
        if (a.ops.includes(op)) {
          out.push({ expr: a.expr, params: { ...params } });
        }
      }
      continue;
    }

    if (pathSegments.length < segs.length) continue;

    const nextParams: Record<string, string> = { ...params };
    let matched = true;
    for (let i = 0; i < segs.length; i++) {
      const pattern = segs[i];
      const actual = pathSegments[i];
      if (pattern.startsWith('{') && pattern.endsWith('}')) {
        const varName = pattern.slice(1, -1);
        nextParams[varName] = actual;
      } else if (pattern !== actual) {
        matched = false;
        break;
      }
    }

    if (!matched) continue;

    const remaining = pathSegments.slice(segs.length);
    if (remaining.length === 0) {
      for (const a of child.allows) {
        if (a.ops.includes(op)) {
          out.push({ expr: a.expr, params: nextParams });
        }
      }
    } else {
      collectMatchingRules(child, remaining, op, nextParams, out);
    }
  }
}

export interface BatchWriteOp {
  type: 'create' | 'update' | 'delete';
  path: string;
  data?: Record<string, unknown>;
}

export class FirestoreRulesEngine {
  readonly ast: RulesAST;
  readonly db = new Map<string, Record<string, unknown>>();
  now: RulesTimestamp;

  constructor(rulesFilePath: string, initialTimeMs = Date.UTC(2026, 11, 14, 12, 0, 0)) {
    this.ast = parseFirestoreRulesFile(rulesFilePath);
    this.now = new RulesTimestamp(initialTimeMs);
  }

  /** Seeds a document directly as admin (bypassing rules) for test setup */
  seed(docPath: string, data: Record<string, unknown>): void {
    this.db.set(docPath.replace(/^\/+/, ''), structuredCloneWithTimestamps(data));
  }

  /** Deletes a document directly as admin for test setup */
  adminDelete(docPath: string): void {
    this.db.delete(docPath.replace(/^\/+/, ''));
  }

  private evaluateSingle(
    op: Operation,
    docPath: string,
    auth: AuthContext | null,
    beforeDb: Map<string, Record<string, unknown>>,
    afterDb: Map<string, Record<string, unknown>>,
    incomingData?: Record<string, unknown>,
    existingOverride?: Record<string, unknown>
  ): boolean {
    const normalized = docPath.replace(/^\/+/, '');
    const segments = normalized.split('/');
    const matchedRules: MatchedRule[] = [];
    collectMatchingRules(this.ast.rootMatch, segments, op, {}, matchedRules);

    if (matchedRules.length === 0) return false;

    const existingData = existingOverride ?? beforeDb.get(normalized);

    for (const rule of matchedRules) {
      try {
        const vars: Record<string, unknown> = {
          database: '(default)',
          duration: { __isDurationNamespace: true },
          ...rule.params,
          request: {
            auth,
            time: this.now,
            resource: incomingData ? { data: incomingData } : null,
          },
          resource: existingData ? { data: existingData } : null,
        };
        const allowed = evaluateExpression(rule.expr, {
          ast: this.ast,
          vars,
          beforeDb,
          afterDb,
        });
        if (allowed === true) return true;
      } catch {
        // Firestore treats evaluation errors (e.g., null dereference, missing doc in get()) as DENY.
        continue;
      }
    }
    return false;
  }

  canGet(docPath: string, auth: AuthContext | null): boolean {
    return this.evaluateSingle('get', docPath, auth, this.db, this.db);
  }

  canList(collectionPath: string, auth: AuthContext | null, sampleDocId = 'doc1'): boolean {
    const normalizedCol = collectionPath.replace(/^\/+|\/+$/g, '');
    const prefix = `${normalizedCol}/`;
    const docsInCol: Array<[string, Record<string, unknown>]> = [];
    for (const [k, v] of this.db.entries()) {
      if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
        docsInCol.push([k, v]);
      }
    }
    if (docsInCol.length === 0) {
      // Simulate evaluating list against a synthetic placeholder doc belonging to collection
      return this.evaluateSingle(
        'list',
        `${normalizedCol}/${sampleDocId}`,
        auth,
        this.db,
        this.db,
        undefined,
        {}
      );
    }
    // Every returned document in the query must satisfy the `allow list` rule
    return docsInCol.every(([path, data]) =>
      this.evaluateSingle('list', path, auth, this.db, this.db, undefined, data)
    );
  }

  canCreate(docPath: string, auth: AuthContext | null, data: Record<string, unknown>): boolean {
    const normalized = docPath.replace(/^\/+/, '');
    if (this.db.has(normalized)) return false;
    const afterDb = new Map(this.db);
    afterDb.set(normalized, data);
    const ok = this.evaluateSingle('create', normalized, auth, this.db, afterDb, data);
    if (ok) {
      this.db.set(normalized, structuredCloneWithTimestamps(data));
    }
    return ok;
  }

  canUpdate(docPath: string, auth: AuthContext | null, patchOrFull: Record<string, unknown>): boolean {
    const normalized = docPath.replace(/^\/+/, '');
    const existing = this.db.get(normalized);
    if (!existing) return false;
    const merged = { ...existing, ...patchOrFull };
    const afterDb = new Map(this.db);
    afterDb.set(normalized, merged);
    const ok = this.evaluateSingle('update', normalized, auth, this.db, afterDb, merged, existing);
    if (ok) {
      this.db.set(normalized, structuredCloneWithTimestamps(merged));
    }
    return ok;
  }

  canDelete(docPath: string, auth: AuthContext | null): boolean {
    const normalized = docPath.replace(/^\/+/, '');
    const existing = this.db.get(normalized);
    if (!existing) return false;
    const afterDb = new Map(this.db);
    afterDb.delete(normalized);
    const ok = this.evaluateSingle('delete', normalized, auth, this.db, afterDb, undefined, existing);
    if (ok) {
      this.db.delete(normalized);
    }
    return ok;
  }

  /** Evaluates and commits an atomic multi-document batch (supports existsAfter / getAfter) */
  canCommitBatch(auth: AuthContext | null, ops: BatchWriteOp[]): boolean {
    const afterDb = new Map(this.db);
    const prepared: Array<{
      op: BatchWriteOp;
      normalized: string;
      existing?: Record<string, unknown>;
      incoming?: Record<string, unknown>;
    }> = [];

    for (const op of ops) {
      const normalized = op.path.replace(/^\/+/, '');
      const existing = this.db.get(normalized);
      if (op.type === 'create') {
        if (existing || !op.data) return false;
        afterDb.set(normalized, op.data);
        prepared.push({ op, normalized, incoming: op.data });
      } else if (op.type === 'update') {
        if (!existing || !op.data) return false;
        const merged = { ...existing, ...op.data };
        afterDb.set(normalized, merged);
        prepared.push({ op, normalized, existing, incoming: merged });
      } else {
        if (!existing) return false;
        afterDb.delete(normalized);
        prepared.push({ op, normalized, existing });
      }
    }

    // Every operation in the batch must succeed against the shared beforeDb & afterDb
    for (const item of prepared) {
      const allowed = this.evaluateSingle(
        item.op.type,
        item.normalized,
        auth,
        this.db,
        afterDb,
        item.incoming,
        item.existing
      );
      if (!allowed) return false;
    }

    // Commit all writes atomically
    this.db.clear();
    for (const [k, v] of afterDb.entries()) {
      this.db.set(k, structuredCloneWithTimestamps(v));
    }
    return true;
  }
}

function structuredCloneWithTimestamps<T>(val: T): T {
  if (val instanceof RulesTimestamp) return new RulesTimestamp(val.ms) as unknown as T;
  if (Array.isArray(val)) return val.map((item) => structuredCloneWithTimestamps(item)) as unknown as T;
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = structuredCloneWithTimestamps(v);
    }
    return out as T;
  }
  return val;
}
