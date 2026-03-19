# StoriaCut

StoriaCut 是一个基于 Electron 的 AI 视频生成桌面应用，采用三层架构：

- `frontend/`：React + TypeScript 渲染层
- `electron/`：桌面主进程与 IPC 桥接
- `backend/`：FastAPI + PyTorch 推理服务

## 环境要求

- Node.js 18+
- `pnpm`（项目锁定 `pnpm@10.30.3`）
- Python 3.12+
- `uv`（用于管理 backend 虚拟环境和依赖）

## 快速开始（macOS / Linux）

```bash
pnpm install
cd backend && uv sync --extra dev && cd ..
pnpm dev
```

或直接使用项目脚本：

```bash
pnpm run setup:dev:mac
pnpm dev
```

## Windows 初始化

```powershell
pnpm install
cd backend; uv sync --extra dev; cd ..
pnpm run setup:dev:win
pnpm dev
```

## 常用命令

```bash
pnpm dev                 # 启动开发模式（Vite + Electron + Python backend）
pnpm dev:debug           # 带调试参数启动
pnpm typecheck           # TS + Python 类型检查
pnpm typecheck:ts        # 仅 TS
pnpm typecheck:py        # 仅 Python
pnpm backend:test        # 后端测试
pnpm build:frontend      # 前端构建
pnpm build:mac           # mac 打包
pnpm build:win           # windows 打包
```

## 目录结构

```text
StoriaCut/
├─ frontend/          # React UI
├─ electron/          # Electron main/preload
├─ backend/           # FastAPI + 推理逻辑
├─ scripts/           # 初始化、构建、打包脚本
├─ resources/         # 图标/安装器资源
└─ docs/              # 项目文档
```

## 开发注意事项

- 使用 `pnpm`，不要混用 `npm install`，避免锁文件与依赖树冲突。
- `backend/.venv` 由 `uv sync` 生成；缺失时可能出现 `ModuleNotFoundError: No module named 'torch'`。
- 后端单独运行 `backend/server_main.py` 需要 `LTX_APP_DATA_DIR`；正常开发请通过 `pnpm dev` 启动，由 Electron 注入环境。

## License

Apache-2.0
