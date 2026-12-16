import type { SpaceAction } from './access.js';

const labels = { read: '读取', create: '新增', reply: '回复', approve: '审批' } satisfies Record<SpaceAction, string>;

/** Explain an already admitted selected-space read; this fragment grants nothing. */
export function mySpaceAccess(approver: boolean, boardActions: readonly SpaceAction[]): string {
  return `<details id="desk-my-space-access" class="panel stack"><summary>我的空间访问</summary>
<p>Desk 中读取：已通过</p>
<p>Desk 审批人：${approver ? '是' : '否'}</p>
<p>在 Desk 执行审批：未启用</p>
<p>Board 已登记范围（此空间的接入范围，不是你的个人权限，也不代表操作已经验证）：</p>
<ul>${(Object.keys(labels) as SpaceAction[]).map(action => `<li>${labels[action]}：${boardActions.includes(action) ? '已登记' : '未登记'}</li>`).join('')}</ul>
</details>`;
}
