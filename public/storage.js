/** 이 브라우저에 남겨 두는 값: 최근 본 종목과 백테스트의 파는 조건. */

const RECENT_KEY = "aia.recent";
const RULES_KEY = "aia.exit-rules";
const ASSETS_KEY = "aia.active-assets";
const RECENT_LIMIT = 12;

// engine/backtest.py 의 DEFAULT_RULES 와 같다.
const DEFAULT_RULES = { stop_loss: "15", take_profit: "", max_days: "63" };

export const recentStocks = () => read(RECENT_KEY, []);

export function rememberStock({ symbol, name, market }) {
  const others = recentStocks().filter((stock) => stock.symbol !== symbol);
  write(RECENT_KEY, [{ symbol, name, market }, ...others].slice(0, RECENT_LIMIT));
}

export const savedRules = () => ({ ...DEFAULT_RULES, ...read(RULES_KEY, {}) });
export const saveRules = (rules) => write(RULES_KEY, rules);

/** 액티브 자산의 금액(원). 이 기기에만 저장하고 어디로도 보내지 않는다. */
export const savedAssets = () => read(ASSETS_KEY, "");
export const saveAssets = (won) => write(ASSETS_KEY, won);

function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 저장하지 못해도 화면은 그대로 쓸 수 있다.
  }
}
