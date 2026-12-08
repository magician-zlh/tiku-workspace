function readAttribute(attributes, name) {
  const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attributes);
  if (!match) return null;
  return match[2] ?? match[3] ?? match[4] ?? '';
}

function positiveNumber(value) {
  const number = Number(String(value ?? '').trim());
  return Number.isFinite(number) && number > 0 ? number : null;
}

function formatNumber(value) {
  return String(Number(value.toFixed(4)));
}

/**
 * 部分 SVG 只有 viewBox，没有 width/height。Chromium 在 shrink-to-fit
 * 容器里会把这类图片计算成 0×0。为响应补上固有尺寸，保证所有页面
 * （答题页、详情、放大预览等）都能正常排版。
 */
export function ensureSvgIntrinsicSize(text) {
  const source = String(text ?? '');
  const openTag = /<svg\b[^>]*>/i.exec(source);
  if (!openTag) return source;

  const tag = openTag[0];
  const attributes = tag.slice(4, -1);
  const viewBox = readAttribute(attributes, 'viewBox');
  if (!viewBox) return source;

  const parts = viewBox.trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value))) return source;
  const [, , viewWidth, viewHeight] = parts;
  if (viewWidth <= 0 || viewHeight <= 0) return source;

  const currentWidth = positiveNumber(readAttribute(attributes, 'width'));
  const currentHeight = positiveNumber(readAttribute(attributes, 'height'));
  if (currentWidth && currentHeight) return source;

  let width = currentWidth;
  let height = currentHeight;
  if (width && height) return source;
  if (width) height = (width * viewHeight) / viewWidth;
  else if (height) width = (height * viewWidth) / viewHeight;
  else {
    width = viewWidth;
    height = viewHeight;
  }

  const withoutSize = attributes
    .replace(/\swidth\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\sheight\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  const replacement = `<svg width="${formatNumber(width)}" height="${formatNumber(height)}"${withoutSize}>`;
  return `${source.slice(0, openTag.index)}${replacement}${source.slice(openTag.index + tag.length)}`;
}
