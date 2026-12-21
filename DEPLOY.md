# 部署清单：Cloudflare Workers + D1

首次上线用的操作手册。每一步都给出命令、预期输出和校验方式；失败时先看最后的「排障」表。

> 所有命令都走 `npm run`，这样执行的是仓库钉住的 `wrangler` 版本。裸 `npx wrangler` 在已装过全局
> wrangler 的机器上会静默命中旧版本（这台开发机就曾有 4.132.0 vs 4.169.1 的问题）。

---

## 0. 前置条件

- Node.js 24+，已执行 `bun install`（或 `npm install`）
- 本地自检通过：`npm run lint && npm test && npm run build && npm run worker:dry-run`
- 已登录 Cloudflare：`npx wrangler login`（CI 里则用 `CLOUDFLARE_API_TOKEN` 环境变量）
- **套餐选择：建议 Workers Paid（$5/月）**

  Worker 的密码哈希是 PBKDF2-SHA256 **100,000 次迭代**，单次注册/登录的 CPU 很可能超过免费版
  的 10ms/请求上限，表现为 1102/worker 超限错误。付费版上限为 30s CPU，余量充足。
  如果必须留在免费版，只能把 `cloudflare/worker.ts` 里的 `iterations` 调低（安全性下降）或换成
  外部认证服务——不建议。

---

## 1. 创建 D1 数据库

```bash
npm run worker:d1:create
```

预期输出（记下 `database_id`）：

```
✅ Successfully created DB 'wizard-chess-db'
[[d1_databases]]
binding = "DB"
database_name = "wizard-chess-db"
database_id = "8f2c1e40-..."
```

把 `database_id` 填进 [wrangler.toml](../wrangler.toml) 的 `[[d1_databases]]`，替换掉
`REPLACE_WITH_YOUR_CLOUDFLARE_D1_DATABASE_ID`。

> 如果提示同名库已存在，用 `npx wrangler d1 list` 找到它的 id 填进去即可，不要重复创建。

---

## 2. 应用 schema

```bash
npm run worker:d1:migrate
```

预期：逐条 `executed successfully`（共 14 张表 + 索引）。

校验表是否建全：

```bash
npm run worker:d1:query -- "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
```

应包含这 14 张表：

```
coach_reports  external_games  match_records  mistake_cards  password_reset_tokens
rate_limit_counters  schema_migrations  sessions  unlocked_badges  user_preferences
users  weekly_plan_items  weekly_reports  weekly_runs
```

> schema 用的是 `CREATE TABLE IF NOT EXISTS`，**不会给已有表加列**。改动已有表（`ALTER TABLE`
> 在 SQLite 没有 `IF NOT EXISTS`）必须写成 `cloudflare/migrations/NNNN_xxx.sql`，然后用：
>
> ```bash
> npm run worker:d1:migrate:delta -- --dry-run   # 预览待执行的增量迁移
> npm run worker:d1:migrate:delta                # 仅跑没跑过的迁移，并记录到 schema_migrations
> npm run worker:d1:migrate:delta -- --local     # 本地库
> ```
>
> 已有线上库升级时，先跑 `npm run worker:d1:migrate`（补齐 `mistake_cards` 等新表），再跑
> `npm run worker:d1:migrate:delta`（补齐 `users.lichess_username`、`user_preferences.weekly_email_enabled` 等新增列）。新库重复执行
> `migrate:delta` 会自动识别已有列并记录基线，不会报错。
>
> 规则见 `cloudflare/migrations/README.md`：一个文件一处改动、发布后不再修改、按文件名顺序执行一次。

---

## 3. 配置模型

报告按**用户语言**选择提供商：中文走 DeepSeek，英文走 Gemini（Gemini 的 OpenAI 兼容端点）。
非敏感参数已在 [wrangler.toml](../wrangler.toml) 的 `[vars]` 里：

```toml
LLM_BASE_URL_ZH = "https://api.deepseek.com/v1"
LLM_MODEL_ZH    = "deepseek-flash"
LLM_BASE_URL_EN = "https://generativelanguage.googleapis.com/v1beta/openai/"
LLM_MODEL_EN    = "gemini-3.8-flash"
LLM_TIMEOUT_MS  = "45000"
```

换模型只改这两组（也可以只配一种语言，另一种会回退到默认 `LLM_*` 提供商）。

写入 API Key（交互式，**不会回显**）：

```bash
npm run worker:secret:llm-key-zh   # DeepSeek 的 key
npm run worker:secret:llm-key-en   # Gemini 的 key
```

校验：

```bash
npm run worker:secret:list
# 应看到 LLM_API_KEY_EN / LLM_API_KEY_ZH
```

注意两点：

- **Key 和地址必须成对设置**。如果只设了 `LLM_API_KEY_EN` 而没设 `LLM_BASE_URL_EN`，英文报告会回退到内置默认地址
  （`https://api.openai.com/v1`），而不是中文那套 DeepSeek 地址——这是故意的，避免把一家的 key 发到另一家的端点。
- Gemini 的可用模型名会变，可先查一次：
  `curl -s -H "Authorization: Bearer $GEMINI_KEY" https://generativelanguage.googleapis.com/v1beta/openai/models`

> 没有 Key 时接口不会崩：生成接口返回 `503 LLM_NOT_CONFIGURED`，cron 只导入、不生成。

### 3.1 找回密码与周报邮件（可选）
找回密码与每周自动推送的教练周报摘要（`POST /api/user/weekly/email` 与周日 cron）都通过 Resend 发送（`shared/email.ts` 里只有一次 HTTP 调用，换供应商改这里即可）。无活跃对局且无待复习错题的"安静周"会自动跳过发信：

```bash
# 1) 在 resend.com 建 API Key，并在那边验证发信域名（需要 DNS 的 SPF/DKIM 记录）
# 2) 写入变量：key 是 secret，发件地址和站点域名是非敏感配置
npm run worker:secret:email-key        # 粘贴 Resend API Key
```

```toml
# wrangler.toml [vars]
EMAIL_FROM = "noreply@survivalos.app"
PUBLIC_ORIGIN = "https://chess.survivalos.app"
```

校验：

```bash
curl -s -X POST https://chess.survivalos.app/api/auth/forgot \
  -H 'content-type: application/json' -H 'x-requested-with: WizardChess' \
  -d '{"email":"你自己的邮箱"}'
# 已配置：202 {"ok":true}   未配置：503 {"error":"EMAIL_NOT_CONFIGURED"}
```

未配置时接口**明确返回 503**，而不是假装发信——这是有意的，否则用户永远收不到链接也没人知道。

---

## 4. 构建与部署

```bash
npm run build
npm run worker:deploy
```

预期：`Total Upload` 约 50–60 KiB（静态资源单独计），bindings 列表包含
`env.DB`、`env.ASSETS`、两个 rate limiter、四个 `[vars]`，以及一条自定义域路由：

```
Deployed wizard-chess-sanctum triggers
  https://chess.survivalos.app (custom domain)
```

**4.1 自定义域名（首次部署需要确认）**

`wrangler.toml` 已经配好：

```toml
[[routes]]
pattern = "chess.survivalos.app"
custom_domain = true
```

前提与检查：

- `survivalos.app` 这个 zone 必须和 Worker **在同一个 Cloudflare 账号**下（当前 NS 已指向
  Cloudflare，域名侧无需再改）。
- 部署后 Cloudflare 会自动创建 DNS 记录并签发证书，通常几分钟内生效。
- 校验：

  ```bash
  dig +short chess.survivalos.app
  # 应返回 Cloudflare 的 104.x / 172.x / 2606:4700:: 之一
  curl -sI https://chess.survivalos.app/api/auth/me
  ```

- 若报 `522` / `1016` 或证书未签发：到控制台确认 zone 状态为 Active、Universal SSL 已启用。
- 确认自定义域可用后，可以把 `workers_dev = false` 加到 `wrangler.toml` 并重新部署，只保留
  自定义域（在此之前 workers.dev 地址可作为排查用的备用入口）。
- 安全设置：SSL/TLS 用 **Full (strict)**、开启 Always Use HTTPS、Minimum TLS 1.2；
  **暂时不要开 Bot Fight Mode**，它会挑战 `curl` 这类非浏览器请求，导致下面第 5 步全部失败。
  HSTS 等全部验证通过后再开。

---

## 5. 上线冒烟（6 项，逐条打勾）

设一个变量方便复制：

```bash
BASE=https://chess.survivalos.app
```

**5.1 接口与数据库健康检查**

```bash
curl -s "$BASE/api/health"
# {"ok":true,"provider":"cloudflare_d1","db":"ok","llmConfigured":true,"emailConfigured":true,"schemaVersion":"0004_add_weekly_email_enabled",...}
curl -s "$BASE/api/auth/me"
# {"authenticated":false,"provider":"cloudflare_d1","user":null}
```

**5.2 前端能开**

浏览器打开 `$BASE`，应看到 3D 棋盘与中文 HUD。

**5.3 注册**

```bash
curl -s -c cookies.txt -H 'content-type: application/json' -H 'x-requested-with: WizardChess' \
  -d '{"username":"deploytest","email":"deploytest@example.com","password":"correct-horse-9"}' \
  "$BASE/api/auth/register"
# 201，返回 sessionToken 与 user
```

`cookies.txt` 会保存会话 Cookie，后续命令用 `-b cookies.txt`。

**5.4 绑定 chess.com 并同步**

```bash
curl -s -b cookies.txt -X PATCH -H 'content-type: application/json' -H 'x-requested-with: WizardChess' \
  -d '{"chessComUsername":"<你的 chess.com 用户名>"}' "$BASE/api/user/profile"

curl -s -b cookies.txt -X POST -H 'x-requested-with: WizardChess' -d '{}' \
  "$BASE/api/user/chesscom/sync"
# {"ok":true,"username":"...","months":[...],"requests":2,"fetched":N,"inserted":M,"skipped":K}
```

> 首次同步拉最近 2 个月；账号对局很多时这一步会慢一些。

**5.5 生成报告并打开页面**

```bash
curl -s -b cookies.txt -X POST -H 'content-type: application/json' -H 'x-requested-with: WizardChess' \
  -d '{}' "$BASE/api/user/weekly/generate" | head -c 300
# {"ok":true,"weekStart":...,"reportId":"...","model":"...","report":{...}}

curl -s -b cookies.txt "$BASE/api/user/weekly/longitudinal" | head -c 300
# {"weeks":[...],"summary":{...},"verification":{...}}
```

浏览器打开 `$BASE/report`：应显示五维能力雷达、趋势曲线、跨周习惯验证卡、本次生成的报告与训练计划。

**5.6 限流生效**

连续 11 次注册请求，第 11 次应为 `429`：

```bash
for i in $(seq 1 11); do
  curl -s -o /dev/null -w "%{http_code} " -H 'content-type: application/json' \
    -H 'x-requested-with: WizardChess' \
    -d "{\"username\":\"rl$i\",\"email\":\"rl$i@example.com\",\"password\":\"correct-horse-9\"}" \
    "$BASE/api/auth/register"
done
# 期望：前 10 个 4xx/2xx，最后一个是 429
```

---

## 6. 验证 cron（首次上线必做）

cron 是每周一次，等一周不现实。用临时高频 cron 验证一次线上执行，再改回去。

1. 临时修改 [wrangler.toml](../wrangler.toml)：

   ```toml
   crons = ["*/5 * * * *"]
   ```

2. `npm run worker:deploy`

3. 另开一个终端看日志：

   ```bash
   npm run worker:tail
   ```

4. 等 5 分钟内出现：

   ```
   [weekly-ingest] user=... fetched=... inserted=...
   [weekly-cron] generated user=... week=...
   [weekly-cron] summary {"users":1,"ingested":1,"generated":1,"skipped":0,"failed":0,"emailed":1,"emailSkipped":0,"generationEnabled":true}
   ```

5. **改回** `crons = ["0 18 * * SUN"]`，再 `npm run worker:deploy`。

> 星期几必须用 `SUN` 这类关键字。数字形式 `0 18 * * 0` 会被 API 拒绝
> （`invalid cron string: 0 18 * * 0`，code 10100），而且此时 Worker 已经部署成功、只有触发器失败，
> 很容易被忽略。

解读 summary：

| 现象 | 含义 |
| --- | --- |
| `users: 0` | 没有用户填 chess.com 用户名（`users.chesscom_username` 为空） |
| `generationEnabled: false` | 没配 `LLM_API_KEY`，只导入不生成 |
| `skipped: N` | 已有报告 / 已 delivered / 24 小时内失败过，跳过是正常的 |
| `failed: N` | 看日志里的 `generate failed` 原因（多半是模型 429/超时） |

> 只想验证逻辑而不碰线上：本地 `npm run worker:dev -- --test-scheduled`，然后
> `curl "http://127.0.0.1:8787/__scheduled?cron=0+18+*+*+0"`。

---

## 7. 数据核对

```bash
npm run worker:d1:query -- "SELECT user_id, week_start, status, attempts, last_error FROM weekly_runs ORDER BY updated_at DESC LIMIT 5"

npm run worker:d1:query -- "SELECT user_id, week_start, model, tokens_in, tokens_out FROM weekly_reports ORDER BY created_at DESC LIMIT 5"

npm run worker:d1:query -- "SELECT user_id, COUNT(*) AS games FROM external_games GROUP BY user_id"
```

建立基线的健康状态：每个用户每周恰好 1 条 `weekly_reports`、状态 `delivered`、`attempts` 为 0。

---

## 8. 回滚

- 查看历史部署：`npm run worker:deployments`
- 回滚到上一个版本：`npm run worker:rollback`（按提示确认；也可 `npm run worker:rollback -- <deployment-id>`）
- 代码层面：`git revert <sha>` → `npm run build` → `npm run worker:deploy`

D1 数据回滚要格外小心（会覆盖数据）：

```bash
npx wrangler d1 time-travel info wizard-chess-db
# 确认时间点后再执行 restore
```

---

## 9. 排障

| 现象 | 原因 / 处理 |
| --- | --- |
| 注册/登录 500，日志有 1102 或 CPU exceeded | 免费版 10ms CPU 不够 PBKDF2 100k 次；升级付费版 |
| `no such column: locale` | 库是旧 schema，未跑新迁移；重建库或手动 `ALTER TABLE user_preferences ADD COLUMN locale TEXT NOT NULL DEFAULT 'zh'` |
| `CHESSCOM_USER_NOT_FOUND` | 用户名拼错，或对方注销；检查 `users.chesscom_username` |
| chess.com 返回 403 | 请求没带 User-Agent；代码固定带了，若中间有代理改写则需排查 |
| 生成接口 502 `LLM_REQUEST_FAILED` | 模型 429/超时/Key 失效；`weekly_runs.last_error` 有原文 |
| 生成接口 502 `REPORT_INVALID` | 模型输出结构不合格；`issues` 数组会列出缺什么 |
| 429 且持续 | 触发了限流桶：auth 10/分钟/IP，账号级登录 5/15 分钟 |
| `/report` 打开是游戏页 | `[assets] not_found_handling` 被改掉，或部署的是旧 `dist` |
| cron 没触发 | `[triggers] crons` 未部署；确认 `npm run worker:dry-run` 输出里没有告警 |

---

## 10. 上线检查清单
- [ ] `npm run lint && npm test && npm run build && npm run worker:dry-run` 全绿
- [ ] Playwright E2E 回归通过（CI `e2e (ubuntu-latest)` 或本地 `npm run test:e2e`）
- [ ] `wrangler.toml` 的 `database_id` 已替换（不再是 `REPLACE_WITH_...`）
- [ ] `npm run worker:d1:migrate` 与 `npm run worker:d1:migrate:delta` 成功，14 张表及 `users.lichess_username` 齐全
- [ ] `LLM_API_KEY` 已写入（`npm run worker:secret:list` 可见）
- [ ] `npm run worker:deploy` 成功
- [ ] `chess.survivalos.app` 解析到 Cloudflare、证书有效（`curl -sI` 无证书错误）
- [ ] 冒烟 6 项全部通过（含 `/api/health`、`/api/user/weekly/longitudinal` 与 429 限流）
- [ ] 临时高频 cron 验证过线上执行，**并已改回每周**
- [ ] 至少一个真实用户完成「绑定 Chess.com / Lichess → 同步 → 生成 → `/report` 五维雷达可见」
- [ ] 记录了回滚命令和当前部署 id

---

## 11. 保护 main 分支（防止 CI 红了还合进去）

出现过一次：`01b689f` 在 CI 失败（依赖安装那步）的状态下直接进了 main，后面 4 个步骤全部跳过，
等于 9000 多行改动没跑过类型检查和测试。

### 步骤（网页版，约 2 分钟）

1. 打开 `https://github.com/Chris-zheng/sanctuary_chess/settings/branches`
2. 点 **Add branch protection rule**（如果已有 `main` 的规则就点 **Edit**）
3. **Branch name pattern** 填 `main`
4. 勾选 **Require status checks to pass before merging**
   - 勾选下面的 **Require branches to be up to date before merging**（即 strict）
   - 在搜索框里逐个添加这两个 check：`verify (ubuntu-latest)`、`verify (windows-latest)`
   - ⚠️ 如果搜索框是空的，说明 CI 还没在这个仓库跑过：先随便推一次触发 Actions，回来再添加
5. 勾选 **Do not allow bypassing the above settings**（等价于 `enforce_admins`）
   - 单人项目不想被自己约束，可以**不勾**；但那样保护只对协作者生效
6. 点 **Create**（或 **Save changes**）

### 步骤（命令行版，需要 `gh` 已登录且有 admin 权限）

```bash
gh auth status          # 确认已登录，且账号对仓库有 admin
gh api -X PATCH repos/Chris-zheng/sanctuary_chess/branches/main/protection \
  -f "required_status_checks[strict]=true" \
  -f "required_status_checks[contexts][]=verify (ubuntu-latest)" \
  -f "required_status_checks[contexts][]=verify (windows-latest)" \
  -f "enforce_admins=true" \
  -F "required_pull_request_reviews=null" \
  -F "restrictions=null"
```

### 验证是否生效

```bash
gh api repos/Chris-zheng/sanctuary_chess/branches/main/protection \
  --jq '{strict: .required_status_checks.strict, checks: .required_status_checks.contexts, admins: .enforce_admins.enabled}'
```

期望输出：

```
{"strict":true,"checks":["verify (ubuntu-latest)","verify (windows-latest)"],"admins":true}
```

再做一次真实验证：在 CI 未通过时尝试直接 `git push origin main`，应当被拒绝并提示
`protected branch hook declined` 或 `Required status check ... is expected`。

### 补必需检查（规则已建但列表为空时）

`protected=true` 不代表 CI 会拦。规则里的 `required_status_checks` 如果是个空数组，就只挡强推和删号，
红的构建照样能进 main。检查：

```bash
curl -s https://api.github.com/repos/Chris-zheng/sanctuary_chess/rulesets/<规则id> \
  | python -c "import json,sys; r=json.load(sys.stdin); print([x['parameters']['required_status_checks']['contexts'] for x in r['rules'] if x['type']=='required_status_checks'])"
# 期望 ['verify (ubuntu-latest)', 'verify (windows-latest)']，空列表 = 没配
```

补上（网页）：

1. `Settings → Rules → Rulesets` → 点开名字里带 `required_status_checks` 的那个
2. 找到 **Required status checks** → 点搜索框
3. 逐个选中 `verify (ubuntu-latest)`、`verify (windows-latest)`
   ⚠️ 搜不到说明该 check 近期没在这个仓库跑过；先推一次触发 Actions，再回来
4. **Save changes**

补上（API，需要带 admin 权限的 token）：

```bash
gh api -X PUT repos/Chris-zheng/sanctuary_chess/rulesets/<规则id> --input - <<'JSON'
{
  "rules": [{
    "type": "required_status_checks",
    "parameters": {
      "strict_required_status_checks_policy": true,
      "required_status_checks": [
        { "context": "verify (ubuntu-latest)" },
        { "context": "verify (windows-latest)" }
      ]
    }
  }]
}
JSON
```

> `e2e (ubuntu-latest)` 目前**不**设为必需：浏览器测试偶发不稳，强制它会促使人绕过保护。
> 先观察一段时间再决定。

### 如果设置完发现没生效

不需要登录也能看出来（仓库是公开的）：

```bash
curl -s https://api.github.com/repos/Chris-zheng/sanctuary_chess/branches/main | grep -o '"protected":[a-z]*'
# 期望 "protected":true
```

如果仍是 `false`，先看规则到底挂在哪个分支上——这一步能直接指认原因：

```bash
# 列出所有 ruleset 的 id / 名称 / 是否生效
curl -s https://api.github.com/repos/Chris-zheng/sanctuary_chess/rulesets | grep -E '"(id|name|enforcement)"'

# 逐个看它匹配的分支（把 <id> 换成上面的 id）
curl -s https://api.github.com/repos/Chris-zheng/sanctuary_chess/rulesets/<id> \
  | grep -A3 '"ref_name"'
```

**真实案例（2026-12）**：建了两个 ruleset，`enforcement: active`，但 `include refs` 是
`refs/heads/rule#1` —— 也就是规则被挂到了一个叫 `rule#1` 的分支上（把规则名填进了目标分支）。
`main` 因此完全没被保护，而界面上看起来"已经配置好了"。

正确做法：编辑该 ruleset → **Target branches** 里删掉 `rule#1`，改成 `main`
（或直接选 "Include default branch"）→ Save。两个 ruleset 都要改，或者合并成一个。

按这三个原因排查（按实际踩到的顺序）：

1. **目标分支选错**。规则名/pattern 必须是 `main`（不是 `master`，不是规则名，也不能空着）；用
   Rulesets 时 Target 要包含 **Default branch**，且 Enforcement status 必须是 **Active**——选成
   `Disabled` 或 `Evaluate` 都不会拦截推送。
2. **规则没保存**。新版界面是两步：先 `Create ruleset`，配置完还要点一次 **Create**；经典界面是
   `Add rule` → 填完点 **Create**。只填不点等于没做。
3. **两个入口混了**。`Settings → Branches` 是经典保护，`Settings → Rules → Rulesets` 是新机制；
   在其中一个里看到"已配置"，不代表另一个生效。公开 API 能分别查：

```bash
# 经典保护（需登录，未登录返回 401 属正常）
gh api repos/Chris-zheng/sanctuary_chess/branches/main/protection

# Rulesets（公开可查，空数组 = 没有）
curl -s https://api.github.com/repos/Chris-zheng/sanctuary_chess/rulesets | head -c 200

# 实际作用于 main 的规则（公开可查，空数组 = 没有任何规则在拦）
curl -s https://api.github.com/repos/Chris-zheng/sanctuary_chess/rules/branches/main | head -c 200
```

### 如果不想要了

```bash
gh api -X DELETE repos/Chris-zheng/sanctuary_chess/branches/main/protection
```

或在网页上删除该 rule。

> `enforce_admins=true` 的副作用：**你自己**也不能直接推 main，所有改动都要走 PR（或临时关掉保护）。
> 单人开发觉得麻烦，可以只开 "Require status checks" 而把 admins 放行，靠推送后看一眼 Actions 兜底——
> 这次的失败就是这么发现的。
