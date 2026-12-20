/**
 * 抽象函数方程解析与解集状态（纯逻辑，不依赖 DOM）。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FGAbstract = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EPS = 1e-7;

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

  function normalize(raw) {
    return String(raw || '').replace(/\s+/g, '').toLowerCase();
  }

  function number(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function parseEquation(raw) {
    const equation = normalize(raw);
    if (!equation) return null;
    let m;
    if (/^f\(x\+y\)=f\(x\)\+f\(y\)$/.test(equation)) {
      return {
        type: 'A', kind: 'linear', equation,
        label: '齐次/线性', expression: 'f(x)=kx',
        param: { name: 'k', min: -5, max: 5, value: 1, step: 0.1 },
        warning: '仅展示连续/可测代表元；理论上存在不可作图的非连续解'
      };
    }
    if (/^f\(x\+y\)=f\(x\)(?:\*|)f\(y\)$/.test(equation)) {
      return {
        type: 'A', kind: 'exponential', equation,
        label: '乘性转加性', expression: 'f(x)=a^x',
        param: { name: 'a', min: 0.1, max: 10, value: 1, step: 0.1 },
        warning: '仅展示连续/可测代表元；理论上存在不可作图的非连续解'
      };
    }
    if (/^f\(xy\)=f\(x\)\+f\(y\)$/.test(equation)) {
      return {
        type: 'A', kind: 'log', equation,
        label: '乘法到加法', expression: 'f(x)=k ln(x)',
        param: { name: 'k', min: -5, max: 5, value: 1, step: 0.1 },
        warning: '仅展示连续/可测代表元；理论上存在不可作图的非连续解'
      };
    }
    m = /^f\(x\)=f\(x\+([0-9]+(?:\.[0-9]+)?)\)$/.exec(equation);
    if (m) {
      const period = Number(m[1]);
      return {
        type: 'B', kind: 'periodic', equation, label: '周期延拓', period,
        rule: 'f(x)=f(x+' + period + ')',
        warning: '未提供基本段；请在指定区间内绘制或输入一段曲线'
      };
    }
    m = /^f\(x\+([0-9]+(?:\.[0-9]+)?)\)=-f\(x\)$/.exec(equation);
    if (m) {
      const period = Number(m[1]);
      return {
        type: 'B', kind: 'antiperiodic', equation, label: '反周期延拓', period,
        rule: 'f(x+' + period + ')=-f(x)',
        warning: '未提供基本段；请在指定区间内绘制或输入一段曲线'
      };
    }
    m = /^f\((-?[0-9]+(?:\.[0-9]+)?)\+x\)=f\((-?[0-9]+(?:\.[0-9]+)?)\-x\)$/.exec(equation);
    if (m) {
      const a = Number(m[1]), b = Number(m[2]);
      return {
        type: 'B', kind: 'symmetric', equation, label: '对称延拓',
        a, b, center: (a + b) / 2,
        rule: 'f(' + a + '+x)=f(' + b + '-x)',
        warning: '未提供基本段；请在指定区间内绘制或输入一段曲线'
      };
    }
    m = /^f\(x\+([0-9]+(?:\.[0-9]+)?)\)=f\(([0-9]+(?:\.[0-9]+)?)x\)\/([0-9]+(?:\.[0-9]+)?)$/.exec(equation);
    if (m) {
      const shift = Number(m[1]), scale = Number(m[2]), factor = Number(m[3]);
      return {
        type: 'C', kind: 'scaling', equation, label: '伸缩递推',
        shift, scale, factor,
        rule: 'f(x)=f(x/' + scale + '+' + shift + ')*' + factor,
        warning: '未提供基本段；请在指定区间内绘制或输入一段曲线'
      };
    }
    return null;
  }

  function parseAnchor(raw) {
    const s = normalize(raw);
    const m = /^f\((-?[0-9]+(?:\.[0-9]+)?)\)=(-?[0-9]+(?:\.[0-9]+)?)$/.exec(s);
    if (!m) return null;
    return { x: Number(m[1]), y: Number(m[2]) };
  }

  function resolveAnchors(model, anchors) {
    if (!model || model.type !== 'A') {
      return { status: 'unlocked', value: null, message: '未定' };
    }
    const list = Array.isArray(anchors) ? anchors : [];
    if (!list.length) return { status: 'unlocked', value: null, message: '未定' };

    let value = null;
    let zero = false;
    for (const a of list) {
      const x = Number(a.x), y = Number(a.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return { status: 'incompatible', value: null, message: '矛盾' };
      }
      let candidate = null;
      if (model.kind === 'linear') {
        if (Math.abs(x) < EPS) {
          if (Math.abs(y) >= EPS) return { status: 'incompatible', value: null, message: '矛盾' };
          continue;
        }
        candidate = y / x;
      } else if (model.kind === 'exponential') {
        if (Math.abs(y) < EPS) { zero = true; continue; }
        if (y < 0 || Math.abs(x) < EPS) {
          if (Math.abs(x) < EPS && Math.abs(y - 1) < EPS) continue;
          return { status: 'incompatible', value: null, message: '矛盾' };
        }
        candidate = Math.pow(y, 1 / x);
      } else if (model.kind === 'log') {
        if (x <= 0) return { status: 'incompatible', value: null, message: '矛盾' };
        if (Math.abs(x - 1) < EPS) {
          if (Math.abs(y) >= EPS) return { status: 'incompatible', value: null, message: '矛盾' };
          continue;
        }
        candidate = y / Math.log(x);
      }
      if (!Number.isFinite(candidate)) return { status: 'incompatible', value: null, message: '矛盾' };
      if (value == null) value = candidate;
      else if (Math.abs(value - candidate) > 1e-6) {
        return { status: 'incompatible', value: null, message: '矛盾' };
      }
    }
    if (zero) return { status: 'zero', value: null, message: '仅零解满足，族渲染不适用' };
    if (value == null) return { status: 'unlocked', value: null, message: '未定' };
    if (value < model.param.min - EPS || value > model.param.max + EPS) {
      return { status: 'incompatible', value: null, message: '矛盾' };
    }
    return { status: 'locked', value: value, message: '已锁定' };
  }

  function createState(model) {
    const param = model && model.param ? Object.assign({}, model.param) : null;
    const state = {
      equation: model ? model.equation : '',
      model: model,
      param,
      domain: { min: null, max: null },
      basicDomain: { min: null, max: null },
      anchors: [],
      basicExpr: '',
      basicStroke: null,
      basicStrokeHistory: []
    };
    state.anchorResult = resolveAnchors(model, state.anchors);
    return state;
  }

  function sanitize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const model = parseEquation(raw.equation || (raw.model && raw.model.equation));
    if (!model) return null;
    const state = createState(model);
    const p = raw.param || {};
    if (state.param) {
      const v = Number(p.value);
      state.param.value = Number.isFinite(v)
        ? clamp(v, state.param.min, state.param.max) : state.param.value;
    }
    const d = raw.domain || {};
    state.domain.min = number(d.min);
    state.domain.max = number(d.max);
    const bd = raw.basicDomain || {};
    state.basicDomain.min = number(bd.min);
    state.basicDomain.max = number(bd.max);
    state.anchors = (Array.isArray(raw.anchors) ? raw.anchors : [])
      .map(parseAnchor)
      .filter(Boolean);
    state.basicExpr = typeof raw.basicExpr === 'string' ? raw.basicExpr : '';
    state.basicStroke = Array.isArray(raw.basicStroke)
      ? raw.basicStroke.map((p) => ({ x: Number(p.x), y: Number(p.y) })).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
      : null;
    state.basicStrokeHistory = (Array.isArray(raw.basicStrokeHistory) ? raw.basicStrokeHistory : [])
      .filter(Array.isArray)
      .map((stroke) => stroke.map((p) => ({ x: Number(p.x), y: Number(p.y) }))
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)))
      .filter((stroke) => stroke.length >= 2);
    state.anchorResult = resolveAnchors(model, state.anchors);
    if (state.anchorResult.status === 'locked') state.param.value = state.anchorResult.value;
    return state;
  }

  function evaluateFamily(model, param, x) {
    if (!model || !param) return NaN;
    if (model.kind === 'linear') return param.value * x;
    if (model.kind === 'exponential') return Math.pow(param.value, x);
    if (model.kind === 'log') return x > 0 ? param.value * Math.log(x) : NaN;
    return NaN;
  }

  function familySamples(state, count) {
    if (!state || !state.model || !state.param) return [];
    const n = Math.max(2, Math.round(count) || 25);
    const out = [];
    const base = state.param.value;
    for (let i = 0; i < n; i++) {
      const v = state.param.min + (state.param.max - state.param.min) * i / (n - 1);
      out.push({ value: v, fn: (x) => evaluateFamily(state.model, { value: v }, x) });
    }
    state.param.value = base;
    return out;
  }

  function interpolateStroke(stroke, x) {
    const src = (Array.isArray(stroke) ? stroke : [])
      .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
      .slice()
      .sort((a, b) => a.x - b.x);
    if (src.length < 2 || x < src[0].x || x > src[src.length - 1].x) return null;
    for (let i = 1; i < src.length; i++) {
      const a = src[i - 1], b = src[i];
      if (x <= b.x) {
        const t = Math.abs(b.x - a.x) < EPS ? 0 : (x - a.x) / (b.x - a.x);
        return a.y + (b.y - a.y) * t;
      }
    }
    return src[src.length - 1].y;
  }

  function periodicValue(basicFn, x, min, max, period, anti) {
    if (typeof basicFn !== 'function' || !Number.isFinite(period) || period <= 0) return NaN;
    const n = Math.floor((x - min) / period);
    let u = min + ((x - min) % period + period) % period;
    if (u > max + EPS) u = max;
    const sign = anti && Math.abs(n % 2) === 1 ? -1 : 1;
    return sign * basicFn(u);
  }

  function scalingValue(basicFn, x, min, max, shift, scale, factor, depth) {
    if (typeof basicFn !== 'function') return NaN;
    if (x >= min - EPS && x <= max + EPS) return basicFn(x);
    if (depth <= 0 || !Number.isFinite(scale) || scale <= 0) return NaN;
    const next = x / scale + shift;
    if (Math.abs(next - x) < EPS) return NaN;
    return factor * scalingValue(basicFn, next, min, max, shift, scale, factor, depth - 1);
  }

  function symmetryValue(basicFn, x, min, max, center, depth) {
    if (typeof basicFn !== 'function') return NaN;
    if (x >= min - EPS && x <= max + EPS) return basicFn(x);
    if (depth <= 0) return NaN;
    const next = 2 * center - x;
    if (Math.abs(next - x) < EPS) return NaN;
    return symmetryValue(basicFn, next, min, max, center, depth - 1);
  }

  function boundaryMismatch(basicFn, min, max, anti) {
    if (typeof basicFn !== 'function') return null;
    const a = basicFn(min), b = basicFn(max);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    return anti ? Math.abs(a + b) : Math.abs(a - b);
  }

  function statusText(state) {
    if (!state || !state.model) return '';
    const m = state.model;
    const param = state.param;
    const paramText = param ? param.name + '=' + Number(param.value).toFixed(2) : '无';
    const domain = state.domain && Number.isFinite(state.domain.min) && Number.isFinite(state.domain.max)
      ? '[' + state.domain.min + ',' + state.domain.max + ']'
      : '未指定';
    const basicDomain = state.basicDomain && Number.isFinite(state.basicDomain.min) && Number.isFinite(state.basicDomain.max)
      ? '[' + state.basicDomain.min + ',' + state.basicDomain.max + ']'
      : '未指定';
    const result = state.anchorResult || resolveAnchors(m, state.anchors);
    const status = result.status === 'locked' ? '已锁定'
      : result.status === 'incompatible' ? '矛盾'
      : result.status === 'zero' ? '仅零解'
      : '未定';
    return '[' + m.label + '] 解集代表元: ' + m.expression +
      ' | 自由参数: ' + paramText +
      ' | 绘制区间: ' + domain +
      (m.type === 'B' || m.type === 'C' ? ' | 基本区间: ' + basicDomain : '') +
      ' | 约束状态: ' + status;
  }

  return {
    parseEquation,
    parseAnchor,
    resolveAnchors,
    createState,
    sanitize,
    evaluateFamily,
    familySamples,
    interpolateStroke,
    periodicValue,
    scalingValue,
    symmetryValue,
    boundaryMismatch,
    statusText
  };
});
