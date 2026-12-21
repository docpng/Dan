// Cart page: prices the locally stored cart on the server, then hands off to Stripe Checkout.
(function () {
  var root = document.querySelector('[data-cart]');
  if (!root) return;
  var Cart = window.SFAACart;
  var discountsOn = root.dataset.discounts === '1';
  var CODE_KEY = 'sfaa_code';
  var code = discountsOn ? sessionStorage.getItem(CODE_KEY) || '' : '';
  var notice = '';
  var busy = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(c) { return (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toFixed(2); }

  function post(url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, status: r.status, body: j }; });
    });
  }

  function load() {
    var items = Cart.items();
    if (!items.length) return render(null);
    return post('/api/cart', { items: items, code: code || undefined }).then(function (res) {
      var cart = res.body;
      // Drop items that no longer exist.
      if (cart.removed && cart.removed.length) {
        Cart.set(items.filter(function (i) { return cart.removed.indexOf(i.variantId) === -1; }));
        notice = 'Some items are no longer available and were removed from your cart.';
      }
      if (code && cart.discountError) {
        notice = cart.discountError;
        code = '';
        sessionStorage.removeItem(CODE_KEY);
      }
      render(cart);
    }).catch(function () {
      root.innerHTML = '<p class="alert">Could not load your cart. Please refresh the page.</p>';
    });
  }

  function render(cart) {
    if (!cart || !cart.lines.length) {
      root.innerHTML =
        (notice ? '<p class="alert">' + esc(notice) + '</p>' : '') +
        '<div class="empty"><p class="lede" style="margin:0 auto 20px">Your cart is empty.</p><a href="/#shop" class="btn btn-primary">Shop the collection</a></div>';
      return;
    }
    var lines = cart.lines.map(function (l) {
      var max = l.available == null ? 25 : Math.max(1, Math.min(25, l.available));
      return (
        '<li class="cart-line" data-variant="' + l.variantId + '">' +
        '<a href="/products/' + esc(l.slug) + '"><img src="' + esc(l.image) + '" alt="" width="88" height="88" loading="lazy"></a>' +
        '<div><h3><a href="/products/' + esc(l.slug) + '">' + esc(l.name) + '</a></h3>' +
        '<div class="line-meta">' + (l.variantName !== 'Default' ? esc(l.variantName) + ' &middot; ' : '') + money(l.unitPrice) + '</div>' +
        (l.error ? '<div class="line-err">' + esc(l.error) + '</div>' : '') +
        (l.backorder ? '<div class="line-meta">Backordered: ships when restocked</div>' : '') +
        '</div>' +
        '<div class="line-right"><strong>' + money(l.lineTotal) + '</strong>' +
        '<div class="qty"><button type="button" data-q="-1" aria-label="Decrease">&minus;</button>' +
        '<input type="number" min="0" max="' + max + '" value="' + l.qty + '" aria-label="Quantity for ' + esc(l.name) + '" data-qty-input>' +
        '<button type="button" data-q="1" aria-label="Increase"' + (l.qty >= max ? ' disabled' : '') + '>+</button></div>' +
        '<button type="button" class="btn-link small" data-remove>Remove</button></div>' +
        '</li>'
      );
    }).join('');

    var shipNote = '';
    if (cart.freeShippingOver > 0) {
      var after = cart.subtotal - cart.discount;
      if (after >= cart.freeShippingOver) shipNote = '<div class="ship-progress">You get <strong>free shipping</strong>!</div>';
      else
        shipNote =
          '<div class="ship-progress">Add <strong>' + money(cart.freeShippingOver - after) + '</strong> more for free shipping' +
          '<div class="ship-bar"><span style="width:' + Math.round((after / cart.freeShippingOver) * 100) + '%"></span></div></div>';
    }

    var codeBox = '';
    if (discountsOn) {
      codeBox = cart.discountCode
        ? '<div class="code-row"><span class="muted">Code <strong>' + esc(cart.discountCode.code.toUpperCase()) + '</strong> applied</span> <button type="button" class="btn-link small" data-remove-code>Remove</button></div>'
        : '<form class="code-row" data-code-form><input name="code" placeholder="Discount code" aria-label="Discount code" autocomplete="off"><button class="btn btn-ghost" style="padding:10px 16px">Apply</button></form>';
    }

    root.innerHTML =
      (notice ? '<p class="alert">' + esc(notice) + '</p>' : '') +
      '<ul class="cart-lines">' + lines + '</ul>' +
      '<div class="cart-summary">' + shipNote + codeBox +
      '<dl><dt>Subtotal</dt><dd>' + money(cart.subtotal) + '</dd>' +
      (cart.discount ? '<dt>Discount</dt><dd>' + money(-cart.discount) + '</dd>' : '') +
      '<dt>Shipping</dt><dd>' + (cart.shipping ? money(cart.shipping) : 'Free') + '</dd>' +
      '<dt class="total">Total</dt><dd class="total">' + money(cart.total) + '</dd></dl>' +
      '<p class="muted small">Sales tax is calculated at checkout.</p>' +
      '<button type="button" class="btn btn-primary btn-block" data-checkout' + (cart.ok ? '' : ' disabled') + '>' +
      (cart.ok ? 'Checkout securely' : 'Fix the items above to check out') + '</button>' +
      '<p class="muted small" style="text-align:center;margin:12px 0 0">Payments are processed securely by Stripe.</p></div>';
    notice = '';
  }

  root.addEventListener('click', function (e) {
    var line = e.target.closest('[data-variant]');
    if (line && e.target.closest('[data-q]')) {
      var input = line.querySelector('[data-qty-input]');
      var next = (parseInt(input.value, 10) || 0) + parseInt(e.target.closest('[data-q]').dataset.q, 10);
      Cart.update(Number(line.dataset.variant), Math.max(0, Math.min(parseInt(input.max, 10) || 25, next)));
      load();
    } else if (line && e.target.closest('[data-remove]')) {
      Cart.update(Number(line.dataset.variant), 0);
      load();
    } else if (e.target.closest('[data-remove-code]')) {
      code = '';
      sessionStorage.removeItem(CODE_KEY);
      load();
    } else if (e.target.closest('[data-checkout]')) {
      checkout(e.target.closest('[data-checkout]'));
    }
  });

  root.addEventListener('change', function (e) {
    var input = e.target.closest('[data-qty-input]');
    if (!input) return;
    var line = input.closest('[data-variant]');
    Cart.update(Number(line.dataset.variant), Math.max(0, Math.min(parseInt(input.max, 10) || 25, parseInt(input.value, 10) || 0)));
    load();
  });

  root.addEventListener('submit', function (e) {
    var form = e.target.closest('[data-code-form]');
    if (!form) return;
    e.preventDefault();
    code = form.code.value.trim();
    if (code) sessionStorage.setItem(CODE_KEY, code);
    load();
  });

  function checkout(btn) {
    if (busy) return;
    busy = true;
    btn.disabled = true;
    btn.textContent = 'Redirecting to secure checkout…';
    post('/api/checkout', { items: Cart.items(), code: code || undefined })
      .then(function (res) {
        if (res.ok && res.body.url) {
          window.location.href = res.body.url;
          return;
        }
        notice = res.body.error || 'Checkout failed. Please try again.';
        busy = false;
        load();
      })
      .catch(function () {
        notice = 'Network error. Please try again.';
        busy = false;
        load();
      });
  }

  // Returning from Stripe without paying: release the held stock right away.
  var params = new URLSearchParams(location.search);
  var cancelled = params.get('cancelled');
  if (cancelled) {
    history.replaceState(null, '', '/cart');
    notice = 'Checkout was cancelled. Your cart is saved below.';
    post('/api/checkout/cancel', { order: cancelled }).catch(function () {}).then(load);
  } else {
    load();
  }
})();
