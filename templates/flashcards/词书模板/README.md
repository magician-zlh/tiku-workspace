# 通用词书模板包

这个压缩包用于定制自己的词书。解压后按示例修改内容，重新压缩为 ZIP，即可在「闪卡背诵 → 导入词书」中导入。

## 1. 包内内容

| 文件 | 说明 |
| --- | --- |
| `manifest.json` | 词书包说明，含 `pack_id` 和文件清单 |
| `decks.jsonl` | 词书定义，一行一本 |
| `templates.jsonl` | 模板定义，一行一套 |
| `notes.jsonl` | 笔记内容，一行一条 |
| `assets/images/` | 图片资源 |
| `assets/audio/` | 音频资源 |
| `README.md` | 本说明 |

包含三套模板和三本示例词书，每本 2 条示例笔记：

| 词书 | 模板 | 字段 | 卡片问法 |
| --- | --- | --- | --- |
| 英语单词示例 | 英语单词卡 | 单词、音标、释义、例句、备注、图片、发音 | 英 → 中、中 → 英 |
| 概念问答示例 | 概念问答卡 | 概念、定义、要点、例子 | 概念 → 定义、定义 → 概念 |
| 公式示例 | 公式卡 | 名称、公式、变量说明、适用场景 | 名称 → 公式、公式 → 名称 |

## 2. 快速使用

1. 解压本模板包。
2. 打开 `notes.jsonl`，把示例笔记替换成自己的内容；不需要的模板可以整本删除（见第 4 节）。
3. 保持文件编码为 UTF-8，每行一个完整 JSON，不要写注释、不要有尾逗号。
4. 重新压缩：`manifest.json`、`decks.jsonl`、`templates.jsonl`、`notes.jsonl`、`assets/` 放在压缩包根目录。
5. 在系统中打开「闪卡背诵 → 导入词书」，选择这个 ZIP。

导入前系统会完整校验，任何一处格式错误都不会写入数据。

## 3. 文件写法

### 3.1 decks.jsonl

一行一本词书：

```json
{"id":"my-deck","name":"我的词书","description":"简介","template_id":"my-template","settings":{"new_per_day":20,"max_reviews_per_day":200,"desired_retention":0.9,"maximum_interval_days":365,"order":"sequence"},"tags":["标签"]}
```

- `id`：词书标识，导入后用于匹配重复导入，建议保持稳定。
- `template_id`：必须指向 `templates.jsonl` 中的某个 `id`。
- `settings` 可省略，省略时使用默认值。

### 3.2 templates.jsonl

一行一套模板，包含字段定义和卡片问法：

```json
{"id":"my-template","name":"我的模板","fields":[{"key":"front","label":"正面","type":"text","required":true},{"key":"back","label":"背面","type":"longtext","required":true}],"card_templates":[{"id":"forward","name":"正面 → 背面","front":[{"field":"front"}],"back":[{"field":"back"}]}]}
```

字段类型：

| `type` | 用途 |
| --- | --- |
| `text` | 单词、名称、短概念 |
| `longtext` | 释义、定义、例句 |
| `image` | 图片，值为 `assets/images/文件名` |
| `audio` | 音频，值为 `assets/audio/文件名` |
| `formula` | LaTeX 公式，保留 `$...$` 或 `$$...$$` |
| `number` | 数字 |
| `date` | 日期 |

- `required: true` 的字段在每条笔记中都必须有非空值。
- 每张卡片模板的 `front`、`back` 至少各引用一个字段。
- 公式字段在卡片中引用时写 `{"field":"formula","display":"formula"}`；图片、音频同理使用 `display`。

### 3.3 notes.jsonl

一行一条笔记：

```json
{"id":"note-0001","deck_id":"my-deck","fields":{"front":"问题","back":"答案"},"tags":["标签"]}
```

- `deck_id` 必须指向 `decks.jsonl` 中的某本词书。
- `fields` 的键必须与模板字段的 `key` 一致。
- `assets/` 中未被引用的文件不会导入。

## 4. 定制建议

- **只保留需要的模板**：如果只需要一套，导入后在词书库里删除另外两本示例词书即可。
- **改造成自己的新词书**：至少修改 `manifest.json` 的 `pack_id`、词书的 `id`、模板的 `id` 和笔记的 `id`，避免与已经导入过的版本混淆。
- **重复导入**：相同 `pack_id` / 词书 `id` 会更新已有词书内容，并保留已有 FSRS 学习进度；但模板结构必须与首次导入时一致，否则会拒绝整包导入。
- **改模板结构**：已导入的词书请在应用内用「编辑模板」修改，不要靠修改模板文件后重复导入。
- **图片和音频**：支持 png、jpg、gif、webp、bmp、svg 图片，以及 mp3、wav、ogg、m4a、aac 音频；单包不超过 50MB。

## 5. 只想快速建一本简单词书？

导入弹窗里也可以下载 CSV 示例表头。CSV 第一行是表头，第一列作为正面，其余列作为背面，可选 `note_id`、`tags` 列。CSV 每次都会创建一本新词书，适合「正面 / 背面」两列结构。
