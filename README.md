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
API_ACCESS_LOG_ENABLED=true
API_ACCESS_LOG_TABLE=api_access_log
TRUST_PROXY=loopback
```

`API_ALLOWED_ORIGINS` 用逗号分隔允许访问 API 的网站来源。上线后请把 `https://example.com` 替换为真实域名。服务端会拒绝不在白名单内的 `Origin` / `Referer`，也会拒绝浏览器标记为跨站的 API 请求。

`API_REQUIRE_KNOWN_SOURCE=true` 会进一步拒绝缺少 `Origin`、`Referer` 和 `Sec-Fetch-Site` 的 API 请求，可用于提高普通脚本直接调用的门槛；但它也可能影响健康检查、curl 调试或反向代理探活。来源检查不能替代登录鉴权，如果 API 数据需要按用户授权访问，应增加会话、令牌或签名校验。

`API_ACCESS_LOG_ENABLED=true` 会记录 `/api/*` 的访问统计，但不会记录高频输入联想接口 `/api/school-suggestions` 和 `/api/junior-high-suggestions`；应用不会自动建表，请先在 MySQL 中执行下面的 DDL。`TRUST_PROXY` 用于在 Nginx 等反向代理后获取真实客户端 IP；单层 Nginx 反代通常可设置为 `loopback` 或 `1`，并确保代理传递 `X-Forwarded-For`。

## 访问统计表

```sql
CREATE TABLE `api_access_log` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `accessed_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `ip_address` VARCHAR(45) NOT NULL,
  `ip_chain` VARCHAR(512) DEFAULT NULL,
  `method` VARCHAR(10) NOT NULL,
  `path` VARCHAR(128) NOT NULL,
  `feature` VARCHAR(64) NOT NULL,
  `query_params` JSON DEFAULT NULL,
  `status_code` INT NOT NULL,
  `duration_ms` INT NOT NULL,
  `user_agent` VARCHAR(512) DEFAULT NULL,
  `origin` VARCHAR(255) DEFAULT NULL,
  `referer` VARCHAR(1024) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_accessed_at` (`accessed_at`),
  KEY `idx_ip_address` (`ip_address`),
  KEY `idx_feature_accessed_at` (`feature`, `accessed_at`),
  KEY `idx_path_accessed_at` (`path`, `accessed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

`feature` 字段会把接口映射为功能名：`score_search`、`trend_chart`、`score_compare`、`load_filters`、`health_check`。`query_params` 保存用户查询条件，例如年份、区、学校、分页参数等。

常用统计 SQL：

```sql
-- 每天访问量
SELECT DATE(accessed_at) AS day, COUNT(*) AS visits
FROM api_access_log
GROUP BY day
ORDER BY day DESC;

-- 各功能使用次数
SELECT feature, COUNT(*) AS uses
FROM api_access_log
GROUP BY feature
ORDER BY uses DESC;

-- 最近的分数线查询条件
SELECT accessed_at, ip_address, query_params
FROM api_access_log
WHERE feature = 'score_search'
ORDER BY accessed_at DESC
LIMIT 50;
```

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
