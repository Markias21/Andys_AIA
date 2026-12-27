/** 지표의 지금 값이 과거에 비해 어떤 수준인지 나타내는 표시. */

import { el } from "../dom.js";

export const LEVELS = { very_low: "매우 낮음", low: "낮음", normal: "보통", high: "높음", very_high: "매우 높음" };

export const isExtreme = (level) => level === "very_low" || level === "very_high";

export const levelBadge = (level) => el("span", { class: `level ${isExtreme(level) ? "level--strong" : ""}` }, LEVELS[level]);
