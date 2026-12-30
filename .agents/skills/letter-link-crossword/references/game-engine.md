# 游戏引擎与状态边界

本文给出便于起步的简化经济模型：目标词和额外词可以配置即时金币。用户要求匹配 Crocword 公开实现时，改用 `crocword-reference.md` 的逐格计分、通关奖励、金币格和额外词罐子，不叠加两套奖励。

## 核心模型

节点 ID 与字母文本分离，路径存节点 ID，不存字母。这样重复字母、撤销和命中测试都有明确语义。

```ts
type Direction = "across" | "down";

type PlacedWord = {
  id: string;
  text: string;
  row: number;
  column: number;
  direction: Direction;
};

type Level = {
  id: string;
  letters: string[];
  words: PlacedWord[];
  bonusWords: string[];
  rewards: { target: number; bonus: number; completion: number };
  hintCost: number;
};

type GameState = {
  phase: "idle" | "selecting" | "resolving" | "complete";
  path: string[];
  solvedWordIds: string[];
  claimedBonusWords: string[];
  revealedCellKeys: string[];
  coins: number;
  completionClaimed: boolean;
};
```

实际项目可以使用 `Set`，但持久化前转数组。坐标键统一为 `row:column`。显示字母与判定文本在载入时统一规范化；英文通常转为大写，其他语言要显式定义规则。

## 路径规则

```ts
function enterNode(path: string[], nodeId: string): string[] {
  if (path.at(-1) === nodeId) return path;
  if (path.length > 1 && path.at(-2) === nodeId) return path.slice(0, -1);
  if (path.includes(nodeId)) return path;
  return [...path, nodeId];
}
```

默认禁止重选旧节点，只允许返回倒数第二个节点来撤销。如果产品支持自由回退或重复字母节点复用，单独修改纯函数并补边界验证。

## 一次提交，一次结算

提交时由路径映射出文本，再按固定优先级分类：

1. 路径为空或正在结算：忽略。
2. 未解决目标词：解决对应单词 ID，揭示其全部格子，发目标词奖励。
3. 已解决目标词或已领取额外词：返回重复结果，不发奖励。
4. 新额外词：记录并只发额外词奖励。
5. 其他：非法词，不改关卡和余额。

目标词文本应唯一。若业务必须允许同文不同位置，提交策略需要产品定义，不能随机填其中一个。

```ts
type Submission =
  | { kind: "target"; wordId: string; coins: number }
  | { kind: "bonus"; word: string; coins: number }
  | { kind: "duplicate"; word: string; coins: 0 }
  | { kind: "invalid"; word: string; coins: 0 };
```

应用目标词结算后，以更新后的 `solvedWordIds` 判断是否完成。完成奖励由 `completionClaimed` 或持久化关卡记录保护，不能仅依赖组件是否挂载或动画是否结束。

## 网格推导

从单词放置推导格子，而不是手工复制一份网格：

```ts
for (const [index, letter] of [...word.text].entries()) {
  const row = word.row + (word.direction === "down" ? index : 0);
  const column = word.column + (word.direction === "across" ? index : 0);
  // 写入前检查同坐标是否已有不同字母。
}
```

每个格子记录覆盖它的单词 ID。某格在任一覆盖单词已解决，或该格被提示揭示时显示。这样交叉词会自然共享已揭示字母。

## 提示交易

候选为属于未解决目标词且尚未揭示的格子。可优先选择能推进多个未解决词的交叉格，或按固定顺序选第一个；随机选择也要能在所有候选间工作。

在一个状态转换中检查并执行：

- 游戏未完成且候选非空；
- `coins >= hintCost`；
- 扣除一次费用并加入一个揭示格；
- 条件不满足则原状态不变。

提示揭示不自动代表整个单词已解决，也不应直接触发完成，除非产品明确把提示定义为代解单词。

## 进度、每日关卡与练习

本地存档至少带 `version`、关卡 ID、已解词、额外词、揭示格、金币和完成奖励领取记录。解析外部数据后校验形状；异常时回退到安全初始值。

每日关卡用明确的本地日期或 UTC 日期键，不能混用；推荐以日期、语言、内容版本和关卡 ID 组成发布与奖励记录。练习进度按练习关卡 ID 单独保存，不能完成或领取每日奖励。两种模式共用引擎，不共用完成记录。

每日内容从提前验证的清单和备用库存选择，练习题按难度及最近历史选择。玩家请求路径不依赖模型服务。主题生成、词质量、多模型审核、库存轮换与回退详见 `content-pipeline.md`。

联网校验只是可选增强。目标词判定应离线可用；服务不可用时不要把明确正确的目标词判为非法。
