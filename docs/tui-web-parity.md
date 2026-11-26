# TUI／Web 功能对齐报告（Web 0.1.4）

## 结论与范围

本轮对比 TUI 当前工作树的 0.12.12–0.12.14 用户交互，补齐 Web 的主要缺口：
即时 Working 分组、原生异步任务工作区、独立子会话观察及草稿、会话生命周期控制、
Changes 搜索／刷新，以及带参数的斜线命令错拼提示。

只修改 `minicore-web`；不修改、重建或提交相邻 TUI／Host 的开发中变更。
沿用原生 WSS、普通 ES modules 和已有 Markdown／弹层／输入模型，不引入框架、
第二调度器、浏览器业务重试或兼容协议。

## 可复核基线

| 项目 | 对比时的真实状态 |
| --- | --- |
| TUI | `dev` HEAD 与 `origin/dev` 均为 `7d1a70a20e0a6748e2ecf6ccecaadf7dcef1a8ef`；本地有未提交的新功能，工作树版本为 0.12.14。不能把这些变更当作已发布协议。 |
| Web | 干净的 `dev`，起点 `2ba2b9b`，已有三个本地未推送提交；本轮保留其顺序与内容。版本从 0.1.3 更新到 0.1.4。 |
| Host | 固定 0.12.11／SPEC 4.11.6，提交 `6badd94e91a8e1ebf6aa04d67dd6e34898ad79cb`。真实 WSS 已证实该版本存在所需委派元数据，无需改后端。 |

TUI `CHANGELOG.md`、`docs/ui-spec.md`、工作树中的会话／任务／输入实现用于比较 UI 逻辑；
Host 匹配版本的公开 SPEC 用于确认协议。没有用相邻 Host 开发分支的内部实现替代公开契约；
TUI 侧是代码／文档比对，不声称运行过该脏工作树的 TUI 二进制。

## 对齐矩阵

| 能力 | 对比发现 | 本轮结果及入口 |
| --- | --- | --- |
| 流式工作分组 | 原 Web 主要在收尾后折叠，缺少第一步起的统一实时摘要 | 第一段 thinking／text／tool 即形成 Working；用户 steer 开新 run，Agent 输入不拆 run。收尾为 Worked，最终正文在外、最终 reasoning 在组内；查找可展开命中内容。 |
| 流式性能与诊断 | 折叠不能破坏增量 Markdown，或遮住 partial／recovery／失败信息 | 主对话与子预览共享增量 Markdown；复用稳定节点，闭合组不挂载隐藏正文。摘要有界，部分／恢复提示仍可见，仅真实当前 thinking／tool 显示运行 spinner。 |
| 原生委派关联 | 既有 live 工具／历史投影会丢失 `delegations` | 保留工具状态、完成事件与绑定消息的原生关联，并合并实际输入及收尾事实；不用 JSON 解析、最近回答或空闲状态推测任务。 |
| 任务身份与结果 | 复用同一 child 或裸 ToolCallId 不能混为同一任务 | Host／incarnation、parent、origin Turn／ToolCall、child、首个 task message 共同标识任务；原生 completion 才收尾，取消不当作失败。 |
| Async Tasks | 原 Web 没有独立任务工作区 | 菜单、`/tasks`、`/children` 和 Activity 入口；搜索／状态排序、宽屏两栏、手机列表／详情切换、真实子会话预览及 Earlier／Newer。 |
| 子任务消息 | 主草稿与子草稿、迟到确认和重排可能串目标 | 每个完整 child 地址有独立版本化草稿；Steer／Follow-up 捕获原目标；任务未知受理项只在 Tasks 内处理，不进入父 composer 的 Edit instead，也不调用父草稿的确认清理。 |
| 只读与未知受理 | 不能因为 UI 可以编辑，就推定有写权限或消息未到达 | 只读可留本地草稿但不能发送；未知受理保留正文并警告，显式重发仍用原目标，更新后的草稿不被旧确认清掉。旧 Host／incarnation 的未确认消息有独立原地址入口，可复制／丢弃，不能自动改投新实例。 |
| 任务导航与正文保真 | 不能为了隐藏内部 JSON 而丢失来源／结果 | 派发工具有 Inspect task；详情可 Go to dispatch、Open child Session、Copy task result；完整子会话可沿原生 Parent session 返回。仅可靠关联的完成通知紧凑显示，Show message／Copy／Copy source／Find／export 保留原文。 |
| 生命周期控制 | 原 Web 仅有显式 Resume 等部分操作 | 独立 Pause／Resume、Load／Unload、Close／Delete；菜单和确认固定原目标；Unload 等待 execution／save ownership／交互／压缩收尾；Close 须确认且不删历史，不将 receipt 当完成。 |
| Changes | 缺少路径过滤，详情刷新可能被同路径旧请求覆盖 | 搜索已加载路径；列表和 diff 均可 Refresh；保留有效选择，消失则返回列表；关闭／返回／刷新后拒绝迟到旧读；固定原 Session。 |
| 命令拼写 | `/reanme 标题` 等带参数错拼会直接作为提示词发送 | 单行近似命令先提示候选并保留草稿，不自动纠正或执行；路径、非近似句子和多行提示词仍按原文处理。 |
| 已有原生行为 | 0.1.3 已有原目标 Resume、native retry、完整工具身份、Agent 队列来源保护等 | 保留实现并回归，不重复造调度或回退协议。CJK 全角标点旁加粗原已支持，增加回归保护代码区字面内容。 |

主要实现：`web/core.js`、`conversation.js`、`host-state.js`、`host-app.js`、
`tasks-state.js`、`task-observation.js`、`tasks.js`、`sessions.js`、`main.js`。
静态缓存、About、包版本及设计契约同步到 0.1.4。

## 有意保留的边界

1. **不是全局任务注册表。** 列表结合原生会话状态和已加载父历史。更早历史未加载会提示；
   没有原生关联的旧记录不会被猜成任务。Go to dispatch 只定位实际已加载的原始调用，
   缺失时提示先加载更早历史，不猜 history cursor。
2. **不虚构已释放的正文。** memory 子会话若已被 Host 释放且从未被当前预览观察到，
   显示不可用；本轮未增加所有子会话的常驻订阅或独立持久化转录缓存。观察失败明确展示，
   之前观察到的内容会标明非新鲜 canonical 结果。
3. **草稿寿命明确。** Tasks 草稿保存在当前标签页内存，不承诺刷新页面后恢复；
   面板内切换任务、关闭后重开和迟到确认都不串草稿。草稿按完整 Host incarnation 隔离，
   不自动迁移至新 Host 实例；旧实例的未确认消息仍可查看／复制／丢弃。
   父草稿沿用现有本地持久化。
   面板预览不改变父阅读位置；显式完整会话导航仍使用原有历史窗口，不新增跨会话滚动缓存。
4. **浏览器不照搬终端按键／外观。** 保留响应式弹层、触控和 IME 交互；
   不占用浏览器 Ctrl+B，不引入 TUI 专用终端框架、全屏启动参数或终端文件编辑器。
5. **后端开发中行为不在本轮。** 不引入“任何错误都重试”、部分输出后的自动重试、
   byte-zero 新 attempt 推断、取消 failure-pause、合并多条 Agent 输入为一 Turn、
   provider SSE 兼容或 compaction 策略调整。它们属于另行发布和验证的 Host 契约，
   Web 继续按固定 Host 的实际行为显示和操作。
6. **本地交付，不是发布。** 没有推送、打 tag、部署、重启生产 Host 或修改数据根目录。

## 验证

环境：Node 24.15.0／npm 11.12.1；固定 Host 的忽略目录 checkout 干净，测试明确使用
`.cache/host/target/debug/minicore-host`。模型 SSE 由本地 fixture 控制；Host owners、
TLS／认证 WSS、文件系统、工具与 Chromium 事件均真实。fixture 结束后清理其进程及临时数据。

| 检查 | 起点 | 合并后实际结果 |
| --- | --- | --- |
| `npm run check` | 42 个模块 | 57 个 JavaScript 模块及相对导入通过 |
| `npm test` | 177 项 | 272 项通过，0 失败／跳过／取消 |
| `MINICORE_HOST_BIN="$PWD/.cache/host/target/debug/minicore-host" npm run test:integration` | 12 项 | 14 项真实 WSS 集成通过 |
| 同一 Host 环境变量下 `npm run test:browser` | 12 项 | 15 项 Chromium 场景通过，含 Tasks 桌面／手机、只读、原目标消息、父草稿恢复、控制与 diff |
| `npm run build` | 本轮基线未运行构建 | 0.1.4 静态产物构建成功，包含新任务模块和样式 |
| `npm audit` | — | 0 vulnerabilities，无新增依赖 |
| `git diff --check` | — | 通过 |

关键回归先暴露了委派关联丢失、canonical 历史覆盖 live 收尾事实、子任务闭合组遮蔽恢复提示，
以及实际 Host 在 Turn 空闲后仍保存的卸载前提。独立复核又覆盖了旧 incarnation 未确认消息、
在途工具读的新状态、历史失败但基线输出可读、非空失败刷新和 live 到达期间的失败分页；
对应观察读取独立收尾，保留原目标与非 canonical 内容标记，不重放业务消息。修复后保留断言。已有浏览器内容断言通过显式
展开新分组及等待实际渲染完成适配，没有删除原始内容、工具身份、错误或精确复制的检查。

本地自动化截图（被 `.gitignore` 排除）：

- `test-results/tui-parity-tasks-desktop.png`
- `test-results/tui-parity-tasks-mobile.png`
- `test-results/tui-parity-controls-diff-desktop.png`

截图不代表人工逐像素验收。未验证 Safari／真机 IME、真实外部模型服务、新版未发布 Host
或远程 CI。所有 Agent 工具请求均显式选择 `cus-resp/gpt-6.1-terra` 与 `max` reasoning；
这是请求设置，不是独立运行时证明。
