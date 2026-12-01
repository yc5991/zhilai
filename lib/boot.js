// 主题与字体启动脚本。
// 原先内联在 index.html，`_headers` 的 CSP 为 script-src 'self'，内联脚本会被浏览器拦截；
// 这里保持原有行为，只是改成同源外部脚本。
(function () {
  var stored = null;
  try {
    stored = localStorage.getItem("orange_home_theme");
  } catch (e) {}
  var light = stored
    ? stored === "light"
    : window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: light)").matches;
  if (light) document.body.classList.add("light");

  function apply(isLight) {
    document.body.classList.toggle("light", isLight);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", isLight ? "#f7f7f4" : "#000000");
    var btn = document.getElementById("themeBtn");
    if (btn)
      btn.setAttribute("aria-label", isLight ? "切换到暗色" : "切换到亮色");
    try {
      localStorage.setItem("orange_home_theme", isLight ? "light" : "dark");
    } catch (e) {}
  }

  // Google Fonts 样式表先以 media="print" 异步加载，再切回 all；
  // 原来的 onload 内联处理器同样会被 CSP 拦截。
  function enableFonts() {
    var link = document.getElementById("fontStyles");
    if (link) link.media = "all";
  }

  document.addEventListener("DOMContentLoaded", function () {
    var btn = document.getElementById("themeBtn");
    if (btn)
      btn.addEventListener("click", function () {
        apply(!document.body.classList.contains("light"));
      });
    apply(document.body.classList.contains("light"));
    enableFonts();
  });
  enableFonts();
})();
