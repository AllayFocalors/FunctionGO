import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../FunctionGO/script-engine.js');

const SAMPLE = [
  '#f=5',
  'a+=1(0<->5)',
  'b-=2(->5)',
  'c=b*1.5',
  'd=5'
].join('\n');

const run = (prog, values, times) => {
  const rt = S.createRuntime(prog, values);
  if (!times) return { values: rt.values(), changed: [], finished: false };
  let out = null;
  for (let i = 0; i < times; i++) out = rt.step();
  return out;
};

test('样例脚本解析通过，频率与行数正确', () => {
  const p = S.parseScript(SAMPLE);
  assert.equal(p.ok, true, JSON.stringify(p.errors));
  assert.equal(p.frequency, 5);
  assert.equal(p.lineCount, 5);
  assert.equal(p.actions.length, 4);
  assert.deepEqual(p.actions.map((a) => [a.no, a.type, a.name]), [
    [2, 'anim', 'a'],
    [3, 'anim', 'b'],
    [4, 'assign', 'c'],
    [5, 'assign', 'd']
  ]);
});

test('#f 频率校验与重复设置', () => {
  assert.equal(S.parseScript('#f=0.1').frequency, 0.1);
  assert.equal(S.parseScript('').frequency, S.DEFAULT_FREQ);
  assert.equal(S.parseScript('#f=0').ok, false);
  assert.equal(S.parseScript('#f=abc').ok, false);
  assert.equal(S.parseScript('#f=100').ok, false);

  const dup = S.parseScript('#f=1\n#f=2');
  assert.equal(dup.ok, false);
  assert.equal(dup.errors.length, 1);
  assert.equal(dup.errors[0].line, 2);
  assert.match(dup.errors[0].message, /只能设置一次/);
});

test('空白与缩进容错，解析结果与紧凑写法一致', () => {
  const a = S.parseScript('  a += 1 ( 0 <-> 5 ) ');
  const b = S.parseScript('a+=1(0<->5)');
  assert.equal(a.ok, true, JSON.stringify(a.errors));
  assert.deepEqual(a.actions[0].range, b.actions[0].range);
  assert.equal(a.actions[0].step, 1);
});

test('往复：到端点后反向并夹在区间内', () => {
  const p = S.parseScript('a+=1(0<->5)');
  const seq = [0, 1, 2, 3, 4, 5, 6].map((n) => run(p, { a: 0 }, n).values.a);
  assert.deepEqual(seq, [0, 1, 2, 3, 4, 5, 4]);
  assert.equal(run(p, { a: 0 }, 9).values.a, 1);
});

test('到目标：+= 与 -= 行为一致且到点后停止', () => {
  const up = S.parseScript('b+=2(->5)');
  const down = S.parseScript('b-=2(->5)');
  const seqUp = [0, 1, 2, 3].map((n) => run(up, { b: 3 }, n).values.b);
  assert.deepEqual(seqUp, [3, 5, 5, 5]);
  assert.deepEqual(run(down, { b: 3 }, 3).values.b, run(up, { b: 3 }, 3).values.b);

  const far = S.parseScript('b-=2(->9)');
  assert.equal(run(far, { b: 2 }, 1).values.b, 4);
  assert.equal(run(far, { b: 2 }, 4).values.b, 9);
  assert.equal(run(far, { b: 2 }, 6).values.b, 9);
});

test('表达式使用同一帧内先前行的新值，常量保持恒定', () => {
  const p = S.parseScript(SAMPLE);
  const first = run(p, { a: 0, b: 3, c: 0, d: 0 }, 1).values;
  assert.equal(first.a, 1);
  assert.equal(first.b, 5);
  assert.equal(first.c, 7.5, 'c 应使用本帧更新后的 b');
  assert.equal(first.d, 5);

  const second = run(p, { a: 0, b: 3, c: 0, d: 0 }, 2).values;
  assert.equal(second.a, 2);
  assert.equal(second.b, 5);
  assert.equal(second.c, 7.5);
});

test('核心语义错误：保留字、重复定义、范围非法、未定义变量、多字母、缺范围', () => {
  const reserved = S.parseScript('e+=1(0<->5)');
  assert.equal(reserved.ok, false);
  assert.match(reserved.errors[0].message, /保留字/);

  const dup = S.parseScript('a=1\na+=1(0<->5)');
  assert.equal(dup.ok, false);
  assert.equal(dup.errors[0].line, 2);
  assert.match(dup.errors[0].message, /重复/);

  const badRange = S.parseScript('a+=1(5<->0)');
  assert.equal(badRange.ok, false);
  assert.match(badRange.errors[0].message, /下限必须小于上限/);

  const undefinedVar = S.parseScript('c=b*1.5');
  assert.equal(undefinedVar.ok, false);
  assert.match(undefinedVar.errors[0].message, /变量 b 尚未定义/);

  const multi = S.parseScript('ab=1');
  assert.equal(multi.ok, false);
  assert.match(multi.errors[0].message, /单个字母/);

  const noRange = S.parseScript('a+=1');
  assert.equal(noRange.ok, false);
  assert.match(noRange.errors[0].message, /需要范围/);

  const badStep = S.parseScript('a+=0(0<->5)');
  assert.equal(badStep.ok, false);
  assert.match(badStep.errors[0].message, /步长/);
});

test('一次返回多行错误并保持行号', () => {
  const p = S.parseScript(['a=1', 'e=2', 'c=zz*1.5', 'b+=1(->)'].join('\n'));
  assert.equal(p.ok, false);
  assert.deepEqual(p.errors.map((e) => e.line), [2, 3, 4]);
});

test('knownParams 允许引用工程已有参数，未定义仍报错', () => {
  const ok = S.validateScript('c=k*2', { knownParams: ['k'] });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  const bad = S.validateScript('c=m*2', { knownParams: ['k'] });
  assert.equal(bad.ok, false);
});

test('运行时：不修改入参、非有限结果保留旧值、changed 只列出变化项', () => {
  const values = { a: 0, b: 3, c: 0, d: 0 };
  const p = S.parseScript(SAMPLE);
  const rt = S.createRuntime(p, values);
  const out = rt.step();
  assert.deepEqual(values, { a: 0, b: 3, c: 0, d: 0 }, '入参不应被修改');
  assert.deepEqual(out.changed.sort(), ['a', 'b', 'c', 'd']);

  const stable = S.parseScript('d=5');
  const rt2 = S.createRuntime(stable, { d: 5 });
  assert.deepEqual(rt2.step().changed, []);

  const inf = S.parseScript('a=1/0');
  assert.equal(inf.ok, true);
  const rt3 = S.createRuntime(inf, { a: 2 });
  assert.equal(rt3.step().values.a, 2);
});

test('finished：仅含到目标的行到达后为 true，含往复行恒为 false', () => {
  const toward = S.parseScript('b-=2(->5)');
  assert.equal(run(toward, { b: 3 }, 1).finished, true);
  const bounce = S.parseScript('a+=1(0<->3)');
  assert.equal(run(bounce, { a: 0 }, 8).finished, false);
});

test('纯中文整行自动视为注释并跳过', () => {
  const p = S.parseScript([
    '先让频率变成每秒 5 次',
    '#f=5',
    '让斜率从 0 到 5 来回变化。',
    'a+=1(0<->5)',
    '（这里是给同学看的说明）',
    'b-=2(->5)',
    ''
  ].join('\n'));
  assert.equal(p.ok, true, JSON.stringify(p.errors));
  assert.equal(p.frequency, 5);
  assert.equal(p.actions.length, 2);
  assert.equal(p.lineCount, 7);
  assert.deepEqual(p.actions.map((a) => [a.no, a.name]), [[4, 'a'], [6, 'b']]);
});

test('纯中文行不影响错误定位的行号', () => {
  const p = S.parseScript(['说明：先设置频率', '#f=5', '这句也是注释', 'e+=1', '最后一行注释'].join('\n'));
  assert.equal(p.ok, false);
  assert.equal(p.errors.length, 1);
  assert.equal(p.errors[0].line, 4);
});

test('中英混合行不会被当作注释，仍按指令解析', () => {
  const mixed = S.parseScript('a+=1(0<->5) 每秒一次');
  assert.equal(mixed.ok, false);
  assert.equal(mixed.errors[0].line, 1);

  const chineseWithLetter = S.parseScript('把 a 设为 5');
  assert.equal(chineseWithLetter.ok, false);
  assert.equal(chineseWithLetter.errors[0].line, 1);
});

test('空行、注释与指令交错时动作顺序保持正确', () => {
  const p = S.parseScript('\n\n注释一\n\na=1\n这段也是注释\nb=a*2\n');
  assert.equal(p.ok, true, JSON.stringify(p.errors));
  assert.deepEqual(p.actions.map((a) => a.name), ['a', 'b']);
  assert.deepEqual(p.actions.map((a) => a.no), [5, 7]);
});
