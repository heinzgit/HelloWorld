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
BAIDU_MAP_AK=your_baidu_map_ak
BAIDU_MAP_BROWSER_AK=your_browser_side_ak
BAIDU_MAP_SERVER_AK=your_server_side_ak
JUNIOR_HIGH_LOCATION_CACHE_TABLE=junior_high_location_cache
```

`API_ALLOWED_ORIGINS` 用逗号分隔允许访问 API 的网站来源。上线后请把 `https://example.com` 替换为真实域名。服务端会拒绝不在白名单内的 `Origin` / `Referer`，也会拒绝浏览器标记为跨站的 API 请求。

`API_REQUIRE_KNOWN_SOURCE=true` 会进一步拒绝缺少 `Origin`、`Referer` 和 `Sec-Fetch-Site` 的 API 请求，可用于提高普通脚本直接调用的门槛；但它也可能影响健康检查、curl 调试或反向代理探活。来源检查不能替代登录鉴权，如果 API 数据需要按用户授权访问，应增加会话、令牌或签名校验。

`API_ACCESS_LOG_ENABLED=true` 会记录 `/api/*` 的访问统计，但不会记录高频输入联想接口 `/api/school-suggestions` 和 `/api/junior-high-suggestions`；应用不会自动建表，请先在 MySQL 中执行下面的 DDL。`TRUST_PROXY` 用于在 Nginx 等反向代理后获取真实客户端 IP；单层 Nginx 反代通常可设置为 `loopback` 或 `1`，并确保代理传递 `X-Forwarded-For`。

`BAIDU_MAP_AK` 用于普通查询中的初中学校地图。如果希望区分浏览器端和服务端 Key，可以分别配置 `BAIDU_MAP_BROWSER_AK` 与 `BAIDU_MAP_SERVER_AK`；未分别配置时会回退使用 `BAIDU_MAP_AK`。用户选择“名额分配到校”、具体年份和具体录取区后，可点击“打开地图”在新窗口查看结果集里的初中学校位置标注，标注会展示学校名称和分数线。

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

## 初中学校定位缓存表

地图功能会优先读取初中学校定位缓存；缓存缺失时才调用百度地点检索接口，并把结果写回缓存。应用不会自动建表，请先在 MySQL 中执行：

```sql
CREATE TABLE `junior_high_location_cache` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `junior_high_name` VARCHAR(255) NOT NULL,
  `district_name` VARCHAR(255) NOT NULL,
  `address` VARCHAR(512) DEFAULT NULL,
  `longitude` DECIMAL(12, 8) DEFAULT NULL,
  `latitude` DECIMAL(12, 8) DEFAULT NULL,
  `baidu_uid` VARCHAR(128) DEFAULT NULL,
  `source` VARCHAR(64) DEFAULT NULL,
  `status` VARCHAR(32) DEFAULT 'resolved',
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_junior_high_location` (`district_name`, `junior_high_name`),
  KEY `idx_status_updated_at` (`status`, `updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

如果百度自动匹配的位置不准，可以手动修改 `junior_high_location_cache.address`，并把 `status` 设为 `NULL` 或空字符串。地图接口发现 `address` 非空且 `status` 为空时，会优先用该地址调用百度地点检索并更新 `longitude`、`latitude`、`status`，而不是继续用“上海市 + 录取区 + 初中学校名”定位。

如果已经按旧版本建过表，需要先允许 `status` 为空：

```sql
ALTER TABLE `junior_high_location_cache`
  MODIFY `status` VARCHAR(32) DEFAULT 'resolved';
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
- 名额分配到校按年份和录取区查询时，可在新窗口用百度地图标注结果集里的初中学校位置
- 数据库健康状态检测
