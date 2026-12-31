// 「会话浮窗」设置页样式。使用独立前缀，作用域限制在 .dso-settings 内，
// 配色跟随浮窗的深蓝星夜语言，同时保持 DSH 设置页的深色面板风格。
export const SHORTCUT_SETTINGS_STYLES = `
.dso-settings {
  --dso-accent: #a293ff;
  --dso-accent-soft: #c9c0ff;
  --dso-accent-ink: #171329;
  --dso-ink: #f1f4fb;
  --dso-muted: #9aa2b7;
  --dso-faint: #7c849a;
  --dso-card: rgba(255, 255, 255, 0.035);
  --dso-card-border: rgba(255, 255, 255, 0.075);
  --dso-control: rgba(255, 255, 255, 0.055);
  --dso-control-hover: rgba(255, 255, 255, 0.09);
  color-scheme: dark;
  color: var(--dso-ink);
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  max-width: 760px;
  padding: 2px 0 28px;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
  text-align: left;
  box-sizing: border-box;
}
.dso-settings *,
.dso-settings *::before,
.dso-settings *::after { box-sizing: border-box; }
.dso-settings h2,
.dso-settings h3,
.dso-settings p { margin: 0; }
.dso-settings label { margin: 0; }

.dso-hero { display: flex; align-items: flex-start; gap: 13px; padding: 0 2px; }
.dso-hero-mark {
  width: 44px; height: 44px; flex: 0 0 44px; border-radius: 14px;
  display: flex; align-items: center; justify-content: center;
  color: #c9c0ff; background: #292748;
  border: 1px solid rgba(162, 147, 255, 0.24);
}
.dso-hero-copy { min-width: 0; padding-top: 1px; }
.dso-hero h2 {
  color: var(--dso-ink); font-size: 19px; line-height: 1.3;
  font-weight: 650; letter-spacing: -0.01em;
}
.dso-hero p {
  margin-top: 4px; max-width: 64ch;
  color: var(--dso-muted); font-size: 12.5px; line-height: 1.65;
}

.dso-statusbar {
  display: flex; align-items: center; gap: 10px; min-height: 46px;
  padding: 8px 10px 8px 14px; border-radius: 12px;
  background: rgba(255, 255, 255, 0.035);
  border: 1px solid rgba(255, 255, 255, 0.07);
}
.dso-status-dot {
  width: 8px; height: 8px; flex: 0 0 8px; border-radius: 50%;
  background: #7e869a;
}
.dso-status-text {
  flex: 1; min-width: 0; color: #e9edf7; font-size: 13px;
  font-weight: 500; line-height: 1.45; overflow-wrap: anywhere;
}
.dso-statusbar[data-tone="on"] {
  background: rgba(78, 214, 176, 0.075);
  border-color: rgba(78, 214, 176, 0.19);
}
.dso-statusbar[data-tone="on"] .dso-status-dot { background: #50dcb5; }
.dso-statusbar[data-tone="paused"] {
  background: rgba(240, 179, 90, 0.075);
  border-color: rgba(240, 179, 90, 0.2);
}
.dso-statusbar[data-tone="paused"] .dso-status-dot { background: #f0b35a; }
.dso-statusbar[data-tone="away"] {
  background: rgba(114, 184, 255, 0.07);
  border-color: rgba(114, 184, 255, 0.18);
}
.dso-statusbar[data-tone="away"] .dso-status-dot { background: #72b8ff; }

.dso-card {
  border-radius: 14px; overflow: hidden;
  background: var(--dso-card); border: 1px solid var(--dso-card-border);
}
.dso-card-head {
  display: flex; align-items: center; gap: 8px;
  padding: 13px 16px 4px;
  color: #d5daeb; font-size: 12.5px; font-weight: 600; line-height: 1.4;
}
.dso-card-head svg { flex: none; color: var(--dso-accent); }
.dso-card-body { padding: 0 16px; }
.dso-row {
  display: flex; align-items: center; justify-content: space-between;
  gap: 18px; padding: 12px 0;
}
.dso-row + .dso-row { border-top: 1px solid rgba(255, 255, 255, 0.055); }
.dso-row-copy { flex: 1; min-width: 0; }
.dso-row-title { color: #edf0f9; font-size: 13px; font-weight: 500; line-height: 1.45; }
.dso-row-desc { margin-top: 2px; color: var(--dso-muted); font-size: 11.5px; line-height: 1.6; }
.dso-row-control {
  flex: none; display: flex; align-items: center; justify-content: flex-end;
  flex-wrap: wrap; gap: 10px;
}
.dso-row-switch { cursor: pointer; }

.dso-select-wrap { position: relative; display: inline-flex; align-items: center; min-width: 222px; }
.dso-select {
  appearance: none; -webkit-appearance: none;
  width: 100%; height: 36px; padding: 0 34px 0 12px;
  border-radius: 9px; border: 1px solid rgba(255, 255, 255, 0.085);
  background: var(--dso-control); color: #eef1fa;
  font: inherit; font-size: 12.5px; line-height: 1.2; cursor: pointer; outline: none;
  transition: background 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
}
.dso-select:hover:not(:disabled) { background: var(--dso-control-hover); border-color: rgba(255, 255, 255, 0.14); }
.dso-select:focus-visible { border-color: rgba(162, 147, 255, 0.8); box-shadow: 0 0 0 3px rgba(162, 147, 255, 0.18); }
.dso-select:disabled { opacity: 0.48; cursor: not-allowed; }
.dso-select option { background: #20232d; color: #eef1fa; }
.dso-chevron {
  position: absolute; right: 10px; top: 50%; width: 14px; height: 14px;
  transform: translateY(-50%); color: var(--dso-muted); pointer-events: none;
}

.dso-switch { position: relative; display: inline-flex; flex: none; }
.dso-switch-input {
  position: absolute; inset: 0; width: 100%; height: 100%; margin: 0;
  opacity: 0; cursor: pointer;
}
.dso-switch-track {
  width: 38px; height: 22px; display: inline-block; border-radius: 999px;
  position: relative; background: rgba(255, 255, 255, 0.13);
  transition: background 0.18s ease;
}
.dso-switch-thumb {
  position: absolute; top: 3px; left: 3px; width: 16px; height: 16px;
  border-radius: 50%; background: #f3f4fa;
  transition: transform 0.18s ease, background 0.18s ease;
}
.dso-switch-input:checked + .dso-switch-track { background: #8e7df5; }
.dso-switch-input:checked + .dso-switch-track .dso-switch-thumb { transform: translateX(16px); background: #ffffff; }
.dso-switch-input:focus-visible + .dso-switch-track { box-shadow: 0 0 0 3px rgba(162, 147, 255, 0.25); }
.dso-switch-input:disabled { cursor: not-allowed; }
.dso-switch-input:disabled + .dso-switch-track { opacity: 0.45; }

.dso-btn {
  appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 34px; padding: 0 13px; border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.055); color: #eef1fa;
  font: inherit; font-size: 12.5px; font-weight: 500; line-height: 1; white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease, transform 0.1s ease, opacity 0.15s ease;
}
.dso-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.095); border-color: rgba(255, 255, 255, 0.16); }
.dso-btn:active:not(:disabled) { transform: translateY(1px); }
.dso-btn:focus-visible { outline: 2px solid var(--dso-accent); outline-offset: 2px; }
.dso-btn:disabled { opacity: 0.42; cursor: not-allowed; }
.dso-btn-sm { height: 30px; padding: 0 11px; border-radius: 8px; font-size: 12px; }
.dso-btn-primary { background: #a99bff; border-color: #a99bff; color: var(--dso-accent-ink); font-weight: 600; }
.dso-btn-primary:hover:not(:disabled) { background: #b9adff; border-color: #b9adff; }
.dso-btn-soft {
  background: rgba(162, 147, 255, 0.13); border-color: rgba(162, 147, 255, 0.23); color: #d4cbff;
}
.dso-btn-soft:hover:not(:disabled) { background: rgba(162, 147, 255, 0.21); border-color: rgba(162, 147, 255, 0.36); }
.dso-btn-danger {
  background: rgba(255, 110, 124, 0.14); border-color: rgba(255, 110, 124, 0.3); color: #ffc7cd;
}
.dso-btn-danger:hover:not(:disabled) { background: rgba(255, 110, 124, 0.22); border-color: rgba(255, 110, 124, 0.42); }
.dso-inline-note { color: var(--dso-muted); font-size: 11.5px; line-height: 1.4; white-space: nowrap; }

.dso-shortcut-hero { display: flex; align-items: center; gap: 14px; padding: 12px 0 2px; }
.dso-kbd {
  flex: none; display: inline-flex; align-items: center; justify-content: center;
  min-width: 108px; height: 42px; padding: 0 16px; border-radius: 11px;
  background: #191b24; border: 1px solid rgba(255, 255, 255, 0.11);
  box-shadow: 0 2px 0 rgba(0, 0, 0, 0.28);
  color: #f4f6ff; font-family: inherit; font-size: 13px; font-weight: 650;
  letter-spacing: 0.03em; font-variant-numeric: tabular-nums; line-height: 1;
}
.dso-shortcut-desc { flex: 1; min-width: 0; color: var(--dso-muted); font-size: 12px; line-height: 1.65; }
.dso-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 12px 0 2px; }
.dso-hint { padding: 8px 0 2px; color: #f0c37c; font-size: 11.5px; line-height: 1.55; }
.dso-save-note {
  margin: 0 !important; min-height: 1.35em; padding: 0 3px;
  color: var(--dso-muted); font-size: 12px; line-height: 1.5;
}
.dso-save-note[data-error="true"] { color: #ff9da6; }

@media (max-width: 560px) {
  .dso-row { flex-direction: column; align-items: stretch; gap: 9px; }
  .dso-row-control { justify-content: flex-start; }
  .dso-select-wrap { width: 100%; min-width: 0; }
  .dso-row-switch { flex-direction: row; align-items: center; }
  .dso-row-switch .dso-row-copy { flex: 1; }
  .dso-shortcut-hero { align-items: flex-start; }
  .dso-kbd { min-width: 92px; height: 38px; padding: 0 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .dso-settings *, .dso-settings *::before, .dso-settings *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}
`;
