import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const M = require(path.join(__dirname, '..', 'FunctionGO', 'mode-switch.js'));

test('normalizeMode 默认 GGB，非法值回落', () => {
  assert.equal(M.normalizeMode('ggb'), 'ggb');
  assert.equal(M.normalizeMode('fg'), 'fg');
  assert.equal(M.normalizeMode(undefined), 'ggb');
  assert.equal(M.normalizeMode('geo'), 'ggb');
  assert.equal(M.otherMode('ggb'), 'fg');
  assert.equal(M.otherMode('fg'), 'ggb');
});

test('beginSwitch 仅在 idle 时启动，且给出 1s 出相位', () => {
  const s = M.createState('ggb');
  const plan = M.beginSwitch(s);
  assert.ok(plan);
  assert.equal(plan.from, 'ggb');
  assert.equal(plan.to, 'fg');
  assert.equal(plan.phase, 'out');
  assert.equal(plan.duration, 1000);
  assert.equal(M.isBusy(s), true);
  assert.equal(M.beginSwitch(s), null, '动画中禁止重复切换');
});

test('finishOutPhase 校验 token 并切换到目标模式', () => {
  const s = M.createState('fg');
  const plan = M.beginSwitch(s);
  assert.equal(M.finishOutPhase(s, plan.token - 1), null, '过期 token 不生效');
  const mid = M.finishOutPhase(s, plan.token);
  assert.ok(mid);
  assert.equal(mid.mode, 'ggb');
  assert.equal(mid.phase, 'in');
  assert.equal(s.mode, 'ggb');
  assert.equal(M.finishOutPhase(s, plan.token), null, '不可重复推进');
});

test('finishSwitch 结束动画后可再次切换', () => {
  const s = M.createState('ggb');
  const plan = M.beginSwitch(s);
  assert.equal(M.finishSwitch(s, plan.token), null, '出相位未完成时不能收尾');
  M.finishOutPhase(s, plan.token);
  const done = M.finishSwitch(s, plan.token);
  assert.deepEqual(done, { mode: 'fg' });
  assert.equal(s.phase, 'idle');
  assert.equal(s.animating, false);
  assert.ok(M.beginSwitch(s), '收尾后可再次切换');
});

test('sanitizeUiState 补全字段、拒绝非法值，两套状态互不影响', () => {
  const ui = M.sanitizeUiState({ fg: { tab: 'geometry', panelW: 9999 }, ggb: { tab: 'bogus' } });
  assert.equal(ui.fg.tab, 'geometry');
  assert.equal(ui.fg.panelW, 640, '面板宽度需收敛到上限');
  assert.equal(ui.ggb.tab, 'tools', '非法标签回落默认');
  assert.equal(ui.fg.sliderH, 180);
  assert.equal(ui.ggb.panelW, 352);
  assert.equal(ui.fg.geoFloating, null);

  ui.fg.tab = 'scripts';
  assert.equal(ui.ggb.tab, 'tools', '修改 fg 不应影响 ggb');
});

test('sanitizeUiState 校验几何浮动状态', () => {
  const ui = M.sanitizeUiState({ fg: { geoFloating: { left: 10, top: 20, width: 280, height: 400 } } });
  assert.deepEqual(ui.fg.geoFloating, { left: 10, top: 20, width: 280, height: 400 });
  const bad = M.sanitizeUiState({ fg: { geoFloating: { left: 'x' } } });
  assert.equal(bad.fg.geoFloating, null);
});

test('defaultFloatingLayout 提供浮动面板默认位置', () => {
  const d = M.defaultFloatingLayout();
  assert.deepEqual(d.toolbar, { x: 13, y: 13 });
  assert.deepEqual(d.settings, { x: null, y: null });
  assert.deepEqual(d.paramWindow, { x: null, y: null });
  assert.deepEqual(d.scriptRunner, { x: 13, y: 64 });
  d.toolbar.x = 999;
  assert.equal(M.defaultFloatingLayout().toolbar.x, 13);
});

test('mergeProjectMeta 旧工程默认 GGB 且迁移 layout', () => {
  const meta = M.mergeProjectMeta({ layout: { panelW: 300, sliderH: 150, toolbar: { x: 40, y: 60 } } });
  assert.equal(meta.mode, 'ggb');
  assert.equal(meta.ui.fg.panelW, 300);
  assert.equal(meta.ui.fg.sliderH, 150);
  assert.deepEqual(meta.ui.fg.toolbar, { x: 40, y: 60 });

  const legacyNoLayout = M.mergeProjectMeta({});
  assert.equal(legacyNoLayout.mode, 'ggb');
  assert.equal(legacyNoLayout.ui.fg.panelW, 352);
});

test('mergeProjectMeta 优先使用显式 ui 与 mode', () => {
  const meta = M.mergeProjectMeta({ mode: 'fg', ui: { fg: { panelW: 400 } }, layout: { panelW: 300 } });
  assert.equal(meta.mode, 'fg');
  assert.equal(meta.ui.fg.panelW, 400, '已有 ui 时不应被 layout 覆盖');
});

test('buildSerializedMeta 往返保持一致', () => {
  const ui = M.defaultUiState();
  ui.ggb.tab = 'tools';
  ui.fg.panelW = 420;
  const out = M.buildSerializedMeta('fg', ui, { panelW: 420, sliderH: 160, toolbar: { x: 20, y: 30 } });
  assert.equal(out.mode, 'fg');
  assert.equal(out.layout.panelW, 420);

  const back = M.mergeProjectMeta(out);
  assert.equal(back.mode, 'fg');
  assert.equal(back.ui.fg.panelW, 420);
  assert.equal(back.ui.ggb.tab, 'tools');
  assert.equal(out.layout.toolbar.x, 20, '序列化保留布局坐标');
});
