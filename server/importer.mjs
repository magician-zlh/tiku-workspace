import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';

export const IMPORT_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_IMPORT_FILES = 2000;
export const MAX_IMPORT_BYTES = 260 * 1024 * 1024;

const FORMATS = ['single', 'multiple', 'truefalse', 'fill', 'matching', 'sorting', 'subjective'];
const FORMAT_SET = new Set(FORMATS);
const IMAGE_RE = /\.(png|jpe?g|webp|svg|gif|bmp)$/i;
const JSON_RE = /\.(jsonl|json)$/i;
const SHEET_RE = /\.(xlsx|csv)$/i;
const HIDDEN_RE = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db)(\/|$)/i;
const IMAGE_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

const FLAG_LABELS = {
  auto_format: '作答形式自动识别',
  type_missing: '知识题型缺失',
  stem_missing: '题干为空',
  answer_missing: '答案缺失',
  answer_mismatch: '答案不在选项内',
  options_missing: '选项缺失',
  blanks_missing: '填空答案缺失',
  matching_incomplete: '匹配项不完整',
  items_missing: '排序项缺失',
  reference_missing: '参考答案缺失',
};

function parseJson(value, fallback) {
  try {
    return value == null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

function json(value, fallback = null) {
  return JSON.stringify(value == null ? fallback : value);
}

function cleanText(value, max = 30000) {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .slice(0, max);
}

function safeRelPath(value) {
  const raw = String(value || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = raw.split('/').filter((part) => part && part !== '.');
  if (!parts.length) return '';
  if (parts.some((part) => part === '..' || part.includes('\u0000'))) {
    throw new Error('导入文件路径不合法');
  }
  return parts.join('/');
}

function safeJoin(root, rel) {
  const normalized = safeRelPath(rel);
  const full = path.resolve(root, normalized);
  const resolvedRoot = path.resolve(root);
  if (full !== resolvedRoot && !full.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error('导入文件路径不合法');
  }
  return full;
}

function safeSegment(value, fallback = 'item', max = 80) {
  const cleaned = String(value || '')
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.\-]+|[.\-]+$/g, '')
    .slice(0, max);
  return cleaned || fallback;
}

function baseName(rel) {
  return path.posix.basename(rel);
}

function dirName(rel) {
  return path.posix.dirname(rel);
}

function stemName(value) {
  return String(value || '').replace(/\.[^.]+$/, '');
}

function normName(value) {
  return String(value || '').trim().replace(/\s+/g, '').toLowerCase();
}

function normDup(value) {
  return String(value ?? '')
    .replace(/\s+/g, '')
    .replace(/[，。；：、！？,.;:!?（）()【】\[\]{}《》"'“”‘’·\-—_]/g, '')
    .toLowerCase();
}

function parseTags(value) {
  if (Array.isArray(value)) return value.map((item) => cleanText(item, 80)).filter(Boolean).slice(0, 40);
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map((item) => cleanText(item, 80)).filter(Boolean).slice(0, 40);
    } catch {
      // Fall through to delimiter parsing.
    }
    return value.split(/[,，、;；]/).map((item) => item.trim()).filter(Boolean).slice(0, 40);
  }
  return [];
}

function parsePayload(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return {};
  }
}

function normalizeImages(value, max = 30) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  return list
    .map((item) => {
      if (typeof item === 'string') return item.trim() ? { src: item.trim() } : null;
      if (!item || typeof item !== 'object') return null;
      const src = cleanText(item.src || item.url || '', 1000).trim();
      if (!src) return null;
      return {
        ...item,
        src,
        alt: cleanText(item.alt || '', 300),
        width: Number(item.width) > 0 ? Number(item.width) : undefined,
        label: item.label ? cleanText(item.label, 80) : undefined,
      };
    })
    .filter(Boolean)
    .slice(0, max);
}

function inferFormat(q) {
  if (Array.isArray(q.blanks) && q.blanks.length) return 'fill';
  if (Array.isArray(q.left) || Array.isArray(q.right)) return 'matching';
  if (Array.isArray(q.items) && q.items.length) return 'sorting';
  if (typeof q.answer === 'boolean') return 'truefalse';
  if (Array.isArray(q.options) && q.options.length) return Array.isArray(q.answer) ? 'multiple' : 'single';
  if (q.reference_answer || q.referenceAnswer || q.rubric || q.word_limit) return 'subjective';
  if (typeof q.answer === 'string' && /^(正确|错误|对|错|true|false)$/i.test(q.answer.trim())) return 'truefalse';
  return q.options ? 'single' : 'subjective';
}

function normalizeOptions(value) {
  let list = value;
  if (list && !Array.isArray(list) && typeof list === 'object') {
    list = Object.entries(list).map(([key, item]) => {
      if (item && typeof item === 'object') return { key, ...item };
      return { key, text: item };
    });
  }
  if (!Array.isArray(list)) return [];
  return list.map((item, index) => {
    if (item && typeof item === 'object') {
      return {
        ...item,
        key: cleanText(item.key || String.fromCharCode(65 + index), 12).trim(),
        text: cleanText(item.text || item.label || '', 10000),
        images: normalizeImages(item.images),
      };
    }
    return {
      key: String.fromCharCode(65 + index),
      text: cleanText(item, 10000),
      images: [],
    };
  });
}

function normalizePairs(value) {
  if (!Array.isArray(value)) return [];
  return value.map((item, index) => {
    if (item && typeof item === 'object') {
      return {
        ...item,
        id: cleanText(item.id || String(index + 1), 40).trim() || String(index + 1),
        text: cleanText(item.text || item.label || '', 10000),
      };
    }
    return { id: String(index + 1), text: cleanText(item, 10000) };
  });
}

function normalizeQuestion(raw, group, index) {
  const q = { ...(raw || {}) };
  const flags = new Set(Array.isArray(q.flags) ? q.flags.map(String) : []);
  const rawFormat = String(q.format || '').trim();
  const format = FORMAT_SET.has(rawFormat) ? rawFormat : inferFormat(q);
  if (!FORMAT_SET.has(rawFormat)) flags.add('auto_format');
  if (!q.type) flags.add('type_missing');

  const stem = cleanText(q.stem || q.question || '', 30000).trim();
  if (!stem) flags.add('stem_missing');

  let answer = q.answer ?? null;
  if (format === 'truefalse') {
    if (typeof answer === 'string') {
      const value = answer.trim();
      if (/^(正确|对|true|1|是)$/i.test(value)) answer = true;
      else if (/^(错误|错|false|0|否)$/i.test(value)) answer = false;
    }
    if (typeof answer !== 'boolean') flags.add('answer_missing');
  } else if (format === 'multiple') {
    if (typeof answer === 'string') answer = answer.split(/[,，、\s;；]+/).map((item) => item.trim()).filter(Boolean);
    if (!Array.isArray(answer)) answer = answer == null || answer === '' ? [] : [answer];
    answer = [...new Set(answer.map((item) => cleanText(item, 12).trim()).filter(Boolean))].sort();
    if (!answer.length) flags.add('answer_missing');
  } else if (format === 'single') {
    answer = cleanText(answer ?? '', 20).trim();
    if (!answer) flags.add('answer_missing');
  } else if (format === 'matching') {
    const normalizedAnswer = {};
    if (answer && typeof answer === 'object' && !Array.isArray(answer)) {
      Object.entries(answer).forEach(([key, value]) => {
        normalizedAnswer[cleanText(key, 40)] = cleanText(value, 40);
      });
    }
    answer = normalizedAnswer;
  } else if (format === 'sorting') {
    answer = Array.isArray(answer) ? answer.map((item) => cleanText(item, 40)) : [];
  } else if (format === 'fill') {
    answer = null;
  } else if (format === 'subjective') {
    answer = null;
  }

  const options = normalizeOptions(q.options);
  if (format === 'single' || format === 'multiple') {
    if (!options.length) flags.add('options_missing');
    else {
      const keys = new Set(options.map((option) => option.key));
      const answers = format === 'multiple' ? answer : [answer];
      if (answers.some((item) => item && !keys.has(item))) flags.add('answer_mismatch');
    }
  }

  let blanks = [];
  if (format === 'fill') {
    const source = Array.isArray(q.blanks) ? q.blanks : [];
    blanks = source.map((blank, blankIndex) => {
      const item = blank && typeof blank === 'object' ? blank : { answers: [blank] };
      const rawAnswers = item.answers ?? item.answer ?? [];
      return {
        ...item,
        id: cleanText(item.id || String(blankIndex + 1), 40).trim() || String(blankIndex + 1),
        label: cleanText(item.label || '', 200),
        placeholder: cleanText(item.placeholder || '', 200),
        answers: (Array.isArray(rawAnswers) ? rawAnswers : [rawAnswers])
          .map((value) => cleanText(value, 300).trim())
          .filter(Boolean),
      };
    });
    if (!blanks.length) flags.add('blanks_missing');
  }

  const left = format === 'matching' ? normalizePairs(q.left) : [];
  const right = format === 'matching' ? normalizePairs(q.right) : [];
  if (format === 'matching' && (!left.length || !right.length)) flags.add('matching_incomplete');

  const items = format === 'sorting' ? normalizePairs(q.items) : [];
  if (format === 'sorting' && !items.length) flags.add('items_missing');

  let source = q.source;
  if (typeof source === 'string') source = { raw: source };
  if (!source || typeof source !== 'object' || Array.isArray(source)) source = { raw: '导入' };
  if (!source.raw) source.raw = '导入';

  const referenceAnswer = cleanText(q.reference_answer ?? q.referenceAnswer ?? '', 30000);
  const rubric = Array.isArray(q.rubric)
    ? q.rubric.map((item) => ({
        point: cleanText(item?.point || item?.name || '', 500),
        score: Number(item?.score) || 0,
      }))
    : [];
  if (format === 'subjective' && !referenceAnswer && !rubric.length) flags.add('reference_missing');

  const externalId = cleanText(q.id ?? q.externalId ?? '', 80).trim();
  const stats = q.stats && typeof q.stats === 'object' && !Array.isArray(q.stats) ? q.stats : {};
  const chapter = cleanText(q.chapter || '未分类', 100).trim() || '未分类';

  return {
    externalId,
    type: cleanText(q.type || '未分类', 80).trim() || '未分类',
    format,
    subtype: q.subtype ? cleanText(q.subtype, 80) : null,
    chapter,
    section: q.section ? cleanText(q.section, 100) : null,
    point: q.point ? cleanText(q.point, 100) : null,
    difficulty: q.difficulty ? cleanText(q.difficulty, 40) : null,
    source,
    stem,
    images: normalizeImages(q.images),
    options,
    answer,
    analysis: cleanText(q.analysis ?? '', 30000),
    analysisImages: normalizeImages(q.analysis_images ?? q.analysisImages),
    referenceAnswer: referenceAnswer || null,
    rubric,
    dimensions: Array.isArray(q.dimensions) ? q.dimensions : [],
    wordLimit: Number(q.word_limit ?? q.wordLimit) > 0 ? Number(q.word_limit ?? q.wordLimit) : null,
    blanks,
    left,
    right,
    items,
    materialId: q.material_id ?? q.materialId ?? null,
    stats,
    flags: [...flags],
    tags: parseTags(q.tags),
    rawIndex: index,
  };
}

function nextNumericId(prefix, used, startAt = 1) {
  let number = Math.max(1, startAt);
  while (used.has(`${prefix}-${String(number).padStart(4, '0')}`)) number += 1;
  return `${prefix}-${String(number).padStart(4, '0')}`;
}

function assignExternalIds(questions, prefix) {
  const used = new Set();
  let max = 0;
  for (const question of questions) {
    const match = question.externalId.match(/(\d+)$/);
    if (match) max = Math.max(max, Number(match[1]));
  }
  let renamed = 0;
  for (const question of questions) {
    let candidate = cleanText(question.externalId, 80).trim();
    if (!candidate) {
      candidate = nextNumericId(prefix, used, max + 1);
      max = Math.max(max, Number(candidate.match(/(\d+)$/)?.[1] || 0));
    }
    if (used.has(candidate)) {
      candidate = nextNumericId(prefix, used, max + 1);
      max = Math.max(max, Number(candidate.match(/(\d+)$/)?.[1] || 0));
      renamed += 1;
    }
    question.externalId = candidate;
    used.add(candidate);
  }
  return { renamed, used };
}

function answerDup(answer) {
  if (Array.isArray(answer)) return [...answer].map(normDup).sort().join(',');
  if (answer && typeof answer === 'object') {
    return Object.entries(answer)
      .map(([key, value]) => `${key}:${normDup(value)}`)
      .sort()
      .join(',');
  }
  if (typeof answer === 'boolean') return answer ? 'true' : 'false';
  return normDup(answer);
}

export function questionFingerprint(q) {
  const options = (q.options || [])
    .map((option) => `${normDup(option.key)}:${normDup(option.text)}`)
    .sort()
    .join('|');
  const blanks = (q.blanks || [])
    .map((blank) => `${blank.id}:${(blank.answers || []).map(normDup).sort().join('/')}`)
    .sort()
    .join('|');
  const left = (q.left || []).map((item) => `${item.id}:${normDup(item.text)}`).sort().join('|');
  const right = (q.right || []).map((item) => `${item.id}:${normDup(item.text)}`).sort().join('|');
  const items = (q.items || []).map((item) => `${item.id}:${normDup(item.text)}`).sort().join('|');
  return [q.format, normDup(q.stem), options, answerDup(q.answer), blanks, left, right, items].join('::');
}

function rowFingerprint(row) {
  return questionFingerprint({
    format: row.format,
    stem: row.stem,
    options: parseJson(row.options_json, []),
    answer: parseJson(row.answer_json, null),
    blanks: parseJson(row.blanks_json, []),
    left: parseJson(row.left_json, []),
    right: parseJson(row.right_json, []),
    items: parseJson(row.items_json, []),
  });
}

function parseQuestionText(text, rel) {
  const clean = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!clean) return [];
  try {
    const parsed = JSON.parse(clean);
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed.questions)) return parsed.questions;
    if (parsed.id || parsed.stem || parsed.question || parsed.format || parsed.material_id) return [parsed];
    return [];
  } catch {
    // Try JSONL below.
  }
  const rows = [];
  const lines = clean.split(/\r?\n/);
  lines.forEach((line, index) => {
    const value = line.trim();
    if (!value) return;
    try {
      rows.push(JSON.parse(value));
    } catch {
      throw new Error(`${rel} 第 ${index + 1} 行不是有效 JSON`);
    }
  });
  return rows;
}

async function readQuestionFile(jobDir, rel) {
  const full = safeJoin(jobDir, rel);
  const text = await fsp.readFile(full, 'utf8');
  return parseQuestionText(text, rel);
}

function makeGroup(sourceBankId, meta = {}) {
  return {
    key: '',
    sourceBankId: cleanText(sourceBankId || meta.bank_id || 'import', 120) || 'import',
    name: cleanText(meta.name || sourceBankId || '导入题库', 100).trim() || '导入题库',
    subject: cleanText(meta.subject || '导入', 60).trim() || '导入',
    module: cleanText(meta.module || meta.name || sourceBankId || '导入', 60).trim() || '导入',
    description: cleanText(meta.description || '', 500).trim(),
    prefix: cleanText(meta.prefix || '', 16).trim(),
    baseDir: '',
    sourceFiles: [],
    questions: [],
    materials: [],
  };
}

function groupFor(groups, sourceBankId, meta) {
  const key = cleanText(sourceBankId || meta?.bank_id || 'import', 120) || 'import';
  if (!groups.has(key)) groups.set(key, makeGroup(key, meta));
  const group = groups.get(key);
  if (meta) {
    if (!group.name || group.name === group.sourceBankId) group.name = meta.name || group.name;
    if ((!group.subject || group.subject === '导入') && meta.subject) group.subject = meta.subject;
    if ((!group.module || group.module === group.sourceBankId) && meta.module) group.module = meta.module;
    if (!group.description && meta.description) group.description = meta.description;
    if (!group.prefix && meta.prefix) group.prefix = meta.prefix;
  }
  return group;
}

async function extractZip(jobDir, rel, zipIndex) {
  const full = safeJoin(jobDir, rel);
  const archive = await fsp.readFile(full);
  let zip;
  try {
    zip = await JSZip.loadAsync(archive);
  } catch {
    throw new Error(`${rel} 不是有效的 ZIP 文件`);
  }
  const entries = Object.values(zip.files).filter((entry) => !entry.dir && !HIDDEN_RE.test(entry.name));
  if (entries.length > MAX_IMPORT_FILES) throw new Error(`${rel} 内文件数量过多`);
  const prefix = `${safeSegment(stemName(baseName(rel)), `zip-${zipIndex + 1}`)}`;
  let total = 0;
  for (const entry of entries) {
    const entryRel = safeRelPath(entry.name);
    if (!entryRel) continue;
    if (!JSON_RE.test(entryRel) && !SHEET_RE.test(entryRel) && !IMAGE_RE.test(entryRel)) continue;
    const declaredSize = Number(entry?._data?.uncompressedSize || 0);
    if (declaredSize > MAX_IMPORT_BYTES) throw new Error(`${rel} 中的文件过大`);
    const targetRel = safeRelPath(`${prefix}/${entryRel}`);
    const target = safeJoin(jobDir, targetRel);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const data = await entry.async('nodebuffer');
    total += data.length;
    if (total > MAX_IMPORT_BYTES) throw new Error(`${rel} 解压后体积过大`);
    await fsp.writeFile(target, data);
  }
  await fsp.rm(full, { force: true });
}

function flattenRow(row) {
  if (!row || typeof row !== 'object') return {};
  const output = {};
  for (const [key, value] of Object.entries(row)) {
    const header = cleanText(key, 100).trim();
    if (!header) continue;
    if (value == null) output[header] = '';
    else if (typeof value === 'object' && !(value instanceof Date)) {
      if (Array.isArray(value.richText)) output[header] = value.richText.map((item) => item.text || '').join('');
      else if (value.text != null) output[header] = String(value.text);
      else if (value.result != null) output[header] = String(value.result);
      else output[header] = String(value);
    } else {
      output[header] = String(value);
    }
  }
  return output;
}

function parseCsv(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];
    if (quoted) {
      if (char === '"') {
        if (clean[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char === '\r') {
      // Skip CR; LF ends the row.
    } else {
      field += char;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function rowsFromTable(matrix) {
  const filtered = matrix.filter((row) => row.some((value) => String(value ?? '').trim()));
  if (!filtered.length) return [];
  const headers = filtered[0].map((value, index) => cleanText(value, 100).trim() || `column_${index + 1}`);
  return filtered.slice(1).map((row) => {
    const item = {};
    headers.forEach((header, index) => {
      item[header] = row[index] == null ? '' : String(row[index]);
    });
    return item;
  });
}

async function readSpreadsheetRows(jobDir, rel) {
  const full = safeJoin(jobDir, rel);
  if (/\.csv$/i.test(rel)) {
    const text = await fsp.readFile(full, 'utf8');
    return rowsFromTable(parseCsv(text));
  }
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(full);
  const rows = [];
  workbook.eachSheet((sheet) => {
    const matrix = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const values = [];
      const count = Math.max(row.cellCount, 1);
      for (let index = 1; index <= count; index += 1) {
        const value = row.getCell(index).value;
        if (value instanceof Date) values.push(value.toISOString().slice(0, 10));
        else if (value && typeof value === 'object') {
          if (Array.isArray(value.richText)) values.push(value.richText.map((item) => item.text || '').join(''));
          else if (value.text != null) values.push(String(value.text));
          else if (value.result != null) values.push(String(value.result));
          else values.push(String(value));
        } else values.push(value == null ? '' : String(value));
      }
      matrix.push(values);
    });
    rows.push(...rowsFromTable(matrix));
  });
  return rows;
}

async function walkFiles(root) {
  const output = [];
  async function walk(dir, prefix) {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith('.') || HIDDEN_RE.test(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await walk(full, rel);
      else if (entry.isFile()) {
        const stat = await fsp.stat(full);
        output.push({ rel, size: stat.size });
      }
    }
  }
  await walk(root, '');
  return output;
}

async function loadMaterials(jobDir, rel, fallbackBankId) {
  const rows = await readQuestionFile(jobDir, rel);
  return rows
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      ...item,
      material_id: cleanText(item.material_id || item.materialId || '', 80).trim(),
      bank_id: cleanText(item.bank_id || fallbackBankId || '', 120).trim(),
      title: cleanText(item.title || '', 300),
      text: cleanText(item.text || '', 50000),
      images: normalizeImages(item.images),
      source: item.source ? cleanText(item.source, 500) : null,
      tags: parseTags(item.tags),
    }))
    .filter((item) => item.material_id);
}

function mergeMaterials(group, materials) {
  const seen = new Set(group.materials.map((item) => item.material_id));
  for (const material of materials) {
    if (seen.has(material.material_id)) continue;
    group.materials.push(material);
    seen.add(material.material_id);
  }
}

async function parseGroups(jobDir, targetBankId = '') {
  const initialFiles = await walkFiles(jobDir);
  const zipFiles = initialFiles.filter((file) => /\.zip$/i.test(file.rel));
  for (let index = 0; index < zipFiles.length; index += 1) {
    await extractZip(jobDir, zipFiles[index].rel, index);
  }
  const files = (await walkFiles(jobDir)).filter((file) => !/\.zip$/i.test(file.rel));
  if (files.some((file) => /\.xls$/i.test(file.rel))) {
    throw new Error('暂不支持旧版 .xls，请用 Excel 另存为 .xlsx 或 CSV 后再导入');
  }
  const jsonFiles = files.filter((file) => JSON_RE.test(file.rel));
  const sheetFiles = files.filter((file) => SHEET_RE.test(file.rel));

  const manifestFile = jsonFiles.find((file) => baseName(file.rel) === 'manifest.json');
  let manifest = null;
  if (manifestFile) {
    try {
      manifest = JSON.parse((await fsp.readFile(safeJoin(jobDir, manifestFile.rel), 'utf8')).replace(/^\uFEFF/, ''));
    } catch {
      throw new Error('manifest.json 不是有效 JSON');
    }
  }

  const groups = new Map();
  const usedBankFiles = new Set();
  const usedMaterialFiles = new Set();
  const warnings = [];

  if (manifest?.banks?.length) {
    for (const bank of manifest.banks) {
      if (!bank || typeof bank !== 'object') continue;
      const sourceBankId = cleanText(bank.bank_id || '', 120).trim();
      if (!sourceBankId) continue;
      const declaredFile = cleanText(bank.file || '', 500).trim();
      const file = jsonFiles.find((item) => item.rel === declaredFile || item.rel.endsWith(`/${declaredFile}`));
      if (!file) {
        warnings.push(`manifest 中声明的题库文件不存在：${declaredFile || sourceBankId}`);
        continue;
      }
      usedBankFiles.add(file.rel);
      const rows = await readQuestionFile(jobDir, file.rel);
      const group = groupFor(groups, sourceBankId, {
        name: bank.name,
        subject: bank.subject,
        module: bank.module,
        prefix: bank.prefix,
        description: bank.description,
      });
      group.baseDir = dirName(file.rel);
      group.sourceFiles.push(file.rel);
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        group.questions.push({ ...row, bank_id: sourceBankId });
      }
      if (Number(bank.count) > 0 && rows.length !== Number(bank.count)) {
        warnings.push(`${bank.name || sourceBankId} 声明 ${bank.count} 题，实际读取到 ${rows.length} 题`);
      }
      const materialRel = cleanText(bank.materials || '', 500).trim();
      let materialFile = materialRel
        ? jsonFiles.find((item) => item.rel === materialRel || item.rel.endsWith(`/${materialRel}`))
        : null;
      if (!materialFile) {
        materialFile = jsonFiles.find(
          (item) => baseName(item.rel) === 'materials.jsonl' && dirName(item.rel) === group.baseDir,
        );
      }
      if (materialFile) {
        usedMaterialFiles.add(materialFile.rel);
        mergeMaterials(group, await loadMaterials(jobDir, materialFile.rel, sourceBankId));
      }
    }
  }

  const bankFiles = jsonFiles.filter((file) => /(^|\/)bank\.(jsonl|json)$/i.test(file.rel) && !usedBankFiles.has(file.rel));
  for (const file of bankFiles) {
    const dir = dirName(file.rel);
    const sourceBankId = dir && dir !== '.' ? dir.split('/').pop() : stemName(baseName(file.rel));
    const group = groupFor(groups, sourceBankId, {
      name: sourceBankId,
      subject: '导入',
      module: sourceBankId,
    });
    group.baseDir = dir === '.' ? '' : dir;
    group.sourceFiles.push(file.rel);
    const rows = await readQuestionFile(jobDir, file.rel);
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      group.questions.push({ ...row, bank_id: row.bank_id || sourceBankId });
    }
    const materialFile = jsonFiles.find(
      (item) => baseName(item.rel) === 'materials.jsonl' && dirName(item.rel) === group.baseDir,
    );
    if (materialFile && !usedMaterialFiles.has(materialFile.rel)) {
      usedMaterialFiles.add(materialFile.rel);
      mergeMaterials(group, await loadMaterials(jobDir, materialFile.rel, sourceBankId));
    }
  }

  const reservedJson = new Set([
    ...usedBankFiles,
    ...bankFiles.map((file) => file.rel),
    ...usedMaterialFiles,
    ...(manifestFile ? [manifestFile.rel] : []),
  ]);
  for (const file of jsonFiles) {
    if (reservedJson.has(file.rel)) continue;
    if (baseName(file.rel) === 'manifest.json' || /(^|\/)materials?\.(jsonl|json)$/i.test(file.rel)) continue;
    const rows = await readQuestionFile(jobDir, file.rel);
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const sourceBankId = cleanText(row.bank_id || stemName(baseName(file.rel)), 120).trim() || 'import';
      const base = file.rel.split('/').slice(0, -1).join('/');
      const group = groupFor(groups, sourceBankId, {
        name: sourceBankId,
        subject: '导入',
        module: sourceBankId,
      });
      if (!group.baseDir) group.baseDir = base;
      if (!group.sourceFiles.includes(file.rel)) group.sourceFiles.push(file.rel);
      group.questions.push({ ...row, bank_id: sourceBankId });
    }
  }

  for (const file of jsonFiles) {
    if (!/(^|\/)materials?\.(jsonl|json)$/i.test(file.rel) || usedMaterialFiles.has(file.rel)) continue;
    const fallback = dirName(file.rel) === '.' ? 'import' : dirName(file.rel).split('/').pop();
    const materials = await loadMaterials(jobDir, file.rel, fallback);
    for (const material of materials) {
      const target = [...groups.values()].find(
        (group) =>
          normName(group.sourceBankId) === normName(material.bank_id) ||
          (group.baseDir && group.baseDir === dirName(file.rel)),
      );
      if (target) mergeMaterials(target, [material]);
    }
  }

  for (const file of sheetFiles) {
    const fileBase = stemName(baseName(file.rel));
    const rows = await readSpreadsheetRows(jobDir, file.rel);
    rows.forEach((rawRow, rowIndex) => {
      if (!rawRow || !Object.values(rawRow).some((value) => String(value).trim())) return;
      const payload = parsePayload(rawRow.payload_json);
      const sourceBankId = cleanText(rawRow.bank_id || payload.bank_id || fileBase, 120).trim() || fileBase;
      const row = flattenRow(rawRow);
      const q = {
        ...payload,
        ...row,
        bank_id: sourceBankId,
        type: row.type || row.knowledge_type || payload.type || '',
        format: row.format || payload.format || '',
        chapter: row.chapter || payload.chapter || '',
        section: row.section || payload.section || null,
        point: row.point || payload.point || null,
        difficulty: row.difficulty || payload.difficulty || '',
        stem: row.stem || payload.stem || '',
        analysis: row.analysis || payload.analysis || '',
        reference_answer: row.reference_answer || payload.reference_answer || '',
        word_limit: row.word_limit || payload.word_limit || null,
        tags: parseTags(row.tags || payload.tags),
        source: payload.source || (row.source_raw ? { raw: row.source_raw } : { raw: '导入' }),
      };
      delete q.payload_json;
      const bankMeta = {
        name: row.bank_name || payload.bank_name || fileBase,
        subject: row.bank_subject || payload.bank_subject || '导入',
        module: row.bank_module || payload.bank_module || fileBase,
        description: row.bank_description || payload.bank_description || '从表格导入',
        prefix: row.bank_prefix || payload.bank_prefix || '',
      };
      const group = groupFor(groups, sourceBankId, bankMeta);
      if (!group.baseDir) group.baseDir = dirName(file.rel) === '.' ? '' : dirName(file.rel);
      if (!group.sourceFiles.includes(file.rel)) group.sourceFiles.push(file.rel);
      group.questions.push(q);
      if (payload.material && typeof payload.material === 'object') {
        const materialId = cleanText(payload.material.material_id || payload.material.materialId || '', 80).trim();
        if (materialId) {
          mergeMaterials(group, [
            {
              ...payload.material,
              material_id: materialId,
              bank_id: sourceBankId,
              title: cleanText(payload.material.title || '', 300),
              text: cleanText(payload.material.text || '', 50000),
              images: normalizeImages(payload.material.images),
              tags: parseTags(payload.material.tags),
            },
          ]);
        }
      }
      if (!group.questions.length) warnings.push(`${file.rel} 第 ${rowIndex + 2} 行未识别为题目`);
    });
  }

  const named = new Map();
  for (const group of groups.values()) {
    if (!group.questions.length) continue;
    const key = targetBankId ? 'target' : normName(group.name || group.sourceBankId);
    if (!named.has(key)) {
      named.set(key, {
        ...group,
        key: '',
        questions: [],
        materials: [],
        sourceFiles: [],
        sourceNames: [],
      });
    }
    const target = named.get(key);
    target.questions.push(...group.questions);
    mergeMaterials(target, group.materials);
    for (const file of group.sourceFiles) {
      if (!target.sourceFiles.includes(file)) target.sourceFiles.push(file);
    }
    target.sourceNames.push(group.name);
    if (!target.baseDir && group.baseDir) target.baseDir = group.baseDir;
    if (!target.prefix && group.prefix) target.prefix = group.prefix;
  }

  let output = [...named.values()];
  if (targetBankId) {
    output = output.slice(0, 1);
    if (output[0]) {
      output[0].sourceNames = [...new Set(output[0].sourceNames || [])];
      output[0].name = '追加题目';
    }
  }
  if (!output.length) throw new Error('没有找到可导入的题目');

  return output.map((group, groupIndex) => {
    const prefix =
      cleanText(group.prefix || '', 12).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) ||
      cleanText(group.sourceBankId, 12).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) ||
      'Q';
    const questions = group.questions
      .map((row, index) => normalizeQuestion(row, group, index))
      .filter(Boolean);
    assignExternalIds(questions, prefix);
    const formats = [...new Set(questions.map((question) => question.format))];
    return {
      ...group,
      key: `g${groupIndex + 1}`,
      prefix,
      questions,
      formats,
      name: targetBankId ? group.name : cleanText(group.name || group.sourceBankId, 100).trim() || group.sourceBankId,
    };
  });
}

function dedupeStats(questions, existingRows = []) {
  const existingIds = new Set(existingRows.map((row) => row.external_id));
  const existingFingerprints = new Set(existingRows.map(rowFingerprint));
  const seen = new Set();
  const usedIds = new Set(existingIds);
  const prefix = questions[0]?.externalId?.split('-')[0] || 'Q';
  let max = 0;
  for (const id of existingIds) {
    const match = String(id).match(/(\d+)$/);
    if (match) max = Math.max(max, Number(match[1]));
  }
  const added = [];
  let duplicates = 0;
  let renamed = 0;
  for (const question of questions) {
    const fingerprint = questionFingerprint(question);
    if (existingFingerprints.has(fingerprint) || seen.has(fingerprint)) {
      duplicates += 1;
      continue;
    }
    let externalId = question.externalId;
    if (!externalId || usedIds.has(externalId)) {
      externalId = nextNumericId(prefix, usedIds, max + 1);
      max = Math.max(max, Number(externalId.match(/(\d+)$/)?.[1] || 0));
      renamed += 1;
    }
    usedIds.add(externalId);
    seen.add(fingerprint);
    added.push({ ...question, externalId });
  }
  return { added, duplicates, renamed };
}

function flagSummary(questions) {
  const counts = {};
  for (const question of questions) {
    for (const flag of question.flags || []) {
      if (!FLAG_LABELS[flag]) continue;
      counts[flag] = (counts[flag] || 0) + 1;
    }
  }
  return Object.entries(counts).map(([flag, count]) => ({ flag, label: FLAG_LABELS[flag], count }));
}

function previewGroup(group, db, userId, targetBankId) {
  let targetRow = null;
  let action = 'new';
  if (targetBankId) {
    targetRow = db.prepare('SELECT * FROM banks WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(targetBankId, userId);
    if (!targetRow) throw new Error('要追加的题库不存在');
    action = 'append';
  } else {
    const sameName = db.prepare(`
      SELECT * FROM banks WHERE user_id = ? AND deleted_at IS NULL AND lower(replace(trim(name), ' ', '')) = ?
      ORDER BY created_at ASC LIMIT 1
    `).get(userId, normName(group.name));
    if (sameName) {
      targetRow = sameName;
      action = 'append';
    }
  }

  let added = group.questions.length;
  let duplicates = 0;
  let renamed = 0;
  if (action === 'append' && targetRow) {
    const rows = db.prepare('SELECT * FROM questions WHERE bank_id = ? ORDER BY sort_order ASC').all(targetRow.id);
    const stats = dedupeStats(group.questions, rows);
    added = stats.added.length;
    duplicates = stats.duplicates;
    renamed = stats.renamed;
  }

  return {
    key: group.key,
    name: action === 'append' ? targetRow.name : group.name,
    sourceName: group.sourceNames?.[0] || group.name,
    sourceNames: [...new Set(group.sourceNames || [group.name])],
    subject: action === 'append' ? targetRow.subject : group.subject,
    module: action === 'append' ? targetRow.module : group.module,
    description: action === 'append' ? targetRow.description : group.description,
    prefix: action === 'append' ? targetRow.prefix : group.prefix,
    sourceBankId: group.sourceBankId,
    action,
    targetBankId: targetRow?.id || null,
    targetBankName: targetRow?.name || null,
    questionCount: group.questions.length,
    added,
    duplicates,
    renamed,
    formats: group.formats,
    flags: flagSummary(group.questions),
    samples: group.questions.slice(0, 3).map((question) => ({
      externalId: question.externalId,
      stem: question.stem.replace(/\n+/g, ' ').slice(0, 90),
      format: question.format,
    })),
    sourceFiles: group.sourceFiles.slice(0, 12),
    materialCount: group.materials.length,
  };
}

export async function analyzeImportJob({ dataDir, jobDir, userId, targetBankId, db }) {
  const groups = await parseGroups(jobDir, targetBankId);
  const previewGroups = groups.map((group) => previewGroup(group, db, userId, targetBankId));
  const totals = previewGroups.reduce(
    (summary, group) => ({
      groups: summary.groups + 1,
      questions: summary.questions + group.questionCount,
      added: summary.added + group.added,
      duplicates: summary.duplicates + group.duplicates,
      renamed: summary.renamed + group.renamed,
      flags: summary.flags + group.flags.reduce((count, flag) => count + flag.count, 0),
    }),
    { groups: 0, questions: 0, added: 0, duplicates: 0, renamed: 0, flags: 0 },
  );
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + IMPORT_TTL_MS).toISOString();
  const payload = {
    version: 1,
    jobId: path.basename(jobDir),
    userId,
    targetBankId: targetBankId || '',
    createdAt,
    expiresAt,
    groups,
    totals,
    warnings: [],
  };
  await fsp.writeFile(path.join(jobDir, 'analysis.json'), JSON.stringify(payload), 'utf8');
  return {
    jobId: payload.jobId,
    expiresAt,
    targetBankId: payload.targetBankId,
    totals,
    groups: previewGroups,
  };
}

export async function readImportJob(dataDir, jobId, userId) {
  const cleanId = path.basename(String(jobId || ''));
  if (!cleanId || cleanId !== String(jobId || '')) throw new Error('导入任务不存在');
  const jobDir = path.join(dataDir, 'imports', cleanId);
  let raw;
  try {
    raw = await fsp.readFile(path.join(jobDir, 'analysis.json'), 'utf8');
  } catch {
    throw new Error('导入任务已失效，请重新选择文件');
  }
  const analysis = JSON.parse(raw);
  if (analysis.userId !== userId) throw new Error('导入任务不属于当前账号');
  if (new Date(analysis.expiresAt).getTime() < Date.now()) {
    await fsp.rm(jobDir, { recursive: true, force: true });
    throw new Error('导入任务已过期，请重新选择文件');
  }
  return { jobDir, analysis };
}

export async function discardImportJob(dataDir, jobId, userId) {
  try {
    const { jobDir } = await readImportJob(dataDir, jobId, userId);
    await fsp.rm(jobDir, { recursive: true, force: true });
  } catch {
    // A missing or expired job is already effectively discarded.
  }
}

async function cleanupImportJobs(dataDir) {
  const root = path.join(dataDir, 'imports');
  await fsp.mkdir(root, { recursive: true });
  const entries = await fsp.readdir(root, { withFileTypes: true }).catch(() => []);
  const now = Date.now();
  await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map(async (entry) => {
        const dir = path.join(root, entry.name);
        const stat = await fsp.stat(dir).catch(() => null);
        if (stat && now - stat.mtimeMs > IMPORT_TTL_MS) {
          await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
        }
      }),
  );
}

export { cleanupImportJobs };

function safeUniqueBankName(db, userId, requested, excludeId = '') {
  const base = cleanText(requested || '导入题库', 100).trim() || '导入题库';
  let name = base;
  let index = 2;
  while (
    db.prepare(`
      SELECT id FROM banks
      WHERE user_id = ? AND deleted_at IS NULL AND id != ? AND lower(replace(trim(name), ' ', '')) = ?
      LIMIT 1
    `).get(userId, excludeId, normName(name))
  ) {
    name = `${base}（${index}）`;
    index += 1;
  }
  return name;
}

function bankIdForGroup(group) {
  return crypto.randomUUID();
}

function normalizeMaterialForDb(material) {
  return {
    externalId: cleanText(material.material_id || '', 80).trim(),
    title: cleanText(material.title || '', 300),
    text: cleanText(material.text || '', 50000),
    images: normalizeImages(material.images),
    source: material.source ? cleanText(material.source, 500) : null,
    tags: parseTags(material.tags),
  };
}

function mimeFor(file) {
  return IMAGE_MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

function resolveSourceAsset(jobDir, group, src, fileIndex) {
  const raw = String(src || '').trim();
  if (!raw || /^(https?:|data:|blob:|\/api\/)/i.test(raw)) return null;
  if (!IMAGE_RE.test(raw)) return null;
  const normalized = raw.replace(/\\/g, '/').replace(/^\.?\//, '');
  const candidates = [];
  if (group.baseDir) candidates.push(path.posix.join(group.baseDir, normalized));
  candidates.push(normalized);
  if (normalized.startsWith('assets/') && group.baseDir) {
    candidates.push(path.posix.join(group.baseDir, normalized.replace(/^assets\//, '')));
  }
  for (const candidate of candidates) {
    const rel = path.posix.normalize(candidate);
    const found = fileIndex.byRel.get(rel.toLowerCase());
    if (found) return found;
  }
  const base = baseName(normalized).toLowerCase();
  const byBase = fileIndex.byBase.get(base);
  if (byBase?.length === 1) return byBase[0];
  return null;
}

async function buildFileIndex(jobDir) {
  const files = await walkFiles(jobDir);
  const byRel = new Map();
  const byBase = new Map();
  for (const file of files) {
    if (!IMAGE_RE.test(file.rel)) continue;
    byRel.set(file.rel.toLowerCase(), file);
    const base = baseName(file.rel).toLowerCase();
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(file);
  }
  return { byRel, byBase };
}

async function importAsset({ jobDir, assetsDir, db, userId, bankId, group, fileIndex, src, assetState }) {
  const file = resolveSourceAsset(jobDir, group, src, fileIndex);
  if (!file) return null;
  const full = safeJoin(jobDir, file.rel);
  const data = await fsp.readFile(full);
  const hash = crypto.createHash('sha1').update(data).digest('hex').slice(0, 12);
  const ext = path.extname(file.rel).toLowerCase();
  const storedName = `${hash}-${safeSegment(stemName(baseName(file.rel)), 'image', 60)}${ext}`;
  const relativePath = `${bankId}/${storedName}`;
  const targetDir = path.join(assetsDir, bankId);
  const target = path.join(targetDir, storedName);
  const existing = assetState.bySource.get(file.rel);
  if (existing) return existing;
  await fsp.mkdir(targetDir, { recursive: true });
  if (!fs.existsSync(target)) {
    await fsp.writeFile(target, data);
    assetState.createdFiles.add(target);
  }
  const assetId = crypto.randomUUID();
  const now = new Date().toISOString();
  const existingRow = db.prepare('SELECT id FROM assets WHERE bank_id = ? AND path = ? LIMIT 1').get(bankId, relativePath);
  if (!existingRow) {
    db.prepare(`
      INSERT INTO assets (id, user_id, bank_id, filename, mime, path, size, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(assetId, userId, bankId, storedName, mimeFor(file.rel), relativePath, data.length, now);
  }
  const url = `/api/assets/${encodeURIComponent(bankId)}/${encodeURIComponent(storedName)}`;
  assetState.bySource.set(file.rel, url);
  return url;
}

async function rewriteImages(images, context) {
  const output = [];
  for (const image of images || []) {
    const url = await importAsset({ ...context, src: image.src });
    output.push(url ? { ...image, src: url } : image);
  }
  return output;
}

async function prepareQuestionAssets(question, context) {
  const prepared = { ...question };
  prepared.images = await rewriteImages(question.images, context);
  prepared.analysisImages = await rewriteImages(question.analysisImages, context);
  prepared.options = [];
  for (const option of question.options || []) {
    prepared.options.push({
      ...option,
      images: await rewriteImages(option.images, context),
    });
  }
  return prepared;
}

async function prepareMaterialsAssets(materials, context) {
  const output = [];
  for (const material of materials || []) {
    const normalized = normalizeMaterialForDb(material);
    normalized.images = await rewriteImages(normalized.images, context);
    output.push(normalized);
  }
  return output;
}

function insertQuestion(db, userId, bankId, question, sortOrder) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO questions (
      id, user_id, bank_id, external_id, type, subtype, format, chapter, section, point, difficulty,
      source_json, tags_json, stem, images_json, options_json, answer_json, analysis, analysis_images_json,
      reference_answer, word_limit, rubric_json, dimensions_json, blanks_json, left_json, right_json, items_json,
      material_id, stats_json, flags_json, sort_order, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    userId,
    bankId,
    question.externalId,
    question.type,
    question.subtype,
    question.format,
    question.chapter,
    question.section,
    question.point,
    question.difficulty,
    json(question.source, {}),
    json(question.tags, []),
    question.stem,
    json(question.images, []),
    json(question.options, []),
    json(question.answer, null),
    question.analysis,
    json(question.analysisImages, []),
    question.referenceAnswer,
    question.wordLimit,
    json(question.rubric, []),
    json(question.dimensions, []),
    json(question.blanks, []),
    json(question.left, []),
    json(question.right, []),
    json(question.items, []),
    question.materialId,
    json(question.stats, {}),
    json(question.flags, []),
    sortOrder,
    now,
    now,
  );
  return id;
}

function insertMaterials(db, userId, bankId, materials) {
  const now = new Date().toISOString();
  for (const material of materials) {
    if (!material.externalId) continue;
    db.prepare('DELETE FROM materials WHERE bank_id = ? AND external_id = ?').run(bankId, material.externalId);
    db.prepare(`
      INSERT INTO materials (id, user_id, bank_id, external_id, title, text, images_json, source, tags_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      userId,
      bankId,
      material.externalId,
      material.title,
      material.text,
      json(material.images, []),
      material.source,
      json(material.tags, []),
      now,
      now,
    );
  }
}

function nextSortOrder(db, bankId) {
  return Number(db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS value FROM questions WHERE bank_id = ?').get(bankId).value) + 10;
}

function bankFormats(db, bankId) {
  return db.prepare('SELECT DISTINCT format FROM questions WHERE bank_id = ? ORDER BY format').all(bankId).map((row) => row.format);
}

function bankDto(row, formats) {
  return {
    id: row.id,
    name: row.name,
    subject: row.subject,
    module: row.module,
    description: row.description,
    prefix: row.prefix,
    accent: row.accent,
    icon: row.icon,
    questionCount: Number(row.question_count || 0),
    formats,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function commitImportJob({ dataDir, assetsDir, db, userId, jobId, overrides = [] }) {
  const { jobDir, analysis } = await readImportJob(dataDir, jobId, userId);
  const overrideMap = new Map((Array.isArray(overrides) ? overrides : []).map((item) => [String(item.key), item]));
  const fileIndex = await buildFileIndex(jobDir);
  const assetState = { bySource: new Map(), createdFiles: new Set() };
  const summary = {
    firstBankId: '',
    banks: 0,
    createdBanks: 0,
    appended: 0,
    imported: 0,
    duplicates: 0,
    renamed: 0,
  };

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const group of analysis.groups) {
      const override = overrideMap.get(group.key) || {};
      let action = String(override.action || '').trim();
      let targetRow = null;

      if (analysis.targetBankId) {
        targetRow = db.prepare('SELECT * FROM banks WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(analysis.targetBankId, userId);
        if (!targetRow) throw new Error('要追加的题库不存在');
        action = 'append';
      } else if (!action) {
        targetRow = db.prepare(`
          SELECT * FROM banks WHERE user_id = ? AND deleted_at IS NULL
            AND lower(replace(trim(name), ' ', '')) = ?
          ORDER BY created_at ASC LIMIT 1
        `).get(userId, normName(override.name || group.name));
        action = targetRow ? 'append' : 'new';
      } else if (override.targetBankId) {
        targetRow = db.prepare('SELECT * FROM banks WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(override.targetBankId, userId);
        if (!targetRow) throw new Error('目标题库不存在');
      } else if (action === 'append') {
        targetRow = db.prepare(`
          SELECT * FROM banks WHERE user_id = ? AND deleted_at IS NULL
            AND lower(replace(trim(name), ' ', '')) = ?
          ORDER BY created_at ASC LIMIT 1
        `).get(userId, normName(override.name || group.name));
      }

      if (action === 'append' && !targetRow) action = 'new';
      if (['overwrite', 'merge'].includes(action) && !targetRow) action = 'new';
      if (!['append', 'new', 'overwrite', 'merge'].includes(action)) action = 'new';

      const assetContext = {
        jobDir,
        assetsDir,
        db,
        userId,
        group,
        fileIndex,
        assetState,
      };

      if (action === 'append') {
        const existingRows = db.prepare('SELECT * FROM questions WHERE bank_id = ? ORDER BY sort_order ASC').all(targetRow.id);
        const stats = dedupeStats(group.questions, existingRows);
        if (!stats.added.length) {
          summary.duplicates += stats.duplicates;
          continue;
        }
        let order = nextSortOrder(db, targetRow.id);
        for (const question of stats.added) {
          const prepared = await prepareQuestionAssets(question, { ...assetContext, bankId: targetRow.id });
          insertQuestion(db, userId, targetRow.id, prepared, order);
          order += 10;
        }
        const materials = await prepareMaterialsAssets(group.materials, { ...assetContext, bankId: targetRow.id });
        insertMaterials(db, userId, targetRow.id, materials);
        db.prepare('UPDATE banks SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), targetRow.id);
        summary.appended += stats.added.length;
        summary.imported += stats.added.length;
        summary.duplicates += stats.duplicates;
        summary.renamed += stats.renamed;
        summary.banks += 1;
        if (!summary.firstBankId) summary.firstBankId = targetRow.id;
        continue;
      }

      let bankId;
      let bankName;
      let prefix;
      if (action === 'new') {
        bankId = bankIdForGroup(group);
        bankName = safeUniqueBankName(db, userId, override.name || group.name);
        prefix =
          cleanText(override.prefix || group.prefix || bankName, 12).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) ||
          group.prefix ||
          'Q';
        const now = new Date().toISOString();
        const maxOrder = Number(db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS value FROM banks WHERE user_id = ?').get(userId).value);
        db.prepare(`
          INSERT INTO banks (id, user_id, name, subject, module, description, prefix, accent, icon, sort_order, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          bankId,
          userId,
          bankName,
          cleanText(override.subject ?? group.subject, 60).trim(),
          cleanText(override.module ?? group.module, 60).trim(),
          cleanText(override.description ?? group.description, 500).trim(),
          prefix,
          '#8f3b2c',
          'book',
          maxOrder + 10,
          now,
          now,
        );
        summary.createdBanks += 1;
      } else {
        bankId = targetRow.id;
        bankName = targetRow.name;
        prefix = targetRow.prefix || group.prefix || 'Q';
        if (action === 'overwrite') {
          db.prepare('DELETE FROM questions WHERE bank_id = ?').run(bankId);
          db.prepare('DELETE FROM materials WHERE bank_id = ?').run(bankId);
          db.prepare('DELETE FROM assets WHERE bank_id = ?').run(bankId);
        }
        db.prepare(`
          UPDATE banks SET name = ?, subject = ?, module = ?, description = ?, prefix = ?, updated_at = ?
          WHERE id = ? AND user_id = ?
        `).run(
          safeUniqueBankName(db, userId, override.name || targetRow.name, bankId),
          cleanText(override.subject ?? targetRow.subject, 60).trim(),
          cleanText(override.module ?? targetRow.module, 60).trim(),
          cleanText(override.description ?? targetRow.description, 500).trim(),
          cleanText(override.prefix || targetRow.prefix, 16).trim() || targetRow.prefix || 'Q',
          new Date().toISOString(),
          bankId,
          userId,
        );
        if (action === 'merge') {
          const incomingIds = new Set(group.questions.map((question) => question.externalId));
          for (const id of incomingIds) {
            const row = db.prepare('SELECT id FROM questions WHERE bank_id = ? AND external_id = ?').get(bankId, id);
            if (row) db.prepare('DELETE FROM questions WHERE id = ?').run(row.id);
          }
        }
      }

      let order = nextSortOrder(db, bankId);
      let added = 0;
      for (const question of group.questions) {
        const prepared = await prepareQuestionAssets(question, { ...assetContext, bankId });
        insertQuestion(db, userId, bankId, prepared, order);
        order += 10;
        added += 1;
      }
      const materials = await prepareMaterialsAssets(group.materials, { ...assetContext, bankId });
      insertMaterials(db, userId, bankId, materials);
      db.prepare('UPDATE banks SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), bankId);
      summary.imported += added;
      summary.banks += 1;
      if (!summary.firstBankId) summary.firstBankId = bankId;
    }

    db.exec('COMMIT');
    await fsp.rm(jobDir, { recursive: true, force: true });
    return summary;
  } catch (error) {
    db.exec('ROLLBACK');
    await Promise.all([...assetState.createdFiles].map((file) => fsp.rm(file, { force: true }).catch(() => undefined)));
    throw error;
  }
}

export function importFlagLabels() {
  return FLAG_LABELS;
}
