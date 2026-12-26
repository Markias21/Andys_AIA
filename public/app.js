/** 주소(#/...)에 맞는 화면을 보여준다. */

import { homeView } from "./views/home.js";
import { searchBox } from "./views/search.js";
import { stockView } from "./views/stock.js";

const view = document.getElementById("view");

function show() {
  const [page, symbol, tab] = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  view.replaceChildren(page === "stock" && symbol ? stockView(symbol, tab) : homeView());
  scrollTo(0, 0);
}

document.getElementById("search").append(searchBox());
addEventListener("hashchange", show);
show();
