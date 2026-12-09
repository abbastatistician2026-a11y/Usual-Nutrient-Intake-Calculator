// Safe expression language for user-defined rules (no eval).
//   Variables: column names, written plainly (Energy_Kcal), in backticks (`Energy.Kcal`) or [brackets].
//   Operators: + - * / ^  < <= > >= == !=  and/&& or/|| not/!   (… ? … : …)
//   Functions: log ln log10 exp sqrt abs min max pow round ifelse is_missing
//   Column aggregates (over all participants, or within the rule's grouping):
//     mean(x) sd(x) median(x) q(x, p) iqr(x) mad(x) n(x)
const FUNCS = {
  log: Math.log, ln: Math.log, log10: Math.log10, exp: Math.exp, sqrt: Math.sqrt, abs: Math.abs,
  min: Math.min, max: Math.max, pow: Math.pow,
  round: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d,
  ifelse: (c, a, b) => (truthy(c) ? a : b),
  is_missing: (x) => x === null || x === undefined || (typeof x === 'number' && Number.isNaN(x)),
};
const AGG = new Set(['mean', 'sd', 'median', 'q', 'quantile', 'iqr', 'mad', 'n']);

function truthy(v) { return v === true || (typeof v === 'number' && v !== 0 && !Number.isNaN(v)); }

function tokenize(s) {
  const toks = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = s.slice(i).match(/^(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i);
      if (!m) throw new Error(`Bad number at position ${i + 1}`);
      toks.push({ t: 'num', v: Number(m[0]) }); i += m[0].length; continue;
    }
    if (c === '`' || c === '[') {
      const close = c === '`' ? '`' : ']';
      const j = s.indexOf(close, i + 1);
      if (j < 0) throw new Error(`Missing closing ${close}`);
      toks.push({ t: 'id', v: s.slice(i + 1, j) }); i = j + 1; continue;
    }
    if (c === '"' || c === "'") {
      const j = s.indexOf(c, i + 1);
      if (j < 0) throw new Error('Missing closing quote');
      toks.push({ t: 'str', v: s.slice(i + 1, j) }); i = j + 1; continue;
    }
    if (/[A-Za-z_µ]/.test(c)) {
      const m = s.slice(i).match(/^[A-Za-z_µ][A-Za-z0-9_.µ]*/);
      const w = m[0];
      const lw = w.toLowerCase();
      if (lw === 'and') toks.push({ t: 'op', v: '&&' });
      else if (lw === 'or') toks.push({ t: 'op', v: '||' });
      else if (lw === 'not') toks.push({ t: 'op', v: '!' });
      else if (lw === 'true' || lw === 'false') toks.push({ t: 'num', v: lw === 'true' ? 1 : 0 });
      else toks.push({ t: 'id', v: w });
      i += w.length; continue;
    }
    const two = s.slice(i, i + 2);
    if (['<=', '>=', '==', '!=', '&&', '||'].includes(two)) { toks.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/^<>!(),?:='.includes(c)) { toks.push({ t: 'op', v: c === '=' ? '==' : c }); i++; continue; }
    throw new Error(`Unexpected character "${c}"`);
  }
  return toks;
}

const BIN = {
  '||': [1, 'L'], '&&': [2, 'L'], '==': [3, 'L'], '!=': [3, 'L'], '<': [4, 'L'], '<=': [4, 'L'], '>': [4, 'L'], '>=': [4, 'L'],
  '+': [5, 'L'], '-': [5, 'L'], '*': [6, 'L'], '/': [6, 'L'], '^': [8, 'R'],
};

export function parseExpr(src) {
  const toks = tokenize(src);
  let pos = 0;
  const peek = () => toks[pos];
  const take = (v) => {
    const t = toks[pos];
    if (!t || (v && t.v !== v)) throw new Error(`Expected "${v}"${t ? ` but found "${t.v}"` : ' at end'}`);
    pos++;
    return t;
  };
  function primary() {
    const t = peek();
    if (!t) throw new Error('Unexpected end of expression');
    if (t.t === 'num') { pos++; return { k: 'num', v: t.v }; }
    if (t.t === 'str') { pos++; return { k: 'str', v: t.v }; }
    if (t.t === 'op' && t.v === '(') { pos++; const e = ternary(); take(')'); return e; }
    if (t.t === 'op' && (t.v === '-' || t.v === '!' || t.v === '+')) { pos++; return { k: 'un', op: t.v, a: unaryOperand() }; }
    if (t.t === 'id') {
      pos++;
      if (peek() && peek().v === '(') {
        pos++;
        const args = [];
        if (peek() && peek().v !== ')') {
          args.push(ternary());
          while (peek() && peek().v === ',') { pos++; args.push(ternary()); }
        }
        take(')');
        const name = t.v.toLowerCase();
        if (AGG.has(name)) return { k: 'agg', fn: name === 'quantile' ? 'q' : name, args, id: Math.random().toString(36).slice(2) };
        if (!FUNCS[name]) throw new Error(`Unknown function "${t.v}"`);
        return { k: 'call', fn: name, args };
      }
      return { k: 'var', name: t.v };
    }
    throw new Error(`Unexpected "${t.v}"`);
  }
  function unaryOperand() {
    // unary binds tighter than * but looser than ^
    let left = primary();
    while (peek() && peek().v === '^') { pos++; left = { k: 'bin', op: '^', a: left, b: unaryOperand() }; }
    return left;
  }
  function binary(minPrec) {
    let left = unaryOperand();
    for (;;) {
      const t = peek();
      if (!t || t.t !== 'op' || !BIN[t.v]) break;
      const [prec, assoc] = BIN[t.v];
      if (prec < minPrec) break;
      pos++;
      const right = binary(assoc === 'L' ? prec + 1 : prec);
      left = { k: 'bin', op: t.v, a: left, b: right };
    }
    return left;
  }
  function ternary() {
    const c = binary(1);
    if (peek() && peek().v === '?') {
      pos++;
      const a = ternary();
      take(':');
      const b = ternary();
      return { k: 'tern', c, a, b };
    }
    return c;
  }
  const ast = ternary();
  if (pos < toks.length) throw new Error(`Unexpected "${toks[pos].v}"`);
  return ast;
}

/** List of variable names used by an expression. */
export function exprVariables(ast, out = new Set()) {
  if (!ast) return out;
  if (ast.k === 'var') out.add(ast.name);
  for (const key of ['a', 'b', 'c']) if (ast[key]) exprVariables(ast[key], out);
  for (const a of ast.args || []) exprVariables(a, out);
  return out;
}

/**
 * Evaluate an expression for every row. Aggregates are computed over the rows
 * (optionally within groups given by groupKey(row)).
 */
export function evaluateRows(ast, rows, resolveVar, groupKey = null) {
  const aggCache = new Map();
  const groups = new Map();
  if (groupKey) rows.forEach((r, i) => { const g = groupKey(r); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(i); });
  const evalNode = (node, row, rowIdx) => {
    switch (node.k) {
      case 'num': return node.v;
      case 'str': return node.v;
      case 'var': {
        const v = resolveVar(row, node.name);
        if (v === undefined) throw new Error(`Unknown variable "${node.name}"`);
        return v;
      }
      case 'un': {
        const a = evalNode(node.a, row, rowIdx);
        if (node.op === '-') return -toNum(a);
        if (node.op === '+') return toNum(a);
        return truthy(a) ? 0 : 1;
      }
      case 'bin': {
        if (node.op === '&&') return truthy(evalNode(node.a, row, rowIdx)) && truthy(evalNode(node.b, row, rowIdx)) ? 1 : 0;
        if (node.op === '||') return truthy(evalNode(node.a, row, rowIdx)) || truthy(evalNode(node.b, row, rowIdx)) ? 1 : 0;
        const a = evalNode(node.a, row, rowIdx), b = evalNode(node.b, row, rowIdx);
        if (node.op === '==' || node.op === '!=') {
          const eq = typeof a === 'string' || typeof b === 'string'
            ? String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase()
            : toNum(a) === toNum(b);
          return (node.op === '==') === eq ? 1 : 0;
        }
        const x = toNum(a), y = toNum(b);
        switch (node.op) {
          case '+': return x + y;
          case '-': return x - y;
          case '*': return x * y;
          case '/': return x / y;
          case '^': return Math.pow(x, y);
          case '<': return x < y ? 1 : 0;
          case '<=': return x <= y ? 1 : 0;
          case '>': return x > y ? 1 : 0;
          case '>=': return x >= y ? 1 : 0;
        }
        return NaN;
      }
      case 'tern': return truthy(evalNode(node.c, row, rowIdx)) ? evalNode(node.a, row, rowIdx) : evalNode(node.b, row, rowIdx);
      case 'call': return FUNCS[node.fn](...node.args.map((a) => (node.fn === 'is_missing' ? evalNode(a, row, rowIdx) : toNum(evalNode(a, row, rowIdx)))));
      case 'agg': {
        const g = groupKey ? groupKey(row) : '__all';
        const key = `${node.id}|${g}`;
        if (!aggCache.has(key)) {
          const idxs = groupKey ? groups.get(g) : rows.map((_, i) => i);
          const vals = idxs.map((i) => toNum(evalNode(node.args[0], rows[i], i))).filter((v) => Number.isFinite(v)).sort((u, v) => u - v);
          const p = node.args[1] ? toNum(evalNode(node.args[1], row, rowIdx)) : 0.5;
          aggCache.set(key, aggregate(node.fn, vals, p));
        }
        return aggCache.get(key);
      }
    }
    return NaN;
  };
  return rows.map((r, i) => {
    try { return evalNode(ast, r, i); } catch (e) { if (/Unknown variable/.test(e.message)) throw e; return NaN; }
  });
}

function toNum(v) {
  if (v === null || v === undefined || v === '') return NaN;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

function q7(sorted, p) {
  const n = sorted.length;
  if (!n) return NaN;
  const h = (n - 1) * p, lo = Math.floor(h), hi = Math.ceil(h);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}
function aggregate(fn, v, p) {
  const n = v.length;
  if (fn === 'n') return n;
  if (!n) return NaN;
  const m = v.reduce((a, b) => a + b, 0) / n;
  if (fn === 'mean') return m;
  if (fn === 'sd') return n > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)) : NaN;
  if (fn === 'median') return q7(v, 0.5);
  if (fn === 'q') return q7(v, p);
  if (fn === 'iqr') return q7(v, 0.75) - q7(v, 0.25);
  if (fn === 'mad') {
    const med = q7(v, 0.5);
    const dev = v.map((x) => Math.abs(x - med)).sort((a, b) => a - b);
    return 1.4826 * q7(dev, 0.5);
  }
  return NaN;
}
