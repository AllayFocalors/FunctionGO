/**
 * FunctionGO 双 UI 模式（GGB / FG）纯逻辑模块
 * 不依赖 DOM，可同时用于浏览器与 Node 单元测试。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FGModeSwitch = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DURATION = 1000;
  const MODES = ['ggb', 'fg'];
  const FG_TABS = ['function', 'geometry', 'scripts'];
  const GGB_TABS = ['algebra', 'tools'];

  function clampNum(v, min, max, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function normalizeMode(v) {
    return v === 'fg' ? 'fg' : 'ggb';
  }

  function otherMode(m) {
    return normalizeMode(m) === 'ggb' ? 'fg' : 'ggb';
  }

  function createState(mode) {
    return { mode: normalizeMode(mode), phase: 'idle', token: 0, animating: false };
  }

  function beginSwitch(state) {
    if (!state || state.animating) return null;
    const from = normalizeMode(state.mode);
    state.token += 1;
    state.animating = true;
    state.phase = 'out';
    return { token: state.token, from: from, to: otherMode(from), phase: 'out', duration: DURATION };
  }

  function finishOutPhase(state, token) {
    if (!state || !state.animating || state.phase !== 'out' || token !== state.token) return null;
    state.mode = otherMode(state.mode);
    state.phase = 'in';
    return { mode: state.mode, phase: 'in', duration: DURATION };
  }

  function finishSwitch(state, token) {
    if (!state || state.phase !== 'in' || token !== state.token) return null;
    state.phase = 'idle';
    state.animating = false;
    return { mode: state.mode };
  }

  function isBusy(state) {
    return !!(state && state.animating);
  }

  function defaultUiState() {
    return {
      fg: {
        tab: 'function',
        panelW: 352,
        sliderH: 180,
        toolbar: { x: 13, y: 13 },
        geoFloating: null
      },
      ggb: {
        tab: 'tools',
        panelW: 352,
        sliderH: 180,
        toolbar: { x: null, y: null },
        geoFloating: null
      }
    };
  }

  function defaultFloatingLayout() {
    return {
      toolbar: { x: 13, y: 13 },
      settings: { x: null, y: null },
      paramWindow: { x: null, y: null },
      scriptRunner: { x: 13, y: 64 }
    };
  }

  function sanitizeGeoFloating(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const left = Number(raw.left);
    const top = Number(raw.top);
    const width = Number(raw.width);
    const height = Number(raw.height);
    if (![left, top, width, height].every(Number.isFinite)) return null;
    return { left: left, top: top, width: width, height: height };
  }

  function sanitizeUiState(raw) {
    const def = defaultUiState();
    const src = raw && typeof raw === 'object' ? raw : {};
    const fgRaw = src.fg && typeof src.fg === 'object' ? src.fg : {};
    const ggbRaw = src.ggb && typeof src.ggb === 'object' ? src.ggb : {};

    const fg = {
      tab: FG_TABS.includes(fgRaw.tab) ? fgRaw.tab : def.fg.tab,
      panelW: clampNum(fgRaw.panelW, 240, 640, def.fg.panelW),
      sliderH: clampNum(fgRaw.sliderH, 90, 420, def.fg.sliderH),
      toolbar: {
        x: clampNum(fgRaw.toolbar && fgRaw.toolbar.x, 0, 4000, def.fg.toolbar.x),
        y: clampNum(fgRaw.toolbar && fgRaw.toolbar.y, 0, 4000, def.fg.toolbar.y)
      },
      geoFloating: sanitizeGeoFloating(fgRaw.geoFloating)
    };

    const ggb = {
      tab: GGB_TABS.includes(ggbRaw.tab) ? ggbRaw.tab : def.ggb.tab,
      panelW: clampNum(ggbRaw.panelW, 240, 640, def.ggb.panelW),
      sliderH: clampNum(ggbRaw.sliderH, 90, 420, def.ggb.sliderH),
      toolbar: {
        x: ggbRaw.toolbar && Number.isFinite(Number(ggbRaw.toolbar.x)) ? Number(ggbRaw.toolbar.x) : null,
        y: ggbRaw.toolbar && Number.isFinite(Number(ggbRaw.toolbar.y)) ? Number(ggbRaw.toolbar.y) : null
      },
      geoFloating: sanitizeGeoFloating(ggbRaw.geoFloating)
    };

    return { fg: fg, ggb: ggb };
  }

  /**
   * 兼容旧工程：无 mode 时默认 GGB；旧 layout 迁移进 UI 状态的 fg 分支。
   */
  function mergeProjectMeta(meta) {
    const src = meta && typeof meta === 'object' ? meta : {};
    const ui = sanitizeUiState(src.ui);
    if (!src.ui && src.layout && typeof src.layout === 'object') {
      const ly = src.layout;
      ui.fg.panelW = clampNum(ly.panelW, 240, 640, ui.fg.panelW);
      ui.fg.sliderH = clampNum(ly.sliderH, 90, 420, ui.fg.sliderH);
      if (ly.toolbar && Number.isFinite(Number(ly.toolbar.x)) && Number.isFinite(Number(ly.toolbar.y))) {
        ui.fg.toolbar = { x: Number(ly.toolbar.x), y: Number(ly.toolbar.y) };
      }
    }
    return { mode: normalizeMode(src.mode), ui: ui };
  }

  function buildSerializedMeta(mode, ui, layout) {
    const safeUi = sanitizeUiState(ui);
    const out = { mode: normalizeMode(mode), ui: safeUi };
    if (layout && typeof layout === 'object') {
      out.layout = {
        panelW: clampNum(layout.panelW, 240, 640, safeUi.fg.panelW),
        panelWGgb: clampNum(layout.panelWGgb, 240, 640, safeUi.ggb.panelW),
        sliderH: clampNum(layout.sliderH, 90, 420, safeUi.fg.sliderH),
        toolbar: {
          x: clampNum(layout.toolbar && layout.toolbar.x, 0, 4000, safeUi.fg.toolbar.x),
          y: clampNum(layout.toolbar && layout.toolbar.y, 0, 4000, safeUi.fg.toolbar.y)
        },
        settings: layout.settings || { x: null, y: null },
        paramWindow: layout.paramWindow || { x: null, y: null }
      };
    }
    return out;
  }

  return {
    DURATION: DURATION,
    MODES: MODES,
    normalizeMode: normalizeMode,
    otherMode: otherMode,
    createState: createState,
    beginSwitch: beginSwitch,
    finishOutPhase: finishOutPhase,
    finishSwitch: finishSwitch,
    isBusy: isBusy,
    defaultUiState: defaultUiState,
    defaultFloatingLayout: defaultFloatingLayout,
    sanitizeUiState: sanitizeUiState,
    mergeProjectMeta: mergeProjectMeta,
    buildSerializedMeta: buildSerializedMeta
  };
});
