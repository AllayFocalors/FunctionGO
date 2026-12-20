/**
 * FunctionGO 手写公式识别（离线、纯前端）
 *
 * 管线参考 CyIME / CROHME 的在线手写公式识别流程：
 *   笔画预处理 → 笔画聚类成符号 → 符号分类（DTW 模板匹配）
 *   → 结构分析（分式 / 上下标 / 根号）→ 输出 LaTeX
 *
 * 不依赖 DOM 与网络，可在浏览器与 Node 单元测试中直接使用。
 * 与 CyIME 的差异：这里不加载 MathWriting ONNX 模型，改用轻量模板匹配，
 * 因此离线可用、零依赖，但对潦草连笔的准确率低于神经网络方案。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FGHandwriting = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RESAMPLE = 24;
  const MIN_CONFIDENCE = 0.35;

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

  function toPoint(p) {
    if (Array.isArray(p)) return { x: Number(p[0]), y: Number(p[1]) };
    return { x: Number(p && p.x), y: Number(p && p.y) };
  }

  function cleanStroke(stroke) {
    const src = Array.isArray(stroke) ? stroke : [];
    const out = [];
    src.forEach((raw) => {
      const p = toPoint(raw);
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
      const last = out[out.length - 1];
      if (last && Math.hypot(p.x - last.x, p.y - last.y) < 0.01) return;
      out.push(p);
    });
    return out;
  }

  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  function pathLength(points) {
    let total = 0;
    for (let i = 1; i < points.length; i++) total += dist(points[i - 1], points[i]);
    return total;
  }

  function bboxOf(points) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    points.forEach((p) => {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    });
    if (!Number.isFinite(x0)) return { x0: 0, y0: 0, x1: 0, y1: 0, w: 0, h: 0, cx: 0, cy: 0 };
    const w = x1 - x0, h = y1 - y0;
    return { x0: x0, y0: y0, x1: x1, y1: y1, w: w, h: h, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }

  function bboxOfStrokes(strokes) {
    const all = [];
    strokes.forEach((s) => s.forEach((p) => all.push(p)));
    return bboxOf(all);
  }

  /** 等弧长重采样，保证不同运笔速度的同一符号得到等长序列 */
  function resample(points, n) {
    const count = n || RESAMPLE;
    const src = cleanStroke(points);
    if (!src.length) return [];
    if (src.length === 1) {
      return Array.from({ length: count }, () => ({ x: src[0].x, y: src[0].y }));
    }
    const total = pathLength(src);
    if (total <= 1e-9) return Array.from({ length: count }, () => ({ x: src[0].x, y: src[0].y }));
    const step = total / (count - 1);
    const out = [{ x: src[0].x, y: src[0].y }];
    let acc = 0;
    let prev = src[0];
    for (let i = 1; i < src.length && out.length < count; i++) {
      const cur = src[i];
      let d = dist(prev, cur);
      while (d > 1e-9 && acc + d >= step && out.length < count) {
        const t = (step - acc) / d;
        const np = { x: prev.x + t * (cur.x - prev.x), y: prev.y + t * (cur.y - prev.y) };
        out.push(np);
        prev = np;
        d = dist(prev, cur);
        acc = 0;
      }
      acc += d;
      prev = cur;
    }
    while (out.length < count) out.push({ x: src[src.length - 1].x, y: src[src.length - 1].y });
    return out;
  }

  /** 以包围盒中心对齐、按最长边缩放，保留长宽比 */
  function normalizePoints(points, ref) {
    const bb = ref || bboxOf(points);
    const size = Math.max(bb.w, bb.h, 1e-6);
    return points.map((p) => ({ x: (p.x - bb.cx) / size, y: (p.y - bb.cy) / size }));
  }

  /** 尺度无关的长宽比：极扁/极窄图形用参考尺寸兜底，避免除零放大 */
  function aspectOf(bb) {
    const ref = Math.max(bb.w, bb.h, 1e-6);
    const w = Math.max(bb.w, 0.02 * ref);
    const h = Math.max(bb.h, 0.02 * ref);
    return clamp(w / h, 0.05, 20);
  }

  function dtw(a, b) {
    const n = a.length, m = b.length;
    if (!n || !m) return Infinity;
    let prev = new Float64Array(m + 1).fill(Infinity);
    let cur = new Float64Array(m + 1).fill(Infinity);
    prev[0] = 0;
    for (let i = 1; i <= n; i++) {
      cur[0] = Infinity;
      for (let j = 1; j <= m; j++) {
        const d = Math.hypot(a[i - 1].x - b[j - 1].x, a[i - 1].y - b[j - 1].y);
        const best = Math.min(prev[j], cur[j - 1], prev[j - 1]);
        cur[j] = d + best;
      }
      const tmp = prev; prev = cur; cur = tmp;
    }
    return prev[m] / (n + m);
  }

  /* ============================================================
     1. 模板库
     ============================================================ */
  function line(x0, y0, x1, y1, n) {
    const steps = n || 6;
    const out = [];
    for (let i = 0; i <= steps; i++) {
      out.push([x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps]);
    }
    return out;
  }

  function poly(vertices) {
    const out = [];
    for (let i = 0; i < vertices.length - 1; i++) {
      const seg = line(vertices[i][0], vertices[i][1], vertices[i + 1][0], vertices[i + 1][1], 4);
      out.push.apply(out, i === 0 ? seg : seg.slice(1));
    }
    return out;
  }

  function arc(cx, cy, rx, ry, a0, a1, n) {
    const steps = n || 28;
    const out = [];
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (a1 - a0) * i / steps;
      out.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
    }
    return out;
  }

  const TEMPLATE_DEFS = [
    /* ---- 数字 ---- */
    { id: '0', latex: '0', strokes: [arc(0.5, 0.5, 0.27, 0.43, -Math.PI / 2, Math.PI * 1.5, 36)] },
    { id: '1', latex: '1', strokes: [[[0.40, 0.22], [0.55, 0.08], [0.55, 0.92]]] },
    { id: '2', latex: '2', strokes: [[[0.18, 0.36], [0.24, 0.18], [0.40, 0.08], [0.60, 0.08], [0.76, 0.20], [0.78, 0.36], [0.68, 0.54], [0.18, 0.92], [0.84, 0.92]]] },
    { id: '3', latex: '3', strokes: [[[0.20, 0.16], [0.42, 0.06], [0.66, 0.10], [0.78, 0.26], [0.72, 0.44], [0.48, 0.50], [0.74, 0.56], [0.84, 0.72], [0.76, 0.88], [0.50, 0.94], [0.26, 0.88], [0.18, 0.78]]] },
    { id: '4', latex: '4', strokes: [[[0.62, 0.92], [0.62, 0.08], [0.14, 0.64], [0.86, 0.64]]] },
    { id: '5', latex: '5', strokes: [[[0.80, 0.10], [0.30, 0.10], [0.26, 0.46], [0.46, 0.40], [0.68, 0.46], [0.78, 0.64], [0.72, 0.84], [0.52, 0.92], [0.30, 0.88], [0.20, 0.78]]] },
    { id: '6', latex: '6', strokes: [[[0.72, 0.10], [0.46, 0.16], [0.28, 0.38], [0.22, 0.62], [0.28, 0.84], [0.46, 0.92], [0.66, 0.88], [0.76, 0.72], [0.70, 0.56], [0.52, 0.50], [0.34, 0.56], [0.24, 0.68]]] },
    { id: '7', latex: '7', strokes: [[[0.18, 0.10], [0.84, 0.10], [0.44, 0.92]]] },
    { id: '8', latex: '8', strokes: [[[0.50, 0.06], [0.70, 0.14], [0.70, 0.30], [0.50, 0.44], [0.30, 0.52], [0.24, 0.70], [0.34, 0.86], [0.50, 0.92], [0.70, 0.86], [0.78, 0.70], [0.70, 0.54], [0.50, 0.44], [0.32, 0.32], [0.30, 0.16], [0.50, 0.06]]] },
    { id: '9', latex: '9', strokes: [[[0.78, 0.36], [0.66, 0.16], [0.48, 0.10], [0.30, 0.16], [0.24, 0.34], [0.34, 0.50], [0.52, 0.54], [0.70, 0.46], [0.78, 0.30], [0.74, 0.58], [0.62, 0.84], [0.48, 0.92]]] },

    /* ---- 字母 ---- */
    { id: 'a', latex: 'a', strokes: [
      [[0.70, 0.42], [0.70, 0.92]],
      [[0.70, 0.58], [0.54, 0.44], [0.36, 0.48], [0.26, 0.64], [0.28, 0.82], [0.42, 0.92], [0.60, 0.90], [0.70, 0.80]]
    ] },
    { id: 'b', latex: 'b', strokes: [
      [[0.26, 0.06], [0.26, 0.92]],
      [[0.26, 0.52], [0.44, 0.42], [0.62, 0.48], [0.72, 0.64], [0.68, 0.84], [0.50, 0.92], [0.30, 0.86], [0.26, 0.72]]
    ] },
    { id: 'c', latex: 'c', strokes: [[[0.74, 0.30], [0.60, 0.16], [0.40, 0.14], [0.26, 0.30], [0.24, 0.60], [0.34, 0.84], [0.54, 0.92], [0.74, 0.80]]] },
    { id: 'd', latex: 'd', strokes: [
      [[0.76, 0.06], [0.76, 0.92]],
      [[0.76, 0.62], [0.62, 0.46], [0.44, 0.44], [0.28, 0.56], [0.24, 0.74], [0.36, 0.90], [0.56, 0.92], [0.74, 0.80]]
    ] },
    { id: 'e', latex: 'e', strokes: [[[0.22, 0.52], [0.78, 0.52], [0.74, 0.34], [0.58, 0.20], [0.38, 0.22], [0.24, 0.38], [0.22, 0.62], [0.32, 0.82], [0.52, 0.90], [0.72, 0.84]]] },
    { id: 'f', latex: 'f', strokes: [
      [[0.70, 0.08], [0.50, 0.06], [0.38, 0.18], [0.38, 0.92]],
      [[0.20, 0.44], [0.66, 0.44]]
    ] },
    { id: 'g', latex: 'g', strokes: [
      [[0.70, 0.46], [0.56, 0.40], [0.38, 0.44], [0.28, 0.60], [0.34, 0.78], [0.52, 0.84], [0.68, 0.74], [0.70, 0.52]],
      [[0.70, 0.44], [0.70, 0.84], [0.58, 0.98], [0.38, 0.98], [0.26, 0.88]]
    ] },
    { id: 'h', latex: 'h', strokes: [[[0.24, 0.06], [0.24, 0.92], [0.26, 0.54], [0.40, 0.42], [0.58, 0.44], [0.68, 0.58], [0.68, 0.92]]] },
    { id: 'k', latex: 'k', strokes: [
      [[0.26, 0.06], [0.26, 0.92]],
      [[0.70, 0.42], [0.30, 0.66], [0.70, 0.92]]
    ] },
    { id: 'n', latex: 'n', strokes: [[[0.24, 0.92], [0.24, 0.42], [0.36, 0.34], [0.56, 0.38], [0.66, 0.54], [0.66, 0.92]]] },
    { id: 'p', latex: 'p', strokes: [
      [[0.26, 0.40], [0.26, 1.02]],
      [[0.26, 0.54], [0.44, 0.42], [0.62, 0.48], [0.70, 0.64], [0.64, 0.82], [0.44, 0.88], [0.28, 0.80]]
    ] },
    { id: 'q', latex: 'q', strokes: [
      [[0.74, 0.40], [0.74, 1.02]],
      [[0.74, 0.56], [0.60, 0.44], [0.42, 0.44], [0.28, 0.58], [0.30, 0.78], [0.46, 0.90], [0.64, 0.86], [0.74, 0.74]]
    ] },
    { id: 'r', latex: 'r', strokes: [[[0.26, 0.92], [0.26, 0.40], [0.38, 0.32], [0.56, 0.34], [0.68, 0.44]]] },
    { id: 's', latex: 's', strokes: [[[0.74, 0.20], [0.56, 0.10], [0.34, 0.14], [0.26, 0.30], [0.38, 0.44], [0.62, 0.54], [0.76, 0.68], [0.70, 0.86], [0.48, 0.92], [0.26, 0.84]]] },
    { id: 't', latex: 't', strokes: [
      [[0.42, 0.10], [0.42, 0.82], [0.54, 0.92], [0.70, 0.88]],
      [[0.20, 0.34], [0.68, 0.34]]
    ] },
    { id: 'u', latex: 'u', strokes: [[[0.24, 0.38], [0.24, 0.74], [0.34, 0.90], [0.52, 0.92], [0.66, 0.80], [0.66, 0.38]]] },
    { id: 'v', latex: 'v', strokes: [[[0.22, 0.36], [0.50, 0.92], [0.78, 0.36]]] },
    { id: 'w', latex: 'w', strokes: [[[0.14, 0.36], [0.32, 0.92], [0.50, 0.52], [0.68, 0.92], [0.86, 0.36]]] },
    { id: 'x', latex: 'x', strokes: [
      [[0.24, 0.38], [0.76, 0.92]],
      [[0.76, 0.38], [0.24, 0.92]]
    ] },
    { id: 'y', latex: 'y', strokes: [
      [[0.22, 0.36], [0.50, 0.86]],
      [[0.78, 0.36], [0.34, 1.04]]
    ] },
    { id: 'z', latex: 'z', strokes: [[[0.24, 0.36], [0.76, 0.36], [0.24, 0.92], [0.78, 0.92]]] },

    /* ---- 运算符与符号 ---- */
    { id: 'plus', latex: '+', strokes: [[[0.14, 0.50], [0.86, 0.50]], [[0.50, 0.14], [0.50, 0.86]]] },
    { id: 'minus', latex: '-', strokes: [[[0.14, 0.50], [0.86, 0.50]]] },
    { id: 'equals', latex: '=', strokes: [[[0.14, 0.38], [0.86, 0.38]], [[0.14, 0.62], [0.86, 0.62]]] },
    { id: 'slash', latex: '/', strokes: [[[0.72, 0.10], [0.28, 0.90]]] },
    { id: 'lparen', latex: '(', strokes: [[[0.72, 0.06], [0.56, 0.18], [0.44, 0.36], [0.42, 0.50], [0.44, 0.64], [0.56, 0.82], [0.72, 0.94]]] },
    { id: 'rparen', latex: ')', strokes: [[[0.28, 0.06], [0.44, 0.18], [0.56, 0.36], [0.58, 0.50], [0.56, 0.64], [0.44, 0.82], [0.28, 0.94]]] },
    { id: 'lbrack', latex: '[', strokes: [[[0.70, 0.06], [0.36, 0.06], [0.36, 0.94], [0.70, 0.94]]] },
    { id: 'rbrack', latex: ']', strokes: [[[0.30, 0.06], [0.64, 0.06], [0.64, 0.94], [0.30, 0.94]]] },
    { id: 'lt', latex: '<', strokes: [[[0.78, 0.18], [0.22, 0.50], [0.78, 0.82]]] },
    { id: 'gt', latex: '>', strokes: [[[0.22, 0.18], [0.78, 0.50], [0.22, 0.82]]] },
    { id: 'sqrt', latex: '\\sqrt{}', strokes: [[[0.10, 0.56], [0.24, 0.84], [0.44, 0.10], [0.50, 0.22], [0.92, 0.22]]] },
    { id: 'pi', latex: '\\pi', strokes: [
      [[0.16, 0.34], [0.84, 0.34]],
      [[0.34, 0.34], [0.34, 0.92]],
      [[0.66, 0.34], [0.66, 0.92]]
    ] },
    { id: 'theta', latex: '\\theta', strokes: [
      arc(0.5, 0.5, 0.24, 0.44, -Math.PI / 2, Math.PI * 1.5, 30),
      [[0.22, 0.50], [0.78, 0.50]]
    ] }
  ];

  const TEMPLATES = TEMPLATE_DEFS.map((def) => {
    const strokes = def.strokes.map((s) => s.map((p) => ({ x: p[0], y: p[1] })));
    const bb = bboxOfStrokes(strokes);
    const size = Math.max(bb.w, bb.h, 1e-6);
    return {
      id: def.id,
      latex: def.latex,
      strokes: strokes,
      aspect: aspectOf(bb),
      normStrokes: strokes.map((s) => normalizePoints(resample(s, RESAMPLE), bb)),
      w: bb.w,
      h: bb.h
    };
  });

  const BY_STROKE_COUNT = (function () {
    const map = {};
    TEMPLATES.forEach((t) => {
      const k = t.strokes.length;
      if (!map[k]) map[k] = [];
      map[k].push(t);
    });
    return map;
  })();

  /* ============================================================
     2. 笔画聚类
     ============================================================ */
  function isThinH(b) { return b.w > 4 * Math.max(b.h, 1e-6); }

  function shouldMerge(a, b) {
    const gx = Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1));
    const gy = Math.max(0, Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1));
    const dcy = Math.abs(a.cy - b.cy);

    // 两条同宽的细横线：等号
    if (isThinH(a) && isThinH(b)) {
      const ratio = Math.max(a.w, b.w) / Math.max(1e-6, Math.min(a.w, b.w));
      if (ratio <= 1.9 && gy <= 0.5 * Math.max(a.w, b.w)) return true;
    }
    // 小点依附于主体：除号、小数点的点
    const smallA = Math.max(a.w, a.h) <= 0.3 * Math.max(b.w, b.h);
    const smallB = Math.max(b.w, b.h) <= 0.3 * Math.max(a.w, a.h);
    if (smallA || smallB) {
      const small = smallA ? a : b;
      const big = smallA ? b : a;
      if (Math.abs(small.cx - big.cx) <= 0.55 * big.w && Math.abs(small.cy - big.cy) <= 0.55 * big.h) return true;
    }
    // 明显上下错位：留给结构分析处理（上下标、分式）
    if (gy > 0 && dcy > 0.35 * Math.max(a.h, b.h, 1e-6)) return false;

    const tol = 0.18 * Math.min(Math.max(a.w, a.h), Math.max(b.w, b.h));
    if (gx <= tol && gy <= tol) return true;
    const inside = (p, q) =>
      p.x0 >= q.x0 - 0.10 * q.w && p.x1 <= q.x1 + 0.10 * q.w &&
      p.y0 >= q.y0 - 0.10 * q.h && p.y1 <= q.y1 + 0.10 * q.h;
    return inside(a, b) || inside(b, a);
  }

  function segmentStrokes(strokes) {
    const items = strokes.map((s) => ({ stroke: s, bbox: bboxOf(s) }));
    const parent = items.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const union = (i, j) => { const a = find(i), b = find(j); if (a !== b) parent[b] = a; };
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        if (shouldMerge(items[i].bbox, items[j].bbox)) union(i, j);
      }
    }
    const groups = new Map();
    items.forEach((it, i) => {
      const root = find(i);
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(it);
    });
    const out = [];
    groups.forEach((list) => {
      list.sort((p, q) => (p.bbox.x0 - q.bbox.x0) || (p.bbox.y0 - q.bbox.y0));
      out.push({
        strokes: list.map((it) => it.stroke),
        bboxes: list.map((it) => it.bbox),
        bbox: bboxOfStrokes(list.map((it) => it.stroke))
      });
    });
    out.sort((a, b) => (a.bbox.x0 - b.bbox.x0) || (a.bbox.y0 - b.bbox.y0));
    return out;
  }

  /* ============================================================
     3. 符号分类
     ============================================================ */
  function classifyGroup(group) {
    const bb = group.bbox;
    const norm = group.strokes.map((s) => normalizePoints(resample(s, RESAMPLE), bb));
    const aspect = aspectOf(bb);
    const count = group.strokes.length;

    let pool = BY_STROKE_COUNT[count] || [];
    if (!pool.length) {
      pool = BY_STROKE_COUNT[1] || [];
      const largest = norm.reduce((best, s) => (pathLength(s) > pathLength(best) ? s : best), norm[0]);
      return classifySequences([largest], aspect, pool, bb);
    }
    return classifySequences(norm, aspect, pool, bb);
  }

  function classifySequences(norm, aspect, pool, bb) {
    let best = null;
    for (const tpl of pool) {
      const t = tpl.normStrokes;
      if (t.length !== norm.length) continue;
      let sum = 0;
      for (let i = 0; i < t.length; i++) sum += dtw(norm[i], t[i]);
      let score = sum / t.length;
      if (t.length === 2) {
        const alt = (dtw(norm[0], t[1]) + dtw(norm[1], t[0])) / 2;
        if (alt < score) score = alt;
      }
      const ratio = clamp(aspect / Math.max(tpl.aspect, 1e-6), 0.2, 5);
      score += 0.20 * Math.abs(Math.log(ratio));
      if (!best || score < best.score) {
        best = { id: tpl.id, latex: tpl.latex, score: score, aspect: aspect, bbox: bb };
      }
    }
    if (!best) {
      const fallback = pool[0];
      best = { id: fallback.id, latex: fallback.latex, score: 1, aspect: aspect, bbox: bb };
    }
    return best;
  }

  /* ============================================================
     4. 结构分析：分式 / 上下标 / 根号
     ============================================================ */
  function median(list) {
    if (!list.length) return 0;
    const arr = list.slice().sort((a, b) => a - b);
    return arr[Math.floor(arr.length / 2)];
  }

  function nodeMetrics(node) {
    if (node.type === 'sym') return { cx: node.sym.bbox.cx, cy: node.sym.bbox.cy, h: node.sym.bbox.h };
    if (node.type === 'frac') {
      return { cx: node.cx, cy: node.cy, h: node.h };
    }
    const b = node.base;
    const m = nodeMetrics(b);
    return { cx: m.cx, cy: m.cy, h: m.h };
  }

  function analyzeRow(symbols) {
    if (!symbols.length) return [];
    const list = symbols.slice().sort((a, b) => a.bbox.cx - b.bbox.cx);
    const medianH = median(list.map((s) => s.bbox.h)) || 1;
    const used = new Set();
    const nodes = [];

    const bars = list
      .filter((s) => s.id === 'minus' && s.bbox.w > 1.6 * s.bbox.h)
      .sort((a, b) => b.bbox.w - a.bbox.w);

    bars.forEach((bar) => {
      if (used.has(bar)) return;
      const up = [];
      const down = [];
      list.forEach((t) => {
        if (t === bar || used.has(t)) return;
        const cx = t.bbox.cx;
        if (cx < bar.bbox.x0 - 0.30 * bar.bbox.w) return;
        if (cx > bar.bbox.x1 + 0.30 * bar.bbox.w) return;
        if (Math.abs(t.bbox.cy - bar.bbox.cy) > 3.4 * medianH) return;
        if (t.bbox.cy < bar.bbox.cy) up.push(t);
        else if (t.bbox.cy > bar.bbox.cy) down.push(t);
      });
      if (!up.length || !down.length) return;
      used.add(bar);
      up.forEach((t) => used.add(t));
      down.forEach((t) => used.add(t));
      const num = analyzeRow(up);
      const den = analyzeRow(down);
      const all = num.concat(den);
      const xs = [];
      const ys = [];
      all.forEach((n) => {
        const m = nodeMetrics(n);
        xs.push(m.cx);
        ys.push(m.cy);
      });
      const h = (function () {
        let lo = Infinity, hi = -Infinity;
        all.forEach((n) => {
          const m = nodeMetrics(n);
          if (m.cy - m.h / 2 < lo) lo = m.cy - m.h / 2;
          if (m.cy + m.h / 2 > hi) hi = m.cy + m.h / 2;
        });
        return Number.isFinite(lo) ? hi - lo : bar.bbox.h;
      })();
      nodes.push({
        type: 'frac',
        num: num,
        den: den,
        cx: bar.bbox.cx,
        cy: bar.bbox.cy,
        h: h
      });
    });

    list.forEach((s) => {
      if (used.has(s)) return;
      nodes.push({ type: 'sym', sym: s });
    });
    nodes.sort((a, b) => nodeMetrics(a).cx - nodeMetrics(b).cx);
    return attachScripts(nodes);
  }

  function attachScripts(nodes) {
    const out = [];
    let i = 0;
    while (i < nodes.length) {
      const base = nodes[i];
      const bm = nodeMetrics(base);
      const sup = [];
      const sub = [];
      let j = i + 1;
      while (j < nodes.length) {
        const n = nodes[j];
        const nm = nodeMetrics(n);
        if (nm.cx - bm.cx > 2.2 * Math.max(bm.h, 1e-6)) break;
        const dy = bm.cy - nm.cy;
        if (nm.h < 0.88 * bm.h && dy > 0.22 * bm.h) { sup.push(n); j++; continue; }
        if (nm.h < 0.88 * bm.h && dy < -0.22 * bm.h) { sub.push(n); j++; continue; }
        break;
      }
      if (sup.length || sub.length) out.push({ type: 'script', base: base, sup: sup, sub: sub });
      else out.push(base);
      i = j;
    }
    return out;
  }

  /* ============================================================
     5. LaTeX 生成
     ============================================================ */
  function symbolLatex(sym, prev, next) {
    if (sym.id === 'x' && prev && next && /^[0-9]$/.test(prev.id) && /^[0-9]$/.test(next.id)) {
      return '\\times';
    }
    return sym.latex;
  }

  function nodesToLatex(nodes) {
    let out = '';
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.type === 'frac') {
        out += '\\frac{' + nodesToLatex(n.num) + '}{' + nodesToLatex(n.den) + '}';
      } else if (n.type === 'script') {
        let s = nodesToLatex([n.base]);
        if (n.sup.length) s += '^{' + nodesToLatex(n.sup) + '}';
        if (n.sub.length) s += '_{' + nodesToLatex(n.sub) + '}';
        out += s;
      } else {
        const sym = n.sym;
        if (sym.id === 'sqrt') {
          const next = nodes[i + 1];
          if (next) {
            out += '\\sqrt{' + nodesToLatex([next]) + '}';
            i += 1;
          } else {
            out += '\\sqrt{}';
          }
        } else {
          const prev = i > 0 && nodes[i - 1].type === 'sym' ? nodes[i - 1].sym : null;
          const next = i + 1 < nodes.length && nodes[i + 1].type === 'sym' ? nodes[i + 1].sym : null;
          out += symbolLatex(sym, prev, next);
        }
      }
    }
    return out;
  }

  function latexToExpr(latex) {
    let s = String(latex || '');
    s = s.replace(/\\left|\\right/g, '');
    let guard = 0;
    while (/\\sqrt\{/.test(s) && guard++ < 60) {
      s = s.replace(/\\sqrt\{([^{}]*)\}/g, 'sqrt($1)');
    }
    guard = 0;
    while (/\\[dt]?frac\{/.test(s) && guard++ < 60) {
      s = s.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, '(($1)/($2))');
    }
    s = s.replace(/\^\{([^{}]*)\}/g, '^($1)');
    s = s.replace(/_\{([^{}]*)\}/g, '_$1');
    s = s.replace(/\\cdot|\\times/g, '*');
    s = s.replace(/\\div/g, '/');
    s = s.replace(/\\leqslant|\\le/g, '<=');
    s = s.replace(/\\geqslant|\\ge/g, '>=');
    s = s.replace(/\\neq|\\ne/g, '!=');
    s = s.replace(/\\pi/g, 'pi');
    s = s.replace(/\\theta/g, 'theta');
    s = s.replace(/\\alpha/g, 'alpha');
    s = s.replace(/\\[a-zA-Z]+/g, '');
    s = s.replace(/[{}]/g, '');
    return s.replace(/\s+/g, '');
  }

  /* ============================================================
     6. 入口
     ============================================================ */
  function recognize(rawStrokes, options) {
    const opts = options || {};
    const strokes = (Array.isArray(rawStrokes) ? rawStrokes : [])
      .map(cleanStroke)
      .filter((s) => s.length > 0);
    if (!strokes.length) return { ok: false, reason: 'empty', latex: '', expr: '', confidence: 0, symbols: [] };

    const groups = segmentStrokes(strokes);
    const maxDim = groups.reduce((m, g) => Math.max(m, g.bbox.w, g.bbox.h), 1e-6);
    const symbols = groups.map((g) => {
      const dim = Math.max(g.bbox.w, g.bbox.h);
      if (dim > 0 && dim < 0.22 * maxDim) {
        return { id: 'dot', latex: '.', score: 0.02, aspect: 1, bbox: g.bbox };
      }
      return classifyGroup(g);
    });
    if (!symbols.length) return { ok: false, reason: 'empty', latex: '', expr: '', confidence: 0, symbols: [] };

    const avgScore = symbols.reduce((sum, s) => sum + s.score, 0) / symbols.length;
    const confidence = clamp(1 - avgScore / 0.42, 0, 1);
    const latex = nodesToLatex(analyzeRow(symbols));
    const expr = latexToExpr(latex);
    const threshold = Number.isFinite(opts.minConfidence) ? opts.minConfidence : MIN_CONFIDENCE;

    return {
      ok: !!latex && confidence >= threshold,
      reason: confidence < threshold ? 'low' : '',
      latex: latex,
      expr: expr,
      confidence: confidence,
      symbols: symbols.map((s) => ({ id: s.id, latex: s.latex, score: s.score }))
    };
  }

  return {
    RESAMPLE: RESAMPLE,
    MIN_CONFIDENCE: MIN_CONFIDENCE,
    TEMPLATES: TEMPLATES,
    resample: resample,
    bboxOf: bboxOf,
    bboxOfStrokes: bboxOfStrokes,
    pathLength: pathLength,
    normalizePoints: normalizePoints,
    dtw: dtw,
    segmentStrokes: segmentStrokes,
    classifyGroup: classifyGroup,
    analyzeRow: analyzeRow,
    nodesToLatex: nodesToLatex,
    latexToExpr: latexToExpr,
    recognize: recognize
  };
});
