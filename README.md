# 梗雷达

手机端：<https://yang772956-cpu.github.io/gengradar/>

每天 09:00 和 21:00（Asia/Shanghai）自动扫描公开热榜和网页，
由独立的新会话核实并更新 `data/feed.json`，然后推送新条目。

## 手机使用

- 用安卓 Chrome 打开上面的链接。
- 点菜单里的“添加到主屏幕”，或者页面右上角出现“安装”时点它。
- 首页 `push.html` 里写了 ntfy 推送订阅步骤（主题在 `data/push.json`）。
- 网页有搜索、筛选、复制文案、系统分享、离线缓存（PWA）。

## 数据

- `data/feed.json`：站点显示的数据（`channels[].items[]`）。
- `state/seen.json`：去重表（本地，不上传）。
- `state/notified.json`：已推送 id，防止重复推送（本地，不上传）。
- `data/push.json`：ntfy 主题与服务器（勿发到群里）。

## 自动任务

DSH 定时任务每天早上 09:00 和晚上 21:00 拉起一个新的独立会话，
提示它读取 `RUNBOOK.md` 并执行：
公开热榜扫描 → 搜索核实（最多 4 次）→ 最多 3 条新梗 → 校验 → GitHub API 发布 →
等公网生效 → ntfy 推送。

没有可靠新梗就只记录检查时间，不会硬凑或重复推送。

## 本地工具

```
python tools/scan_hot.py         # 扫公开热榜，写 state/candidates-*.json
python tools/validate_feed.py    # 发布前校验
python tools/publish.py --message "feed: ..." --notify
python tools/publish.py --test-notify
```

GitHub 凭据使用 Windows 凭据管理器里的已有条目，不会写进仓库；`tools/` 和 `state/` 不会上传到公开站点。

## 以后扩展

`feed.json` 的 `channels` 是数组；以后可以加“AI 圈 / 游戏 / 科技”等频道。
共用同一套验证、发布和推送流程即可。网页目前先展示全部 items，扩展频道时再加筛选 UI。

## 已知限制

- “最新梗”没有官方完整榜单，靠公开热榜 + 搜索 + 2 个来源交叉验证，偶尔会晚半天到一两天。
- 抖音站内部分内容需要登录或 App 才能完整查看；只引用公开可访问的来源，不绕过登录/风控。
- AI 概述可能有误，每张卡都保留原始来源链接；核对来源为准。
