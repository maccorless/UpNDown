// What GET /last-ten/embed.js answers. A site puts <script src="https://…/last-ten/embed.js" async></script> where the puzzle should
// be. data-target="#id" puts it in that element instead, and data-max-width sets the widest it may be, in pixels.
export const EMBED_SCRIPT = `(function () {
  'use strict';
  var script = document.currentScript;
  if (!script || !script.src) return;
  var origin = new URL(script.src).origin;
  var target = script.getAttribute('data-target');
  var width = parseInt(script.getAttribute('data-max-width') || '', 10);
  var frame = document.createElement('iframe');
  frame.src = origin + '/last-ten/embed';
  frame.title = 'Last Ten, a daily card puzzle';
  frame.loading = 'lazy';
  frame.allow = 'clipboard-write; web-share';
  frame.style.cssText = 'display:block;width:100%;height:720px;border:0;margin:0 auto;max-width:' + (width > 0 ? width : 560) + 'px';
  window.addEventListener('message', function (event) {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    var data = event.data;
    if (!data || data.type !== 'last-ten:height' || typeof data.height !== 'number' || !isFinite(data.height)) return;
    frame.style.height = Math.max(200, Math.min(3000, Math.ceil(data.height))) + 'px';
  });
  function place() {
    var box = target ? document.querySelector(target) : null;
    if (box) box.appendChild(frame);
    else if (script.parentNode && script.parentNode !== document.head) script.parentNode.insertBefore(frame, script.nextSibling);
    else document.body.appendChild(frame);
  }
  if ((target || script.parentNode === document.head) && document.readyState === 'loading') document.addEventListener('DOMContentLoaded', place);
  else place();
})();
`;
