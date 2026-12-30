/** 주소(#/...)에 맞는 화면을 보여준다. */

import { isLocal } from "./config.js";
import { isSignedIn, SESSION_EVENT } from "./supabase.js";
import { goldView } from "./views/gold.js";
import { homeView } from "./views/home.js";
import { loginView } from "./views/login.js";
import { journalView } from "./views/journal.js";
import { indicatorView } from "./views/market.js";
import { outlookView } from "./views/outlook.js";
import { portfolioView } from "./views/portfolio.js";
import { searchBox } from "./views/search.js";
import { stockView } from "./views/stock.js";
import { stocksView } from "./views/stocks.js";

const view = document.getElementById("view");
const search = document.getElementById("search");
const menu = document.getElementById("menu");

function show() {
  const [page, key, tab] = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  // 휴대폰 화면은 로그인해야 쓸 수 있다. PC 에서는 즐겨찾기에만 로그인이 필요하다.
  const mustSignIn = !isLocal && !isSignedIn();
  search.hidden = menu.hidden = mustSignIn;
  if (mustSignIn || (page === "login" && !isSignedIn())) view.replaceChildren(loginView());
  else if (page === "stock" && key) view.replaceChildren(stockView(key, tab));
  else if (page === "stocks") view.replaceChildren(stocksView(key, tab));
  else if (page === "outlook") view.replaceChildren(outlookView(key, tab));
  else if (page === "portfolio") view.replaceChildren(portfolioView());
  else if (page === "journal") view.replaceChildren(journalView());
  else if (page === "market" && key === "gold_premium") view.replaceChildren(goldView());
  else if (page === "market" && key) view.replaceChildren(indicatorView(key));
  else view.replaceChildren(homeView());
  scrollTo(0, 0);
}

// 알림을 누르면 서비스 워커(sw.js)가 열 화면을 알려준다.
navigator.serviceWorker?.addEventListener("message", ({ data }) => (location.hash = `#/${data.path}`));
search.append(searchBox());
addEventListener("hashchange", show);
addEventListener(SESSION_EVENT, show);
show();
