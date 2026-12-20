/**
 * FunctionGO 脚本引擎（FG 脚本）
 * 纯逻辑模块：不依赖 DOM，可同时用于浏览器与 Node 单元测试。
 *
 * 语法：
 *   #f=5                 全局频率（Hz），可选，最多一行，缺省 1
 *   a+=1(0<->5)          往复：在 0 与 5 之间往返
 *   b-=2(->5)            到目标：向 5 靠近，到目标后停止
 *   c=b*1.5              表达式：每帧按当前参数重新求值
 *   d=5                  常量赋值
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FGScript = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MIN_FREQ = 0.01;
  const MAX_FREQ = 30;
  const DEFAULT_FREQ = 1;

  const RESERVED = new Set(['e', 'pi', 'x', 'y', 't', 'theta', 'and', 'or']);

  // 纯中文行视为注释：整行包含中文，且不含任何可执行指令的符号（字母、运算符、括号、#）
  const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
  const DIRECTIVE_CHAR_RE = /[A-Za-z#=<>+\-*/^%()]/;

  function isCommentLine(text) {
    return CJK_RE.test(text) && !DIRECTIVE_CHAR_RE.test(text);
  }

  const UNARY_FNS = {
    sin: Math.sin,
    cos: Math.cos,
    tan: Math.tan,
    asin: Math.asin,
    acos: Math.acos,
    atan: Math.atan,
    sinh: Math.sinh,
    cosh: Math.cosh,
    tanh: Math.tanh,
    ln: Math.log,
    log: Math.log,
    lg: Math.log10,
    log10: Math.log10,
    sqrt: Math.sqrt,
    abs: Math.abs,
    exp: Math.exp,
    floor: Math.floor,
    ceil: Math.ceil,
    round: Math.round,
    sign: Math.sign
  };

  const BINARY_FNS = {
    min: Math.min,
    max: Math.max,
    mod: function (a, b) { return a % b; }
  };

  function ScriptError(message) {
    const err = new Error(message);
    err.name = 'ScriptError';
    return err;
  }

  /* ---------- 表达式解析 ---------- */
  function tokenizeExpr(src) {
    const tokens = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === ' ' || c === '\t') { i++; continue; }
      if (/[0-9.]/.test(c)) {
        let j = i;
        while (j < src.length && /[0-9.]/.test(src[j])) j++;
        const text = src.slice(i, j);
        if ((text.match(/\./g) || []).length > 1) throw ScriptError('数字格式不正确：' + text);
        const v = Number(text);
        if (!Number.isFinite(v)) throw ScriptError('数字格式不正确：' + text);
        tokens.push({ t: 'num', v: v });
        i = j;
        continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i;
        while (j < src.length && /[A-Za-z_0-9]/.test(src[j])) j++;
        tokens.push({ t: 'name', v: src.slice(i, j) });
        i = j;
        continue;
      }
      if ('+-*/%^(),'.indexOf(c) >= 0) {
        tokens.push({ t: 'op', v: c });
        i++;
        continue;
      }
      throw ScriptError('无法识别的符号「' + c + '」');
    }
    return tokens;
  }

  function parseExpr(src) {
    const tokens = tokenizeExpr(src);
    let pos = 0;
    const peek = function () { return tokens[pos]; };
    const next = function () { return tokens[pos++]; };
    const isOp = function (tok, v) { return !!tok && tok.t === 'op' && tok.v === v; };

    function parseAll() {
      if (!tokens.length) throw ScriptError('表达式不完整');
      const node = parseAdd();
      if (pos < tokens.length) throw ScriptError('表达式有多余内容');
      return node;
    }

    function parseAdd() {
      let node = parseMul();
      while (isOp(peek(), '+') || isOp(peek(), '-')) {
        const op = next().v;
        node = { type: 'bin', op: op, a: node, b: parseMul() };
      }
      return node;
    }

    function parseMul() {
      let node = parseUnary();
      while (isOp(peek(), '*') || isOp(peek(), '/') || isOp(peek(), '%')) {
        const op = next().v;
        node = { type: 'bin', op: op, a: node, b: parseUnary() };
      }
      return node;
    }

    function parseUnary() {
      if (isOp(peek(), '-')) {
        next();
        return { type: 'neg', a: parseUnary() };
      }
      if (isOp(peek(), '+')) {
        next();
        return parseUnary();
      }
      return parsePow();
    }

    function parsePow() {
      const base = parsePrimary();
      if (isOp(peek(), '^')) {
        next();
        return { type: 'bin', op: '^', a: base, b: parseUnary() };
      }
      return base;
    }

    function parseArgs() {
      const args = [];
      if (isOp(peek(), ')')) return args;
      while (true) {
        args.push(parseAdd());
        if (isOp(peek(), ',')) { next(); continue; }
        break;
      }
      return args;
    }

    function parsePrimary() {
      const tok = peek();
      if (!tok) throw ScriptError('表达式不完整');
      if (tok.t === 'num') { next(); return { type: 'num', v: tok.v }; }
      if (tok.t === 'name') {
        next();
        const name = tok.v;
        if (isOp(peek(), '(')) {
          if (!UNARY_FNS[name] && !BINARY_FNS[name]) throw ScriptError('不支持的函数 ' + name + '()');
          next();
          const args = parseArgs();
          if (!isOp(peek(), ')')) throw ScriptError('函数 ' + name + ' 缺少右括号');
          next();
          const need = UNARY_FNS[name] ? 1 : 2;
          if (args.length !== need) throw ScriptError('函数 ' + name + ' 需要 ' + need + ' 个参数');
          return { type: 'call', name: name, args: args };
        }
        if (name === 'pi') return { type: 'num', v: Math.PI };
        if (name === 'e') return { type: 'num', v: Math.E };
        return { type: 'var', name: name };
      }
      if (isOp(tok, '(')) {
        next();
        const node = parseAdd();
        if (!isOp(peek(), ')')) throw ScriptError('缺少右括号');
        next();
        return node;
      }
      throw ScriptError('无法解析「' + (tok.v === undefined ? '' : tok.v) + '」');
    }

    return parseAll();
  }

  function evalNode(node, vars) {
    switch (node.type) {
      case 'num':
        return node.v;
      case 'var': {
        const v = vars[node.name];
        if (!Number.isFinite(v)) throw ScriptError('变量 ' + node.name + ' 尚未定义');
        return v;
      }
      case 'neg':
        return -evalNode(node.a, vars);
      case 'call': {
        const args = node.args.map(function (a) { return evalNode(a, vars); });
        const fn = UNARY_FNS[node.name] || BINARY_FNS[node.name];
        return fn.apply(null, args);
      }
      case 'bin': {
        const a = evalNode(node.a, vars);
        const b = evalNode(node.b, vars);
        switch (node.op) {
          case '+': return a + b;
          case '-': return a - b;
          case '*': return a * b;
          case '/': return a / b;
          case '%': return a % b;
          case '^': return Math.pow(a, b);
          default: throw ScriptError('未知运算符 ' + node.op);
        }
      }
      default:
        throw ScriptError('表达式不完整');
    }
  }

  function collectVars(node, set) {
    if (!node) return;
    if (node.type === 'var') set.add(node.name);
    if (node.type === 'neg') collectVars(node.a, set);
    if (node.type === 'call') node.args.forEach(function (a) { collectVars(a, set); });
    if (node.type === 'bin') {
      collectVars(node.a, set);
      collectVars(node.b, set);
    }
  }

  /* ---------- 脚本解析与校验 ---------- */
  function parseRange(inner) {
    const bounce = /^(.+)<->(.+)$/.exec(inner);
    if (bounce) {
      const lo = Number(bounce[1]);
      const hi = Number(bounce[2]);
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { error: '范围端点必须是数字' };
      if (lo >= hi) return { error: '往返范围的下限必须小于上限' };
      return { range: { type: 'bounce', min: lo, max: hi } };
    }
    const toward = /^->(.+)$/.exec(inner);
    if (toward) {
      const target = Number(toward[1]);
      if (!Number.isFinite(target)) return { error: '目标值必须是数字' };
      return { range: { type: 'toward', target: target } };
    }
    return { error: '范围格式不正确，支持 (0<->5) 或 (->5)' };
  }

  function parseScript(source, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const knownParams = Array.isArray(opts.knownParams) ? opts.knownParams.map(String) : [];
    const knownSet = new Set(knownParams);
    const rawLines = String(source == null ? '' : source).split(/\r?\n/);

    const errors = [];
    const actions = [];
    const actionNames = new Set();
    const defined = new Set();
    let frequency = DEFAULT_FREQ;
    let freqLine = 0;

    const fail = function (line, message) {
      errors.push({ line: line, message: message });
    };

    rawLines.forEach(function (raw, idx) {
      const no = idx + 1;
      const text = raw.replace(/\s+/g, '');
      if (!text) return;
      if (isCommentLine(text)) return;

      if (text.charAt(0) === '#') {
        const m = /^#([A-Za-z]+)=(.*)$/.exec(text);
        if (!m) { fail(no, '指令格式不正确，应为 #f=5'); return; }
        if (m[1].toLowerCase() !== 'f') { fail(no, '只支持 #f 频率指令'); return; }
        if (freqLine) { fail(no, '#f 频率只能设置一次（第 ' + freqLine + ' 行已设置）'); return; }
        if (!m[2]) { fail(no, '频率必须是数字'); return; }
        const v = Number(m[2]);
        if (!Number.isFinite(v)) { fail(no, '频率必须是数字'); return; }
        if (v < MIN_FREQ || v > MAX_FREQ) {
          fail(no, '频率需在 ' + MIN_FREQ + ' ~ ' + MAX_FREQ + ' Hz 之间');
          return;
        }
        frequency = v;
        freqLine = no;
        return;
      }

      const m = /^([A-Za-z][A-Za-z0-9_]*)(\+=|-=|=)(.*)$/.exec(text);
      if (!m) { fail(no, '无法解析这一行'); return; }
      const name = m[1];
      const op = m[2];
      const rhs = m[3];

      if (name.length !== 1) { fail(no, '参数名只能是单个字母'); return; }
      if (RESERVED.has(name)) { fail(no, '「' + name + '」是数学常数或保留字，不能作为参数'); return; }
      if (actionNames.has(name)) { fail(no, '参数 ' + name + ' 已在之前定义，不能重复赋值'); return; }
      actionNames.add(name);

      if (op === '=') {
        if (!rhs) { fail(no, '等号右侧缺少表达式'); defined.add(name); return; }
        let ast = null;
        try {
          ast = parseExpr(rhs);
        } catch (e) {
          fail(no, e.message);
          defined.add(name);
          return;
        }
        const vars = new Set();
        collectVars(ast, vars);
        let missing = '';
        vars.forEach(function (v) {
          if (!missing && !defined.has(v) && !knownSet.has(v)) missing = v;
        });
        if (missing) {
          fail(no, '变量 ' + missing + ' 尚未定义');
          defined.add(name);
          return;
        }
        actions.push({ no: no, type: 'assign', name: name, exprText: rhs, ast: ast });
        defined.add(name);
        return;
      }

      const rm = /^([^()]+)\((.*)\)$/.exec(rhs);
      if (!rm) { fail(no, '递增/递减需要范围，例如 a+=1(0<->5)'); defined.add(name); return; }
      const step = Number(rm[1]);
      if (!Number.isFinite(step) || step <= 0) { fail(no, '步长必须是大于 0 的数字'); defined.add(name); return; }
      const parsedRange = parseRange(rm[2]);
      if (parsedRange.error) { fail(no, parsedRange.error); defined.add(name); return; }
      actions.push({
        no: no,
        type: 'anim',
        name: name,
        op: op,
        step: step,
        range: parsedRange.range
      });
      defined.add(name);
    });

    errors.sort(function (a, b) { return a.line - b.line; });
    return {
      ok: errors.length === 0,
      frequency: frequency,
      lineCount: rawLines.length,
      actions: actions,
      errors: errors
    };
  }

  function validateScript(source, options) {
    return parseScript(source, options);
  }

  /* ---------- 运行时 ---------- */
  function createRuntime(program, values) {
    const actions = (program && Array.isArray(program.actions)) ? program.actions : [];
    const cur = {};
    const src = values && typeof values === 'object' ? values : {};
    Object.keys(src).forEach(function (k) {
      const n = Number(src[k]);
      if (Number.isFinite(n)) cur[k] = n;
    });

    const states = actions.map(function (a) {
      if (a.type !== 'anim' || a.range.type !== 'bounce') return { dir: 1 };
      const v = Number.isFinite(cur[a.name]) ? cur[a.name] : a.range.min;
      return { dir: v >= a.range.max ? -1 : 1 };
    });

    function step() {
      const changed = [];
      let pending = false;

      actions.forEach(function (a, i) {
        if (a.type === 'anim') {
          if (a.range.type === 'bounce') {
            const st = states[i];
            const min = a.range.min;
            const max = a.range.max;
            let v = Number.isFinite(cur[a.name]) ? cur[a.name] : min;
            if (st.dir > 0) {
              v += a.step;
              if (v >= max) { v = max; st.dir = -1; }
            } else {
              v -= a.step;
              if (v <= min) { v = min; st.dir = 1; }
            }
            if (v !== cur[a.name]) {
              cur[a.name] = v;
              changed.push(a.name);
            }
          } else {
            const target = a.range.target;
            let v = Number.isFinite(cur[a.name]) ? cur[a.name] : target;
            const d = target - v;
            if (Math.abs(d) > 1e-12) {
              v = Math.abs(d) <= a.step ? target : v + Math.sign(d) * a.step;
              if (v !== cur[a.name]) {
                cur[a.name] = v;
                changed.push(a.name);
              }
            }
            if (Math.abs(target - cur[a.name]) > 1e-12) pending = true;
          }
          return;
        }

        let v = null;
        try {
          v = evalNode(a.ast, cur);
        } catch (e) {
          return;
        }
        if (!Number.isFinite(v)) return;
        if (v !== cur[a.name]) {
          cur[a.name] = v;
          changed.push(a.name);
        }
      });

      const hasBounce = actions.some(function (a) {
        return a.type === 'anim' && a.range.type === 'bounce';
      });
      return {
        values: Object.assign({}, cur),
        changed: changed,
        finished: !hasBounce && !pending
      };
    }

    return {
      step: step,
      values: function () { return Object.assign({}, cur); }
    };
  }

  return {
    MIN_FREQ: MIN_FREQ,
    MAX_FREQ: MAX_FREQ,
    DEFAULT_FREQ: DEFAULT_FREQ,
    RESERVED: RESERVED,
    parseScript: parseScript,
    validateScript: validateScript,
    createRuntime: createRuntime
  };
});
