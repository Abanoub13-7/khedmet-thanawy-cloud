/* خدمة ثانوي — تحميل الشاشات عند الطلب (lazy.js)
 *
 * المشكلة اللي بيحلها: كل سكربتات التطبيق كانت بتتحمّل مع أول فتح (٦٧ سكربت، ٦٦١ ك.ب)،
 * فالتطبيق ما بيرسمش قبل ما آخر واحد يوصل — على نت ضعيف ده أطول جزء من الانتظار.
 *
 * القاعدة هنا: الشاشة اللي لسه ما اتفتحتش، ملفاتها ما بتتحمّلش. أول ما تتفتح، بنجيب
 * ملفاتها (سكربتات وأنماط) وبنرسمها. الملف اللي اتحمّل مرة بيتخزّن في كاش الـ service
 * worker تلقائيًا (أي طلب GET من نفس الموقع بيتخزّن)، فالفتحة التانية بتشتغل من غير نت.
 *
 * ولو الشاشة ما اتفتحتش قبل كده والنت مقطوع: بنقولها بالعربي بدل شاشة فاضية أو فشل صامت.
 *
 * واجهة الاستخدام:
 *   KTLoad.missing(view) → مصفوفة الملفات اللي لسه محتاجة تتحمّل
 *   KTLoad.need(view)    → Promise بيتحل بعد ما كل ملفات الشاشة تتحمّل
 *   KTLoad.showLoading(view) / KTLoad.showOffline(view) → الحالتين اللي المستخدم يشوفهم
 */
(function (root) {
  'use strict';

  /* خريطة الشاشة → ملفاتها. كل ملف هنا ممنوع يكون في index.html (فيه فحص في البوابة
     بيتأكد من ده، عشان الخريطة والصفحة ما يختلفوش مع الوقت). */
  var MAP = {
    students: ['students-ui.js', 'xlsx-export.js', 'xlsx-import.js', 'cards-render.js', 'qr-gen.js', 'jsqr.js', 'qr-attendance.js', 'exam-ui.js'],
    /* شاشة الحضور بترسم شريط الاجتماع من meetings-ui، وبتعرض جولات الافتقاد من rounds-ui */
    attendance: ['jsqr.js', 'qr-gen.js', 'qr-attendance.js', 'cards-render.js', 'meetings-ui.js', 'meetings-pro.js', 'rounds-ui.js'],
    plans: ['plan.js', 'meetings-ui.js', 'meetings-pro.js', 'pdf-loader.js', 'pdf.js', 'reports-pdf.js'],
    servants: ['team-ui.js', 'pico.js', 'face-crop.js'],
    regularity: ['regularity-ui.js'],
    /* outreach-ui آخر واحد: هو اللي بيعيد بناء حاويات الشاشة، فلازم الوحدات اللي بتحقن
       فيها (الجولات/أعياد الميلاد) تكون اتحمّلت قبله. */
    outreach: ['followup.js', 'rounds-ui.js', 'birthday-ui.js', 'birthday-pro.js', 'pdf-loader.js', 'pdf.js', 'reports-pdf.js', 'outreach-ui.js'],
    contests: ['contest-service.js', 'contest-cert.js', 'contest-ui.js', 'exam-ui.js'],
    reports: ['reports-pdf.js', 'pdf-loader.js', 'pdf.js', 'xlsx-export.js'],
    settings: ['team-ui.js', 'data-hub.js', 'drive-backup.js'],
    promotion: ['promotion-service.js', 'promotion-ui.js'],
    /* الشاشة الأولى: بتترسم فورًا، وملفاتها بتيجي بعدها وبتضيف كروتها بنفسها */
    dashboard: ['weekly-dashboard.js', 'attendance-board.js', 'synaxarium/synaxarium-index.js', 'coptic-calendar.js', 'synaxarium.js', 'coptic-ui.js']
  };

  /* الشاشات اللي ملفاتها ما تستناش: بترسم باللي موجود، وبعدين تتكمّل */
  var POST = { dashboard: true };

  var loaded = Object.create(null);   /* ملف → true بعد ما يتحمّل */
  var inflight = Object.create(null); /* شاشة → Promise */
  var base = (function () {
    try {
      var s = document.currentScript && document.currentScript.src;
      if (s) return s.replace(/[^/]*$/, '');
    } catch (_) {}
    return '';
  })();

  function filesOf(view) {
    var list = MAP[view];
    if (!list) return [];
    return list.filter(function (f) { return !loaded[f]; });
  }

  function isPost(view) { return !!POST[view]; }

  /* بعد ما التطبيق يفتح: بنكمّل ملفات الشاشات في وقت فراغ المتصفح.
     الأول شاشة الرئيسية (كروتها بتكمّل)، وبعدين الباقي واحد ورا التاني.
     الفرق عن الأول إن ده بيحصل *بعد* أول رسم، مش قبله: التطبيق بيبقى شغال
     والملفات بتوصل في الخلفية، فلما المستخدم يدوس شاشة بتفتح فورًا.
     ولو النت مقطوع أو المستخدم طالب توفير بيانات، ما بنجيبش حاجة. */
  function afterBoot() {
    var net = root.navigator || {};
    if (net.onLine === false) return;
    try { if (net.connection && net.connection.saveData) return; } catch (_) {}
    var rest = Object.keys(MAP).filter(function (v) { return v !== 'dashboard'; });
    var queue = ['dashboard'].concat(rest);
    var next = function () {
      var v = queue.shift();
      if (!v) { sweepNotes(); return; }
      need(v).catch(function () {}).then(function () {
        if (root.requestIdleCallback) root.requestIdleCallback(next, { timeout: 4000 });
        else setTimeout(next, 600);
      });
    };
    if (root.requestIdleCallback) root.requestIdleCallback(next, { timeout: 3000 });
    else setTimeout(next, 1200);
  }

  /* نوتة «جارٍ تحميل الشاشة» بتتشال لما الملفات توصل، ومهما خرج المستخدم من الشاشة في النص
     كان ممكن تفضل فوق المحتوى للأبد. بعد ما التحميل الخلفي يخلص، أي نوتة فاضلة على شاشة
     مش بتتحمّل دلوقتي بقت كدبة، وبنشيلها. */
  function sweepNotes() {
    try {
      var nodes = document.querySelectorAll('[id^="ktLazyNote-"]');
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        var v = String(n.id).replace('ktLazyNote-', '');
        if (inflight[v]) continue;
        n.remove();
      }
    } catch (_) { }
  }

  function one(file) {
    return new Promise(function (resolve, reject) {
      var url = base + file;
      if (/\.css$/.test(file)) {
        if (document.querySelector('link[data-kt-lazy="' + url + '"]')) return resolve(file);
        var l = document.createElement('link');
        l.rel = 'stylesheet';
        l.href = url;
        l.setAttribute('data-kt-lazy', url);
        l.onload = function () { resolve(file); };
        l.onerror = function () { reject(new Error('load-failed:' + file)); };
        document.head.appendChild(l);
        return;
      }
      var s = document.createElement('script');
      s.src = url;
      s.async = false;               /* الترتيب زي ما هو في الخريطة */
      s.onload = function () { resolve(file); };
      s.onerror = function () { reject(new Error('load-failed:' + file)); };
      document.head.appendChild(s);
    });
  }

  /* ---------- خلّي الشاشة اللي اتفتحت دائمة على الجهاز ----------
     الصفحة مش مسيطر عليها العامل في أول ثواني الجلسة، فالملفات اللي بتتحمّل في الثواني
     دي ما بتوصلش للعامل أصلًا وما بتتخزّنش: شاشة تقيلة كانت بتفتح أونلاين وبتقول
     «مش على الجهاز» أول ما النت يقطع. بنطلب من العامل بنفسنا إنه يخزّن ملفات كل شاشة
     اتفتحت، أول ما يبقى فيه مسيطر — الشاشة الحالية واللي اتفتحت قبله في نفس الجلسة.

     مفيش علامة «اتبعتت» هنا بقصد: العلامة كانت بتتحط قبل ما العامل يرد، فلو الطلب فشل
     أو خد timeout أو النت قطع في نص الكتابة، الشاشة كانت تفضل معلّمة «خلصت» وما تتجربش
     تاني غير بعد reload — يعني الضمانة تفشل في نفس الحالة اللي اتعملت عشانها. العامل
     أصلًا بيتخطى اللي متخزّن بـcache.match، فالتكلفة فحص واحد، والعلامة اللي بتكدب
     أغلى من الفحص. */
  var openedViews = [];

  function markOpened(view) {
    if (openedViews.indexOf(view) < 0) openedViews.push(view);
    flushDurable();
  }

  function flushDurable() {
    try {
      var sw = root.navigator && root.navigator.serviceWorker;
      var c = sw && sw.controller;
      if (!c) return;
      for (var i = 0; i < openedViews.length; i++) {
        var v = openedViews[i];
        var list = (MAP[v] || []).map(function (f) { return base + f; });
        if (!list.length) continue;
        c.postMessage({ type: 'kt-cache-view', urls: list });
      }
    } catch (_) { }
  }

  try {
    if (root.navigator && root.navigator.serviceWorker) {
      root.navigator.serviceWorker.addEventListener('controllerchange', flushDurable);
    }
  } catch (_) { }

  function need(view) {
    var files = filesOf(view);
    if (!files.length) { markOpened(view); return Promise.resolve(view); }
    if (inflight[view]) return inflight[view];
    /* بالترتيب، ملف ورا ملف: نفس ترتيب index.html القديم، عشان الاعتماد بينهم يفضل زي ما كان */
    inflight[view] = files.reduce(function (p, f) {
      return p.then(function () { return one(f); }).then(function () { loaded[f] = true; });
    }, Promise.resolve()).then(function () {
      delete inflight[view];
      markOpened(view);
      return view;
    }, function (e) {
      delete inflight[view];
      throw e;
    });
    return inflight[view];
  }

  /* الحالة اللي المستخدم بيشوفها وهو مستني.
     مهم: بنضيف سطر جوه الشاشة، ما بنمسحش محتواها — الشاشة فيها حاويات (زي #contestsRoot)
     الوحدات بترسم جواها، ومسحها كان بيخلي الشاشة تفضل على «جارٍ التحميل» للأبد. */
  function noteOf(view) { return document.getElementById('ktLazyNote-' + view); }

  function showLoading(view) {
    var el = document.getElementById(view + 'View');
    if (!el || noteOf(view)) return;
    var n = document.createElement('div');
    n.id = 'ktLazyNote-' + view;
    n.className = 'kt-lazy-note';
    n.setAttribute('role', 'status');
    n.textContent = 'جارٍ تحميل الشاشة…';
    el.insertBefore(n, el.firstChild);
  }

  function clear(view) { var n = noteOf(view); if (n) n.remove(); }

  /* الشاشة اللي ما اتفتحتش قبل كده والنت مقطوع: كلام واضح، مش شاشة فاضية ولا فشل صامت */
  function showOffline(view) {
    var el = document.getElementById(view + 'View');
    if (!el) return;
    var n = noteOf(view);
    if (!n) {
      n = document.createElement('div');
      n.id = 'ktLazyNote-' + view;
      el.insertBefore(n, el.firstChild);
    }
    n.className = 'kt-lazy-note kt-lazy-off';
    n.setAttribute('role', 'alert');
    n.innerHTML = '<strong>الشاشة دي لسه ما نزلتش على الجهاز ده.</strong><br>' +
      'افتحها مرة والنت شغال، وبعد كده هتفتح من غير نت زي باقي الشاشات.';
  }

  root.KTLoad = { need: need, missing: filesOf, isPost: isPost, afterBoot: afterBoot, sweepNotes: sweepNotes,
    showLoading: showLoading, showOffline: showOffline, clear: clear, _map: MAP, _loaded: loaded };
})(typeof window !== 'undefined' ? window : this);
