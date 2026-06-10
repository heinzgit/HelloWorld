# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 概述

上海历年中考分数线查询网站，基于 Express + MySQL + 原生前端 构建。

## 启动

```bash
npm install
cp .env.example .env
npm run dev    # 开发模式（带热重载）
npm start      # 生产模式
```

访问 `http://localhost:3000`。

## 数据库

使用 `admission_score` 表，schema 参见 README。应用启动时从数据库加载学校名称和初中名称用于自动补全建议。

## API 设计

服务端为单文件 `server.js`，路由前缀 `/api`：

| 端点 | 功能 |
|------|------|
| `GET /api/health` | 数据库健康检测 |
| `GET /api/filters` | 获取年份、区/批次下拉选项 |
| `GET /api/school-suggestions?q=` | 学校名称自动补全 |
| `GET /api/junior-high-suggestions?q=` | 初中名称自动补全 |
| `GET /api/scores` | 主查询，支持分页/筛选 |
| `GET /api/trend` | 趋势图数据（需唯一分组） |
| `GET /api/compare` | 多学校分数线比较 |

所有 `/api/*` 请求受来源检查和速率限制保护。CORS 仅允许配置的域名。
来源白名单通过 `API_ALLOWED_ORIGINS` 配置；旧的 `ALLOWED_ORIGINS` 仍兼容但不建议继续使用。
如需拒绝缺少浏览器来源头的直接脚本请求，可启用 `API_REQUIRE_KNOWN_SOURCE=true`。这不是鉴权机制，敏感或用户级数据仍需登录态、令牌或签名校验。

## 架构要点

- 前端静态文件在 `public/` 目录，Express 直接 serve
- 数据库连接使用连接池（`mysql2/promise`）
- `buildWhere()` 和 `buildCompareWhere()` 是核心查询构建函数
- `loadCompareSeries()` 处理分数线比较的歧义检测（同一学校同一年份多条记录时要求更具体的筛选条件）
- 速率限制为 IP + 路径级别的令牌桶实现

## 测试

无测试框架。如需验证 API，可手动请求：

```bash
curl http://localhost:3000/api/health
```
