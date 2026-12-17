/* خدمة ثانوي — نوافذ التأكيد والإدخال الموحّدة (dialogs.js)
 *
 * - askDialog(): نافذة تأكيد/تنبيه موحّدة تُرجع Promise<boolean>. (كانت في plan.js وانتقلت هنا دون تغيير في التوقيع.)
 * - askForm():   نفس التصميم لكن بحقول إدخال (سبب إعادة الفتح، رمز المدير…) مع تحقق اختياري غير متزامن.
 * - كل النوافذ تمر عبر طابور واحد: لا تُفتح نافذتان معًا أبدًا؛ الثانية تنتظر إغلاق الأولى.
 * - لا يُستخدم confirm() الأصلي للمتصفح في أي مكان في التطبيق.
 * - إمكانية الوصول: role=alertdialog، تركيز تلقائي (على «إلغاء» في الإجراءات الخطرة)، وEsc = إلغاء.
 */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  let chain = Promise.resolve();
  let openCount = 0;
  const enqueue = fn => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

  function openAsk(o) {
    const { title = 'تأكيد', message = '', items = [], okText = 'موافق', cancelText = 'إلغاء', hideCancel = false, danger = false } = o;
    return new Promise(resolve => {
      const dlg = $('askDialog');
      $('askTitle').textContent = title; $('askMessage').textContent = message;
      const ul = $('askItems'); ul.textContent = '';
      items.forEach(t => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
      const ok = $('askOk'), cancel = $('askCancel');
      ok.textContent = okText; cancel.textContent = cancelText; cancel.hidden = hideCancel;
      ok.className = danger ? 'danger-btn' : 'primary-btn';
      dlg.setAttribute('role', danger ? 'alertdialog' : 'dialog'); dlg.setAttribute('aria-modal', 'true');
      dlg.setAttribute('aria-labelledby', 'askTitle'); dlg.setAttribute('aria-describedby', 'askMessage');
      dlg.classList.toggle('is-danger', !!danger);
      let done = false;
      const finish = v => {
        if (done) return; done = true;
        ok.onclick = cancel.onclick = null; dlg.removeEventListener('cancel', onEsc);
        if (dlg.open) dlg.close(); openCount--; resolve(v);
      };
      const onEsc = e => { e.preventDefault(); finish(false); };
      ok.onclick = () => finish(true); cancel.onclick = () => finish(false);
      dlg.addEventListener('cancel', onEsc);
      openCount++; dlg.showModal();
      try { (danger && !hideCancel ? cancel : ok).focus(); } catch (_) { /* تجاهل */ }
    });
  }
  const askDialog = opts => enqueue(() => openAsk(opts || {}));

  /* fields: [{name,label,type:'text'|'password'|'textarea',required,placeholder,maxLength,inputMode,autocomplete,hint}]
     validate(values) → string|null|Promise (نص = خطأ يُعرض ويبقى الحوار مفتوحًا). تُرجع كائن القيم أو null عند الإلغاء. */
  function openForm(o) {
    const { title = '', message = '', items = [], fields = [], okText = 'تأكيد', cancelText = 'إلغاء', danger = false, validate = null } = o;
    return new Promise(resolve => {
      const dlg = $('formDialog'), form = $('formDialogForm');
      $('formTitle').textContent = title; $('formMessage').textContent = message; $('formError').textContent = '';
      const ul = $('formItems'); ul.textContent = ''; items.forEach(t => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
      const box = $('formFields'); box.textContent = '';
      const inputs = {};
      fields.forEach((f, i) => {
        const lab = document.createElement('label'); lab.className = 'stack-label';
        lab.appendChild(document.createTextNode(f.label || ''));
        const inp = f.type === 'textarea' ? document.createElement('textarea') : f.type === 'select' ? document.createElement('select') : document.createElement('input');
        if (f.type === 'textarea') inp.rows = 3; else if (f.type === 'select') (f.options || []).forEach(op => { const o = document.createElement('option'); o.value = op.v; o.textContent = op.t; inp.appendChild(o); }); else inp.type = f.type || 'text';
        inp.id = 'formField_' + f.name; inp.name = f.name; inp.autocomplete = f.autocomplete || 'off';
        if (f.placeholder) inp.placeholder = f.placeholder; if (f.maxLength) inp.maxLength = f.maxLength; if (f.inputMode) inp.inputMode = f.inputMode;
        inp.value = f.value || ''; inputs[f.name] = inp; lab.appendChild(inp);
        if (f.type === 'password' && window.KTPwEye) window.KTPwEye.attach(inp);   /* إظهار/إخفاء موحّد لكل حقل كلمة سر */
        if (f.hint) { const h = document.createElement('small'); h.className = 'muted'; h.textContent = f.hint; lab.appendChild(h); }
        box.appendChild(lab);
      });
      const ok = $('formOk'), cancel = $('formCancel');
      ok.textContent = okText; cancel.textContent = cancelText; ok.className = danger ? 'danger-btn' : 'primary-btn';
      dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); dlg.setAttribute('aria-labelledby', 'formTitle');
      let done = false, busy = false;
      const finish = v => {
        if (done) return; done = true;
        form.onsubmit = null; cancel.onclick = null; dlg.removeEventListener('cancel', onEsc);
        Object.values(inputs).forEach(i => { i.value = ''; });       /* لا نُبقي رموزًا/أسبابًا في الـDOM */
        if (dlg.open) dlg.close(); openCount--; resolve(v);
      };
      const onEsc = e => { e.preventDefault(); if (!busy) finish(null); };
      form.onsubmit = async e => {
        e.preventDefault(); if (busy) return;
        const vals = {}; let missing = null;
        fields.forEach(f => { const v = f.type === 'password' ? inputs[f.name].value : inputs[f.name].value.trim(); vals[f.name] = v; if (f.required && !v && !missing) missing = f; });
        if (missing) { $('formError').textContent = 'هذا الحقل مطلوب: ' + (missing.label || missing.name); inputs[missing.name].focus(); return; }
        if (validate) {
          busy = true; ok.disabled = true; $('formError').textContent = '';
          let err = null; try { err = await validate(vals); } catch (x) { err = 'تعذر التحقق: ' + (x && x.message || ''); }
          busy = false; ok.disabled = false;
          if (err) { $('formError').textContent = err; const first = fields.find(f => f.type === 'password') || fields[0]; if (first) { inputs[first.name].value = ''; inputs[first.name].focus(); } return; }
        }
        finish(vals);
      };
      cancel.onclick = () => { if (!busy) finish(null); };
      dlg.addEventListener('cancel', onEsc);
      openCount++; dlg.showModal();
      try { (fields[0] ? inputs[fields[0].name] : ok).focus(); } catch (_) { /* تجاهل */ }
    });
  }
  const askForm = opts => enqueue(() => openForm(opts || {}));

  root.askDialog = askDialog;
  root.askForm = askForm;
  root.KTDialogs = { askDialog, askForm, openCount: () => openCount };
})(window);


