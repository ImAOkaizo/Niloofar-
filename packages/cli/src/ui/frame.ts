/** Options for drawing one framed terminal screen. */
export interface FrameOptions {
  title: string;
  lines: readonly string[];
  hint?: string;
  ascii: boolean;
  color: boolean;
  minWidth?: number;
  maxWidth?: number;
}

interface Glyphs {
  tl: string;
  tr: string;
  bl: string;
  br: string;
  h: string;
  v: string;
}

const UNICODE_GLYPHS: Glyphs = { tl: "╭", tr: "╮", bl: "╰", br: "╯", h: "─", v: "│" };
const ASCII_GLYPHS: Glyphs = { tl: "+", tr: "+", bl: "+", br: "+", h: "-", v: "|" };

const CYAN = "36";
const BOLD_CYAN = "1;36";
const BRAND = "Niloofar";
const PADDING = 2;

/** Number of terminal cells a plain (ANSI-free) string occupies, counting code points. */
export function visibleLength(text: string): number {
  return Array.from(text).length;
}

function truncateText(text: string, max: number, ellipsis: string): string {
  const chars = Array.from(text);
  if (chars.length <= max) {
    return text;
  }
  return chars.slice(0, Math.max(0, max - 1)).join("") + ellipsis;
}

function paint(text: string, codes: string, enabled: boolean): string {
  return enabled
    ? String.fromCharCode(27) + "[" + codes + "m" + text + String.fromCharCode(27) + "[0m"
    : text;
}

/** Draw a rounded frame (or an ASCII box) around `lines` with a brand title and a hint row. */
export function renderFrame(options: FrameOptions): string[] {
  const g = options.ascii ? ASCII_GLYPHS : UNICODE_GLYPHS;
  const ellipsis = options.ascii ? "." : "…";
  const titleSeg = options.title.length > 0 ? ` ${BRAND} ${g.h} ${options.title} ` : ` ${BRAND} `;
  const hintSeg = options.hint !== undefined && options.hint.length > 0 ? ` ${options.hint} ` : "";

  const contentWidth = Math.max(0, ...options.lines.map(visibleLength));
  let width = Math.max(
    options.minWidth ?? 44,
    contentWidth + PADDING * 2,
    visibleLength(titleSeg) + 2,
    visibleLength(hintSeg) + 2,
  );
  if (options.maxWidth !== undefined) {
    width = Math.min(width, Math.max(options.maxWidth, 20));
  }

  const titleShown = truncateText(titleSeg, width - 2, ellipsis);
  const hintShown = truncateText(hintSeg, width - 2, ellipsis);
  const bodyMax = width - PADDING * 2;
  const color = options.color;

  const top =
    paint(g.tl + g.h, CYAN, color) +
    paint(titleShown, BOLD_CYAN, color) +
    paint(g.h.repeat(width - 1 - visibleLength(titleShown)) + g.tr, CYAN, color);

  const bottom =
    hintShown.length > 0
      ? paint(g.bl + g.h, CYAN, color) +
        hintShown +
        paint(g.h.repeat(width - 1 - visibleLength(hintShown)) + g.br, CYAN, color)
      : paint(g.bl + g.h.repeat(width) + g.br, CYAN, color);

  const body = options.lines.map((line) => {
    const text = truncateText(line, bodyMax, ellipsis);
    const rightPad = " ".repeat(width - PADDING - visibleLength(text));
    return (
      paint(g.v, CYAN, color) + " ".repeat(PADDING) + text + rightPad + paint(g.v, CYAN, color)
    );
  });

  return [top, ...body, bottom];
}
