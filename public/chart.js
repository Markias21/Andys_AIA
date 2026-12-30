/** 의존성 없이 SVG 로 그리는 차트. 색은 styles.css 의 클래스가 정한다. */

import { el, svg } from "./dom.js";

const AXIS_WIDTH = 64;
const AXIS_HEIGHT = 22;
const PANEL_GAP = 36;
const TOP = 8;
const DATE_LABEL_WIDTH = 90;
const MAX_CANDLES = 140; // 이보다 많으면 봉이 너무 가늘어 선으로 그린다

/**
 * 날짜 축을 함께 쓰는 여러 칸짜리 차트. 가리키거나 방향키를 누르면 onHover(위치)를 부른다.
 *
 * @param {{dates: string[], label: string, panels: Panel[], onHover: (index: number) => void}} options
 * Panel: {title?, height, values: 축의 범위를 정할 배열들, ticks?, format, includeZero?, draw(scale)}
 */
export function timeChart({ dates, label, panels, onHover }) {
  const box = el("div", { class: "chart", tabindex: "0", role: "img", "aria-label": label });
  const last = dates.length - 1;
  let current = last;
  let geometry = null;

  function render(width) {
    const plot = Math.max(width - AXIS_WIDTH, 1);
    const step = plot / dates.length;
    const x = (index) => (index + 0.5) * step;
    const nodes = [];
    let top = TOP;
    for (const panel of panels) {
      if (panel.title) top += PANEL_GAP;
      nodes.push(drawPanel(panel, top, plot, x, step));
      top += panel.height;
    }
    nodes.push(drawDates(dates, x, plot, top));
    const cursor = svg("line", { class: "cursor", y1: TOP, y2: top });
    box.replaceChildren(svg("svg", { width, height: top + AXIS_HEIGHT }, nodes, cursor));
    geometry = { step, x, cursor };
    point(current, false);
  }

  function point(index, visible = true) {
    if (geometry === null) return; // 아직 너비를 몰라 그리지 못했다
    current = Math.min(Math.max(index, 0), last);
    geometry.cursor.setAttribute("x1", geometry.x(current));
    geometry.cursor.setAttribute("x2", geometry.x(current));
    geometry.cursor.classList.toggle("cursor--on", visible);
    onHover(current);
  }

  box.addEventListener("pointermove", (event) => point(Math.floor((event.clientX - box.getBoundingClientRect().left) / (geometry?.step ?? 1))));
  box.addEventListener("pointerleave", () => point(last, false));
  box.addEventListener("blur", () => point(last, false));
  box.addEventListener("keydown", (event) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!move) return;
    event.preventDefault();
    point(current + move);
  });
  new ResizeObserver(([entry]) => entry.contentRect.width && render(entry.contentRect.width)).observe(box);
  return box;
}

function drawPanel(panel, top, plot, x, step) {
  const [low, high] = extent(panel);
  const y = (value) => top + panel.height - ((value - low) / (high - low)) * panel.height;
  const ticks = panel.ticks ?? niceTicks(low, high, Math.max(2, Math.round(panel.height / 55)));
  return svg(
    "g",
    {},
    panel.title && svg("text", { class: "panel-title", x: 0, y: top - 9 }, panel.title),
    ticks.map((tick) => [
      svg("line", { class: "grid", x1: 0, x2: plot, y1: y(tick), y2: y(tick) }),
      svg("text", { class: "tick", x: plot + 8, y: y(tick) + 4 }, panel.format(tick)),
    ]),
    panel.draw({ x, y, step, bottom: top + panel.height }),
  );
}

function drawDates(dates, x, plot, top) {
  const amount = Math.max(1, Math.min(dates.length, Math.floor(plot / DATE_LABEL_WIDTH)));
  const gap = dates.length / amount;
  return Array.from({ length: amount }, (_, order) => {
    const index = Math.floor((order + 0.5) * gap);
    return svg("text", { class: "tick tick--date", x: x(index), y: top + 16 }, dates[index].slice(2).replaceAll("-", "."));
  });
}

function extent({ values, includeZero, range }) {
  if (range) return range;
  let low = includeZero ? 0 : Infinity;
  let high = includeZero ? 0 : -Infinity;
  for (const value of values.flat()) {
    if (value === null) continue;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  if (low > high) return [0, 1];
  const margin = (high - low) * 0.04 || Math.abs(high) * 0.04 || 1;
  return [includeZero && low === 0 ? 0 : low - margin, high + margin];
}

export function niceTicks(low, high, amount) {
  const rough = (high - low) / amount;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((unit) => unit * power).find((size) => size >= rough);
  const first = Math.ceil(low / step);
  const ticks = [];
  for (let order = first; order * step <= high; order += 1) ticks.push(Number((order * step).toPrecision(12)));
  return ticks;
}

/* ── 칸 안에 그리는 것 ──────────────────────────────────────── */

/** 비어 있는 값에서는 선을 끊는다. */
export function line(values, className) {
  return ({ x, y }) => {
    let path = "";
    let connected = false;
    values.forEach((value, index) => {
      if (value !== null) path += `${connected ? "L" : "M"}${x(index).toFixed(1)} ${y(value).toFixed(1)}`;
      connected = value !== null;
    });
    return svg("path", { class: `line ${className}`, d: path });
  };
}

/** 기준값을 나타내는 가로 점선들. */
export function guides(values, length) {
  return ({ x, y, step }) =>
    values.map((value) => svg("line", { class: "guide", x1: 0, x2: x(length - 1) + step / 2, y1: y(value), y2: y(value) }));
}

/** 이름을 붙인 가로선들. [{value, text, className}] */
export function namedGuides(lines, length) {
  return ({ x, y, step }) =>
    lines.map(({ value, text, className }) => [
      svg("line", { class: `guide ${className}`, x1: 0, x2: x(length - 1) + step / 2, y1: y(value), y2: y(value) }),
      svg("text", { class: `guide-text ${className}`, x: 2, y: y(value) - 4 }, text),
    ]);
}

/** 값이 있는 날에 찍는 점. */
export function dots(values, className) {
  return ({ x, y }) => values.map((value, index) => value !== null && svg("circle", { class: `dot ${className}`, cx: x(index), cy: y(value), r: 3.5 }));
}

export function candles({ open, high, low, close }) {
  if (close.length > MAX_CANDLES) return line(close, "line--price");
  return ({ x, y, step }) => {
    const width = Math.max(1, Math.min(step - 2, 12));
    return close.map((value, index) => {
      const top = Math.min(y(value), y(open[index]));
      const height = Math.max(1, Math.abs(y(value) - y(open[index])));
      return svg(
        "g",
        { class: value >= open[index] ? "candle candle--up" : "candle candle--down" },
        svg("line", { x1: x(index), x2: x(index), y1: y(high[index]), y2: y(low[index]) }),
        svg("rect", { x: x(index) - width / 2, y: top, width, height }),
      );
    });
  };
}

export function bars(values, className) {
  return ({ x, y, step }) => {
    const width = Math.max(0.5, Math.min(step > 4 ? step - 2 : step * 0.8, 12));
    const path = values
      .map((value, index) => (value === null ? "" : `M${(x(index) - width / 2).toFixed(1)} ${y(0).toFixed(1)}h${width.toFixed(1)}V${y(value).toFixed(1)}h${-width.toFixed(1)}z`))
      .join("");
    return svg("path", { class: className, d: path });
  };
}

export function layers(...draws) {
  return (scale) => draws.map((draw) => draw(scale));
}

/** 표 안에 넣는 작은 추세선. 값은 옆의 숫자가 알려주므로 그림만 그린다. */
export function sparkline(values) {
  const [width, height, edge] = [84, 24, 2];
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const points = values.map((value, index) => {
    const x = edge + (index / Math.max(values.length - 1, 1)) * (width - edge * 2);
    return `${x.toFixed(1)},${(height - edge - ((value - low) / span) * (height - edge * 2)).toFixed(1)}`;
  });
  return svg("svg", { class: "spark", width, height, "aria-hidden": "true" }, svg("polyline", { points: points.join(" ") }));
}

/* ── 기간별 막대 ────────────────────────────────────────────── */

const COLUMN_HEIGHT = 110;
const COLUMN_SPACE = 20; // 막대 위아래의 숫자 자리

/** 값이 적은 막대 차트. 모든 막대에 숫자를 적는다. */
export function columns(title, items, format) {
  const known = items.map(({ value }) => value ?? 0);
  const low = Math.min(0, ...known);
  const span = Math.max(0, ...known) - low || 1;
  const y = (value) => COLUMN_SPACE + (1 - (value - low) / span) * COLUMN_HEIGHT;
  const slot = 64;
  const width = 24;
  const bottom = COLUMN_HEIGHT + COLUMN_SPACE * 2;
  return el(
    "figure",
    { class: "columns" },
    el("figcaption", {}, title),
    svg(
      "svg",
      { viewBox: `0 0 ${slot * items.length} ${bottom + 18}`, role: "img", "aria-label": `${title}: ${items.map(({ name, value }) => `${name} ${format(value)}`).join(", ")}` },
      svg("line", { class: "baseline", x1: 0, x2: slot * items.length, y1: y(0), y2: y(0) }),
      items.map(({ name, value }, index) => {
        const center = slot * (index + 0.5);
        return [
          value !== null && svg("path", { class: "column", d: roundedColumn(center - width / 2, width, y(0), y(value)) }),
          svg("text", { class: "column-value", x: center, y: value < 0 ? y(value) + 15 : y(value ?? 0) - 6 }, format(value)),
          svg("text", { class: "tick tick--date", x: center, y: bottom + 14 }, name),
        ];
      }),
    ),
  );
}

function roundedColumn(left, width, base, end) {
  const radius = Math.min(4, Math.abs(end - base));
  const inward = end < base ? radius : -radius;
  return `M${left} ${base}V${end + inward}Q${left} ${end} ${left + radius} ${end}H${left + width - radius}Q${left + width} ${end} ${left + width} ${end + inward}V${base}z`;
}
