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
      codeBody: 'Bilgisayarda Köprü > Wi-Fi paylaşım sayfasında, QR kodun altında 6 karakterlik bir kod var.',
      connect: 'Bağlan',
      codeWrong: 'Kod tutmadı. Bilgisayardaki kodu kontrol et.',
      tooMany: 'Çok fazla yanlış deneme. Biraz bekle ya da QR kodu okut.',
      connected: 'Bağlı',
      connecting: 'Bağlanıyor',
      tabSend: 'Gönder',
      tabGet: 'Gelenler',
      tabText: 'Yazılar',
      pickMedia: 'Fotoğraf veya video',
      pickMediaSub: 'Seç, hepsi bilgisayara gitsin.',
      pickFiles: 'Dosya seç',
      sentTitle: 'Gönderdiklerin',
      uploadsEmpty: 'Seçtiğin dosyalar burada görünür. Gönderilirken ilerlemesini izleyebilirsin.',
      sending: '{done} / {total} gönderildi',
      allSent: '{n} dosya bilgisayarda',
      textPlaceholder: 'Bilgisayara yazı ya da link gönder',
      send: 'Gönder',
      fromPc: 'Bilgisayardan gelenler',
      offersEmpty: 'Bilgisayarda Köprü\'den bir dosya paylaştığında burada indirilebilir.',
      offersCount: '{n} dosya',
      textsEmpty: 'Gönderdiğin ve bilgisayardan gelen yazılar burada.',
      copyHint: 'Kopyalamak için bir yazıya dokun.',
      failed: 'Gönderilemedi',
      tapRetry: 'Tekrar dene',
      cancel: 'İptal',
      copied: 'Kopyalandı',
      download: 'İndir',
      close: 'Kapat',
      pc: 'Bilgisayar',
      other: 'Başka telefon',
      foot: 'Bu sayfa yalnızca aynı ağdaki bilgisayarınla konuşur.',
      saveHint: 'Kaydetmek için görsele basılı tut.',
      installTitle: 'Ana ekrana ekle',
      installIos: 'Safari\'de Paylaş düğmesine, sonra Ana Ekrana Ekle\'ye dokun. İlk açılışta bilgisayardaki kodu bir kez yazarsın.',
      installOther: 'Tarayıcı menüsünden Ana ekrana ekle\'yi seç, Köprü uygulama gibi açılsın.',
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
      codeBody: 'In Köprü on the computer, the Wi-Fi sharing page shows a 6-character code under the QR code.',
      connect: 'Connect',
      codeWrong: 'That code did not work. Check the code on the computer.',
      tooMany: 'Too many wrong tries. Wait a little or scan the QR code.',
      connected: 'Connected',
      connecting: 'Connecting',
      tabSend: 'Send',
      tabGet: 'Received',
      tabText: 'Text',
      pickMedia: 'Photos or videos',
      pickMediaSub: 'Pick them and they all go to the computer.',
      pickFiles: 'Choose files',
      sentTitle: 'You sent',
      uploadsEmpty: 'Files you pick show up here, with their progress while they are sent.',
      sending: '{done} of {total} sent',
      allSent: '{n} files on the computer',
      textPlaceholder: 'Send a text or a link to the computer',
      send: 'Send',
      fromPc: 'From the computer',
      offersEmpty: 'Files you share from Köprü on the computer can be downloaded here.',
      offersCount: '{n} files',
      textsEmpty: 'Texts you send and texts from the computer appear here.',
      copyHint: 'Tap a text to copy it.',
      failed: 'Not sent',
      tapRetry: 'Try again',
      cancel: 'Cancel',
      copied: 'Copied',
      download: 'Download',
      close: 'Close',
      pc: 'Computer',
      other: 'Another phone',
      foot: 'This page only talks to your computer on the same network.',
      saveHint: 'Press and hold the picture to save it.',
      installTitle: 'Add to Home Screen',
      installIos: 'In Safari tap Share, then Add to Home Screen. The first time it opens, type the code from the computer once.',
      installOther: 'Choose Add to Home screen in the browser menu to open Köprü like an app.',
    },
  };
  var lang = /^tr\b/i.test(navigator.language || '') ? 'tr' : 'en';
  var T = TEXT[lang];
  document.documentElement.lang = lang;

  function fmt(s, vars) {
    return s.replace(/\{(\w+)\}/g, function (_, k) {
      return vars[k];
    });
  }

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  var SVG = 'http://www.w3.org/2000/svg';
  function icon(name, cls) {
    var s = document.createElementNS(SVG, 'svg');
    s.setAttribute('class', cls || 'i');
    s.setAttribute('aria-hidden', 'true');
    var u = document.createElementNS(SVG, 'use');
    u.setAttribute('href', '#i-' + name);
    s.appendChild(u);
    return s;
  }

  document.querySelectorAll('[data-t]').forEach(function (e) {
    e.textContent = T[e.getAttribute('data-t')];
  });
  document.querySelectorAll('[data-tp]').forEach(function (e) {
    e.setAttribute('placeholder', T[e.getAttribute('data-tp')]);
  });
  document.querySelectorAll('[data-tl]').forEach(function (e) {
    e.setAttribute('aria-label', T[e.getAttribute('data-tl')]);
  });

  function store(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch (e) {
      /* private mode: works until the page closes */
    }
    return null;
  }

  // ------------------------------------------------------------ state

  var KEY_STORE = 'kopru-key';
  var pair = '';
  var m = /[#&]k=([A-Za-z0-9]+)/.exec(location.hash);
  if (m) {
    pair = m[1];
    // Keep the pairing code out of the address bar and history.
    history.replaceState(null, '', location.pathname);
  }
  var key = store(KEY_STORE) || '';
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
    var main = screen === 'main';
    $('tabbar').classList.toggle('hidden', !main);
    document.body.classList.toggle('has-tabs', main);
  }

  function setState(ok) {
    var s = $('state');
    s.classList.toggle('ok', ok);
    s.lastChild.textContent = ok ? T.connected : T.connecting;
  }

  function fail(title, body, iconName) {
    setState(false);
    $('error-title').textContent = title;
    $('error-body').textContent = body;
    $('error-icon').firstElementChild.setAttribute('href', '#i-' + (iconName || 'wifi'));
    show('error');
  }

  var toastTimer = 0;
  var toastTap = null;
  function toast(text, onTap) {
    var t = $('toast');
    t.textContent = text;
    toastTap = onTap || null;
    t.classList.toggle('tap', !!onTap);
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      t.classList.add('hidden');
    }, 2200);
  }

  $('toast').addEventListener('click', function () {
    if (!toastTap) return;
    var go = toastTap;
    toastTap = null;
    $('toast').classList.add('hidden');
    go();
  });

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
        store(KEY_STORE, key);
        retryDelay = 1000;
        show(res.body.status === 'ok' ? 'main' : 'wait');
        listen();
      })
      .catch(function () {
        fail(T.offlineTitle, T.offlineBody, 'wifi');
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
      renderTexts(d.texts || [], false);
      show(d.approved ? 'main' : 'wait');
    });
    events.addEventListener('approved', function () {
      show('main');
    });
    events.addEventListener('denied', function () {
      events.close();
      fail(T.deniedTitle, T.deniedBody, 'lock');
    });
    events.addEventListener('revoked', function () {
      events.close();
      store(KEY_STORE, null);
      key = '';
      fail(T.deniedTitle, T.revokedBody, 'lock');
    });
    events.addEventListener('offers', function (e) {
      renderOffers(JSON.parse(e.data));
    });
    events.addEventListener('text', function (e) {
      var item = JSON.parse(e.data);
      texts.unshift(item);
      renderTexts(texts, true);
      if (item.from === 'pc' && tab !== 'text') {
        unreadTexts++;
        updateBadges();
        toast(item.text.slice(0, 80), function () {
          setTab('text');
        });
      }
    });
    events.addEventListener('texts-cleared', function () {
      renderTexts([], false);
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

  // ------------------------------------------------------------ tabs

  var tab = 'send';
  var unreadTexts = 0;

  function setTab(name) {
    tab = name;
    ['send', 'get', 'text'].forEach(function (t) {
      $('pane-' + t).classList.toggle('hidden', t !== name);
    });
    document.querySelectorAll('.tabbar button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === name);
    });
    if (name === 'get') markOffersSeen();
    if (name === 'text') {
      unreadTexts = 0;
      scrollChat();
    }
    updateBadges();
    window.scrollTo(0, name === 'text' ? document.body.scrollHeight : 0);
  }

  document.querySelectorAll('.tabbar button').forEach(function (b) {
    b.addEventListener('click', function () {
      setTab(b.getAttribute('data-tab'));
    });
  });

  function badge(id, n) {
    var b = $(id);
    b.textContent = n > 9 ? '9+' : String(n);
    b.classList.toggle('hidden', !n);
  }

  function updateBadges() {
    badge('badge-get', unseenOffers());
    badge('badge-text', unreadTexts);
  }

  // ------------------------------------------------------------ uploads

  var queue = [];
  var busy = false;
  var batch = [];
  var sentCount = 0;
  var RING = 2 * Math.PI * 20;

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

  function fileFace(li, name, bytes) {
    var box = el('div', 'tile-file');
    var e = ext(name);
    // Not CSS uppercase: under lang="tr" that would turn "zip" into "ZİP".
    box.appendChild(el('span', 'tile-ext', (e || '?').toUpperCase()));
    var foot = el('div');
    foot.appendChild(el('div', 'tile-name', name));
    if (bytes != null) foot.appendChild(el('div', 'tile-size', size(bytes)));
    box.appendChild(foot);
    li.appendChild(box);
  }

  function ring() {
    var wrap = el('div', 'ring');
    var s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 48 48');
    s.setAttribute('aria-hidden', 'true');
    ['track', 'fill'].forEach(function () {
      var c = document.createElementNS(SVG, 'circle');
      c.setAttribute('cx', '24');
      c.setAttribute('cy', '24');
      c.setAttribute('r', '20');
      s.appendChild(c);
    });
    var fill = s.lastChild;
    fill.setAttribute('stroke-dasharray', String(RING));
    fill.setAttribute('stroke-dashoffset', String(RING));
    var label = el('b');
    wrap.appendChild(s);
    wrap.appendChild(label);
    return { el: wrap, fill: fill, label: label };
  }

  function setJobState(job, state) {
    job.state = state;
    job.li.className = 'tile ' + state + (job.li.querySelector('.tile-file') ? ' is-file' : '');
    var busyState = state === 'queued' || state === 'sending';
    job.ring.el.classList.toggle('hidden', !busyState);
    job.x.classList.toggle('hidden', !busyState);
    job.mark.textContent = '';
    job.retry.classList.toggle('hidden', state !== 'failed');
    if (state === 'done') job.mark.appendChild(icon('check'));
    if (state === 'failed') {
      job.mark.appendChild(icon('warn'));
      job.mark.appendChild(el('span', null, T.tapRetry));
    }
  }

  function progress(job, loaded) {
    job.loaded = loaded;
    var p = job.file.size ? loaded / job.file.size : 1;
    job.ring.fill.setAttribute('stroke-dashoffset', String(RING * (1 - p)));
    job.ring.label.textContent = Math.round(p * 100) + '%';
    updateTotals();
  }

  function addFiles(files) {
    var list = $('uploads');
    // The new batch goes on top, in the order it was picked.
    var batchEls = document.createDocumentFragment();
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var li = el('li', 'tile');
      li.title = f.name + ' · ' + size(f.size);
      if (/^image\//.test(f.type)) {
        var img = el('img');
        img.alt = '';
        img.decoding = 'async';
        img.src = URL.createObjectURL(f);
        // HEIC and friends: the browser may not draw them, show the file card.
        img.onerror = (function (l, name, bytes, im) {
          return function () {
            im.remove();
            fileFace(l, name, bytes);
          };
        })(li, f.name, f.size, img);
        li.appendChild(img);
      } else if (/^video\//.test(f.type)) {
        var v = el('video');
        v.muted = true;
        v.playsInline = true;
        v.preload = 'metadata';
        v.src = URL.createObjectURL(f) + '#t=0.1';
        li.appendChild(v);
        var vb = el('span', 'tile-badge');
        vb.appendChild(icon('play'));
        vb.appendChild(document.createTextNode(size(f.size)));
        li.appendChild(vb);
      } else {
        fileFace(li, f.name, f.size);
      }
      var r = ring();
      li.appendChild(r.el);
      var mark = el('div', 'tile-mark');
      li.appendChild(mark);
      var retry = el('button', 'tile-btn hidden');
      retry.type = 'button';
      retry.setAttribute('aria-label', T.tapRetry);
      li.appendChild(retry);
      var x = el('button', 'tile-x');
      x.type = 'button';
      x.setAttribute('aria-label', T.cancel);
      x.appendChild(icon('x'));
      li.appendChild(x);
      batchEls.appendChild(li);

      var job = { file: f, li: li, ring: r, mark: mark, x: x, retry: retry, xhr: null, state: 'queued', loaded: 0 };
      x.addEventListener('click', cancelJob.bind(null, job));
      retry.addEventListener('click', retryJob.bind(null, job));
      setJobState(job, 'queued');
      queue.push(job);
      batch.push(job);
    }
    list.insertBefore(batchEls, list.firstChild);
    $('uploads-empty').classList.add('hidden');
    updateTotals();
    pump();
  }

  function cancelJob(job) {
    if (job.xhr) job.xhr.abort();
    job.state = 'cancelled';
    job.li.remove();
    batch = batch.filter(function (j) {
      return j !== job;
    });
    if (!$('uploads').children.length) $('uploads-empty').classList.remove('hidden');
    updateTotals();
  }

  function retryJob(job) {
    job.loaded = 0;
    progress(job, 0);
    setJobState(job, 'queued');
    if (batch.indexOf(job) < 0) batch.push(job);
    queue.push(job);
    updateTotals();
    pump();
  }

  function updateTotals() {
    var live = batch.filter(function (j) {
      return j.state !== 'cancelled';
    });
    var pending = live.some(function (j) {
      return j.state === 'queued' || j.state === 'sending';
    });
    var bar = $('up-total');
    if (pending) {
      var total = 0;
      var loaded = 0;
      var done = 0;
      live.forEach(function (j) {
        total += j.file.size;
        loaded += j.state === 'done' ? j.file.size : j.loaded;
        if (j.state === 'done') done++;
      });
      bar.classList.remove('hidden');
      bar.firstChild.style.transform = 'scaleX(' + (total ? loaded / total : 0) + ')';
      $('up-summary').textContent = fmt(T.sending, { done: done, total: live.length });
    } else {
      bar.classList.add('hidden');
      batch = [];
      $('up-summary').textContent = sentCount ? fmt(T.allSent, { n: sentCount }) : '';
    }
  }

  function pump() {
    if (busy) return;
    var job = queue.shift();
    if (!job) return;
    if (job.state !== 'queued') return pump();
    busy = true;
    setJobState(job, 'sending');
    progress(job, 0);
    var xhr = new XMLHttpRequest();
    job.xhr = xhr;
    var url = '/api/upload?k=' + encodeURIComponent(key) + '&name=' + encodeURIComponent(job.file.name || 'file') + '&size=' + job.file.size;
    xhr.open('POST', url);
    xhr.upload.onprogress = function (e) {
      if (e.lengthComputable) progress(job, Math.min(job.file.size, e.loaded * (job.file.size / (e.total || 1))));
    };
    xhr.onload = function () {
      busy = false;
      job.xhr = null;
      if (xhr.status >= 200 && xhr.status < 300) {
        sentCount++;
        progress(job, job.file.size);
        setJobState(job, 'done');
      } else {
        setJobState(job, 'failed');
      }
      updateTotals();
      pump();
    };
    xhr.onerror = xhr.onabort = function () {
      busy = false;
      job.xhr = null;
      if (job.state === 'sending') setJobState(job, 'failed');
      updateTotals();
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

  // ------------------------------------------------------------ install hint

  (function () {
    var standalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    if (standalone || store('kopru-install-hidden')) return;
    var ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && 'ontouchend' in document);
    $('install-body').textContent = ios ? T.installIos : T.installOther;
    $('install').classList.remove('hidden');
    $('install-close').addEventListener('click', function () {
      store('kopru-install-hidden', '1');
      $('install').classList.add('hidden');
    });
  })();

  // ------------------------------------------------------------ from the computer

  var offers = [];
  var SEEN_STORE = 'kopru-seen';
  var seen = {};
  try {
    (JSON.parse(store(SEEN_STORE) || '[]') || []).forEach(function (id) {
      seen[id] = true;
    });
  } catch (e) {
    seen = {};
  }

  function unseenOffers() {
    if (tab === 'get') return 0;
    return offers.filter(function (o) {
      return !seen[o.id];
    }).length;
  }

  function markOffersSeen() {
    var ids = offers.map(function (o) {
      return o.id;
    });
    seen = {};
    ids.forEach(function (id) {
      seen[id] = true;
    });
    store(SEEN_STORE, JSON.stringify(ids.slice(0, 200)));
  }

  function offerUrl(o) {
    return '/api/offers/' + encodeURIComponent(o.id) + '?k=' + encodeURIComponent(key);
  }

  function renderOffers(list) {
    offers = list;
    var ul = $('offers');
    ul.textContent = '';
    $('offers-empty').classList.toggle('hidden', list.length > 0);
    $('offers-meta').textContent = list.length ? fmt(T.offersCount, { n: list.length }) : '';
    list.forEach(function (o) {
      var url = offerUrl(o);
      var li = el('li', 'tile');
      li.title = o.name + ' · ' + size(o.size);
      var isImage = /\.(jpe?g|png|gif|webp|heic|heif|avif|bmp)$/i.test(o.name);
      var isVideo = /\.(mp4|mov|m4v|webm|3gp)$/i.test(o.name);
      if (isImage) {
        var img = el('img');
        img.alt = o.name;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.src = url;
        img.onerror = function () {
          img.remove();
          fileFace(li, o.name, o.size);
        };
        li.appendChild(img);
        var open = el('button', 'tile-btn');
        open.type = 'button';
        open.setAttribute('aria-label', o.name);
        open.addEventListener('click', function () {
          openViewer(o);
        });
        li.appendChild(open);
      } else {
        fileFace(li, o.name, o.size);
        if (isVideo) {
          var vb = el('span', 'tile-badge');
          vb.appendChild(icon('play'));
          vb.appendChild(document.createTextNode(ext(o.name).toUpperCase()));
          li.appendChild(vb);
        }
        var dl = el('span', 'tile-dl');
        dl.appendChild(icon('down'));
        li.appendChild(dl);
        var a = el('a', 'tile-btn');
        a.href = url;
        a.setAttribute('download', o.name);
        a.setAttribute('aria-label', T.download + ': ' + o.name);
        li.appendChild(a);
      }
      ul.appendChild(li);
    });
    if (tab === 'get') markOffersSeen();
    updateBadges();
  }

  // ------------------------------------------------------------ viewer

  var viewerOpen = false;

  function openViewer(o) {
    var url = offerUrl(o);
    var img = el('img');
    img.alt = o.name;
    img.src = url;
    $('viewer-stage').textContent = '';
    $('viewer-stage').appendChild(img);
    $('viewer-dl').href = url;
    $('viewer-dl').setAttribute('download', o.name);
    $('viewer').classList.remove('hidden');
    viewerOpen = true;
    // The phone's back gesture closes the picture instead of the page.
    history.pushState({ viewer: 1 }, '');
  }

  function hideViewer() {
    viewerOpen = false;
    $('viewer').classList.add('hidden');
    $('viewer-stage').textContent = '';
  }

  $('viewer-close').addEventListener('click', function () {
    if (viewerOpen) history.back();
  });
  window.addEventListener('popstate', function () {
    if (viewerOpen) hideViewer();
  });

  // ------------------------------------------------------------ text

  var texts = [];
  var box = $('text');
  var sendBtn = document.querySelector('#text-form .send');

  function grow() {
    box.style.height = 'auto';
    box.style.height = Math.min(box.scrollHeight + 2, 140) + 'px';
    sendBtn.disabled = !box.value.trim();
  }
  box.addEventListener('input', grow);
  grow();

  box.addEventListener('focus', function () {
    document.body.classList.add('typing');
  });
  box.addEventListener('blur', function () {
    document.body.classList.remove('typing');
  });

  $('text-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var value = box.value;
    if (!value.trim()) return;
    sendBtn.disabled = true;
    api('POST', '/api/text', { text: value }).then(
      function (r) {
        if (r.ok) {
          box.value = '';
          grow();
        } else {
          sendBtn.disabled = false;
          toast(T.failed);
        }
      },
      function () {
        sendBtn.disabled = false;
        toast(T.failed);
      },
    );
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

  function clock(ms) {
    try {
      return new Date(ms).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  function scrollChat() {
    if (tab !== 'text') return;
    requestAnimationFrame(function () {
      window.scrollTo(0, document.body.scrollHeight);
    });
  }

  function renderTexts(list, live) {
    texts = list.slice(0, 100);
    var ul = $('texts');
    ul.textContent = '';
    $('texts-empty').classList.toggle('hidden', texts.length > 0);
    $('chat-hint').classList.toggle('hidden', texts.length === 0);
    // Newest last, like a conversation.
    texts
      .slice()
      .reverse()
      .forEach(function (t) {
        var mine = t.from === phoneId;
        var li = el('li', 'bubble ' + (mine ? 'mine' : t.from === 'pc' ? 'pc' : 'other'));
        var who = mine ? '' : t.from === 'pc' ? T.pc : T.other;
        var time = t.at ? clock(t.at) : '';
        li.appendChild(el('div', 'bubble-meta', who && time ? who + ' · ' + time : who || time));
        var body = el('div', 'bubble-text');
        linkify(body, t.text);
        body.addEventListener('click', function (e) {
          if (e.target.closest('a')) return;
          copy(t.text);
        });
        li.appendChild(body);
        ul.appendChild(li);
      });
    if (live || tab === 'text') scrollChat();
  }

  // ------------------------------------------------------------ pairing code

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
