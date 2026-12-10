# 通用刷题 · Tiku Workspace

通用刷题是一个**本地优先、多用户**的通用题库刷题系统。题库通过 Schema v2 格式导入，支持多种题型、材料题、错题本、收藏夹、学习统计、模拟考试、每日计划与备份恢复。

当前版本：**v0.1.0**

## 功能概览

- **题库导入**：支持文件夹、ZIP、JSONL / JSON、Excel / CSV，图片资源随题库一起入库。
- **通用题型**：单选、多选、判断、填空、匹配、排序、主观题。
- **材料题**：一篇材料关联多道小题，支持整组练习、材料编辑和左右分栏阅读。
- **练习模式**：顺序练习、随机抽题、错题重练、收藏练习、材料题、每日计划、跨题库模拟考试。
- **作答体验**：答题卡、计时、即时/交卷反馈、继续上次答题、选项排除、题干与解析图片、LaTeX 公式。
- **复习数据**：错题本、收藏夹、笔记、已做标记、练习记录。
- **学习统计**：完成度、正确率、热力图、连续打卡、题库进度、每日目标、考试倒计时。
- **题库管理**：编辑题目、追加导入、排序、重置进度、清空题库、批量删除/清空。
- **闪卡背诵**：自定义字段与多卡片模板、FSRS 四档间隔复习、图片/音频/公式、词书 ZIP/CSV 导入导出、会话续答与学习统计。
- **数据安全**：本机 SQLite 存储、自动/手动 ZIP 备份、设置页一键恢复。
- **界面设置**：浅色/深色主题、字体、字号、行距、侧边栏收窄。

## 技术栈

- React 19 + TypeScript + Vite
- Fastify 5 本地服务
- Node.js 内置 `node:sqlite`
- Electron 45 桌面壳
- KaTeX 公式渲染
- `@fastify/static`、`@fastify/multipart`、`@fastify/cookie`
- `exceljs`、`jszip`、`ts-fsrs`

## 环境要求

- Node.js 22.5 或更高版本（推荐 Node 24 / 26）
- npm
- macOS 打包需要 Xcode 命令行工具；Windows 包可在 macOS 上通过 electron-builder 交叉构建

## 本地运行

```bash
npm install
npm run dev
```

开发模式会同时启动：

- Fastify 本地服务：`http://127.0.0.1:8787`
- Vite 前端：终端输出的本地地址

生产 Web 模式：

```bash
npm run build
npm run start:web
```

启动后访问 `http://127.0.0.1:8787`。

## Electron 桌面版

```bash
npm run dev:electron
```

桌面版使用 Electron 的 `userData/data` 作为数据目录，并通过随机本地端口启动 Fastify 服务。

## 桌面端自动更新

- 启动后自动检查 GitHub Releases；发现新版本会先提示，确认后下载。
- 顶部导航栏“检查更新”按钮和菜单“帮助 → 检查更新…”都可手动检查。
- 下载完成后提示重启安装。
- 从 **v0.1.0** 开始包含更新组件。此前安装的旧版本需要手动安装一次该版本，之后的新版本才能自动更新。
- Windows 自动更新可直接使用；macOS 当前安装包未签名，自动安装为实验性功能，失败时请从 Releases 手动下载。

## 构建安装包

```bash
# 本地构建：macOS DMG + ZIP
npm run build:mac

# 本地构建：Windows NSIS 安装包 + ZIP
npm run build:win
```

构建产物、`latest.yml` 和 `latest-mac.yml` 输出到 `release/`。

自动发布到 GitHub Releases：

```bash
# 需要已登录的 GitHub CLI，或设置 GH_TOKEN
npm run release:mac
npm run release:win

# 或者依次发布两个平台
npm run release
```

发布前请先提升 `package.json` 的 `version`，否则更新组件不会认为有新版本。安装包和更新元数据会发布到本仓库的 GitHub Releases。

## 数据目录与备份

Web 模式默认数据目录：

```text
app-data/web/
  app.db          # SQLite 数据库
  assets/         # 题库图片
  backups/        # 自动/手动备份 ZIP
```

说明：

- 数据目录、题库图片、备份和构建产物不会提交到 Git。
- 备份 ZIP 包含 `app.db`、`assets/` 与 `backup-meta.json`。
- 管理员可在“系统设置 → 备份记录”中下载或恢复备份；恢复前会自动创建当前数据的安全备份。
- 恢复操作会覆盖当前账号、题库和学习记录，建议先阅读确认提示。

## 题库导入

题库格式见 [`Schema-v2.md`](Schema-v2.md)。

最小结构示例：

```text
题库文件夹/
  manifest.json
  bank.jsonl
  materials.jsonl
  assets/
```

也可以在“题库管理 → 导入题库”中选择文件夹、ZIP、JSONL、JSON、Excel 或 CSV。同名题库可追加导入，系统会按 `external_id` 识别重复题目。

## 目录结构

```text
src/              React 前端
server/           Fastify 本地服务、SQLite、导入/导出、备份
electron/         Electron 主进程
public/           静态资源
templates/        导入模板
build/            应用图标
scripts/          macOS / Windows 打包脚本
Schema-v2.md      题库数据规范
技术文档.md        架构、数据库、接口与维护说明
```

## 文档

- [Schema-v2.md](Schema-v2.md)：题库导入格式与字段规范
- [技术文档.md](技术文档.md)：系统架构、数据库、API、核心流程、测试与运维说明

## 数据与隐私

系统默认只监听 `127.0.0.1`，题库、作答记录、图片和备份均保存在本机。仓库不包含任何个人题库数据、答题记录、账号数据库或本地备份。

## License

[MIT](LICENSE) © 2026 magician-zlh
