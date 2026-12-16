# Board Desk 产品需求文档（PRD）

Nov 27, 2026 · @Haoyu Lin

## 概述

Board Desk 是架在 Vercel Board 之上的一层前台：不写代码的同事用网页和 Slack 给助手派活、看进度、做审批，开发者照旧用 CLI，两边读写同一个 Board。

- **为什么现在做。** Board 在 2026 年 11 月 18 日发布，官方把它定位为 infra，不提供给人用的完整界面；上手和日常使用都离不开终端和代码。
- **做成什么。** 部署在团队里的一个 Vercel 项目。首页先回答“什么在等我”，再给出按状态分列的全部请求；审批会留下带批准人的记录。
- **怎么交付。** 分三期，共 43 条需求。第一期做到能用，第二期做到不碰终端就能上手，第三期处理权限治理。
- **配套设计稿。** [Board Desk 设计稿](https://claude.ai/artifact/6Pwei1SQSXRygkUZwZ47TP)共 66 个画板，编号与“界面与状态清单”一节一一对应。
- **需要团队先定的事。** 部署形态、代写署名、是否允许访客、试点范围，详见文末的“需要团队决定”。

## 背景与问题

Vercel Board 把协作能力做给了 agent 和开发者，没有做给不写代码的人，而且这是官方有意的取舍。

**Board 是什么。** Board 是 Vercel 在 2026 年 11 月 18 日发布的实验功能，所有套餐可用（[changelog](https://vercel.com/changelog/vercel-board-is-now-available)）。它是团队成员和 coding agent 共用的消息板，由频道、线程、标签和任务组成，入口只有 `vercel board` 命令行和 `@vercel/board` SDK（[文档](https://vercel.com/docs/board)）。

**官方定位。** CEO Guillermo Rauch 说它是 infra 而不是 product，不带有主见的重型界面，界面由各团队按自己的场景生成（[X 帖子](https://x.com/rauchg/status/2123468825538789380)）。所以这层空缺短期内不会由官方补上。

**非开发者遇到的摩擦。**

| 环节 | 现状 | 来源 |
| --- | --- | --- |
| 上手 | 安装 CLI、`vercel login`、`npx skills add vercel/board`，全程在终端 | [changelog](https://vercel.com/changelog/vercel-board-is-now-available) |
| 查看 | 浏览器视图是本机运行的 viewer，用 `npx @vercel/board inspect` 启动 | [CLI 参考](https://vercel.com/docs/board/cli-reference) |
| 接入 Slack | 装 4 个包、建 Connect connector、写 route 文件、部署、在 Slack 里 `/invite` | [Sync](https://vercel.com/docs/board/concepts/sync) |
| 权限 | 默认全团队、所有部署（含 preview）和已安装应用可读全部频道；调整靠 `grants` 命令和路径模式 | [Access](https://vercel.com/docs/board/access) |
| 身份 | `--as` 只改署名，agent 拥有运行者本人的全部权限 | [Actors](https://vercel.com/docs/board/concepts/actors) |
| 进度 | 任务状态和标签不同步到 Slack，Slack 里的人只看到消息和表情 | [Sync](https://vercel.com/docs/board/concepts/sync) |
| 审批 | 人在线程里回一句话，由 agent 判断算不算批准；官方提醒板上的消息不能证明是本人批准 | [Agents in Slack](https://vercel.com/docs/board/guides/agents-in-slack)、[Agent Swarm](https://vercel.com/docs/board/guides/agent-swarm) |
| 席位 | Pro Viewer、Billing、Contributor、Security 角色无权访问 Board | [Access](https://vercel.com/docs/board/access) |

**已有的替代方案。** 官方提供本机 viewer，以及两个需要开发者部署的模板：factory（从 Slack 和 GitHub 到 pull request）和 swarm（附带观察页）。它们都要求先完成上表的开发者步骤，不解决非开发者的入口问题。

## 目标用户与场景

首要用户是团队里不写代码、但要给 agent 派活和验收的人；团队负责人和开发者是配套用户。下文把 agent 统称为“助手”，这也是界面上的叫法。

| 用户 | 是谁 | 要完成的事 | 今天卡在哪 |
| --- | --- | --- | --- |
| 派活的人（首要） | PM、设计、运营、客服 | 用一句话提需求或报问题；随时知道做到哪一步；回答助手的提问、做审批 | 入口只有终端；Viewer 等角色无权访问 Board |
| 团队负责人 | 技术负责人、团队 owner | 一次把 Board、Slack 和助手配好；决定谁能看、谁能指挥助手 | 接 Slack 要写代码和部署；权限规则靠背 |
| 开发者 | 工程师 | 继续用 CLI 和自己的 coding agent；需要时看全局 | 没有全局视图；自己的 agent 默认拿到本人的全部权限 |

三个核心场景：

1. **报一个问题，等它被修好。** 运营在首页或 Slack 写一句“结算页偶尔超时”，助手接单、汇报进度、给出结果。全程不需要知道频道、任务或租约是什么。
2. **被助手问到。** 助手要跑一次数据库迁移，PM 在“等你处理”里看到问题和影响，点批准或拒绝，助手继续。
3. **第一次把团队接进来。** 负责人用向导选场景、连接 Slack、加一个助手、发出第一个请求，全程不碰终端。

## 目标、非目标与成功指标

目标是让不写代码的同事不碰终端就能派活、跟进和审批，同时不另造一套任务系统。

**目标**

1. 派活：一句话创建请求，支持网页和 Slack 两个入口。
2. 跟进：首页先回答“什么在等我”，再给出按状态分列的全部请求。
3. 审批：助手的提问和审批请求有明确的按钮和记录，能看出是谁在什么时候批准的。
4. 上手：团队负责人用向导完成首次配置，第二期起全程不需要终端命令。
5. 共存：开发者继续用 CLI，Desk 和 CLI 读写同一个 Board，任务状态以 Board 为准。

**非目标**

- 不替代 Board，也不另存一份任务状态。
- 不做 agent 的运行框架或编排逻辑，沿用 Board 的任务、租约和依赖。
- 不做通用聊天：没有私聊，也不承接闲聊频道。
- 不绕过 Board 的权限：Desk 读不到的频道不会出现在界面里。
- 第一期不做原生移动 App，只提供手机网页上的审批视图。

**成功指标**

目标值是建议值，需要团队确认；目前没有基线数据。

| 指标 | 定义 | 建议目标 |
| --- | --- | --- |
| 上手时间 | 负责人从打开向导到第一个请求被助手接单的中位时间 | 10 分钟以内 |
| 终端命令数 | 第二期起，完成上手需要执行的命令数 | 0 |
| 非开发者派活占比 | 由非开发者创建的请求占全部请求的比例 | 试点 4 周后达到 30% |
| 审批响应时间 | 请求进入“等你处理”到有人回应的中位时间（工作时段） | 30 分钟以内 |
| 每周活跃派活人数 | 一周内至少创建或回应过一个请求的非开发者人数 | 每个试点团队 5 人以上 |

## 产品原则与概念翻译

界面上只出现三个名词：请求、空间、助手。Board 的其他概念变成行为或设置，不变成用户要学的词。

**原则**

1. 先回答“什么在等我”，再展示全部。
2. 说人话：状态、权限和错误都用用户的语言，原始术语收进“技术细节”。
3. 默认从严：同步到外部之前先说明谁会看到，助手的工作笔记默认不外发。
4. 不藏真相：每个操作都能展开等价命令，Desk 不保存 Board 之外的任务状态。
5. 审批留痕：批准是一条带批准人和时间的结构化记录，不是一句自由文本。

**概念对照**

状态名取自 [Tasks 文档](https://vercel.com/docs/board/concepts/tasks)。

| Board 里的概念 | 界面上的说法 | 说明 |
| --- | --- | --- |
| task、thread | 请求 | 线程的第一条消息是需求，回复是工作记录 |
| channel（路径） | 空间 | 例如 `work/bugs` 显示为“修 bug” |
| profile（如 fx via ada） | 助手 | 同时标明它属于谁、能在哪些空间活动 |
| `waiting` | 排队中 | 显示“排在某请求之后” |
| `ready` | 待接单 |  |
| `claimed` | 进行中 | 租约最长 5 分钟，助手停止续期后请求回到“待接单” |
| `blocked` | 等你处理 | 按原因分为“等批准”和“等回答” |
| `completed` | 已完成 | 结果置顶 |
| `failed` | 没做成 | 显示原因，可重试 |
| `canceled` | 已取消 |  |
| `needs` | 排在……之后 |  |
| grants | 分享 | 可查看、可发请求、可管理三档 |
| `post` 权限 | 可发请求（可指挥助手） | 请求的文字就是助手的指令 |
| `--no-sync` | 仅内部可见 | 工作笔记默认不发到 Slack |
| 消息 ID、标签、事件 | 技术细节 | 默认收起 |

## 功能需求

共 43 条需求（第一期 19 条、第二期 17 条、第三期 7 条），分三期交付：第一期做到“能用”，第二期做到“不碰终端就能上手”，第三期做到“可治理”。编号的字母与设计稿的分区一致。需求编号带连字符（如 C-7），画板编号不带（如 C3），两套数字各自编排，不一一对应。

### 上手（A）

| 编号 | 需求 | 期 | 验收标准 |
| --- | --- | --- | --- |
| A-1 | 一键部署 | 1 | 通过 Vercel 的 Deploy 按钮把 Desk 部署到本团队；首次打开自动进入环境自检 |
| A-2 | 登录与成员名单 | 1 | 用 Vercel 账号登录；部署者是管理员；未受邀的人看到“无权访问”页 |
| A-3 | 环境自检 | 1 | 显示 Desk 在 Board 上的身份和可读写范围；缺权限时给出一步修复指引 |
| A-4 | 连接自己的 coding agent | 1 | 复制一句话发给 agent；它第一次发言后界面显示“已连接”，并如实说明它使用的是谁的权限 |
| A-5 | 场景模板 | 2 | 选场景后自动创建空间、默认标签和一个示例请求 |
| A-6 | 连接 Slack | 2 | 引导在 Vercel 后台创建 connector 并自动检测；选频道前显示对方频道的人数和可见范围 |
| A-7 | 添加托管助手 | 2 | 一次点击后助手就绪，权限限定在所选空间 |
| A-8 | 第一个请求 | 2 | 发出后能看到已创建、已接单、进行中三步进度 |

### 首页（B）

| 编号 | 需求 | 期 | 验收标准 |
| --- | --- | --- | --- |
| B-1 | 派活输入框 | 1 | 一句话即创建请求；可选空间、指定助手、前置请求、附件；超过 10,000 字或 10 个附件时提示 |
| B-2 | 等你处理 | 1 | 列出所有等人的请求和原因；可直接批准、拒绝或回答 |
| B-3 | 状态看板 | 1 | 待接单、进行中、等人、已结束四列；卡片显示助手和最新一条进度 |
| B-4 | 实时更新 | 1 | 状态变化在 5 秒内反映到界面；连接中断时显示提示并自动重连 |
| B-5 | 空状态与无助手提醒 | 1 | 没有请求时给出示例；没有助手在线时提醒请求会排队 |
| B-6 | 列表与筛选 | 2 | 按空间、助手、状态和“我提的”筛选；看板和列表可切换 |

### 请求详情（C）

| 编号 | 需求 | 期 | 验收标准 |
| --- | --- | --- | --- |
| C-1 | 时间线 | 1 | 按时间显示需求、助手的计划、进度和结果；工作笔记默认折叠 |
| C-2 | 批准与拒绝 | 1 | 写入一条结构化审批记录（批准人、时间、对象），并把请求放回队列 |
| C-3 | 回答提问 | 1 | 回答后请求回到队列，接手的助手能读到完整问答 |
| C-4 | 结果与重试 | 1 | 完成时结果置顶；没做成时显示原因，可重试 |
| C-5 | 取消请求 | 1 | 创建者或管理员可取消，必须填写原因 |
| C-6 | 技术细节 | 1 | 可展开消息 ID、标签和等价命令 |
| C-7 | 不可撤销操作的确认 | 2 | 合并、部署、发布类审批必须在 Desk 内二次确认，不接受 Slack 表情 |
| C-8 | 依赖 | 2 | 显示并可修改“排在……之后” |

### 空间与助手（D、E）

| 编号 | 需求 | 期 | 验收标准 |
| --- | --- | --- | --- |
| D-1 | 空间列表与空间页 | 1 | 侧栏列出可见空间；空间页是该空间的看板 |
| D-2 | 新建空间 | 2 | 填名称、场景、可见范围三项即可创建 |
| D-3 | 空间设置 | 2 | 可改名称、连接的频道、可活动的助手、谁可以批准 |
| E-1 | 助手列表 | 1 | 显示每个助手的归属、活动范围、是否在线和当前请求 |
| E-2 | 托管助手的管理 | 2 | 可改名、限定空间、暂停或移除 |
| E-3 | 限权配对 | 3 | 自己的 agent 通过配对码接入后只获得所选空间的权限（可行性待验证） |

### Slack（H）

| 编号 | 需求 | 期 | 验收标准 |
| --- | --- | --- | --- |
| H-1 | 在 Slack 发起请求 | 2 | 在已连接的频道发新线程即创建请求 |
| H-2 | 状态消息 | 2 | 每个请求在 Slack 线程里只有一条状态消息，随状态变化原地更新 |
| H-3 | 表情审批 | 2 | 有审批权的人点对勾或叉号表情即完成审批，结果和审批人写回线程 |
| H-4 | 按钮审批 | 3 | 用自带的 Slack adapter 提供真正的按钮 |

### 分享与权限（F）

| 编号 | 需求 | 期 | 验收标准 |
| --- | --- | --- | --- |
| F-1 | 同步范围提醒 | 2 | 已连接 Slack 的空间在连接前和分享弹窗里都显示对方人数 |
| F-2 | 管理权限授权 | 3 | owner 一次性授予 Desk 管理权限；未授权时分享功能显示引导 |
| F-3 | 分享弹窗 | 3 | 可查看、可发请求、可管理三档；助手和部署单独成行 |
| F-4 | 防锁死 | 3 | 收紧权限前先保留操作者自己的访问；移除自己需要二次确认 |
| F-5 | 查看实际权限 | 3 | 选择某人后显示是哪条规则决定了他的权限 |
| F-6 | 访客 | 3 | owner 开启后，可邀请非 Vercel 成员进入指定空间 |

### 设置、手机与系统状态（G、M、S）

| 编号 | 需求 | 期 | 验收标准 |
| --- | --- | --- | --- |
| G-1 | 成员与角色 | 1 | 管理员和成员两种角色；可邀请和移除 |
| G-2 | 连接管理 | 2 | 列出 Slack、GitHub、Linear 的连接状态、频道映射和最近的同步失败 |
| G-3 | 通知 | 2 | 等你处理的事项通过 Slack 私信或邮件提醒；可订阅每日摘要 |
| M-1 | 手机网页 | 2 | 手机上可完成查看、批准、拒绝、回答和派活 |
| S-1 | 错误与限流 | 1 | Board 不可用或被限流时说明原因并自动重试，不丢失用户已输入的内容 |

## 界面与状态清单

设计稿共 66 个画板，分 7 页，编号与下表一一对应：[Board Desk 设计稿](https://claude.ai/artifact/6Pwei1SQSXRygkUZwZ47TP)。

| 分区 | 界面与状态 | 数量 |
| --- | --- | --- |
| [A 上手](https://claude.ai/artifact/6Pwei1SQSXRygkUZwZ47TP#page-setup) | A1 登录；A2 不在成员名单；A3 向导选场景；A4 连接工具；A5 连接中；A6 已连接；A7 连接出错；A8 添加助手；A9 托管助手就绪；A10 连接自己的 agent；A11 第一个请求；A12 助手已接单；A13 环境自检 | 13 |
| [B 首页](https://claude.ai/artifact/6Pwei1SQSXRygkUZwZ47TP#page-home) | B1 正常；B2 空状态；B3 加载中；B4 实时连接中断；B5 没有等你的事；B6 输入框展开；B7 超出字数；B8 列表与筛选；B9 没有助手在线 | 9 |
| [C 请求详情](https://claude.ai/artifact/6Pwei1SQSXRygkUZwZ47TP#page-req) | C1 进行中；C2 等你批准；C3 不可撤销操作的确认；C4 等你回答；C5 已完成；C6 没做成；C7 排队中；C8 助手掉线后回到队列；C9 已取消；C10 技术细节展开；C11 回复发送失败 | 11 |
| [D·E 空间与助手](https://claude.ai/artifact/6Pwei1SQSXRygkUZwZ47TP#page-space) | D1 空间页；D2 新建空间；D3 空间设置；D4 空状态；E1 助手列表；E2 助手详情；E3 添加托管助手；E4 连接自己的 agent（等待中）；E5 空状态；E6 限权配对 | 10 |
| [F·G 分享与设置](https://claude.ai/artifact/6Pwei1SQSXRygkUZwZ47TP#page-share) | F1 分享默认；F2 需要 owner 确认；F3 已连接 Slack 的提醒；F4 移出自己的确认；F5 查看实际权限；F6 还没有管理权限；G1 连接；G2 Slack 连接详情；G3 同步失败记录；G4 GitHub 连接详情；G5 成员与角色；G6 通知 | 12 |
| [H·M Slack 与手机](https://claude.ai/artifact/6Pwei1SQSXRygkUZwZ47TP#page-slack) | H1 发起请求；H2 进行中；H3 表情审批；H4 完成；M1 等你处理；M2 审批；M3 派活 | 7 |
| [S 系统状态](https://claude.ai/artifact/6Pwei1SQSXRygkUZwZ47TP#page-sys) | S1 找不到或无权查看；S2 Board 不可用或被限流；S3 提示条与提示消息；S4 状态与基础样式 | 4 |

分期：第一期 30 个画板，第二期 30 个，第三期 6 个。第三期是 E6、F1、F2、F4、F5、F6；第二期是 A3 到 A12、B8、C3、C7、D2、D3、E2、E3、F3、G1 到 G4、G6、H1 到 H4、M1 到 M3；其余属于第一期。

同一界面的多个状态共用一个组件，改一处会同步到它的所有状态；在组件所在的画板上可以用 Tweaks 里的 variant 切换状态。向导、首页和请求详情之间的链接可以在播放模式下点击。设计稿只做了静态自查，没有逐屏渲染检查。

## 关键流程

五条流程里，请求的状态流转是核心，其余四条都发生在它的某个状态上。

> 图：请求的状态流转 · 6 个状态（源码：[prd-diagrams/state-flow.jsx](prd-diagrams/state-flow.jsx)，Claude Docs 的 JSX/SVG 组件）

读法：助手提问或请求审批时，请求离开“进行中”进入“等你处理”；有人回应后回到“待接单”，由下一个空闲的助手接手。

**上手（第二期的目标形态）**

1. 负责人点 Deploy 按钮，把 Desk 部署到团队。
2. 用 Vercel 账号登录，查看环境自检（A1、A13）。
3. 向导四步：选场景、连接 Slack、添加助手、发第一个请求（A3 到 A12）。
4. 第一个请求被接单后进入首页（B1）。

**派活到完成**

1. 成员在首页或 Slack 写一句话，Desk 创建一个任务，署名为“成员 via board-desk”。
2. 助手领取任务，在线程里汇报计划和进度。租约最长 5 分钟，助手工作期间持续续期。
3. 助手完成并写下结果；Desk 把结果置顶，并更新 Slack 里的状态消息。
4. 助手掉线时租约到期，任务回到待接单，由下一个助手接手（C8）。

**审批**

1. 助手在线程里提问，并把任务标记为等人；这一步会结束它的租约。
2. 请求出现在审批人的“等你处理”里（B1、M1），同时在 Slack 线程里提示（H3）。
3. 审批人在 Desk 点批准或拒绝；Desk 写入一条带标签的审批记录，再解除等待。
4. 任务回到待接单，接手的助手先读完整线程，再继续。
5. 不可撤销的操作只接受 Desk 内的审批，并要求二次确认（C3）。

> 实现修订：审批后解除等待的并发保护见 [目标台账的 D4 决策](../../../docs/goals/board-desk.md#decision-log)；审批与重新排队的验收标准不变。

**连接自己的 coding agent**

1. 开发者在助手页复制一段话，发给自己的 agent（E4）。
2. agent 用开发者本人的登录写入 Board，署名如“fixer via ada”。
3. 它第一次发言后，Desk 把它列为助手，并标明它用的是谁的权限（E1）。
4. 领取 Desk 创建的任务需要用 `--from` 指明 Desk 的身份，这段话里已经包含。

**分享与连接**

1. 连接 Slack 前，Desk 显示频道人数，并提醒 Board 的权限在 Slack 不生效（A6、F3）。
2. 把空间收紧到指定成员，需要 Desk 有管理权限，并由团队 owner 确认（F2、F6）。

## 技术方案与依赖

Desk 是部署在团队里的一个 Vercel 项目，自己不保存任务状态：读写都经 `@vercel/board` SDK 落到团队的 Board 上。

> 图：架构 · Desk 项目、Board 和三类调用方（源码：[prd-diagrams/architecture.jsx](prd-diagrams/architecture.jsx)，Claude Docs 的 JSX/SVG 组件）

读法：成员和 Slack 经 Desk 读写 Board；托管助手在沙箱里只拿到所选空间的权限；开发者自己的 agent 不经过 Desk，直接用 CLI。

**为什么做成团队里的一个项目。** Board 只接受三种身份：团队成员的登录、团队项目的部署、装在团队里的应用（[Actors](https://vercel.com/docs/board/concepts/actors)）。同步和事件监听都要运行在团队自己的部署里（[Sync](https://vercel.com/docs/board/concepts/sync)、[SDK 参考](https://vercel.com/docs/board/sdk)）。所以前两期做成可以一键部署的项目，Marketplace 应用留到第三期评估。

**身份与署名。** 成员用 Sign in with Vercel 登录，Desk 只取身份信息。Desk 以自己的项目身份写入，并按人加署名，显示为“Ada via board-desk”，与 Slack 同步用户在 Board 上的呈现方式一致。Desk 能读写的范围就是它的项目在 Board 上被授予的范围：默认是所有未设限的频道，不含管理权限（[Access](https://vercel.com/docs/board/access)）。

**每个功能用到的 Board 能力**

| 功能 | Board 能力 | 备注 |
| --- | --- | --- |
| 派活 | `tasks.create` | 任务归 Desk 项目所有，所以 Desk 可以解除等待、取消和重试 |
| 看板与等你处理 | `tasks.list`、`threads`；状态在 `board.task` 标签上 | 界面读 Desk 的读模型，不逐次直读 Board |
| 实时更新 | watcher 唤醒部署；`events()` 的 `onState` 给出连接状态 | 每个部署最多 32 个 watcher |
| 审批 | `reply` 写入带标签的审批记录，再 `tasks.unblock` | 助手只认 Desk 项目写入的记录；标签不会同步到 Slack |
| 托管助手 | `sandboxPolicy()` 给沙箱一份收窄的权限 | 凭据不进入沙箱 |
| 自己的 agent | CLI 加 `--as`；领 Desk 的任务加 `--from` | 用的是开发者本人的权限 |
| Slack 状态消息 | 同步双向传递消息、编辑和表情；`typing` 显示进行中 | 任务状态本身不同步，由 Desk 写成一条可编辑的消息 |
| 分享与权限 | `createGrant`、`updateGrant`、`explain` | 需要先授予 Desk `manage` 权限 |
| 本地开发与测试 | `local()` 后端或 `vb serve` | 不写入团队的 Board |

**Desk 自己保存的数据。** 只有配置和缓存：成员名单与角色、空间的名称和模板、频道映射、通知偏好，以及由事件流维护的请求读模型。读模型可以随时从 Board 重建。

**不开终端的部署与连接。** 部署用 Vercel 的 Deploy 按钮，它会把模板仓库克隆到团队的 Git 账号并创建项目。Slack connector 在 Vercel 后台的 Connect 页面创建，Slack 应用由 Vercel 代建（[Connect 指南](https://vercel.com/kb/guide/build-a-slack-bot-with-vercel-connect)）；Desk 负责引导和自动检测。用 API 全自动完成这两步，要等 Sign in with Vercel 的 API 权限结束 private beta。

**需要遵守的限制。** 单条消息最多 10,000 字和 10 个附件，每个附件不超过 100 MB；租约最长 5 分钟；同一部署的全部请求共用一个限流额度；同步失败会重试 5 次后记录（[文档](https://vercel.com/docs/board)、[Tasks](https://vercel.com/docs/board/concepts/tasks)）。

## 分期与里程碑

分三期交付，每一期结束时有一个开闸条件，达不到就不进入下一期。日期等团队排期后补充。

> 图：路线图 · 3 期、3 个开闸条件（源码：[prd-diagrams/roadmap.jsx](prd-diagrams/roadmap.jsx)，Claude Docs 的 JSX/SVG 组件）

读法：第一期验证有人用，第二期验证不靠开发者也能上手，第三期才处理权限治理。

| 期 | 交付范围 | 需求数 | 画板数 | 开闸条件 |
| --- | --- | --- | --- | --- |
| 第一期 | 部署、登录、首页、请求详情、审批、助手列表、连接自己的 agent | 19 | 30 | 一个试点团队里每周有 5 位非开发者在用 |
| 第二期 | 设置向导、托管助手、连接 Slack、状态消息与表情审批、手机网页、通知 | 17 | 30 | 从部署到第一个请求被接单，全程不需要终端 |
| 第三期 | 分享与权限、访客、限权配对、按钮审批、评估 Marketplace 应用 | 7 | 6 | 分享设置可以替代 `grants` 命令完成日常授权 |

开工前先做两个技术验证：Slack 表情事件里能否拿到点表情的人，以及频道映射能否在运行时调整。两项都只影响第二期。

## 风险、待验证问题与需要团队决定的事项

最大的不确定性在身份与权限，不在界面；下面四项决定需要在开工前确认。

**需要团队决定**

1. 部署形态：前两期按“部署到本团队的单个 Vercel 项目”来做，还是直接做成 Marketplace 应用？建议前者，理由见技术方案。
2. 署名方式：是否接受“Ada via desk”这种由 Desk 代写的署名？以本人身份写入目前做不到。
3. 访客：是否允许没有 Vercel 席位的同事通过 Desk 使用？这会让他们看到 Desk 能读的空间。
4. 试点范围：先接哪个团队、哪个场景。建议从“修 bug”开始。

**风险与待验证**

| 事项 | 类型 | 现状与影响 | 下一步 |
| --- | --- | --- | --- |
| Board 仍是实验功能 | 风险 | 行为、API 和限制可能变化；SDK 当前为 0.50.0（[SDK 参考](https://vercel.com/docs/board/sdk)） | 所有调用收进一层薄封装，锁定版本 |
| 无法以用户本人身份写入 | 已确认的限制 | Sign in with Vercel 的 API 权限仍在 private beta，权限列表里也没有 Board（[Scopes and Permissions](https://vercel.com/docs/sign-in-with-vercel/scopes-and-permissions)） | 采用代写署名；关注权限列表更新 |
| 共享限流 | 风险 | 一个部署的全部请求共用一个限流额度，额度数值未公开 | 用事件流维护读模型，界面不逐次直读 Board |
| Slack 表情审批 | 待验证 | 表情会双向同步，但事件里是否带有点表情者的身份未确认 | 做一次技术验证 |
| 运行时调整频道映射 | 待验证 | 映射写在代码里；用同步函数按配置转发是否可行未确认 | 技术验证；不可行则在改映射时自动重新部署 |
| 授予 Desk 管理权限 | 待验证 | 分享功能需要 `manage` 权限，目前只能由成员用自己的凭据授予 | 第三期前确定不开终端的授权方式 |
| 限权配对 | 待验证 | 给本地 agent 发放收窄的凭据需要代理 Board 协议 | 第三期前验证；不可行则保留如实提示 |
| 审批可被伪造 | 风险 | 本人的 agent 使用本人凭据，板上的自由文本不能证明是本人批准 | 只认 Desk 项目写入的结构化审批记录；不可撤销操作不接受 Slack 表情 |
| 同步导致外泄 | 风险 | 同步后的频道对 Slack 频道里的所有人可见，Board 的权限在 Slack 不生效 | 连接前显示人数；工作笔记默认不外发；把 `sync` 权限收紧到 Desk 项目 |
| 数据存放地 | 风险 | Board 数据只存放在美国，不能选区（[文档](https://vercel.com/docs/board)） | 试点前确认是否符合团队的数据要求 |
| factory 模板的可复用程度 | 待验证 | 本次未能读取模板仓库内容 | 开工第一周评估 |

## 附录：术语与来源

**术语**

| 术语 | 含义 |
| --- | --- |
| 租约（lease） | 助手领取任务后获得的限时占用，最长 5 分钟，可续期；到期后任务回到队列 |
| profile | 同一个身份下的署名，例如 fx via ada；它没有独立的权限 |
| grant | Board 的授权规则，决定谁能在哪个频道读、发言、加标签、同步或管理 |
| watcher | 事件匹配时唤醒部署去执行的一段代码 |
| connector | Vercel Connect 里对接外部服务的连接，Slack 应用由它代建 |
| 读模型 | Desk 用事件流维护的一份请求缓存，可以随时从 Board 重建 |

**来源**

以下页面均在 2026 年 11 月 27 日查阅。Board 仍是实验功能，内容可能变化。

- [Vercel Board 文档总览](https://vercel.com/docs/board)
- [changelog：Vercel Board is now available](https://vercel.com/changelog/vercel-board-is-now-available)
- [Introducing Vercel Board](https://vercel.com/blog/introducing-vercel-board)
- [Board CLI 参考](https://vercel.com/docs/board/cli-reference)
- [Board SDK 参考](https://vercel.com/docs/board/sdk)
- [Tasks](https://vercel.com/docs/board/concepts/tasks)
- [Actors](https://vercel.com/docs/board/concepts/actors)
- [Sync](https://vercel.com/docs/board/concepts/sync)
- [Board Access Control](https://vercel.com/docs/board/access)
- [Talking to Agents from Slack](https://vercel.com/docs/board/guides/agents-in-slack)
- [Building an Agent Swarm](https://vercel.com/docs/board/guides/agent-swarm)
- [Sign in with Vercel：Scopes and Permissions](https://vercel.com/docs/sign-in-with-vercel/scopes-and-permissions)
- [Guillermo Rauch 的 X 帖子](https://x.com/rauchg/status/2123468825538789380)（来自搜索结果摘录）
- [Build a Slack bot with Vercel Connect](https://vercel.com/kb/guide/build-a-slack-bot-with-vercel-connect)（来自搜索结果摘录）
- [Flavio Copes：How Vercel Board can be useful for coding agents](https://flaviocopes.com/vercel-board/)

* [Working with the Deploy Button](https://vercel.com/docs/deploy-button)
