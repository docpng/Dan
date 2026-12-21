// Product page: gallery, variant selection, quantity, add to cart.
(function () {
  var gallery = document.querySelector('[data-gallery]');
  if (gallery) {
    var main = gallery.querySelector('[data-gallery-main]');
    gallery.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-src]');
      if (!btn) return;
      main.src = btn.dataset.src;
      main.alt = btn.dataset.alt || '';
      gallery.querySelectorAll('button[data-src]').forEach(function (b) { b.classList.toggle('is-active', b === btn); });
    });
  }

  var form = document.querySelector('[data-buy-form]');
  if (!form) return;
  var priceEl = document.querySelector('[data-price]');
  var note = form.querySelector('[data-stock-note]');
  var qtyInput = form.querySelector('input[name=qty]');
  var addBtn = form.querySelector('[data-add]');

  function selected() {
    return form.querySelector('input[name=variant]:checked') || form.querySelector('input[type=hidden][name=variant]');
  }
  function maxQty() {
    var v = selected();
    var avail = v && v.dataset.available;
    return avail ? Math.min(25, parseInt(avail, 10)) : 25;
  }
  function refresh() {
    var v = selected();
    if (!v) return;
    if (v.dataset.price && priceEl) priceEl.textContent = v.dataset.price;
    var avail = v.dataset.available;
    note.className = 'stock-note';
    if (v.dataset.backorder) {
      note.textContent = 'Out of stock: available on backorder. Ships when restocked.';
    } else if (v.dataset.low && avail) {
      note.textContent = 'Only ' + avail + ' left!';
      note.classList.add('warn');
    } else {
      note.textContent = 'In stock and ready to ship';
    }
    qtyInput.max = String(maxQty());
    if (parseInt(qtyInput.value, 10) > maxQty()) qtyInput.value = String(maxQty());
  }

  form.addEventListener('change', refresh);
  form.querySelectorAll('[data-step]').forEach(function (b) {
    b.addEventListener('click', function () {
      var n = (parseInt(qtyInput.value, 10) || 1) + parseInt(b.dataset.step, 10);
      qtyInput.value = String(Math.max(1, Math.min(maxQty(), n)));
    });
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var v = selected();
    if (!v || addBtn.disabled) return;
    var qty = Math.max(1, Math.min(maxQty(), parseInt(qtyInput.value, 10) || 1));
    var inCart = (window.SFAACart.items().find(function (i) { return i.variantId === Number(v.value); }) || { qty: 0 }).qty;
    var avail = v.dataset.available ? parseInt(v.dataset.available, 10) : Infinity;
    if (inCart + qty > avail) {
      window.SFAACart.toast('You already have the last ' + inCart + ' in your cart. <a href="/cart">View cart</a>');
      return;
    }
    window.SFAACart.add(Number(v.value), qty);
    var data = JSON.parse(document.getElementById('product-data').textContent);
    var label = v.closest('label') ? ' (' + v.closest('label').textContent.trim() + ')' : '';
    var safe = (data.name + label).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
    window.SFAACart.toast('Added ' + safe + ' <a href="/cart">View cart &rarr;</a>');
  });

  refresh();
})();
