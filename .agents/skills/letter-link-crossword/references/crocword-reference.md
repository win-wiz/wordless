# Crocword 公开实现参考

当用户要求高保真匹配 Crocword 时使用本参考。以下来自发布者说明、CrazyGames 页面及公开 HTML5 运行时的静态检查；数值是版本快照，不是永久配置。完整分析见项目 `doc/crocword-core-gameplay.md`。

一手来源：

- <https://cleverappssg.com/game/crocword>
- <https://www.crazygames.com/game/crocword>
- <https://crocword.cleverappssg.com/publish/html5/?source=crazy>
- <https://crocword.gcdn.co/game-v1.517.3-56529ab3a8.js>
- <https://crocword.gcdn.co/res/packed/episode_0/9066fe16d1.json>

## 已验证的核心规则

### 关卡与输入

- 关卡包含轮盘字母 `base`、目标词 `words`、额外词 `extra`、预制网格 `field`、预开格 `opened`、金币格 `gold` 和标签 `tag`。
- 轮盘允许重复字母，节点在一次输入中不可复用。
- 支持拖动和逐字点击；拖回上一节点撤销，洗牌只改变节点位置。
- 没有几何相邻检查，圆盘上的任意未选节点都可成为下一个节点。

### 提交分类

按顺序区分：过短 `SHORT`、新目标词 `BOARD`、重复目标词 `BOARD_FOUND`、新额外词 `EXTRA`、重复额外词 `EXTRA_FOUND`、非法词 `WRONG`。目标词优先于额外词，重复与非法输入不重复结算。

### 揭格、分数与完成

- 目标词从左到右或从上到下放置，交叉词共享格子。
- 新目标词只揭示尚未揭示的格子。
- 新增分数为 `本次新揭示格子数 × 10`，已开交叉格不重复计分。
- 长词得分倾向更高来自新格数量，不是独立词长倍率。
- 全部目标词找到后过关，额外词不参与普通关完成条件。
- 普通关采用交叉布局，运行时也支持 `hard` 的逐词一行布局。

### 金币与额外词罐子

当前快照中，金币来源分开记账：

- 通关基础奖：普通 30、`tricky` 50、`hard` 60；配置另有 `highscore` 100。
- 金币格：首次揭示时获得 1，同格只领一次。
- 额外词：每个新额外词让罐子进度加 1；累计 15 个后可领取 50 金币。重复额外词不增加进度。

因此，高保真实现不要让每个目标词或额外词直接发放通用简化奖励，也不要同时叠加两套经济模型。

### 提示

- 单格提示：揭示一个未开格；当前交叉布局实现随机选取。
- 指定字母提示：先选轮盘字母，再揭示网格中所有匹配的未开格。
- 当前标准价格分别为 650 和 1900，解锁与免费道具可能受配置影响。
- 提示开字共用统一揭格逻辑，因此也处理分数和金币格；恢复存档时不重放这些奖励。

## 推荐高保真状态

```ts
type CrocwordProgress = {
  foundTargetIds: string[];
  foundExtraWords: string[];
  revealedCellKeys: string[];
  collectedCoinCellKeys: string[];
  score: number;
  jarProgress: number;
  coins: number;
  completionClaimed: boolean;
};
```

用纯 `openCells` 状态转换统一处理目标词、两种提示和交叉格。它先计算未揭示格，再一次性更新揭示集合、分数和金币格；调用方传入是否发放奖励，存档恢复只重建状态。

额外词罐子领取也必须是独立幂等交易：进度达到阈值才允许领取，扣除对应进度和发放金币在同一转换中完成。

## 尚未确认

每日谜题完整规则、全局词库、好友加成公式、长期排行榜和远端运营配置不能从公开概述直接推断。实现这些系统时，把它们作为原创产品规格明确列出，不要标成原作事实。

只复用抽象机制。名称、角色、美术、音频、文案、关卡布局和单词编排使用原创内容。
