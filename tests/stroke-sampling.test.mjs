import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../FunctionGO/stroke-sampling.js');

const corner = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 200, y: 100 }
];

test('低采样频率自动补偿折角', () => {
  const result = S.smoothStroke(corner, {
    configuredHz: 5,
    actualHz: 5,
    thresholdHz: 10
  });
  assert.equal(result.lowSampling, true);
  assert.equal(result.compensated, true);
  assert.ok(result.points.length > corner.length);
  assert.ok(result.corners[0].turnDeg >= 89);
  assert.equal(S.detectCorners(result.points, 25).length, 0);
});

test('系统卡顿导致实际频率低于阈值时补偿', () => {
  const sampler = S.createSampler(60);
  [0, 200, 400, 600, 800, 1000].forEach((t) => sampler.shouldSample(t));
  const stats = sampler.stats();
  assert.ok(stats.actualHz >= 4.9 && stats.actualHz <= 5.1);

  const result = S.smoothStroke(corner, {
    configuredHz: stats.configuredHz,
    actualHz: stats.actualHz,
    thresholdHz: 10
  });
  assert.equal(result.compensated, true);
});

test('高频采样不改变轨迹', () => {
  const result = S.smoothStroke(corner, {
    configuredHz: 60,
    actualHz: 60,
    thresholdHz: 10
  });
  assert.equal(result.compensated, false);
  assert.deepEqual(result.points, corner);
});

test('动态阈值可覆盖 1-60 全频率区间', () => {
  for (let hz = 1; hz <= 60; hz++) {
    const result = S.smoothStroke(corner, {
      configuredHz: hz,
      actualHz: hz,
      thresholdHz: 10
    });
    assert.ok(result.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
    assert.ok(result.points.length >= corner.length);
  }
});

test('动态补偿阈值可改变低采样判定', () => {
  const atTen = S.smoothStroke(corner, {
    configuredHz: 15,
    actualHz: 15,
    thresholdHz: 10
  });
  const atTwenty = S.smoothStroke(corner, {
    configuredHz: 15,
    actualHz: 15,
    thresholdHz: 20
  });
  assert.equal(atTen.compensated, false);
  assert.equal(atTwenty.compensated, true);
});
