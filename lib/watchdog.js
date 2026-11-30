// 看门狗：脚本没跑起来或数据迟迟不来时，给出手动重试入口。
// 原先内联在 index.html，`_headers` 的 CSP 为 script-src 'self'，内联脚本会被浏览器拦截；
// 这里保持原有行为，只是改成同源外部脚本。
(function () {
  function fail(message) {
    var status = document.getElementById("loadStatus");
    if (status && !window.__zhilaiDone) {
      status.textContent = message;
      status.hidden = false;
    }
    var box = document.getElementById("loadError");
    if (box) box.hidden = false;
  }
  window.__zhilaiWatchdog = setTimeout(function () {
    if (!window.__zhilaiDone) fail("加载时间太长，请点“重新读取”，或刷新页面重试");
  }, 9000);
  window.addEventListener(
    "error",
    function (event) {
      if (event && event.target && event.target.tagName === "SCRIPT") {
        clearTimeout(window.__zhilaiWatchdog);
        fail("页面脚本没有加载成功，请刷新重试");
      }
    },
    true,
  );
})();
