// Köprü phone page: runs in any phone browser (iPhone Safari included).
// Plain JavaScript, no build step, served by the PC on the local network.
'use strict';

(function () {
  var TEXT = {
    tr: {
      waitTitle: 'Bilgisayarda onay bekleniyor',
      waitBody: 'Bilgisayarın ekranında çıkan isteğe "İzin ver" de.',
      deniedTitle: 'Bağlanılamadı',
      deniedBody: 'Bu sayfanın kodu eski ya da istek reddedildi. Bilgisayardaki Köprü\'de Wi-Fi paylaşım sayfasını açıp QR kodu yeniden okut.',
      offlineTitle: 'Bilgisayara ulaşılamıyor',
      offlineBody: 'Köprü bilgisayarda açık mı? Telefon ve bilgisayar aynı Wi-Fi ağında olmalı.',
      revokedBody: 'Bu telefonun bağlantısı bilgisayardan kaldırıldı. Yeniden bağlanmak için QR kodu okut.',
      retry: 'Yeniden dene',
      codeTitle: 'Bilgisayardaki kodu yaz',
      codeBody: 'Bilgisayarda Köprü > Wi-Fi paylaşım sayfasında, adresin yanında 6 karakterlik bir kod var.',
      connect: 'Bağlan',
      codeWrong: 'Kod tutmadı. Bilgisayardaki kodu kontrol et.',
      tooMany: 'Çok fazla yanlış deneme. Biraz bekle ya da QR kodu okut.',
      connected: 'Bağlı',
      connecting: 'Bağlanıyor',
      sendTitle: 'Bilgisayara gönder',
      pickMedia: 'Fotoğraf veya video',
      pickFiles: 'Dosya',
      textTitle: 'Yazı gönder',
      textPlaceholder: 'Bilgisayara bir yazı ya da link gönder',
      send: 'Gönder',
      fromPc: 'Bilgisayardan gelenler',
      offersEmpty: 'Bilgisayarda Köprü\'den bir dosya paylaştığında burada indirilebilir.',
      texts: 'Yazılar',
      textsEmpty: 'Gönderdiğin ve bilgisayardan gelen yazılar burada.',
      sent: 'Gönderildi',
      saved: 'Bilgisayara kaydedildi',
      failed: 'Gönderilemedi',
      waiting: 'Sırada',
      copy: 'Kopyala',
      copied: 'Kopyalandı',
      download: 'İndir',
      pc: 'Bilgisayar',
      you: 'Bu telefon',
      cancel: 'İptal',
      cancelled: 'İptal edildi',
      foot: 'Bu sayfa yalnızca aynı ağdaki bilgisayarınla konuşur. Ana ekrana ekleyerek uygulama gibi açabilirsin.',
      saveHint: 'Fotoğrafı kaydetmek için görsele basılı tut.',
    },
    en: {
      waitTitle: 'Waiting for approval on the computer',
      waitBody: 'Choose "Allow" on the request that appears on the computer screen.',
      deniedTitle: 'Could not connect',
      deniedBody: 'This page\'s code is old or the request was denied. Open Wi-Fi sharing in Köprü on the computer and scan the QR code again.',
      offlineTitle: 'Cannot reach the computer',
      offlineBody: 'Is Köprü open on the computer? The phone and the computer must be on the same Wi-Fi network.',
      revokedBody: 'This phone was removed on the computer. Scan the QR code to connect again.',
      retry: 'Try again',
      codeTitle: 'Type the code from the computer',
      codeBody: 'In Köprü on the computer, the Wi-Fi sharing page shows a 6-character code next to the address.',
      connect: 'Connect',
      codeWrong: 'That code did not work. Check the code on the computer.',
      tooMany: 'Too many wrong tries. Wait a little or scan the QR code.',
      connected: 'Connected',
      connecting: 'Connecting',
      sendTitle: 'Send to computer',
      pickMedia: 'Photo or video',
      pickFiles: 'File',
      textTitle: 'Send text',
      textPlaceholder: 'Send a text or a link to the computer',
      send: 'Send',
      fromPc: 'From the computer',
      offersEmpty: 'Files you share from Köprü on the computer can be downloaded here.',
      texts: 'Text',
      textsEmpty: 'Texts you send and texts from the computer appear here.',
      sent: 'Sent',
      saved: 'Saved on the computer',
      failed: 'Could not send',
      waiting: 'Waiting',
      copy: 'Copy',
      copied: 'Copied',
      download: 'Download',
      pc: 'Computer',
      you: 'This phone',
      cancel: 'Cancel',
      cancelled: 'Cancelled',
      foot: 'This page only talks to your computer on the same network. Add it to your home screen to open it like an app.',
      saveHint: 'Press and hold a picture to save it.',
    },
  };
  var lang = /^tr\b/i.test(navigator.language || '') ? 'tr' : 'en';
  var T = TEXT[lang];
  document.documentElement.lang = lang;

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  document.querySelectorAll('[data-t]').forEach(function (e) {
    e.textContent = T[e.getAttribute('data-t')];
  });
  document.querySelectorAll('[data-tp]').forEach(function (e) {
    e.setAttribute('placeholder', T[e.getAttribute('data-tp')]);
  });

  // ------------------------------------------------------------ state

  var KEY_STORE = 'kopru-key';
  var pair = '';
  var m = /[#&]k=([A-Za-z0-9]+)/.exec(location.hash);
  if (m) {
    pair = m[1];
    // Keep the pairing code out of the address bar and history.
    history.replaceState(null, '', location.pathname);
  }
  var key = '';
  try {
    key = localStorage.getItem(KEY_STORE) || '';
  } catch (e) {
    key = '';
  }
  var phoneId = '';
  var events = null;
  var retryTimer = 0;
  var retryDelay = 1000;

  function deviceName() {
    var ua = navigator.userAgent;
    var dev = /iPad/.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : 'Telefon';
    var model = /Android[^;]*;\s*([^;)]+?)(?:\s+Build|\))/.exec(ua);
    if (dev === 'Android' && model && !/^K$/.test(model[1])) dev = model[1];
    var browser = /CriOS|Chrome/.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /EdgiOS|EdgA/.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Safari/.test(ua) ? 'Safari' : '';
    return browser ? dev + ' (' + browser + ')' : dev;
  }

  function show(screen) {
    ['wait', 'error', 'main', 'code'].forEach(function (s) {
      $('screen-' + s).classList.toggle('hidden', s !== screen);
    });
  }

  function setState(ok) {
    var s = $('state');
    s.classList.toggle('ok', ok);
    s.lastChild.textContent = ok ? T.connected : T.connecting;
  }

  function fail(title, body) {
    setState(false);
    $('error-title').textContent = title;
    $('error-body').textContent = body;
    show('error');
  }

  var toastTimer = 0;
  function toast(text) {
    var t = $('toast');
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      t.classList.add('hidden');
    }, 2200);
  }

  function api(method, path, body) {
    var opts = { method: method, headers: { 'X-Kopru-Key': key } };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts);
  }

  // ------------------------------------------------------------ connect

  function hello() {
    clearTimeout(retryTimer);
    setState(false);
    fetch('/api/hello', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pair: pair, key: key, name: deviceName() }),
    })
      .then(function (r) {
        return r
          .json()
          .catch(function () {
            return {};
          })
          .then(function (j) {
            return { ok: r.ok, status: r.status, body: j };
          });
      })
      .then(function (res) {
        if (res.status === 429) {
          askCode(T.tooMany);
          return;
        }
        if (!res.ok || res.body.status === 'denied') {
          // An old QR or a typo: let the user type the current code.
          askCode(pair ? T.codeWrong : '');
          return;
        }
        key = res.body.key;
        phoneId = res.body.phone;
        try {
          localStorage.setItem(KEY_STORE, key);
        } catch (e) {
          /* private mode: works until the page closes */
        }
        retryDelay = 1000;
        show(res.body.status === 'ok' ? 'main' : 'wait');
        listen();
      })
      .catch(function () {
        fail(T.offlineTitle, T.offlineBody);
        scheduleRetry();
      });
  }

  function scheduleRetry() {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(hello, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 15000);
  }

  function listen() {
    if (events) events.close();
    events = new EventSource('/api/events?k=' + encodeURIComponent(key));
    events.addEventListener('hello', function (e) {
      var d = JSON.parse(e.data);
      setState(true);
      $('pc').textContent = d.pcName || '';
      renderOffers(d.offers || []);
      renderTexts(d.texts || []);
      show(d.approved ? 'main' : 'wait');
    });
    events.addEventListener('approved', function () {
      show('main');
    });
    events.addEventListener('denied', function () {
      events.close();
      fail(T.deniedTitle, T.deniedBody);
    });
    events.addEventListener('revoked', function () {
      events.close();
      try {
        localStorage.removeItem(KEY_STORE);
      } catch (e) {
        /* ignore */
      }
      key = '';
      fail(T.deniedTitle, T.revokedBody);
    });
    events.addEventListener('offers', function (e) {
      renderOffers(JSON.parse(e.data));
    });
    events.addEventListener('text', function (e) {
      var item = JSON.parse(e.data);
      texts.unshift(item);
      renderTexts(texts);
      if (item.from === 'pc') toast(item.text.slice(0, 80));
    });
    events.addEventListener('texts-cleared', function () {
      renderTexts([]);
    });
    events.onerror = function () {
      setState(false);
      events.close();
      events = null;
      scheduleRetry();
    };
  }

  // Phones pause pages in the background; reconnect when it comes back.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && !events && key) hello();
  });
  $('retry').addEventListener('click', function () {
    retryDelay = 1000;
    hello();
  });

  // ------------------------------------------------------------ uploads

  var queue = [];
  var busy = false;

  function size(n) {
    var u = ['B', 'KB', 'MB', 'GB'];
    var i = 0;
    while (n >= 1024 && i < u.length - 1) {
      n /= 1024;
      i++;
    }
    return (i === 0 ? n : n.toFixed(n >= 10 ? 0 : 1)) + ' ' + u[i];
  }

  function ext(name) {
    var i = name.lastIndexOf('.');
    return i > 0 ? name.slice(i + 1, i + 5) : '';
  }

  function addFiles(files) {
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var li = el('li', 'item');
      var main = el('div', 'item-main');
      var name = el('div', 'item-name', f.name);
      var sub = el('div', 'item-sub', size(f.size) + ' · ' + T.waiting);
      var bar = el('div', 'bar');
      var fill = el('i');
      bar.appendChild(fill);
      main.appendChild(name);
      main.appendChild(bar);
      main.appendChild(sub);
      var icon;
      if (/^image\//.test(f.type)) {
        icon = el('img', 'thumb');
        icon.alt = '';
        icon.src = URL.createObjectURL(f);
      } else {
        icon = el('div', 'ext', ext(f.name));
      }
      var cancel = el('button', 'btn soft', T.cancel);
      cancel.type = 'button';
      li.appendChild(icon);
      li.appendChild(main);
      li.appendChild(cancel);
      $('uploads').insertBefore(li, $('uploads').firstChild);
      var job = { file: f, fill: fill, sub: sub, cancel: cancel, bar: bar, xhr: null, done: false };
      cancel.addEventListener(
        'click',
        (function (j) {
          return function () {
            j.done = true;
            if (j.xhr) j.xhr.abort();
            j.sub.textContent = T.cancelled;
            j.cancel.remove();
            j.bar.remove();
          };
        })(job),
      );
      queue.push(job);
    }
    pump();
  }

  function pump() {
    if (busy) return;
    var job = queue.shift();
    if (!job) return;
    if (job.done) return pump();
    busy = true;
    var xhr = new XMLHttpRequest();
    job.xhr = xhr;
    var url = '/api/upload?k=' + encodeURIComponent(key) + '&name=' + encodeURIComponent(job.file.name || 'file') + '&size=' + job.file.size;
    xhr.open('POST', url);
    xhr.upload.onprogress = function (e) {
      if (e.lengthComputable) {
        job.fill.style.width = Math.round((e.loaded / e.total) * 100) + '%';
        job.sub.textContent = size(e.loaded) + ' / ' + size(e.total);
      }
    };
    xhr.onload = function () {
      busy = false;
      job.done = true;
      job.cancel.remove();
      job.bar.remove();
      if (xhr.status >= 200 && xhr.status < 300) {
        job.sub.textContent = size(job.file.size) + ' · ' + T.saved;
        job.sub.className = 'item-sub ok';
      } else {
        job.sub.textContent = T.failed + ' (' + xhr.status + ')';
        job.sub.className = 'item-sub bad';
      }
      pump();
    };
    xhr.onerror = xhr.onabort = function () {
      busy = false;
      if (!job.done) {
        job.done = true;
        job.cancel.remove();
        job.bar.remove();
        job.sub.textContent = T.failed;
        job.sub.className = 'item-sub bad';
      }
      pump();
    };
    xhr.send(job.file);
  }

  ['pick-media', 'pick-files'].forEach(function (id) {
    $(id).addEventListener('change', function (e) {
      if (e.target.files && e.target.files.length) addFiles(e.target.files);
      e.target.value = '';
    });
  });

  // ------------------------------------------------------------ text

  var texts = [];

  $('text-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var box = $('text');
    var value = box.value;
    if (!value.trim()) return;
    api('POST', '/api/text', { text: value }).then(function (r) {
      if (r.ok) {
        box.value = '';
        toast(T.sent);
      } else toast(T.failed);
    }, function () {
      toast(T.failed);
    });
  });

  function copy(text) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () {
        toast(T.copied);
      });
      return;
    }
    // Plain-http fallback (iOS Safari allows this on a tap).
    var ta = el('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'offscreen';
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    try {
      document.execCommand('copy');
      toast(T.copied);
    } catch (e) {
      /* the text stays selectable */
    }
    ta.remove();
  }

  function linkify(container, text) {
    var re = /https?:\/\/[^\s<]+/g;
    var last = 0;
    var mm;
    while ((mm = re.exec(text))) {
      container.appendChild(document.createTextNode(text.slice(last, mm.index)));
      var a = el('a', null, mm[0]);
      a.href = mm[0];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      container.appendChild(a);
      last = mm.index + mm[0].length;
    }
    container.appendChild(document.createTextNode(text.slice(last)));
  }

  function renderTexts(list) {
    texts = list.slice(0, 100);
    var ul = $('texts');
    ul.textContent = '';
    $('texts-empty').classList.toggle('hidden', texts.length > 0);
    texts.forEach(function (t) {
      var li = el('li', 'msg');
      var head = el('div', 'msg-head');
      head.appendChild(el('span', null, t.from === 'pc' ? T.pc : t.from === phoneId ? T.you : ''));
      var b = el('button', 'btn soft', T.copy);
      b.type = 'button';
      b.addEventListener('click', function () {
        copy(t.text);
      });
      head.appendChild(b);
      var body = el('div', 'msg-text');
      linkify(body, t.text);
      li.appendChild(head);
      li.appendChild(body);
      ul.appendChild(li);
    });
  }

  function renderOffers(list) {
    var ul = $('offers');
    ul.textContent = '';
    $('offers-empty').classList.toggle('hidden', list.length > 0);
    list.forEach(function (o) {
      var url = '/api/offers/' + encodeURIComponent(o.id) + '?k=' + encodeURIComponent(key);
      var li = el('li', 'item');
      var icon;
      if (/\.(jpe?g|png|gif|webp|heic)$/i.test(o.name)) {
        icon = el('img', 'thumb');
        icon.alt = o.name;
        icon.src = url;
        icon.loading = 'lazy';
      } else {
        icon = el('div', 'ext', ext(o.name));
      }
      var main = el('div', 'item-main');
      main.appendChild(el('div', 'item-name', o.name));
      main.appendChild(el('div', 'item-sub', size(o.size)));
      var a = el('a', 'btn soft', T.download);
      a.href = url;
      a.setAttribute('download', o.name);
      li.appendChild(icon);
      li.appendChild(main);
      li.appendChild(a);
      ul.appendChild(li);
    });
  }

  function askCode(error) {
    setState(false);
    pair = '';
    var err = $('code-error');
    err.textContent = error || '';
    err.classList.toggle('hidden', !error);
    show('code');
    setTimeout(function () {
      $('code').focus();
    }, 50);
  }

  $('code-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var value = $('code').value.replace(/\s+/g, '').toUpperCase();
    if (value.length < 6) return;
    pair = value;
    hello();
  });

  if (!key && !pair) {
    askCode('');
  } else {
    hello();
  }
})();
