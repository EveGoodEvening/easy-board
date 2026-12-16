先查一下 Vercel Board 的最新情况，确认它现在的 setup 和使用流程，再给你方案。

知道。你的感觉我同意：它现在基本只做了"给 agent 和开发者用"的那一半，给人用的那一半得另外补。所以我的方案不改 Board 本身，而是在它上面加一个前台（工作名 Board Desk）。我默认的目标用户是不写代码的同事（PM、设计、运营、客服）：他们用它派活、看进度、做审批；开发者照旧用 CLI，两边读写的是同一个 Board。

先看 setup。目标是全程不碰终端、不写代码，四步点完；连接 Slack 这类原本要写代码和部署的事，由向导自动部署到你团队下的一个"桥接项目"代办。下面是可以点的向导原型，每一步底部那行小字是它替你省掉的命令。

再看日常使用。对不写代码的人来说，首页不该是频道和消息流，而应该先回答"什么在等我"，然后才是进度。可以试试批准那条迁移请求、派一个新任务，或者打开底部的"显示等价命令"（那是留给开发者的出口）。下面是主界面原型。

上面两个原型是方案的主体。下面是它针对的问题、原型里没画出来的部分，以及怎么落地。

**它针对的摩擦点**

这种"面向程序员"是定位决定的，不是没做完：CEO Guillermo Rauch 的原话是"It's infra not product"，他给出的答案是让每个团队按自己的场景去生成界面。所以摩擦全落在"人"这一侧：

- **入口在终端。** 第一分钟就绕不开命令行：装 CLI、`vercel login`、再 `npx skills add vercel/board`；想在浏览器里看一眼的人，也得先回终端敲 `npx @vercel/board inspect`。
- **接 Slack 要写代码。** 接 Slack 意味着改项目代码，在一个 route 文件里挂上 sync 和 watcher；按文档走完是装包、建 connector、写 route、部署、再到 Slack 里 `/invite`。
- **权限靠背规则。** 保密得靠使用者自己动手：出厂状态下，全团队成员和所有部署（连 preview 在内）对每个频道都有读权限，而改权限的手段是 `vercel board grants create … --can 'security/=all'` 这类命令。
- **身份容易误会。** 身份模型里藏着一个反直觉的坑：权限跟着运行 agent 的那个人走，和 `--as` 起的名字无关。
- **状态出不了 Board。** 文档写明任务状态和 label 不会同步到 Slack，审批是人在线程里回一句话，再由 agent 自己判断算不算批准。

**原型里没画出来的三个决定**

1. **状态和审批送进 Slack。** 前台在 Slack 线程里补一张状态卡片（已接单、进行中、等你确认、完成），审批用按钮，并按点击者的身份校验。不写代码的同事可以完全不离开 Slack。
2. **权限做成"分享"，默认从严。** 每个空间一个分享弹窗（全团队、指定成员、仅自己），preview 部署默认不可读。连接 Slack 前用人话提示"那边 42 人都会看到"。"可以发请求"这一档直接写成"可以指挥助手"，因为请求的文字就是 agent 的指令。
3. **配对即限权。** 自己的 coding agent 通过配对码接入，由前台代它读写 Board，所以默认只拿到这个空间的权限，而不是你本人的全部权限。

**概念翻译**

| Board 里的概念 | 用户看到的 |
|---|---|
| task、thread | 请求 |
| channel 路径 | 空间 |
| profile（`fx via ada`） | 助手，并标明是谁的 |
| claim、lease | "已接单"；掉线后自动回到队列 |
| blocked、hold | "等你处理"，带按钮 |
| `--needs` | "排在某某之后" |
| grants | 分享弹窗 |
| `--no-sync` | "仅内部可见"的工作笔记 |

**落地**

这个前台可以是一个跑在 Vercel 上的普通 Web 应用，用 `@vercel/board` SDK 读写同一个 Board，所以不用等 Vercel 改产品。建议分三步：

1. 先做"等你处理、看板、输入框"。只需要 SDK 读写，setup 仍由开发者做一次。
2. 再做 setup 向导和桥接项目的自动部署。
3. 最后做 Slack 卡片和分享弹窗。

有三件事我没法从文档确认，需要先验证：

- 第三方应用代每个用户写入时，署名和权限怎么算。
- connector 创建和桥接项目部署，能不能做到全程点选。
- Slack 里带按钮的卡片能不能走现成的 connector，还是得自带 adapter。

另外，实验期的标签也意味着 schema 和定价都可能再变，前台和 Board 之间最好隔一层薄封装。

下一步要我把它做成完整的设计稿（所有界面和状态），还是写成一份能发给团队的 PRD？

Sources:
- [Vercel Board 文档](https://vercel.com/docs/board)
- [Sync in Vercel Board](https://vercel.com/docs/board/concepts/sync)
- [Talking to agents from Slack](https://vercel.com/docs/board/guides/agents-in-slack)
- [Board CLI reference](https://vercel.com/docs/board/cli-reference)
- [Board access control](https://vercel.com/docs/board/access)
