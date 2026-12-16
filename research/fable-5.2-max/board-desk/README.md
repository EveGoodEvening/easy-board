# Board Desk：PRD 与设计稿（本地副本，2026-11-28 拉取）

摘要见 [../fable-5.2-max-prd-design-summary.md](../fable-5.2-max-prd-design-summary.md)。

| 内容 | 本地文件 | 线上原件 |
| --- | --- | --- |
| PRD（Claude Docs 导出的 Markdown，rev 16） | [prd.md](prd.md) | https://claude.ai/artifact/4rZbdd96YPu7Rdiwa1zd6i |
| PRD 里的三张图（状态流转、架构、路线图） | [prd-diagrams/](prd-diagrams/) | 同上 |
| 设计稿（66 个画板 + 画布索引） | [design/project/](design/project/) | https://claude.ai/artifact/6Pwei1SQSXRygkUZwZ47TP |

说明：

- 三张图在 Markdown 导出里会被丢掉，`prd.md` 中原位置改成了指向 `prd-diagrams/*.jsx` 的引用。这些是 Claude Docs 的 JSX 组件，颜色用 `--cds-*` CSS 变量，不能脱离 Claude Docs 直接渲染。
- `design/project/canvas.json` 是画布索引（7 页、每个画板的标题和位置）；每个 `*.dc.html` 是一个画板。它们依赖 Design 画布的运行时（`./support.js`、`<dc-import>`、`<sc-if>`/`<sc-for>`），直接用浏览器打开不会正常显示。大多数只有几百字节的文件是用 `<dc-import variant=…>` 复用同组主画板（如 `Main`、`A3`、`C1`）的某个状态。
- 线上原件仍是可编辑的权威版本；本地副本不会自动同步。
