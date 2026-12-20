import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const R = require('../FunctionGO/right-selection.js');

test('轨迹等距采样保留端点', () => {
  const samples = R.sampleTrajectory([{ x: 0, y: 0 }, { x: 10, y: 0 }], 3);
  assert.equal(samples.length, 5);
  assert.deepEqual(samples[0], { x: 0, y: 0 });
  assert.deepEqual(samples.at(-1), { x: 10, y: 0 });
});

test('轨迹碰撞可同时选中 50 个对象', () => {
  const objects = Array.from({ length: 50 }, (_, i) => ({ id: i, y: i * 2 }));
  const hits = R.trajectoryHits([{ x: 0, y: 0 }, { x: 100, y: 100 }], objects, {
    tolerance: 2,
    sampleStep: 4,
    distanceAt: (o, p) => Math.abs(p.y - o.y),
    idOf: (o) => o.id
  });
  assert.equal(hits.length, 50);
});

test('路径点与轨迹网格碰撞可命中对象', () => {
  const objects = [{ id: 1, path: [[40, 40], [50, 50], [60, 60]] }];
  const hits = R.trajectoryHits([{ x: 0, y: 0 }, { x: 100, y: 100 }], objects, {
    tolerance: 2,
    pathOf: (o) => o.path,
    idOf: (o) => o.id
  });
  assert.deepEqual(hits, [1]);
});
