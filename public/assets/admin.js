// Admin helpers. Every page also works without JavaScript; this only adds conveniences.
(function () {
  // Clickable table rows
  document.addEventListener('click', function (e) {
    var row = e.target.closest('tr[data-href]');
    if (row && !e.target.closest('a, button, input, select, label')) location.href = row.dataset.href;
  });

  // Confirm destructive actions
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-confirm]');
    if (el && !confirm(el.dataset.confirm)) e.preventDefault();
  });

  // Copy-to-clipboard buttons
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-copy]');
    if (!el) return;
    navigator.clipboard.writeText(el.dataset.copy).then(function () {
      var t = el.textContent;
      el.textContent = 'Copied!';
      setTimeout(function () { el.textContent = t; }, 1500);
    });
  });

  // +/- steppers
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('.stepper [data-step]');
    if (!btn) return;
    var input = btn.parentElement.querySelector('input');
    input.value = String((parseInt(input.value, 10) || 0) + parseInt(btn.dataset.step, 10));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // Warn before leaving a form with unsaved changes
  document.querySelectorAll('form[data-dirty-guard]').forEach(function (form) {
    var dirty = false;
    form.addEventListener('input', function () { dirty = true; });
    form.addEventListener('submit', function () { dirty = false; });
    window.addEventListener('beforeunload', function (e) {
      if (dirty) { e.preventDefault(); e.returnValue = ''; }
    });
  });

  // Auto-fill the slug from the product name for new products
  var slugSource = document.querySelector('[data-slug-source]');
  var slugTarget = document.querySelector('[data-slug-target]');
  if (slugSource && slugTarget && !slugTarget.value) {
    var touched = false;
    slugTarget.addEventListener('input', function () { touched = true; });
    slugSource.addEventListener('input', function () {
      if (touched) return;
      slugTarget.value = slugSource.value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
    });
  }

  // Add rows from <template> (variants, bundle items)
  var rowIndex = 1000;
  function wireAdder(btnSel, tplSel, tableSel) {
    var btn = document.querySelector(btnSel);
    var tpl = document.querySelector(tplSel);
    var table = document.querySelector(tableSel);
    if (!btn || !tpl || !table) return;
    btn.addEventListener('click', function () {
      var html = tpl.innerHTML.replace(/__i__/g, String(rowIndex++));
      table.querySelector('tbody').insertAdjacentHTML('beforeend', html);
      var first = table.querySelector('tbody tr:last-child input:not([type=hidden]), tbody tr:last-child select');
      if (first) first.focus();
    });
  }
  wireAdder('[data-add-variant]', '[data-variant-template]', '[data-variants]');
  wireAdder('[data-add-bundle]', '[data-bundle-template]', '[data-bundle]');
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-remove-row]');
    if (btn) btn.closest('tr').remove();
  });

  // Filter table rows by text
  document.querySelectorAll('[data-table-filter]').forEach(function (input) {
    var table = document.querySelector(input.dataset.tableFilter);
    if (!table) return;
    input.addEventListener('input', function () {
      var q = input.value.trim().toLowerCase();
      table.querySelectorAll('tbody tr').forEach(function (tr) {
        tr.hidden = q && tr.textContent.toLowerCase().indexOf(q) === -1;
      });
    });
  });

  // Resize photos in the browser before upload: a 1600px main image and a 600px thumbnail (WebP).
  var upload = document.querySelector('form[data-image-upload]');
  if (upload && window.createImageBitmap && HTMLCanvasElement.prototype.toBlob) {
    var status = upload.querySelector('[data-upload-status]');
    function resize(bitmap, max, type) {
      var scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return new Promise(function (resolve) {
        canvas.toBlob(function (blob) { resolve({ blob: blob, w: canvas.width, h: canvas.height }); }, type, 0.85);
      });
    }
    upload.addEventListener('submit', function (e) {
      var files = Array.prototype.slice.call(upload.querySelector('input[type=file]').files);
      if (!files.length) return;
      e.preventDefault();
      var btn = upload.querySelector('button');
      btn.disabled = true;
      status.textContent = 'Preparing ' + files.length + ' photo' + (files.length > 1 ? 's' : '') + '…';
      var fd = new FormData();
      // Test WebP support once; fall back to JPEG.
      var probe = document.createElement('canvas');
      var type = probe.toDataURL('image/webp').indexOf('data:image/webp') === 0 ? 'image/webp' : 'image/jpeg';
      var ext = type === 'image/webp' ? 'webp' : 'jpg';
      files
        .reduce(function (p, file, i) {
          return p.then(function () {
            return createImageBitmap(file).then(function (bmp) {
              return Promise.all([resize(bmp, 1600, type), resize(bmp, 600, type)]).then(function (out) {
                fd.append('full', new File([out[0].blob], 'photo-' + i + '.' + ext, { type: type }));
                fd.append('thumb', new File([out[1].blob], 'thumb-' + i + '.' + ext, { type: type }));
                fd.append('dims', out[0].w + 'x' + out[0].h);
              });
            });
          });
        }, Promise.resolve())
        .then(function () {
          status.textContent = 'Uploading…';
          return fetch(upload.action, { method: 'POST', body: fd, headers: { Accept: 'application/json' } });
        })
        .then(function (r) {
          if (!r.ok) throw new Error('upload failed');
          location.href = location.pathname + '?msg=uploaded';
        })
        .catch(function () {
          status.textContent = 'Could not process those photos in the browser. Uploading the originals…';
          upload.submit();
        });
    });
  }
})();
