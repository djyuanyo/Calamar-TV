const viewport = document.querySelector('meta[name=viewport]');
const touch = window.matchMedia('(pointer: coarse)');
if (viewport) {
  const base = viewport.content;
  function tune() {
    viewport.content = touch.matches ? `${base}, maximum-scale=1, user-scalable=no` : base;
  }
  tune();
  touch.addEventListener?.('change', tune);
}
for (const type of ['gesturestart', 'gesturechange']) {
  document.addEventListener(type, event => {
    if (touch.matches && event.cancelable) event.preventDefault();
  }, { passive: false });
}
