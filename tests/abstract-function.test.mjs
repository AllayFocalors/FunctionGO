import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const A = require('../FunctionGO/abstract-function.js');

test('解析加性、指数与周期方程', () => {
  assert.equal(A.parseEquation('f(x+y)=f(x)+f(y)').kind, 'linear');
  assert.equal(A.parseEquation('f(x+y)=f(x)f(y)').kind, 'exponential');
  assert.equal(A.parseEquation('f(x)=f(x+5)').period, 5);
});

test('周期方程不提供默认绘制区间或基本区间', () => {
  const model = A.parseEquation('f(x)=f(x+5)');
  const state = A.createState(model);
  assert.equal(state.domain.min, null);
  assert.equal(state.domain.max, null);
  assert.equal(state.basicDomain.min, null);
  assert.equal(state.basicDomain.max, null);
});

test('线性锚点可唯一锁定参数', () => {
  const model = A.parseEquation('f(x+y)=f(x)+f(y)');
  const result = A.resolveAnchors(model, [{ x: 2, y: 4 }]);
  assert.equal(result.status, 'locked');
  assert.equal(result.value, 2);
});

test('参数族采样包含端点与当前代表元', () => {
  const model = A.parseEquation('f(x+y)=f(x)+f(y)');
  const state = A.createState(model);
  const samples = A.familySamples(state, 25);
  assert.equal(samples.length, 25);
  assert.equal(samples[0].value, -5);
  assert.equal(samples.at(-1).value, 5);
  assert.equal(samples[12].fn(2), 0);
});

test('指数方程 f(1)=0 只剩零解', () => {
  const model = A.parseEquation('f(x+y)=f(x)f(y)');
  const result = A.resolveAnchors(model, [{ x: 1, y: 0 }]);
  assert.equal(result.status, 'zero');
});

test('周期基本段按周期延拓', () => {
  const basic = (x) => x;
  assert.equal(A.periodicValue(basic, 6, 0, 5, 5, false), 1);
  assert.equal(A.periodicValue(basic, 6, 0, 5, 5, true), -1);
  assert.equal(A.boundaryMismatch(basic, 0, 5, false), 5);
});

test('伸缩递推按反向规则延拓', () => {
  const basic = (x) => x;
  assert.equal(A.scalingValue(basic, -10, 0, 5, 5, 2, 2, 20), 0);
});
