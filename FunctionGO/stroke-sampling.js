/**
 * FunctionGO 批注涂鸦采样与低频尖角补偿。
 * 不依赖 DOM，可同时用于浏览器和 Node 单元测试。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FGStrokeSampling = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_HZ = 60;
  const DEFAULT_THRESHOLD_HZ = 10;
  const MIN_HZ = 1;
  const MAX_HZ = 60;

  function clamp(v, a, b) {
    return Math.min(b, Math.max(a, v));
  }

  function hz(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? clamp(Math.round(n), MIN_HZ, MAX_HZ) : fallback;
  }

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

  function createSampler(configuredHz) {
    let targetHz = hz(configuredHz, DEFAULT_HZ);
    let lastAccepted = null;
    const eventTimes = [];
    const acceptedTimes = [];

    function observe(now) {
      const t = Number(now);
      if (Number.isFinite(t)) eventTimes.push(t);
    }

    function shouldSample(now, force) {
      const t = Number(now);
      if (!Number.isFinite(t)) return false;
      observe(t);
      if (force || lastAccepted == null) {
        lastAccepted = t;
        acceptedTimes.push(t);
        return true;
      }
      if (t - lastAccepted >= 1000 / targetHz) {
        lastAccepted = t;
        acceptedTimes.push(t);
        return true;
      }
      return false;
    }

    function stats() {
      let actualHz = 0;
      if (eventTimes.length > 1) {
        const duration = eventTimes[eventTimes.length - 1] - eventTimes[0];
        if (duration > 0) actualHz = (eventTimes.length - 1) * 1000 / duration;
      }
      return {
        configuredHz: targetHz,
        actualHz: actualHz,
        eventCount: eventTimes.length,
        acceptedCount: acceptedTimes.length
      };
    }

    return {
      setHz(v) { targetHz = hz(v, targetHz); },
      shouldSample,
      stats
    };
  }

  function turnDeg(a, b, c) {
    const abx = b.x - a.x, aby = b.y - a.y;
    const bcx = c.x - b.x, bcy = c.y - b.y;
    const al = Math.hypot(abx, aby), bl = Math.hypot(bcx, bcy);
    if (al < 1e-7 || bl < 1e-7) return 0;
    const cosine = clamp((abx * bcx + aby * bcy) / (al * bl), -1, 1);
    return Math.acos(cosine) * 180 / Math.PI;
  }

  function detectCorners(points, angleThresholdDeg) {
    const src = clean(points);
    const threshold = Number.isFinite(Number(angleThresholdDeg))
      ? clamp(Number(angleThresholdDeg), 1, 179) : 25;
    const corners = [];
    for (let i = 1; i < src.length - 1; i++) {
      const turn = turnDeg(src[i - 1], src[i], src[i + 1]);
      if (turn >= threshold) corners.push({ index: i, turnDeg: turn });
    }
    return corners;
  }

  function quadratic(a, control, b, t) {
    const u = 1 - t;
    return {
      x: u * u * a.x + 2 * u * t * control.x + t * t * b.x,
      y: u * u * a.y + 2 * u * t * control.y + t * t * b.y
    };
  }

  function smoothStroke(points, options) {
    const src = clean(points);
    const opt = options || {};
    const configuredHz = hz(opt.configuredHz, DEFAULT_HZ);
    const thresholdHz = hz(opt.thresholdHz, DEFAULT_THRESHOLD_HZ);
    const actualHz = Number(opt.actualHz);
    const lowSampling = configuredHz < thresholdHz ||
      (Number.isFinite(actualHz) && actualHz > 0 && actualHz < thresholdHz);
    if (!lowSampling || src.length < 3) {
      return { points: src, compensated: false, corners: [], lowSampling };
    }

    const corners = detectCorners(src, opt.cornerAngleDeg);
    if (!corners.length) {
      return { points: src, compensated: false, corners: [], lowSampling };
    }

    const cornerSet = new Map(corners.map((c) => [c.index, c]));
    const out = [src[0]];
    for (let i = 1; i < src.length; i++) {
      const corner = cornerSet.get(i);
      if (!corner || i === src.length - 1) {
        out.push(src[i]);
        continue;
      }
      const prev = src[i - 1], cur = src[i], next = src[i + 1];
      const inLen = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      const outLen = Math.hypot(next.x - cur.x, next.y - cur.y);
      const radius = Math.min(inLen, outLen) * 0.35;
      if (radius < 1e-7) {
        out.push(cur);
        continue;
      }
      const inX = (cur.x - prev.x) / inLen, inY = (cur.y - prev.y) / inLen;
      const outX = (next.x - cur.x) / outLen, outY = (next.y - cur.y) / outLen;
      const start = { x: cur.x - inX * radius, y: cur.y - inY * radius };
      const end = { x: cur.x + outX * radius, y: cur.y + outY * radius };
      const last = out[out.length - 1];
      if (Math.hypot(start.x - last.x, start.y - last.y) > 1e-7) out.push(start);
      const steps = 6;
      for (let k = 1; k < steps; k++) {
        out.push(quadratic(start, cur, end, k / steps));
      }
      out.push(end);
    }
    return { points: out, compensated: true, corners, lowSampling };
  }

  return {
    DEFAULT_HZ,
    DEFAULT_THRESHOLD_HZ,
    MIN_HZ,
    MAX_HZ,
    createSampler,
    detectCorners,
    smoothStroke,
    clean
  };
});
