# 阶段独立会话升级工作记录（会话执行已接入；页面嵌入冒烟失败已回滚，待诊断）

> 历史记录：本文保留当时的排障和安全设计背景。文中提到的根目录阶段会话实验原型及其专属测试后来已清理，不能视为当前插件实现；当前代码以 `src/host/` 为准。

## 已核实

- 普通 DSH Session 可由 `sessionController.create({cwd})` 创建，`prompt` 是接收确认而不是执行完成；`cancel` 只请求终止当前 turn。
- `agent.model.select` 是会话本地模型选择，不应使用会连带保存全局默认值的 `sessionController.selectModel` 实现阶段隔离。
- 人工问答要求普通会话，不适合使用受限制的 subagent 代替。
- 各阶段若共享工作目录，只隔离对话上下文，不隔离文件系统；阶段批准需要绑定文件内容哈希和版本，在交接及提交前重新核验。
- 安装版工作台已按阶段创建真实 DSH 会话（`src/host/stage-session-controller.js`）。2026-12-06 曾把嵌入原生会话（`src/client/embedded-session.part.js`）接入构建，用户手动冒烟时整个 DSH GUI 冻结；已停用插件并按方案 R1 回滚渲染点（恢复只读 StageTranscript 与跳转兜底），重建产物与 HEAD 一致。嵌入失败根因已确诊：retain 在 `list.subscribe` 回调内同步重入（service.ts `retainScope`→`publishRetention`→`list.set` 同步通知列表订阅者）→ 栈溢出冻结整个 GUI；已修正（retain 移出列表回调，仅在普通 effect 内 retain），并以**默认只读＋显式「嵌入原生会话」开关**灰度重新接入。根目录实验草稿仍未接入生产。
- 2026-12-06 热修：`transcript()` 调用 `sessionController.events` 漏传 AbortSignal，核心 `usingObservation` 无条件 `signal.throwIfAborted()` 抛 TypeError（回滚后 StageTranscript 加载冒烟会话时必现）。已补默认 signal 并传入；`tests/stage-session-controller.test.mjs` 的 events mock 加固为校验 signal（与 prompt/state mock 一致）。controller 测试 15/15 通过，全套 144/145（唯一失败仍为既有 session-stop 草稿测试）。`Workspace.attachSession` 已核实存在于官方接口，重启路径无需改动。
- 2026-12-06 修订实现（AIPlan/研发工作台会话交互修订方案.md，路径1＋2）：① 工作台 input-required 醒目横幅＋一键 openSession，返回页面时经 session/state 自动检测等待态；② 会话面板新增「研发工作台」节（conversation.session.panel.section，order 150），经只读反查 session/locate 绑定阶段会话，显示阶段/状态＋回到工作台按钮；不碰工厂嵌入/retain。新增 findAttemptBySession 只读反查（加锁、有界、复用安全助手）。build/check 通过；测试 148 项 147 过（唯一失败仍为既有 session-stop 草稿）。真实页面冒烟待执行（B1–B6 未验证）。面板红点 indicator、嵌入重试、preset 隔离均不在本次范围。
- 2026-12-06 对账失败补偿：`wait` 对账新增——请求 turn 以 aborted/error/blocked/interrupted/forked/max-tokens 结束时把 attempt 判为 failed（终态），`collectSession` 据此清除会话卡并提示可重跑；未知 reason 仍 fail-closed 保持 uncertain。修复"异常结束永久卡 started/uncertain、无法重跑"的缺口。测试 151 项 150 过（唯一失败仍为既有 session-stop 草稿）。当前项目卡住的阶段1 attempt（会话 bba376f7，0 token、空响应）已手动重置为 failed。

## 当前开发文件

- `session-transition.js`：不依赖 DSH 的阶段顺序和审批状态草稿。
- `session-bindings.js`：项目内版本化状态存储草稿；不负责 DSH 会话。
- `artifact-review.js`：项目内文档快照和 SHA-256 校验草稿；不能替代提交时重验。
- `session-turn.js` / `session-stop.js`：按 requestId 对账与停止确认草稿；事件终态经 flush 后复验，不将停止请求等同停止成功。目标 turn 的原子取消 fence 仍无已验证 DSH 适配器，因此不可用于真实阶段控制。既有测试失败：`session-stop.test.mjs` 的 "aborted turn requires flush and an identical terminal event" 期望 endSeq 4、实现返回 5；与嵌入会话改动无关，超出当前方案范围，未修复。
- `session-handoff.js` / `review-authorization.js`：实验性的审阅快照复验和交接包构造，文件或状态改变则拒绝。Node 测试已将文件状态记录串联，但尚未接入真实人工 UI，不能单独当作授权。
- `session-admission.js`：实验性的会话、阶段、工作目录、预设摘要和操作生命周期协调器；实际宿主尚不能提供所有必需的同步可信证明，禁止装配为已实现边界。
- `stage-policy.js`：实验性的 fail-closed 规则，要求宿主提供可信工具身份和受约束路径的证明；现有 guard 仅提供工具名称，未接入可证明身份的路径，不能认为已提供强制隔离。
- `session-reservation.js`、`reservation-journal.js` 和 `session-creation.js`：会话身份/预设预留、持久屏障、幂等创建及恢复对账的抽象协议草稿。持久化屏障结束后会重新检查预设和会话身份，但检查与绑定仍非单一事务。`dsh-session-adapter.js` 已按 DSH 接口实现，但只在 fake ctx 和临时项目测试，尚未连接真实 DSH，不能用于生产。
- `session-handoff-roundtrip.test.mjs`：模拟审批摘要后文件变化不能交接。此测试仍为纯模块组合，不代表与 DSH 真正的人工审批已连接。
- `src/client/embedded-session.part.js`：根因①已确诊并修正——retain 移出 `list.subscribe` 回调，仅在普通 effect 内 retain（conversation facet、AbortSignal、blank 门禁、兜底）；已重新接入构建，由阶段视图「嵌入原生会话」开关灰度（默认只读）。根因②（root-scoped 面板直渲工厂的渲染位契约）仍未页面验证，作为备选：若灰度仍异常，改用内置两层 session-scoped 子 slot 结构（sidebar-chat proven）。DevTools 灰度冒烟见 SMOKE-TEST C1–C5。灰度首测白屏，报错 `cannot get property "sessions" without inject`——确诊为客户端 `inject` 漏 `'sessions'`（回滚时移除、重接入嵌入时未补回），**非渲染位问题**；已在 build.mjs inject 补回 `'sessions'` 修复。渲染位契约（根因②）已确诊：补 inject 后重测报 React #130（元素类型 undefined）——ui-renderer `standardKit` 仅当 entry 注册声明非 root 子槽时才下发 `SessionProvider`/`renderSlot`，main 注册无 children → SessionProvider 为 undefined。已按内置 sidebar-chat **两层结构**修复：main 注册声明 session 作用域子槽 `workbench.stage.conversation`（inject openWorkspace），`StageConversationPanel` 在该子槽内按内置公式计算 phase/hero 并渲染 `conversation.content` 工厂；组件对 SessionProvider/renderSlot 加 typeof 守卫防 #130。build/check 通过，测试 150/1（既有失败）。2026-12-06 用户完整重启客户端后实测：**原生会话嵌入成功渲染**（C2 通过），三轮根因修复全部生效；发消息/审批/停止等交互（C3–C5）与 A2 分栏待后续确认。
- 2026-12-06 精简（用户确认五项全删）：工作台回归"工作流管理＋内嵌对话"。删除 embed 开关/只读 StageTranscript/「在 DSH 中打开」跳转按钮/input-required 横幅/DSH 会话状态卡 sessionCard/会话面板「研发工作台」节（路径1/2）。阶段页面恒左右分栏：左工作流管理独立滚动，右恒嵌入原生聊天（未启动显示占位）。后台对账保留：collectSession 轮询捕获结果→docs→review；mount effect 对 started attempt 自动恢复 collectSession（取代手动查询）；input-required 改为 continue 持续轮询（用户在嵌入聊天原生处理审批/提问后会话继续）；failed 清 sessionJob 使 start 可重跑；sessionJob 仅用于 start 门控不再渲染。删除 resumeSession/cancelSession（按钮已删）、session-panel.part.js、session-transcript.part.js。Host session/locate op 与 findAttemptBySession 保留但已无前端调用（无害）。两层嵌入机制/安全 retain/高度链零改动。A2 高度链已修（ProjectPanel height:100% 确定＋OFF flexShrink:0＋容器 minHeight:0）。
- 2026-12-07 工作流重构（用户确认，本地模式选 A）：① 竖向阶段栏——三栏 [rail ~140px | 工作流内容 flex:1 内滚 | 嵌入聊天 flex:1]，高度链保持。② 彻底移除输入簇（需求文本框/策划上传/拖拽区/使用示例文档/各阶段开始按钮/readMd/uploader）；素材一律经聊天 composer 提供。③ 进入未锁定 DSH 阶段自动 session/prepare：幂等复用 attempt，无则 create＋agent.model.select＋agent.inject 注入 buildStageContext（阶段约束＋前序批准文档＋素材经聊天提示），零 prompt/零 turn；失败 fail-closed 标 failed 不伪造。④ 左列「保存本阶段结果」→session/latest 读最新 assistant 正文→校验非空→docs[j]→review→persistWorkflow(next)。⑤ collectSession 自动轮询/startSession/start 移除；reviseCurrentPlan 改为引导聊天；sessionJob 门控防重复 prepare；jobCard/generate 机器保留不触发。Host 新增 prepare/latest op＋4 测试（零 turn/幂等/fail-closed/latest）。保留 locate/findAttemptBySession（无害）。两层嵌入/安全 retain/高度链零破坏。
- `src/client/session-transcript.part.js`：曾在嵌入接入时删除，回滚后已恢复并重新接入构建；Host `session/transcript` 操作保留。
- `src/client/interaction.part.js`：曾保留未接入草稿，现已清理；完整嵌入会话由原生 composer 接管。
- 对应 Node 单测只覆盖状态转换、文件快照和事件样本，不证明真实会话、权限、停止或 GUI。

## 不可降低的安全边界

1. 每个阶段使用不同 sessionId，状态绑定和新会话创建中断后必须幂等对账，不重复生成和不转错会话。
2. 阶段会话可从 DSH 原生入口访问。工作台中的禁用按钮不能作为强制门禁；需验证宿主拦截的创建、恢复、热加载、关闭插件和外部入口。禁止把提示词称为安全隔离。
3. 阶段 1/3 的读取、阶段 2 的改码及阶段 4 的提交具不同授权：Agent 范围 allowlist/guard 需要覆盖直接和间接工具；实际沙箱受当前会话策略控制，不自动授予更高权限。缺失必要守卫时不得执行对应操作。
4. 审批必须绑定用户实际审核的内容／文件版本与摘要，而非任意字符串；上游返工使下游审阅与批准失效，重新打开时明确交接新版本，不能把旧上下文误认为新批准。
5. 停止命令只是请求；必须根据真实 Session 事件确认 turn 结束与工具清理，异常/断线/重启标记未知并可恢复，不能将 aborted、error 当作完成。
6. 独立会话可多轮提问与继续；不可把任务自动生成一次文本冒充会话，也不能将 Session 操作与状态文件的两个写入视作一个原子事务。

## 必须先完成的架构选择

阶段会话在 DSH 原生聊天中可继续交互，而项目级工作流状态是另一份存储。不能假设它们的操作原子提交；应先实现 `reserved → created → active → review` 的可恢复协议：先将确定的 sessionId 和配置快照写入预留状态并 flush，再创建同 ID Session，若中断则通过 sessionQuery 精确对账，不使用可能重新分配 ID 的 blank-session 复用。不能通过不受控的客户端直接绑定任意现有 Session。

对直接从侧栏输入的消息，必须在 `agent/pre-step` 做阶段状态与项目身份校验，并在 Tool 具体执行处再次检查阶段许可与当前项目工作目录；所有监听和 Agent 生命周期须覆盖创建、冷恢复、热重载与卸载。工具作用域、长寿命终端、后台任务、子代理、PTC 均需列入实际能力验证。插件停止时应阻断或安全终止受影响会话，不能仅卸载守卫。

会话可继续不代表可改写已审批结果：审批绑定产物完整快照及校验值，后续写入或返工时拒绝沿用旧审批。不同阶段仅共享明确审阅通过的交接内容；不得自动将全量聊天历史继承到其他阶段。

## 尚待实现

- 安全的会话创建预留、持久绑定、恢复对账与失败补偿；防止从原生会话入口跳过门禁。
- 每阶段的 Agent 范围能力和实际沙箱校验，以及卸载/重载时的 fail-closed。当前适配器未安装模型选择通知，尚未验证 preset revision、作用域或被切换后的门禁；直接 Agent create 也未自动加入 Workspace 侧栏。
- 基于 session 的问答、继续、停止和观察；按已批准产物构造交接并验证版本。
- 工作台嵌入原生会话：首次接入冒烟失败（GUI 冻结）已回滚；需先取证诊断、改用内置两层 slot 结构重试，冒烟（发送、审批、停止、切换重绑、刷新恢复）通过前不得标记完成。跳转兜底与只读记录保持可用。迁移原型数据时不误称已批准。
- 使用临时项目 + 可控模型/工具进行完整四阶段重启恢复和取消、越权及竞态测试，随后安装并进行真实页面验证。
