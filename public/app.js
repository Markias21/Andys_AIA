/** 주소(#/...)에 맞는 화면을 보여준다. */

import { homeView } from "./views/home.js";
import { indicatorView } from "./views/market.js";
import { searchBox } from "./views/search.js";
import { stockView } from "./views/stock.js";

const view = document.getElementById("view");

function show() {
  const [page, key, tab] = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  if (page === "stock" && key) view.replaceChildren(stockView(key, tab));
  else if (page === "market" && key) view.replaceChildren(indicatorView(key));
  else view.replaceChildren(homeView());
  scrollTo(0, 0);
}

document.getElementById("search").append(searchBox());
addEventListener("hashchange", show);
show();
