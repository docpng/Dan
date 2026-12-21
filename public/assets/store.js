// Shared storefront helpers: cart storage (localStorage), header badge, toast.
(function () {
  var KEY = 'sfaa_cart_v1';
  function read() {
    try {
      var items = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(items) ? items.filter(function (i) { return i && i.variantId > 0 && i.qty > 0; }) : [];
    } catch (e) { return []; }
  }
  function write(items) {
    try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) {}
    badge();
  }
  function count() { return read().reduce(function (n, i) { return n + i.qty; }, 0); }
  function badge() {
    var el = document.querySelector('[data-cart-count]');
    if (!el) return;
    var n = count();
    el.textContent = n > 99 ? '99+' : String(n);
    el.hidden = n === 0;
  }
  var toastTimer;
  function toast(html) {
    var el = document.querySelector('[data-toast]');
    if (!el) return;
    el.innerHTML = html;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 4000);
  }

  window.SFAACart = {
    items: read,
    set: write,
    add: function (variantId, qty) {
      var items = read();
      var found = items.find(function (i) { return i.variantId === variantId; });
      if (found) found.qty = Math.min(25, found.qty + qty);
      else items.push({ variantId: variantId, qty: Math.min(25, qty) });
      write(items);
    },
    update: function (variantId, qty) {
      var items = read()
        .map(function (i) { return i.variantId === variantId ? { variantId: i.variantId, qty: Math.min(25, qty) } : i; })
        .filter(function (i) { return i.qty > 0; });
      write(items);
    },
    clear: function () { write([]); },
    toast: toast,
  };

  if (document.querySelector('[data-clear-cart]')) write([]);
  badge();
  window.addEventListener('storage', function (e) { if (e.key === KEY) badge(); });
})();
