import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const H = require('../FunctionGO/handwriting.js');

/* ---------- 工具：把模板放到虚拟画布上 ---------- */
const S = 60, OX = 20, OY = 20;
const place = (strokes, dx = 0, dy = 0, scale = S) =>
  strokes.map((s) => s.map((p) => ({ x: p.x * scale + OX + dx, y: p.y * scale + OY + dy })));

let seed = 12345;
function rnd() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
function gauss() { return (rnd() + rnd() + rnd() + rnd() - 2) * 0.7; }
const jitter = (strokes, amp) =>
  strokes.map((s) => s.map((p) => ({ x: p.x + gauss() * amp, y: p.y + gauss() * amp })));

const T = (id) => H.TEMPLATES.find((t) => t.id === id).strokes;

test('resample 输出定长序列并保留端点', () => {
  const src = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
  const out = H.resample(src, 24);
  assert.equal(out.length, 24);
  assert.deepEqual(out[0], { x: 0, y: 0 });
  assert.deepEqual(out[23], { x: 10, y: 10 });
});

test('bboxOf 计算包围盒与中心', () => {
  const bb = H.bboxOf([{ x: 0, y: 2 }, { x: 10, y: 8 }]);
  assert.equal(bb.w, 10);
  assert.equal(bb.h, 6);
  assert.equal(bb.cx, 5);
  assert.equal(bb.cy, 5);
});

test('segmentStrokes 把交叉的两笔合并为一个符号', () => {
  const groups = H.segmentStrokes(place(T('x')));
  assert.equal(groups.length, 1);
  assert.equal(groups[0].strokes.length, 2);
});

test('segmentStrokes 不把上下标并入主体', () => {
  const strokes = [...place(T('x'), 0, 0, 50), ...place(T('2'), 34, -24, 24)];
  assert.equal(H.segmentStrokes(strokes).length, 2);
});

test('latexToExpr 覆盖分式 / 根号 / 上下标 / 运算符', () => {
  assert.equal(H.latexToExpr('\\frac{1}{2}'), '((1)/(2))');
  assert.equal(H.latexToExpr('\\frac{\\sqrt{x}}{2}'), '((sqrt(x))/(2))');
  assert.equal(H.latexToExpr('x^{2}+1'), 'x^(2)+1');
  assert.equal(H.latexToExpr('2\\times 3'), '2*3');
  assert.equal(H.latexToExpr('\\left(x+1\\right)'), '(x+1)');
  assert.equal(H.latexToExpr('\\theta'), 'theta');
});

test('全部模板可被自身笔迹识别', () => {
  const failed = [];
  H.TEMPLATES.forEach((t) => {
    const want = t.latex.replace('\\sqrt{}', '\\sqrt');
    const r = H.recognize(place(t.strokes));
    if (!r.ok || !r.latex.includes(want)) failed.push(t.id + '->' + r.latex);
  });
  assert.deepEqual(failed, []);
});

test('带抖动的笔迹保持高识别率', () => {
  let ok = 0;
  let total = 0;
  H.TEMPLATES.forEach((t) => {
    const want = t.latex.replace('\\sqrt{}', '\\sqrt');
    for (let k = 0; k < 5; k++) {
      total++;
      const r = H.recognize(jitter(place(t.strokes), 1.2));
      if (r.ok && r.latex.includes(want)) ok++;
    }
  });
  assert.ok(ok / total >= 0.9, '准确率过低：' + ok + '/' + total);
});

test('识别分式并生成 LaTeX 与表达式', () => {
  const bar = [[{ x: 60, y: 90 }, { x: 160, y: 90 }]];
  const strokes = [
    ...place(T('1'), 80, 80 - 0.92 * 30 - OY, 30),
    ...place(T('2'), 80, 100 - 0.08 * 30 - OY, 30),
    ...bar
  ];
  const r = H.recognize(strokes);
  assert.equal(r.ok, true);
  assert.equal(r.latex, '\\frac{1}{2}');
  assert.equal(r.expr, '((1)/(2))');
});

test('识别上标', () => {
  const strokes = [...place(T('x'), 0, 0, 50), ...place(T('2'), 34, -24, 24)];
  const r = H.recognize(strokes);
  assert.equal(r.latex, 'x^{2}');
  assert.equal(r.expr, 'x^(2)');
});

test('识别根号', () => {
  const strokes = [...place(T('sqrt'), 0, 0, 50), ...place(T('2'), 46, 6, 44)];
  const r = H.recognize(strokes);
  assert.equal(r.latex, '\\sqrt{2}');
  assert.equal(r.expr, 'sqrt(2)');
});

test('识别连续表达式', () => {
  const strokes = [
    ...place(T('2'), 0, 0, 50),
    ...place(T('x'), 46, 0, 50),
    ...place(T('plus'), 96, 0, 50),
    ...place(T('3'), 146, 0, 50)
  ];
  assert.equal(H.recognize(strokes).latex, '2x+3');
});

test('空输入与无效涂鸦给出失败结果', () => {
  const empty = H.recognize([]);
  assert.equal(empty.ok, false);
  assert.equal(empty.reason, 'empty');

  const scribble = [Array.from({ length: 30 }, (_, i) => ({ x: 20 + i * 6, y: 40 + Math.sin(i) * 25 }))];
  const r = H.recognize(scribble);
  assert.equal(r.ok, false);
});
