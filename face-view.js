/* معاينة صورة المخدوم (v1) — الصورة بتتجاب عند الضغط بس.
   - مفيش صورة في السجل ولا في اللقطة: الخادم بيبعت أسماء اللي ليهم صورة مع kt_pull، والصورة
     نفسها بتتجاب من kt_student_photo لما حد يفتح المعاينة. الطلب الفاشل بيسيب الشاشة زي ما هي.
   - الصورة بتتعرض بحجمها الأصلي (بحد أقصى الشاشة): مفيش تصغير ولا ضغط، ومفيش علاقة للكارت
     بالموضوع — صورة المخدوم مش بتتطبع على الكارنيه أصلاً.
   - الإغلاق: الخلفية، Esc، أو زر الإغلاق. التركيز بيتحبس جوه المعاينة ويرجع للي فتحها. */
(function (root) {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nameOf = s => (root.KTText && root.KTText.name) ? root.KTText.name(s) : (s && s.name) || '';
  let opener = null;
  let busy = false;

  function build() {
    let ov = document.getElementById('ktPhotoView');
    if (ov) return ov;
    ov = document.createElement('div');
    ov.id = 'ktPhotoView';
    ov.className = 'pv';
    ov.hidden = true;
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', 'صورة المخدوم');
    ov.innerHTML = '<figure class="pv-box">'
      + '<img class="pv-img" alt="">'
      + '<figcaption class="pv-cap"><strong class="pv-nm"></strong><span class="pv-gr"></span></figcaption>'
      + '</figure>'
      + '<button type="button" class="pv-x" aria-label="إغلاق">✕</button>';
    document.body.appendChild(ov);
    ov.addEventListener('click', e => {
      if (e.target === ov || e.target.closest('.pv-x')) close();
    });
    /* المعاينة مفتوحة، فهي اللي ماسكة المفاتيح: Escape يقفلها هي وبس، وما يوصلش لحاجات
       التطبيق التانية (اختصارات الشاشات) وهي مفتوحة. */
    ov.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key !== 'Tab') return;
      /* حبس التركيز: العنصر الوحيد اللي بيتحرك عليه هو زر الإغلاق */
      e.preventDefault();
      ov.querySelector('.pv-x').focus();
    });
    return ov;
  }

  function close() {
    const ov = document.getElementById('ktPhotoView');
    if (!ov || ov.hidden) return;
    ov.hidden = true;
    const img = ov.querySelector('.pv-img');
    img.removeAttribute('src');            /* الصورة ما تفضلش في الذاكرة بعد الإغلاق */
    if (opener && document.contains(opener)) { try { opener.focus(); } catch (_) { } }
    opener = null;
  }

  async function open(id, from) {
    if (busy || !id) return;
    const row = findRow(id);
    if (!row) return;
    busy = true;
    let src = '';
    try {
      if (row.photo && /^data:image\//.test(row.photo)) src = row.photo;   /* المدير: الصورة في السجل */
      else if (root.KTDB && typeof root.KTDB.fetchPhoto === 'function') src = await root.KTDB.fetchPhoto(id);
    } catch (_) { src = ''; }
    busy = false;
    if (!src) {
      /* أي ضغطة صريحة بتفشل بتقول حاجة. navigator.onLine مش دليل (واي فاي بلا إنترنت
         بيرجّع true)، فالرسالة عامة وبتغطي الحالتين بدل ما الضغطة تبقى صامتة. */
      if (typeof root.toast === 'function') {
        try { root.toast('مش قادر أفتح الصورة دلوقتي — اتأكد من النت وجرّب تاني'); } catch (_) { }
      }
      return;
    }
    const ov = build();
    const img = ov.querySelector('.pv-img');
    img.src = src;
    img.alt = 'صورة ' + nameOf(row);
    ov.querySelector('.pv-nm').textContent = nameOf(row);
    ov.querySelector('.pv-gr').textContent = row.grade || '';
    opener = from || null;
    ov.hidden = false;
    const x = ov.querySelector('.pv-x');
    try { x.focus(); } catch (_) { }
  }

  function findRow(id) {
    const st = root.KTData && root.KTData.state;
    const list = (st && st.students) || [];
    for (let i = 0; i < list.length; i++) if (String(list[i].id) === String(id)) return list[i];
    return null;
  }

  /* في طور الالتقاط: الضغط على الصورة بيفتح المعاينة وبس. من غير كده الضغطة بتكمل للكارت
     اللي تحتها، فبتفتح كارت المخدوم كمان وتركيزه بيسحب التركيز من المعاينة. */
  document.addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('[data-photo-open]');
    if (!t) return;
    e.preventDefault();
    e.stopPropagation();
    open(t.getAttribute('data-photo-open'), t);
  }, true);
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
    const t = e.target.closest && e.target.closest('[data-photo-open]');
    if (!t) return;
    e.preventDefault();
    e.stopPropagation();
    open(t.getAttribute('data-photo-open'), t);
  }, true);

  root.KTPhoto = { open, close };
})(window);
