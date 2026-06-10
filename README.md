# 历年中考分数线查询网站

一个基于 `Express + MySQL + 原生前端` 的查询网站，适配如下数据表：

```sql
CREATE TABLE `admission_score` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `batch_type` varchar(255) DEFAULT NULL,
  `district_name` varchar(255) NOT NULL,
  `junior_high_name` varchar(255) DEFAULT NULL,
  `school_name` varchar(255) NOT NULL,
  `score` decimal(38,2) DEFAULT NULL,
  `year` int DEFAULT NULL,
  PRIMARY KEY (`id`)
);
```

## 启动

```bash
npm install
cp .env.example .env
npm run dev
```

然后打开：

```text
http://localhost:3000
```

## 配置

在 `.env` 中填写 MySQL 连接信息：

```env
PORT=3000
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_password
DB_NAME=your_database
API_ALLOWED_ORIGINS=https://example.com,http://localhost:3000,http://127.0.0.1:3000
API_REQUIRE_KNOWN_SOURCE=false
API_RATE_LIMIT_WINDOW_MS=60000
API_RATE_LIMIT_MAX=120
```

`API_ALLOWED_ORIGINS` 用逗号分隔允许访问 API 的网站来源。上线后请把 `https://example.com` 替换为真实域名。服务端会拒绝不在白名单内的 `Origin` / `Referer`，也会拒绝浏览器标记为跨站的 API 请求。

`API_REQUIRE_KNOWN_SOURCE=true` 会进一步拒绝缺少 `Origin`、`Referer` 和 `Sec-Fetch-Site` 的 API 请求，可用于提高普通脚本直接调用的门槛；但它也可能影响健康检查、curl 调试或反向代理探活。来源检查不能替代登录鉴权，如果 API 数据需要按用户授权访问，应增加会话、令牌或签名校验。

## Docker 部署

构建镜像：

```bash
docker build -t admission-score-query .
```

运行容器时需要显式传入数据库环境变量。`.env` 不会被打包进镜像：

```bash
docker run --rm -p 3000:3000 \
  -e DB_HOST=host.docker.internal \
  -e DB_PORT=3306 \
  -e DB_USER=root \
  -e DB_PASSWORD=your_password \
  -e DB_NAME=your_database \
  -e API_ALLOWED_ORIGINS=https://example.com,http://localhost:3000,http://127.0.0.1:3000 \
  admission-score-query
```

如果 MySQL 也是通过 Docker Compose 启动，`DB_HOST` 应填写数据库服务名，例如 `mysql`，不要写 `127.0.0.1` 或 `localhost`。在容器内这两个地址指向应用容器本身。

## 功能

- 按关键词查询高中、初中、录取区、录取批次
- 按年份、录取区、录取批次筛选
- 按高中学校模糊搜索，按初中学校精确匹配
- 按最低分、最高分过滤
- 分页展示查询结果
- 数据库健康状态检测
