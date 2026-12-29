# 到期时间段约定（duePeriod）

任务可以设置到期时间段 `duePeriod`，取值：`morning` / `noon` / `afternoon` / `evening`。

| duePeriod | 展示文案 | 截止时间（duePeriodEnd） | 排序（duePeriodRank） |
| --- | --- | --- | --- |
| morning | 上午 | 12:00 | 1 |
| noon | 中午 | 14:00 | 2 |
| afternoon | 下午 | 18:00 | 3 |
| evening | 晚上 | 24:00 | 4 |

- `isDuePeriod(value)` 用于校验输入是否属于合法时间段；
- `duePeriodLabel(period)` 返回中文展示文案，未知值返回空字符串；
- `duePeriodRank(period)` 返回排序权重，未设置时返回 0；
- 回答“今天有哪些任务到期？”时，先把任务按 `dueDate` 分组，再按 `duePeriodRank` 升序排列。

> 备注：本约定与 `shared/due.ts` 保持一致。
