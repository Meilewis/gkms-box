---
name: GKMS Box Studio
version: "1.0.0"
colors:
  surface-0: "#0b1019"
  surface-1: "#121926"
  surface-2: "#182233"
  surface-3: "#202d42"
  surface-3-hover: "#283a56"
  surface-inset: "#0e1420"
  surface-glass: "rgba(16, 22, 34, 0.94)"
  surface-backdrop: "rgba(5, 8, 16, 0.8)"
  border-hairline: "rgba(148, 173, 206, 0.12)"
  border-subtle: "rgba(148, 173, 206, 0.2)"
  border-strong: "rgba(148, 173, 206, 0.34)"
  text-main: "#eef3fb"
  text-secondary: "#b7c6dc"
  text-muted: "#8496b0"
  accent-cool: "#7cc4fa"
  accent-cool-strong: "#38bdf8"
  accent-cool-ink: "#081524"
  accent-signal: "#f4b942"
  accent-signal-hover: "#fbcb62"
  accent-signal-ink: "#1a1306"
  accent-signal-soft-ink: "#fef3c7"
  state-ok: "#4ade80"
  state-ok-ink: "#bbf7d0"
  state-danger: "#f87171"
  state-danger-ink: "#fecaca"
  state-danger-solid: "#dc2626"
  on-danger-solid: "#ffffff"
  sense: "#f472b6"
  sense-surface: "#9d174d"
  sense-ink: "#fce7f3"
  logic: "#38bdf8"
  logic-surface: "#0369a1"
  logic-ink: "#e0f2fe"
  anomaly: "#c084fc"
  anomaly-surface: "#7e22ce"
  anomaly-ink: "#f3e8ff"
  common: "#34d399"
  common-surface: "#0f766e"
  common-ink: "#ccfbf1"
  vo: "#f06578"
  vo-ink: "#1f060b"
  vo-soft-ink: "#fecdd3"
  da: "#5aa5ff"
  da-ink: "#091526"
  da-soft-ink: "#dbeafe"
  vi: "#eab949"
  vi-ink: "#1f1706"
  vi-soft-ink: "#fef3c7"
  as: "#34d399"
  as-ink: "#06281b"
  as-soft-ink: "#d1fae5"
  rarity-ssr-bg: "#263b5e"
  rarity-sr-bg: "#3b2d12"
  chart-cool-end: "#3567b8"
  chart-signal-end: "#c98614"
typography:
  display-stat:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif"
    fontSize: 30px
    fontWeight: "800"
    lineHeight: 34px
    fontVariantNumeric: tabular-nums
  headline-page:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif"
    fontSize: 22px
    fontWeight: "800"
    lineHeight: 28px
  headline-section:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif"
    fontSize: 16px
    fontWeight: "800"
    lineHeight: 22px
  headline-modal:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif"
    fontSize: 16px
    fontWeight: "800"
    lineHeight: 21px
  body-md:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif"
    fontSize: 14px
    fontWeight: "500"
    lineHeight: 21px
  body-sm:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif"
    fontSize: 12px
    fontWeight: "500"
    lineHeight: 18px
  label-xs:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", sans-serif"
    fontSize: 11px
    fontWeight: "700"
    lineHeight: 14px
  mono-code:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, \"Cascadia Mono\", monospace"
    fontSize: 12px
    fontWeight: "600"
    lineHeight: 17px
    fontVariantNumeric: tabular-nums
rounded:
  xs: 6px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 20px
  full: 999px
spacing:
  unit: 4px
  gap-tight: 6px
  gap-default: 12px
  card-padding: 16px
  panel-padding: 20px
  section-gap: 16px
  touch-min: 44px
motion:
  dur-micro: 260ms
  dur-enter: 420ms
  dur-exit: 240ms
  ease-spring: "cubic-bezier(0.22, 1, 0.36, 1)"
  ease-enter: "cubic-bezier(0.16, 1, 0.3, 1)"
  ease-exit: "cubic-bezier(0.4, 0, 1, 1)"
components:
  panel-glass:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.text-main}"
    rounded: "{rounded.lg}"
    padding: "{spacing.panel-padding}"
  button-signal-cta:
    backgroundColor: "{colors.accent-signal}"
    textColor: "{colors.accent-signal-ink}"
    rounded: "{rounded.md}"
  button-primary-cool:
    backgroundColor: "{colors.surface-3}"
    textColor: "{colors.text-main}"
    rounded: "{rounded.md}"
  button-secondary:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text-main}"
    rounded: "{rounded.md}"
  button-ok:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.state-ok-ink}"
    rounded: "{rounded.md}"
  button-danger-soft:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.state-danger-ink}"
    rounded: "{rounded.md}"
  badge-ssr:
    backgroundColor: "{colors.rarity-ssr-bg}"
    textColor: "{colors.accent-cool}"
    rounded: "{rounded.xs}"
  badge-sr:
    backgroundColor: "{colors.rarity-sr-bg}"
    textColor: "{colors.accent-signal}"
    rounded: "{rounded.xs}"
  badge-owned-flag:
    backgroundColor: "{colors.accent-cool}"
    textColor: "{colors.accent-cool-ink}"
    rounded: "{rounded.xs}"
  badge-attr-vo:
    backgroundColor: "{colors.vo}"
    textColor: "{colors.vo-ink}"
    rounded: "{rounded.xs}"
  badge-attr-da:
    backgroundColor: "{colors.da}"
    textColor: "{colors.da-ink}"
    rounded: "{rounded.xs}"
  badge-attr-vi:
    backgroundColor: "{colors.vi}"
    textColor: "{colors.vi-ink}"
    rounded: "{rounded.xs}"
  badge-attr-as:
    backgroundColor: "{colors.as}"
    textColor: "{colors.as-ink}"
    rounded: "{rounded.xs}"
  badge-plan-sense:
    backgroundColor: "{colors.sense-surface}"
    textColor: "{colors.sense-ink}"
    rounded: "{rounded.full}"
  badge-plan-logic:
    backgroundColor: "{colors.logic-surface}"
    textColor: "{colors.logic-ink}"
    rounded: "{rounded.full}"
  badge-plan-anomaly:
    backgroundColor: "{colors.anomaly-surface}"
    textColor: "{colors.anomaly-ink}"
    rounded: "{rounded.full}"
  badge-plan-common:
    backgroundColor: "{colors.common-surface}"
    textColor: "{colors.common-ink}"
    rounded: "{rounded.full}"
  badge-arena-danger:
    backgroundColor: "{colors.state-danger-solid}"
    textColor: "{colors.on-danger-solid}"
    rounded: "{rounded.xs}"
  input-field:
    backgroundColor: "{colors.surface-inset}"
    textColor: "{colors.text-main}"
    rounded: "{rounded.sm}"
  dialog-modal:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.text-main}"
    rounded: "{rounded.xl}"
---

# GKMS Box Studio 设计系统规范

本文件为 `gkms-box` 前端（BOX 共享主页 `web/public/` 与竞技场模拟器 `web/public/arena/`）的唯一设计系统基准（单一事实来源，对应底层实现文件 [`web/public/tokens.css`](./public/tokens.css)）。后续任何页面微调与功能扩展都必须先查阅并遵守本规范，防止多轮迭代出现色板漂移、对比度退化与组件割裂。

## Brand & Style

- **美学定位**：**深海暗夜控制台（Deep-Navy Instrumental Dark）**。页面本身保持克制、冷静、工具感优先的深蓝灰暗面体系，把视觉亮度与高饱和色彩留给《学园偶像大师》S 卡 / P 卡原画立绘与模拟统计曲线。
- **工程原则**：**零外部 CDN、零构建步骤、全原生 Web 标准**（Vanilla HTML + CSS Custom Properties + ES Modules）。严禁引入 Tailwind / Google Fonts CDN / 前端框架运行时依赖。
- **核心约束**：小修小补时严守现有面板、卡片与双色温语义分工，禁止无故改写为大面积高透明磨砂玻璃风或高亮白底主题。

## Colors

色彩体系分为四个层级，**所有样式禁止出现裸十六进制（`#...`）色值**，必须引用 `:root` 中定义的 CSS 自定义属性（统一在 [`tokens.css`](./public/tokens.css) 维护）：

| 分层 | 代表 Token | 视觉与职责说明 | WCAG AA 实测 |
| :--- | :--- | :--- | :--- |
| **表面明度阶梯** | `surface-0` (`#0b1019`) → `surface-1` (`#121926`) → `surface-2` (`#182233`) → `surface-3` (`#202d42`) | 通过 `4%~6%` 的阶梯式明度差与 `1px` 细线（`border-hairline`）区分容器层级；下凹输入/预览槽使用更深的 `surface-inset` (`#0e1420`) | — |
| **文字层级** | `text-main` (`#eef3fb`)、`text-secondary` (`#b7c6dc`)、`text-muted` (`#8496b0`) | 主标题与卡名用 `text-main`，副标题与分组标签用 `text-secondary`，辅助数字与缺省占位用 `text-muted` | `4.60:1` ～ `17.10:1` |
| **双色温主强调** | 冷色：`accent-cool` (`#7cc4fa`) / `accent-cool-strong` (`#38bdf8`)；暖金：`accent-signal` (`#f4b942`) | **冷色天蓝**用于聚焦外框、已持有/激活状态、数据进度条、SSR 徽章与辅助操作；**暖琥珀金**仅保留给页面最高优先级 CTA（生成短码、均值/高亮曲线、`hp-item.is-modified`） | 金底黑字 `10.41:1`；蓝底深墨 `8.58:1` |
| **游戏固有语义** | 属性：`vo`/`da`/`vi`/`as`；流派：`sense`/`logic`/`anomaly`/`common` | 保留游戏内 4 属性（红 Vo / 蓝 Da / 黄 Vi / 绿 As）与 3+1 流派色。高饱和属性徽章配深墨字（其中 `vo` 配 `vo-ink` `#1f060b`），流派胶囊配浅亮字（`-ink`） | `4.86:1` ～ `9.75:1` |

- **非纯色辅助（如半透明/阴影 Token）** 保留在 [`tokens.css`](./public/tokens.css) 的 `--surface-glass`、`--surface-backdrop`、`--border-*`、`--*-bg`、`--plan-*-grad` 等变量中集中定义。

## Typography

- **字体栈**：完全使用跨平台系统无衬线字体栈（优先适配 macOS `PingFang SC` / Windows `Microsoft YaHei` / Linux `Noto Sans CJK SC`），代码与短码、卡池编号使用等宽字体栈（`--font-mono`）。
- **等宽数字（`tabular-nums`）**：所有数值读数、分数（最低/平均/中位/最高分）、百分比（`stat-pct`、`stat-chip-pct`）、HIF 步进器输入框（`.hp-input`）、卡池数量统计必须启用 `font-variant-numeric: tabular-nums`（或 `.tnum`），避免数值刷新时横向抖动。
- **字号约束**：正文及表单输入字号保持 `13px–14px`，辅助标签为 `11px–12px`，仅卡面角标/微缩标签允许使用 `10px–11px` 且必须高对比加粗。

## Layout & Spacing

- **节奏网格**：基础栅格单位为 `4px`，常规组内间距 `6px–8px`，模块内部留白 `12px–20px`，页面一级容器间距 `16px`。
- **响应式断点**：
  - **桌面宽屏（`> 960px`）**：主页顶部横向 Dock、多列自适应卡片网格；竞技场使用双栏 `editor` + `aside`。
  - **平板/折叠临界（`<= 960px`）**：竞技场 `.layout` 切换为 `grid-template-columns: minmax(0, 1fr)` 单列流，严禁直接写 `1fr`（`minmax(auto, 1fr)` 会被内部长表单/表格撑爆导致右侧溢出）。所有网格子项强制 `min-width: 0; max-width: 100%;`。
  - **手机窄屏（`<= 480px` / `<= 580px`）**：底线以 **`375px` 宽零横向滚动（`scrollWidth <= innerWidth`）** 为准；弹窗宽度收口至 `calc(100vw - 16px)`，弹窗头部操作按钮禁止折行成竖字（`white-space: nowrap; flex-shrink: 0`）。

## Elevation & Depth

1. **基底层（Base）**：`surface-0` + 顶部极淡冷蓝氛围光斑。
2. **面板层（Panels / Cards）**：`surface-1` / `surface-2` + `1px solid border-hairline` + `--inset-highlight`（顶部 `1px` 内高光模拟微弱顶光）+ `--shadow-panel`。
3. **Top Layer 浮层（`<dialog>`）**：使用浏览器原生顶层栈，背景采用 `--surface-glass` + `backdrop-filter: blur(18px)`，遮罩采用 `--surface-backdrop` + `overscroll-behavior: contain` 阻断底层滚动穿透。

## Shapes

- `6px`（`--radius-xs`）：卡面角标、稀有度/属性胶囊（`rarity-pill`、`attr-pill`）。
- `8px`（`--radius-sm`）：输入框、筛选芯片（`f-btn`）、快捷突破按钮、跳链提示条。
- `12px`（`--radius-md`）：标准操作按钮（`.btn`）、复制芯片（`.b64-chip`）、统计子卡（`.stat-chip`）。
- `16px`（`--radius-lg`）：页面主面板（`.glass-panel`、`.panel`）、卡片外框。
- `20px`（`--radius-xl`）：全页面模态 `<dialog>` 弹窗。
- `999px`（`--radius-pill`）：元信息胶囊、流派标签（`plan-badge`）、进度条轨道。

## Components

- **操作按钮（`.btn`）**：
  - 仅在核心提交/生成动作使用 `.btn-gold`（暖金实心填充 + 深墨字）；次要高优先级用 `.btn-primary`（`surface-3` + `accent-cool-border`）；普通操作统一为 `.btn-accent` / `.btn-ghost`；确认成功态辅助按钮用 `.btn-emerald`；破坏性操作（清空/重置）用 `.btn-danger-soft`。
- **卡面与网格性能（`.is-deferred`）**：
  - 主页 `cardGrid` 第 12 张起及竞技场 `#choices` 第 16 张起添加 `.is-deferred`，启用 `content-visibility: auto` 与 `contain-intrinsic-size`，首屏内前 2 张图片设 `fetchpriority="high"`，第 8 张后启用 `loading="lazy"`。
  - 普通 `ownedMode === 'all'` 态下点击 S 卡 / P 卡必须原地 Patch DOM，严禁重建整网丢失键盘焦点。
- **原生 `<dialog>` 弹窗规范**：
  - 全部弹窗必须使用原生 `<dialog>` + `showModal()`，必须带有 `aria-labelledby` 关联标题；闭合由通用函数接管 `cancel` / `close` 与降级退场定时器，保留 `prefers-reduced-motion` 支持。
- **HIF 参数控件**：
  - 步进器（`.hp-stepper`）到达 `min` / `max` 时同步切换对应增减按钮的 `disabled` 属性，已偏离默认值的条目高亮 `.is-modified`。

## States & Motion

- **动效物理常数**：交互微动效 `--dur-micro`（`260ms`）使用弹簧曲线 `--ease-spring`；弹窗进场 `--dur-enter`（`420ms`）减速落位，退场 `--dur-exit`（`240ms`）加速离场；弹窗动画使用 `@starting-style` + `transition-behavior: allow-discrete` + `overlay`。
- **焦点环（Focus Ring）**：全站仅在 `:focus-visible` 显示 `2px solid var(--accent-cool)` + `2px` 外偏移，避免鼠标点击残留焦点边框；同时在 `@media (forced-colors: active)` 下回退到系统 `Highlight`。
- **减弱动态（`prefers-reduced-motion: reduce`）**：将所有动画与过渡压缩至 `0.01ms` / `1ms`。

## Accessibility & Guardrails

- **语义元素优先**：可点击按钮、复制芯片（`#chipCopySupport` / `#chipCopyCidol`）、P 卡统计筛选卡片（`.stat-chip.clickable`）统一使用原生 `<button type="button">`；筛选区域使用 `<search>` 地标；非表单组件可切换按钮同步维护 `aria-pressed` 或 `aria-expanded` + `aria-controls`。
- **标题层级与跳链**：全页仅 1 个 `<h1>`，弹窗内部标题使用 `<h2>` 避免 `<h1> → <h3>` 跳级；页面顶部内置 `.skip-link.visually-hidden` 方便纯键盘直接跳到主工作区。
- **表单与图标无障碍**：所有无可见 `<label>` 的 `<input>` / `<select>` / `<textarea>` 必须提供明确 `aria-label`（或绑定 `<label for>` + `aria-describedby`）；纯装饰 Emoji 统一标记 `aria-hidden="true"`。
- **Windows 高对比度适配（`forced-colors: active`）**：强制显示控件与面板的 `ButtonBorder` / `CanvasText` 边框与焦点轮廓。
- **发版版本锁守则**：`_headers` 对全站 `.js` / `.css` 开启 `public, max-age=31536000, immutable` 一年不可变缓存；**任何前端 JS / CSS 改动提交前必须运行 `node scripts/bump_asset_version.mjs`**，否则 `tests/test_asset_versions.mjs` 将拒绝通过。

## Maintenance & Prompt Notes

当后续 AI（或开发者）需要调整 `gkms-box` 前端时，请将下方规范作为硬约束：
1. 先阅读本文件（`web/DESIGN.md`）与 [`web/public/tokens.css`](./public/tokens.css)；只增减功能或修复 UI 时，**禁止自创新色值或引入裸 `#hex`**。
2. 所有新 HTML/CSS/JS 变更前，必须按 `modern-web-guidance` 技能检索对应现代 Web 指南（如 `accessibility`、`color`、`dialog`）。
3. 改完必须通过：
   - `node scripts/bump_asset_version.mjs`
   - `python ..\koishi-tools\koishi_ops.py test`
   - `npx.cmd -y modern-web-guidance@latest legacy-scan "e:\软件\GEMINI工作区\gkms-box\web\public" --json`
   - 桌面 `1280×860` 与手机 `375×812` 双视口实机回归及无障碍检查。
