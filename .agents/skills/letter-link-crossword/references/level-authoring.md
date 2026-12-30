# 关卡数据与校验

本文件的 JSON 是简化经济模型的起步格式。高保真 Crocword 还需要预开格、金币格、逐格分数和额外词罐子等字段；按 `crocword-reference.md` 扩展类型，并为这些字段补充对应校验，不把扩展字段仅仅当作未检查的装饰数据。

## JSON 格式

坐标从 0 开始，`across` 向右，`down` 向下。`rows` 和 `columns` 定义棋盘边界。所有单词和额外词使用单个 Unicode 字母字符组成；英文推荐统一大写。

```json
{
  "id": "level-001",
  "rows": 3,
  "columns": 3,
  "letters": ["C", "A", "T", "E"],
  "words": [
    { "id": "cat", "text": "CAT", "row": 1, "column": 0, "direction": "across" },
    { "id": "ate", "text": "ATE", "row": 0, "column": 2, "direction": "down" }
  ],
  "bonusWords": ["EAT", "TEA"],
  "rewards": { "target": 10, "bonus": 2, "completion": 20 },
  "hintCost": 15
}
```

可从 `assets/level.example.json` 复制结构，再替换为原创关卡。脚本也接受一个关卡对象组成的 JSON 数组。

## 校验器

```bash
python3 scripts/validate_levels.py assets/level.example.json
python3 scripts/validate_levels.py levels/*.json --strict-adjacency
```

默认检查：

- 字段类型、唯一 ID、正数棋盘尺寸和非负奖励；
- 单词仅含字母，能由字母盘在不重复节点的规则下组成；
- 目标词和额外词规范文本不重复；
- 坐标越界、交叉字母冲突和重复放置；
- 单词交叉图连通。

`--strict-adjacency` 还检查每条长度大于 1 的横向或纵向连续格子恰好对应一个已声明单词，防止平行单词意外贴合或声明词只是更长连续串的一部分。

脚本只使用 Python 标准库。每个错误包含文件、关卡和对象位置；任何错误都会返回非零退出码。校验通过后仍需实际玩一遍，因为“可构造”不代表难度、词义或体验合适。

## 制作流程

1. 从一小组目标词开始，优先选择有多个共享字母的常用词。
2. 放置最长词，再围绕交叉点放其他词。
3. 取目标词字母的多重集合并集作为字母盘候选；加入干扰字母时控制难度。
4. 运行默认及严格邻接校验。
5. 实际寻找所有目标词和额外词，检查提示始终有候选且奖励经济合理。

每日主题、无主题练习、AI 候选词、多模型审核和库存排期按 `content-pipeline.md` 执行。目标词先通过白名单和语义审核，再进入布局；额外词由程序从轮盘字母和词典枚举。此校验器只能证明结构可玩，不能判断词义、常见度、主题相关性或内容适当性。

自动生成关卡时，输出也必须经过同一校验器和自动通关。生成失败应有回溯或有限重试，不能为了凑数输出冲突关卡，也不能在模型审核分歧或超时时放宽发布门槛。
