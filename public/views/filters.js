/** 종목 찾기와 전망 화면이 함께 쓰는 조건 입력. */

import { el } from "../dom.js";
import { industryName, SECTORS } from "../industries.js";
import { MIN_MARKET_CAPS, OPINION_WINDOWS } from "../stocks.js";

export function industrySelect(stocks, selected, onSelect) {
  return select("산업", industryOptions(stocks, selected), onSelect);
}

export function marketCapSelect(market, selected, onSelect) {
  return numberSelect("최소 시가총액", MIN_MARKET_CAPS[market], selected, onSelect);
}

function numberSelect(label, items, selected, onSelect) {
  const options = items.map(([value, text]) => option(value, text, value === selected));
  return select(label, options, (value) => onSelect(Number(value)));
}

export const windowSelect = (selected, onSelect) => numberSelect("의견이 나온 시기", OPINION_WINDOWS, selected, onSelect);

const FIRM_COUNTS = [1, 2, 3, 5, 10].map((count) => [count, `${count}곳 이상`]);
export const firmCountSelect = (selected, onSelect) => numberSelect("의견을 낸 증권사", FIRM_COUNTS, selected, onSelect);

export function checkbox(label, checked, onChange) {
  return el("label", { class: "check" }, el("input", { type: "checkbox", checked, onchange: ({ target }) => onChange(target.checked) }), label);
}

/** 섹터가 있는 시장(미국)은 섹터로 묶고, 섹터 전체도 고를 수 있게 한다. */
function industryOptions(stocks, selected) {
  const byName = (a, b) => industryName(a).localeCompare(industryName(b), "ko");
  const names = (items) => [...new Set(items.map(({ industry }) => industry).filter(Boolean))].sort(byName);
  const item = (name, text = industryName(name)) => option(name, text, name === selected);
  const sectors = Object.keys(SECTORS).filter((sector) => stocks.some((stock) => stock.sector === sector));
  const items = sectors.length
    ? sectors.map((sector) =>
        el(
          "optgroup",
          { label: industryName(sector) },
          item(sector, `${industryName(sector)} 전체`),
          names(stocks.filter((stock) => stock.sector === sector)).map((name) => item(name)),
        ),
      )
    : names(stocks).map((name) => item(name));
  return [option("", "전체", !selected), ...items];
}

const option = (value, text, selected) => el("option", { value, selected }, text);

function select(label, options, onSelect) {
  return el("label", { class: "field" }, label, el("select", { onchange: ({ target }) => onSelect(target.value) }, options));
}
