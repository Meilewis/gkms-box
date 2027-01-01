# gkms-box

《学园偶像大师》（学園アイドルマスター）玩家辅助套件：零构建纯静态 BOX 分享网页 + Cloudflare KV 短码接口 + 竞技场（JJC）在线模拟器 + HIF 智能 6 卡寻优与 Koishi QQ 机器人出图插件。

> 本项目代码与文档由 AI 辅助生成，仅供玩家非营利同好交流。数据、模拟引擎与协议致谢见文末「开源许可与致谢」。

---

## 核心功能

### 1. 纯静态网页工具（`web/public/`）
- **BOX 录入与长图导出**：支持支援卡（0～4 破）与 P 卡/皮肤点选录入、游戏截图自动识卡导入、9 位短码与 Base64 跨端分享，以及高清晒卡长图导出。
- **HIF 参数定制页**：支持自定义三属性回忆（自动择优 / 手动锁定）、P 卡 3 花成长率开关（`p3`）、三次选拔控分颜色（`ex1`～`ex3`）、理性带小饮料开关（`lmd`）及抓卡/删卡/买饮料等独立词条次数，一键生成无状态 `hp1_...` 参数码。
- **竞技场（JJC）在线模拟器（`/arena/`）**：纯浏览器端执行模拟，支持分数直方图、箱线图、多 Buff 双轴曲线、配队收藏与 11 位短码快照分享。

### 2. HIF 智能 6 卡求解引擎（JS / Python 双端 100% 对齐）
- **精准模型**：内置 14 位偶像官方属性倾向（单极 `1960/1307/1089`、均衡 `1871/1392/1088` 审查线）、170 张正卡（含皮肤变体共 322 项）满特训与 3 花官方解包成长率、204 张支援卡 0～4 破算分公式（`3060/3060` 线性校验）。
- **联合寻优**：全枚举 28 种颜色配比 × 三属 8 天 SP 主/副双色动态排列 × 27 种选拔分配 × 6 天营业红字分配；自动在三组标准回忆（双 11.2% + 单 80 固）中择优；支持默认 `1sp` 主练 SP 下限（可指定 `0sp`～`3sp`）、理性默认禁小饮料、常规 34 瓶与非凡上阵红楼梯（`3-0066`）自动切换第 5 日相谈与 20/33 瓶流程路线、以及全部 10 张官方产饮料 S 卡道具（按 SP / 抓卡次数与面板门槛自动叠加至总饮料数）。
- **变体 C4 拼图出图**：渲染 `1280px` 零遮挡双栏拼图，展示 5+1 支援卡实机槽（借卡固定右下角第 6 位、产饮料眉条 `饮料+xx`）、三属性过线进度、流程与 S 卡饮料明细、分流派官方实机娃包展柜（鲜花机器人娃包 / 鲜花毛球娃包）与自由日路线，以及逐日标明 SP 主+副双色的完整 26 日培育行动日历。

### 3. Koishi v4 机器人插件（`koishi-plugin/`）
- **无公网入站依赖**：插件仅主动向 Cloudflare Pages 域名发起 HTTPS 请求读写短码/快照，在本地 Chromium 完成出图并回传群聊，无需暴露宿主机公网端口。
- **常用指令**：
  - `box帮助` / `绑定 <短码或长码>` / `查代码` / `查box [支援卡|P卡|角色名]` / `解绑box`
  - `hif配卡 <P卡名/角色+流派> [0sp|1sp|2sp|3sp] [3花] [hp1_参数码]`（支持 `2sp3花` 连写）
  - `黑话`（生成最新 S 卡黑话对照长图）
  - `竞技场推荐 [赛季号]` / `竞技场出图 <11位短码>`（管理员支持 `竞技场推荐添加/移除` 与 `更新支援卡表`）
- **常驻工作线程**：HIF 求解运行于独立的 `worker_threads`（`hif-worker.js`），避免高并发计算阻塞消息主线程。

---

## 目录结构

```text
gkms-box/
├── web/                  # 零构建前端 (web/public/) 与 Cloudflare Pages Functions (web/functions/)
│   └── public/assets/    # 静态图标与卡面资源（cards/、cidol/、pouches/ 分流派娃包图标、schedule/ 13 张官方实机日程图标）
├── koishi-plugin/        # Koishi v4 插件源码、Worker 求解器、C4 渲染器与内置卡池数据
├── hif-planner/          # Python 离线 HIF 求解原型与 Excel 公式提取器
├── exporter/             # Windows 本地导出器与单测
├── scripts/              # 卡池同步、卡面压缩导入、识卡指纹、黑话图、竞技场打包与资产版本锁脚本
└── tests/                # Node.js 自动化测试集（编解码 / API / HIF 引擎 / 插件并发 / 竞技场 / 资产锁）
```

---

## 快速自部署指南

### 1. 部署网页与短码后端（Cloudflare Pages + KV）
1. 在 Cloudflare **Workers KV** 创建两个命名空间：生产用（如 `gkms-box-binds`）与预览用（如 `gkms-box-binds-preview`）。
2. 在 **Workers & Pages** 导入本仓库，构建设置填写：
   - **Framework preset**：`None`
   - **Build command**：留空
   - **Build output directory**：`public`
   - **Root directory**：`web`（必须设为 `web`，Pages 才会同时部署 `web/functions/api/*` 接口）
3. 在项目 **Settings → Bindings** 添加 KV 绑定：变量名严格填写 `BOX_BINDS`，Production 与 Preview 分别绑定上述两个命名空间，随后重新部署一次使其生效。
4. 绑定你的自定义域名（如 `box.example.com`），建议在该域名 Zone 下为 `/api/` 配置 WAF 边缘限流规则，并统一对外分发自定义域名。

> 仓库仅提供 `web/wrangler.toml.example` 作参考，请勿直接提交 `wrangler.toml` 以免锁定控制台绑定配置。

### 2. 接入 Koishi 机器人
将 `koishi-plugin/` 安装或挂载为 Koishi 插件，在 `koishi.yml` 中配置：

```yaml
gkms-box:gb0001:
  webUrl: https://box.example.com
  apiBaseUrl: https://box.example.com
  dataDir: gkms-box
```

- **图数分离与实机 UI 图标**：未导入卡面图片时插件与网页会自动绘制流派渐变占位卡；准备好本地卡面图包后运行导入脚本即可启用高清卡面。HIF 拼图所需的分流派娃包图标位于 `web/public/assets/pouches/`（6 张），13 张官方实机日程图标位于 `web/public/assets/schedule/`，部署插件时需与 `koishi-plugin/assets/` 同步（或由维护脚本自动同步）。

---

## 常用开发与维护命令

```powershell
# 1. 同步上游最新卡池目录与官方 3 花成长率（vertesan/gakumasu-diff）
python scripts/sync_catalog.py

# 2. 导入本地卡面图片为 WebP（同时输出至前端与插件目录）
python scripts/import_assets.py --source "<图片文件夹路径>" --plugin-dir koishi-plugin

# 3. 重建竞技场模拟引擎包（来自本地 gakumas-tools 仓库）
node scripts/build_arena_bundle.mjs "<gakumas-tools目录>"

# 4. 修改 web/public/ 下任意 JS 或 CSS 后，提交前必须刷新静态资源版本锁（immutable 缓存防呆）
node scripts/bump_asset_version.mjs

# 5. 运行自动化测试（Node.js 与 Python）
node --test tests
python -m unittest hif-planner/test_hif_planner.py -v

# 6. Python 离线 HIF 联合寻优示例
python hif-planner/hif_planner.py --idol "秦谷美铃 VEIL" --primary-min-sp 1 --scan-routes
```

---

## 开源许可与致谢

- 本仓库代码基于 [MIT License](./LICENSE) 开源。
- 编码协议与交互思路参考自 [kitsurato/mini-gkms-box](https://github.com/kitsurato/mini-gkms-box)。
- 角色、支援卡、P 卡与才能开花数据同步自 [vertesan/gakumasu-diff](https://github.com/vertesan/gakumasu-diff)。
- 竞技场（JJC）模拟引擎、关卡/技能卡数据与图标源自 [gakumas-tools/gakumas-tools](https://github.com/gakumas-tools/gakumas-tools)（作者 `risりす`，BSD 3-Clause 许可，许可全文见 [web/public/arena/LICENSE.txt](./web/public/arena/LICENSE.txt)）。
- 所有《学园偶像大师》相关角色、名称与美术素材版权均归 Bandai Namco Entertainment Inc. / QualiArts, Inc. 所有。
