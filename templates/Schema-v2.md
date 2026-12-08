# 通用题库 · Schema v2

> 适用范围：不限学科与考试类型；题库只依赖本规范，不依赖具体科目。
> 目标：一套数据规范承载单选、多选、判断、填空、匹配、排序、材料题/大题带小题、主观题与图片题。
> 当前 `banks/` 下是 UI 初稿的示例库，覆盖行测、申论与法律基础；正式库按本规范生成。

---

## 1. 目录结构

推荐每个题库一个文件夹，图片与 JSONL 同库存放，便于导入、导出与迁移：

```text
题库/
  刷题系统/
    通用版UI初稿.html
    Schema-v2.md
    banks/
      manifest.json
      yanyu/
        bank.jsonl
        materials.jsonl        # 可选
        assets/                # 可选
      panduan/
        bank.jsonl
        materials.jsonl
        assets/
          PD-0001-stem.svg
          PD-0001-A.svg
      shenlun/
        bank.jsonl
        materials.jsonl
```

- 一行一个 JSON 对象（JSONL，UTF-8）。
- `bank.jsonl` 存题目；`materials.jsonl` 存材料；`assets/` 存图片。
- 题库内图片路径写成相对题库文件夹的路径，例如 `assets/PD-0001-stem.svg`。
- UI / 导入器再根据 `manifest.json` 的 `assets` 字段拼出实际路径。

---

## 2. manifest.json

```json
{
  "schema_version": "2.0",
  "generated_at": "2026-11-27",
  "banks": [
    {
      "bank_id": "yanyu",
      "name": "言语理解",
      "subject": "行测",
      "module": "言语理解",
      "prefix": "YY",
      "file": "yanyu/bank.jsonl",
      "materials": "yanyu/materials.jsonl",
      "assets": "yanyu/assets",
      "count": 1010,
      "source_total": 1010,
      "formats": ["single"],
      "description": "片段阅读、语句表达、逻辑填空、篇章阅读",
      "enabled": true
    }
  ]
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `schema_version` | 是 | 当前为 `2.0` |
| `banks[].bank_id` | 是 | 题库唯一标识，建议英文短名 |
| `banks[].prefix` | 是 | 题号前缀，如 `YY`、`PD`、`SN` |
| `banks[].file` | 是 | 相对 manifest 的题库路径 |
| `banks[].materials` | 否 | 材料文件路径；无材料则为 `null` |
| `banks[].assets` | 否 | 图片目录；无图片可为 `null` |
| `banks[].count` | 是 | 实际题目记录数，导入时校验 |
| `banks[].source_total` | 否 | 原始题库规模，可与示例库的 `count` 不同 |
| `banks[].formats` | 是 | 该库包含的作答形式，用于 UI 筛选 |
| `banks[].enabled` | 否 | 默认 `true`；`false` 时 UI 可隐藏 |

---

## 3. bank.jsonl 公共字段

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | 是 | 题库内唯一，建议 `前缀-四位序号`，如 `PD-0001` |
| `bank_id` | string | 是 | 与 manifest 对应 |
| `type` | string | 是 | **知识题型**：中心理解题、图形推理、资料分析、申论归纳概括等 |
| `format` | enum | 是 | **作答形式**：`single` / `multiple` / `truefalse` / `fill` / `matching` / `sorting` / `subjective` |
| `subtype` | string/null | 否 | 细分题型，如申论“单一要素”“大作文” |
| `chapter` | string | 是 | 章，如“图形推理” |
| `section` | string/null | 否 | 节，如“数量类” |
| `point` | string/null | 否 | 考点，如“封闭区域” |
| `difficulty` | string | 否 | 夯实基础 / 高难进阶 / 创新考法 / 综合训练 |
| `source` | object | 是 | `{year, exam, no, raw}` |
| `tags` | string[] | 否 | 检索标签 |
| `stem` | string | 是 | 题干；段落用两个换行分隔 |
| `images` | Image[] | 否 | 题干图片 |
| `options` | Option[] | 条件 | 单选/多选必填；每项 `{key, text, images}` |
| `answer` | 视 format | 条件 | 见第 4 节 |
| `analysis` | string | 否 | 解析正文 |
| `analysis_images` | Image[] | 否 | 解析图片 |
| `material_id` | string/null | 否 | 关联 `materials.jsonl` 的材料 |
| `stats` | object | 否 | `{correct_rate, common_error, attempts}` |
| `scoring` | object | 否 | 如 `{"mode":"all_or_nothing"}` |
| `flags` | string[] | 否 | 数据标记，如 `needs_review` |
| `src_line` | number | 否 | 回溯源文件行号 |

### Option

```json
{"key":"A","text":"应进一步推动生产性服务业高质量发展","images":[]}
```

- 图形推理的选项可以只有图片、`text` 为空。
- 选项图片建议单图，UI 用 2×2 或一行展示。

### Image

```json
{"src":"assets/PD-0001-stem.svg","alt":"九宫格图形推理题干","width":460,"label":"题干"}
```

- `src` 相对题库文件夹。
- `width` 是建议最大宽度，UI 等比缩放。
- 支持 PNG / JPG / WebP / SVG；扫描图建议 WebP/PNG，示意图建议 SVG。

---

## 3.1 LaTeX 公式

题干、选项、解析、参考答案、材料正文和采分点都支持 LaTeX。公式直接写在原字符串中，不需要新增 `latex` 字段。

| 写法 | 用途 |
|---|---|
| `$...$` | 行内公式，例如 `$x^2+1$` |
| `$$...$$` | 块级公式，例如 `$$\frac{a}{b}$$` |
| `\(...\)` | 行内公式的兼容写法 |
| `\[...\]` | 块级公式的兼容写法 |

JSON 字符串中的反斜杠需要双写：

```json
{
  "stem": "已知 $x^2 - 5x + 6 = 0$，则 $x_1 + x_2$ 的值为：",
  "options": [
    {"key": "A", "text": "$5$"},
    {"key": "B", "text": "$6$"},
    {"key": "C", "text": "$-5$"},
    {"key": "D", "text": "$-6$"}
  ],
  "answer": "A",
  "analysis": "由韦达定理，$x_1+x_2=5$。"
}
```

块级公式示例：

```json
{
  "stem": "计算：\n\n$$\\int_0^1 x^2 \\, dx$$"
}
```

约束：

- 公式由 KaTeX 在本地渲染，支持常用数学命令。
- 不支持 TikZ、`\includegraphics` 等绘图或文件命令；几何图形仍使用 `images`。
- 题干、选项、解析等字段保存的是原始 LaTeX 文本，导出和再次导入不会丢失。
- 公式内不要直接换行；需要多行推导时使用块级公式和 `\begin{aligned}...\end{aligned}`。

---

## 4. 作答形式与 answer

### 4.1 单选 `single`

```json
{
  "id":"YY-0001","format":"single","type":"中心理解题",
  "options":[{"key":"A","text":"..."},{"key":"B","text":"..."}],
  "answer":"A"
}
```

- `answer` 必须是某个选项的 `key`。

### 4.2 多选 `multiple`

```json
{"format":"multiple","options":[...],"answer":["A","B","C"],"scoring":{"mode":"all_or_nothing"}}
```

- 统一按“全对才得分”处理；`scoring.mode` 预留给未来规则。
- `answer` 去重、升序存储。

### 4.3 判断 `truefalse`

```json
{"format":"truefalse","stem":"光年是时间单位。","answer":false}
```

- `answer` 为布尔值；UI 显示“正确 / 错误”两个按钮。

### 4.4 填空 `fill`

```json
{
  "format":"fill",
  "stem":"甲、乙两数之和为 30，甲是乙的 2 倍，则甲 = 【1】，乙 = 【2】。",
  "blanks":[
    {"id":"1","label":"甲","answers":["20"],"placeholder":"输入甲"},
    {"id":"2","label":"乙","answers":["10"],"placeholder":"输入乙"}
  ]
}
```

- 题干用 `【1】`、`【2】` 标记空位。
- `answers` 支持多个可接受写法，如 `["3.5","3.50"]`。
- 判分：所有空都命中才算对。

### 4.5 匹配 `matching`

```json
{
  "format":"matching",
  "left":[{"id":"1","text":"以偏概全"},{"id":"2","text":"滑坡谬误"}],
  "right":[{"id":"A","text":"..."},{"id":"B","text":"..."}],
  "answer":{"1":"A","2":"B"}
}
```

### 4.6 排序 `sorting`

```json
{
  "format":"sorting",
  "items":[{"id":"1","text":"发现设备异常"},{"id":"2","text":"上报值班经理"}],
  "answer":["1","2","3","4","5"]
}
```

- `answer` 是正确顺序的 `id` 数组。
- UI 初始顺序应打乱；判分要求顺序完全一致。

### 4.7 主观题 `subjective`

```json
{
  "format":"subjective",
  "type":"申论归纳概括",
  "material_id":"SN-M01",
  "stem":"请根据给定材料，概括 S 市在基层治理中的主要做法。不超过 250 字。",
  "word_limit":250,
  "reference_answer":"...",
  "rubric":[
    {"point":"党建引领、组织体系","score":4},
    {"point":"网格化管理","score":4}
  ],
  "dimensions":[
    {"name":"内容要点","max":12},
    {"name":"结构逻辑","max":4}
  ],
  "answer":null
}
```

- 主观题不存 `answer`，使用 `reference_answer` + `rubric` + 可选的 `dimensions`。
- `word_limit` 用于字数提示与自评。
- `dimensions` 是可选的评分维度/采分点分组，仅供自评参考。

---

## 5. 材料 `materials.jsonl`

```json
{
  "material_id":"ZL-M01",
  "bank_id":"ziliao",
  "title":"2025 年某市消费市场运行情况",
  "text":"2025 年，某市实现社会消费品零售总额 4800 亿元……",
  "images":[{"src":"assets/ZL-M01-chart.svg","alt":"季度走势","width":520}],
  "source":"示例材料",
  "tags":["资料分析","消费"]
}
```

- 题目通过 `material_id` 关联材料。
- 同一材料下的多道小题共享材料；UI 应支持材料折叠、展开和整组练习。
- 资料分析、篇章阅读、申论套题都用这一机制。
- 申论大题可以是一篇材料 + 多道主观题；也可以是材料组 + 多题。

---

## 6. 图片题约定

1. 每库一个 `assets/`，图片按题号命名：`PD-0001-stem.svg`、`PD-0001-A.svg`、`PD-0001-analysis.svg`。
2. 题干图片放 `images`；选项图片放 `options[].images`；解析图片放 `analysis_images`；材料图片放 `materials[].images`。
3. UI 支持：
   - 单图/多图网格；
   - 点击放大；
   - 选项图片与选项文字并排或上下排列；
   - 解析中的图片。
4. 导入时校验图片文件是否存在；缺失时在 UI 显示占位图并标记 `missing_asset`。

---

## 7. 从 v1 迁移

现有言语理解 v1 字段可直接映射：

| v1 | v2 |
|---|---|
| `id` | `id` |
| — | `bank_id: "yanyu"` |
| `type` | `type`（保留知识题型） |
| — | `format: "single"` |
| `passage_id` | `material_id` |
| `stem` | `stem` |
| `options` | `options` |
| `answer` | `answer` |
| `analysis` | `analysis` |
| `analysis_source` | 保留为扩展字段或并入 `analysis` |
| `stats` | `stats` |
| `src_line` / `flags` | 保留 |

迁移脚本或导入器应自动补 `format: "single"` 与 `bank_id`，并把 `passage_id` 映射为 `material_id`。原有语句排序题若选项就是句子顺序，可保持 `format: "single"`；若要改成拖拽排序，则转换成 `format: "sorting"` + `items` + `answer`。

---

## 8. 校验规则

导入时必须校验：

1. `id` 在库内唯一；`bank_id` 与 manifest 一致。
2. `format` 在枚举内；`type` 非空。
3. 单选：`answer` 在 `options[].key` 中。
4. 多选：`answer` 是选项 key 的非空子集，无重复。
5. 判断：`answer` 为布尔值。
6. 填空：`blanks` 非空，每个空至少一个 `answers`，题干含对应 `【id】`。
7. 匹配：`left` / `right` 非空，`answer` 覆盖所有 `left.id`，值在 `right.id` 中。
8. 排序：`answer` 是 `items[].id` 的排列，长度一致。
9. 主观：有 `reference_answer` 或 `rubric`，`word_limit` 为正整数（如有）。
10. `material_id` 能在 `materials.jsonl` 中找到。
11. 图片 `src` 在题库 `assets/` 下存在。
12. manifest `count` 与 JSONL 实际行数一致（示例库可用 `source_total` 表示原始规模）。

---

## 9. 主观题与自评

本版本不接入自动评分。主观题提交后：

1. 展示 `reference_answer` 与 `rubric` 采分点；
2. 用户自评「正确 / 半对 / 错误」；
3. 计分：正确 1、半对 0.5、错误 0；
4. 半对与错误都进入错题本，便于二刷。

`dimensions` 只作为可选的评分维度/采分点分组，不参与自动评分。

---

## 10. 模板与导入

`templates/` 提供全套模板：

| 文件 | 说明 |
|---|---|
| `题库模板.jsonl` | Schema v2 原生 JSONL |
| `题库模板.json` | JSON 数组 |
| `题库模板.xlsx` | 一题一行 + `payload_json` 单元格 |
| `题库模板.csv` | 同上，CSV 版 |
| `示例题库/`、`示例题库.zip` | 可直接导入的文件夹与压缩包 |
| `模板.zip` | 全部模板、示例题库文件夹、说明与 Schema 的打包文件 |
| `模板说明.md` | 字段、示例、导入与自评说明 |

导入器规则：

- `format` 缺失时按结构推断（options/answer/blanks/left-right/items/reference_answer）；
- `type` 缺失时标为「未分类」，不做语义猜测；
- 支持新建 / 覆盖 / 合并；合并默认同 id 覆盖、新 id 追加；
- 导入前展示预览，可修改题库元数据并修正「待确认」题目。

---

## 11. 版本与兼容

- `schema_version` 采用 `major.minor`；新增可选字段升 minor，破坏性变更升 major。
- UI 导入器应拒绝 major 不匹配的库，并提示迁移。
- 本规范为 v2.0；示例库见 `banks/`。
