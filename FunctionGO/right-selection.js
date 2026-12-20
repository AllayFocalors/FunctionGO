/**
 * 右键轨迹选区的纯逻辑模块。
 * 使用等距采样和空间网格，避免对大量对象做全量二次碰撞。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FGRightSelection = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function clean(points) {
    const out = [];
    (Array.isArray(points) ? points : []).forEach((p) => {
      const x = Number(p && p.x), y = Number(p && p.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const last = out[out.length - 1];
      if (last && Math.hypot(x - last.x, y - last.y) < 1e-7) return;
      out.push({ x, y });
    });
    return out;
  }

  function sampleTrajectory(points, step) {
    const src = clean(points);
    const interval = Math.max(1, Number(step) || 6);
    if (src.length < 2) return src;
    const out = [src[0]];
    for (let i = 1; i < src.length; i++) {
      const a = src[i - 1], b = src[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const count = Math.max(1, Math.ceil(len / interval));
      for (let k = 1; k <= count; k++) {
        const t = k / count;
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        const last = out[out.length - 1];
        if (Math.hypot(p.x - last.x, p.y - last.y) > 1e-7) out.push(p);
      }
    }
    return out;
  }

  function buildGrid(points, cellSize) {
    const cell = Math.max(1, Number(cellSize) || 8);
    const grid = new Map();
    clean(points).forEach((p) => {
      const key = Math.floor(p.x / cell) + ',' + Math.floor(p.y / cell);
      const bucket = grid.get(key);
      if (bucket) bucket.push(p);
      else grid.set(key, [p]);
    });
    return { grid, cell };
  }

  function gridNear(gridInfo, point, tolerance) {
    const p = point || {};
    const x = Number(p.x), y = Number(p.y), tol = Number(tolerance);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(tol) || tol <= 0) return false;
    const cell = gridInfo.cell;
    const radius = Math.ceil(tol / cell);
    const gx = Math.floor(x / cell), gy = Math.floor(y / cell);
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        const bucket = gridInfo.grid.get((gx + dx) + ',' + (gy + dy));
        if (!bucket) continue;
        for (const q of bucket) {
          if (Math.hypot(q.x - x, q.y - y) <= tol) return true;
        }
      }
    }
    return false;
  }

  function trajectoryHits(points, objects, options) {
    const opt = options || {};
    const tol = Number(opt.tolerance) || 9;
    const samples = sampleTrajectory(points, opt.sampleStep);
    if (!samples.length) return [];
    const grid = buildGrid(samples, opt.cellSize);
    const hits = [];
    (Array.isArray(objects) ? objects : []).forEach((o) => {
      if (typeof opt.isEligible === 'function' && !opt.isEligible(o)) return;
      let hit = false;
      if (typeof opt.distanceAt === 'function') {
        for (const p of samples) {
          const d = opt.distanceAt(o, p);
          if (Number.isFinite(d) && d <= tol) { hit = true; break; }
        }
      }
      if (!hit && typeof opt.pointAt === 'function') {
        const p = opt.pointAt(o);
        hit = !!p && gridNear(grid, p, tol);
      }
      if (!hit && typeof opt.pathOf === 'function') {
        const path = opt.pathOf(o);
        const src = Array.isArray(path) ? path : [];
        const step = src.length > 1200 ? 3 : 1;
        for (let i = 0; i < src.length; i += step) {
          const raw = src[i];
          const p = Array.isArray(raw) ? { x: raw[0], y: raw[1] } : raw;
          if (p && gridNear(grid, p, tol)) { hit = true; break; }
        }
      }
      if (hit) hits.push(typeof opt.idOf === 'function' ? opt.idOf(o) : o.id);
    });
    return hits;
  }

  return {
    sampleTrajectory,
    buildGrid,
    gridNear,
    trajectoryHits
  };
});
