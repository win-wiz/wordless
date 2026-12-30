# Crocword 核心逻辑与玩法分析

## 结论

Crocword 的核心不是传统“根据文字线索填字”，而是**给定字母轮盘，通过拖动或点击组词，反推出预制交叉网格中的全部目标词**。

核心循环：

> 选择关卡 → 从轮盘组词 → 新目标词揭示网格 / 新额外词累积奖励 → 找齐全部目标词 → 通关结算 → 下一关；金币用于提示。

两个界面区域分别承担不同职责：

- **交叉网格**展示关卡目标、已知字母和解谜进度。
- **字母轮盘**提供输入。玩家只需发现单词，不需要在网格上逐个输入字母。

## 证据等级与来源

- **A—发布者官方明示**：[Clever Apps 官方游戏页](https://cleverappssg.com/game/crocword)、[App Store 官方说明](https://apps.apple.com/us/app/croc-word-crossword-puzzle/id1269673961)。
- **B—发行平台明示**：[CrazyGames Crocword 页面](https://www.crazygames.com/game/crocword)。平台概述需要与运行时交叉验证。
- **C—一手实现证据**：公开 [HTML5 入口](https://crocword.cleverappssg.com/publish/html5/?source=crazy)、[运行时主脚本](https://crocword.gcdn.co/game-v1.517.3-56529ab3a8.js)和[英语首章关卡 JSON](https://crocword.gcdn.co/res/packed/episode_0/9066fe16d1.json)。运行时结论来自静态检查，未进行完整交互试玩。
- **D—合理推导**：由已确认实现直接推出，但官方没有单独说明。
- **U—未知**：没有足够证据，或可能被远端配置、版本和运营活动改变。

以下数值对应当前公开运行时快照，不应视为长期不变的运营配置。

## 1. 关卡结构

运行时关卡数据包含以下关键字段：

| 字段 | 作用 |
| --- | --- |
| `base` | 字母轮盘的字母序列，允许重复字母 |
| `words` | 本关必须发现的目标词 |
| `extra` | 本关可接受的额外词 |
| `field` | 预制网格布局 |
| `opened` | 开局已揭示格子 |
| `gold` | 带金币奖励的格子 |
| `tag` | `hard` 等难度或布局标记 |

来源：[首章关卡 JSON](https://crocword.gcdn.co/res/packed/episode_0/9066fe16d1.json)。

已检查关卡是预制内容，不是每次开局随机生成。普通关的额外词可以来自本关 `extra`；运行时也支持按语言加载额外词词典，但本次没有确认英语全局词包的完整内容。因此，不能把任意英语词典词都视为有效额外词。

来源：[运行时主脚本](https://crocword.gcdn.co/game-v1.517.3-56529ab3a8.js)的 `Extra.createSet()` 及相关资源加载逻辑。

## 2. 字母轮盘与输入

### 拖动模式

1. 按下字母开始路径。
2. 经过其他字母时按顺序追加。
3. 回退到前一个字母时撤销最后一步。
4. 同一个轮盘节点在一次输入中不能重复使用。
5. 松开时提交当前单词。

### 点击模式

逐个点击字母组成输入，通过明确按钮提交；取消按钮清空当前输入。

### 两个容易误解的规则

- **重复字母由节点数量决定**：要输入 `MOM`，轮盘必须有两个独立的 `M` 节点。
- **没有几何相邻限制**：`Keypad.move()` 检查节点选择和回退，没有检查圆盘节点之间的距离。CrazyGames 文案中的“相邻字母”不宜作为实际实现规则。

洗牌只改变轮盘节点的位置，不改变字母集合、目标词、网格或解题进度。

来源：[运行时主脚本](https://crocword.gcdn.co/game-v1.517.3-56529ab3a8.js)的 `Keypad`、`KeypadView`、`ShuffleButton`。

## 3. 单词提交与分类

运行时提交分类顺序为：

1. 长度低于当前关最短目标词：`SHORT`。
2. 新目标词：`BOARD`。
3. 已发现目标词：`BOARD_FOUND`。
4. 新额外词：`EXTRA`。
5. 已发现额外词：`EXTRA_FOUND`。
6. 其他输入：`WRONG`。

目标词优先于额外词。重复目标词和重复额外词不重复发奖，非法词不改变解题进度。

来源：[运行时主脚本](https://crocword.gcdn.co/game-v1.517.3-56529ab3a8.js)的 `WordGame.analyze`、`WordGame.onAttempt`、`Board.analyze`、`Extra.analyze`。

实现时应把“提交分析”和“应用结算”分开：一次输入只生成一个结果，再由统一状态转换更新网格、分数、金币和存档，避免动画或双击造成重复结算。

## 4. 交叉网格与揭示

- `.` 表示空格，字母位置表示有效格。
- 目标词按从左到右或从上到下放置。
- 单词前后必须是空格或网格边界。
- 交叉词共享同一格子。
- 发现新目标词时，只揭开该词尚未揭示的格子；已揭示交叉格不重复处理。
- 普通关采用交叉布局；运行时也支持 `hard` 关的逐词一行布局，因此并非所有关卡都一定使用相同网格形式。

来源：[运行时主脚本](https://crocword.gcdn.co/game-v1.517.3-56529ab3a8.js)的 `setCrosswordGrid`、`setWordPerlineGrid`、`crosswordFindWordIndexes`、`Board.discover`。

`Board.isComplete()` 检查全部目标词是否已找到，`WordGame.checkComplete()` 随后触发胜利。额外词不是普通关完成条件。

## 5. 得分逻辑

核心计分路径为：

```text
本次新增分数 = 本次新揭示格子数 × 10
```

这意味着：

- 长词通常新开格更多，因此得分通常更高。
- 交叉格已经揭示时，再次经过不会重复计分。
- 已检查实现没有独立的“词长倍率”；长词优势可以由逐格计分解释。
- 金币格奖励与这 10 分分开处理。
- 提示开字也经过相同的 `openLetter` 计分路径。

来源：[运行时主脚本](https://crocword.gcdn.co/game-v1.517.3-56529ab3a8.js)。长词优势的解释属于 D，其余属于 C。

第 4 关附近可解锁分数条，阶段目标配置为 `100 + 100 × stage`。分数条对手由机器人列表生成，不应直接理解为实时真人竞赛。跨关总分或全球排行榜的长期用途未确认。

## 6. 金币与额外词罐子

已确认的金币来源：

| 来源 | 当前运行时规则 |
| --- | --- |
| 基础通关奖励 | 普通 30、`tricky` 50、`hard` 60；配置另有 `highscore` 100 |
| 金币格 | 新揭开带金币标记的格子时获得 1 金币，同格只领取一次 |
| 额外词罐子 | 每个新额外词使进度加 1；累计 15 个后可领取 50 金币 |

因此，官方“额外词奖励金币”的更准确实现是：**额外词先累积罐子进度，达到阈值后领取金币**，不是每个额外词立即结算固定金币。重复额外词不增加进度。

来源：[运行时主脚本及内嵌配置](https://crocword.gcdn.co/game-v1.517.3-56529ab3a8.js)。

## 7. 提示

运行时存在两种主要开字提示：

1. **单格提示**：从仍未揭示的位置选择一格；交叉网格模式下为随机选择。
2. **指定字母提示**：玩家先选轮盘字母，再揭示网格中该字母对应的未开位置，可一次影响多个格子。

当前资源配置中：

- 单格提示属于 `cheap`，标准价格 650 金币。
- 指定字母提示属于 `expensive`，标准价格 1900 金币。
- 二者大约从第 2、3 实际关卡开始解锁。

教程、奖励广告或免费道具可能改变实际扣费方式。

来源：[HTML5 入口配置](https://crocword.cleverappssg.com/publish/html5/?source=crazy)、[运行时主脚本](https://crocword.gcdn.co/game-v1.517.3-56529ab3a8.js)。

实现上，提示和普通发现应共用同一个揭格函数，统一处理交叉格、计分和金币格；恢复存档时只重建状态，不重放奖励事件。

## 8. 每日模式与社交

官方明确提到每日谜题、额外奖励、好友增大每日奖励和向好友求助。

运行时还存在 Daily Cup 和每日小游戏，但无法确认 CrazyGames 的“Daily Puzzles”具体对应哪个系统。Daily Cup 可按已发现目标词数加额外词数累计星星；入口配置显示其解锁要求为实际第 75 关及注册 7 天。

每日关卡选择、是否全体玩家相同、连续签到、完整结算、好友加成公式均未确认。

来源：[Clever Apps 官方游戏页](https://cleverappssg.com/game/crocword)、[CrazyGames 页面](https://www.crazygames.com/game/crocword)、[HTML5 入口配置](https://crocword.cleverappssg.com/publish/html5/?source=crazy)、[运行时主脚本](https://crocword.gcdn.co/game-v1.517.3-56529ab3a8.js)。

## 9. 原创同类游戏的实现规格

### 纯逻辑层

```text
Level {
  id, language, version,
  letters[],
  targets[],
  extraWords[],
  placements[],
  preopenedCells[],
  coinCells[],
  difficulty
}

GameState {
  foundTargets,
  foundExtras,
  revealedCells,
  collectedCoinCells,
  score,
  jarProgress,
  coins,
  completionClaimed
}
```

输入路径保存节点 ID，不只保存字母文本。目标词、额外词、重复词、过短词和非法词由纯函数分类。网格由单词放置推导，任何揭示、提示和恢复操作都通过统一状态边界。

### 关卡校验

- 所有目标词和额外词都能由轮盘字母的多重集合组成。
- 坐标不越界，交叉字母一致。
- 单词前后和相邻关系符合布局规则。
- 目标词 ID 唯一，目标词与额外词分类不重叠。
- 普通交叉关的目标词形成一个连通结构。
- 奖励、提示价格非负，完成和领取操作幂等。

### 存档

至少保存 `levelId + levelVersion`、已发现目标词和额外词、已揭示格、已领金币格、分数、罐子进度、金币和通关奖励领取记录。损坏或旧版本存档应安全回退。

### 每日模式建议

原作每日细节未完全确认。原创实现可明确采用 `UTC 日期 + 语言 + 内容版本` 选择每日关卡，同一组合给出相同谜题，奖励按该组合幂等发放，并提前定义提示、重试和跨时区规则。

## 10. 内容与品牌边界

可以借鉴字母轮盘组词、交叉揭格、额外词奖励和提示经济等抽象机制。原创产品应自行制作名称、角色、界面、美术、音频、文案、关卡布局、单词编排、章节顺序和翻译，不复制 Crocword、Professor Croc 或原作资源。
