/* خدمة ثانوي — الروابط بين الشاشات (links.js)
 *
 * مكان واحد لمعنى «افتح الحاجة دي»: الشاشة، ثم التاب جواها، ثم السجل نفسه.
 * أي رابط جديد في التطبيق (من الجولة للمخدوم، من الانتظام لصفحته، من إشعار جاي
 * والتطبيق مقفول) بيدخل من هنا، عشان لو تاب اتغير اسمه أو زرار اتحرك،
 * التصليح يبقى في سطر واحد مش في كل مكان.
 *
 * القواعد:
 *  - مفيش صلاحية جديدة هنا. الرابط بيختار من اللي الشخص شايفه أصلًا؛ لو السجل
 *    مش في بياناته، مفيش حاجة بتفتح ومفيش رسالة خطأ.
 *  - الهدف في العنوان (open + id) هو طلب عرض، مش تصريح وصول.
 */
(function (root) {
  'use strict';

  const TYPES = { meeting: true, round: true, student: true };

  /* هدف من نص العنوان: ?open=meeting&id=X ، ومعاه الصيغة القديمة ?round=X اللي
     الإشعارات القديمة لسه بتفتحها. دالة صافية: مفيش DOM ولا حالة، عشان تتفحص لوحدها. */
  function parseOpenTarget(search) {
    let p;
    try { p = new URLSearchParams(String(search == null ? '' : search)); } catch (_) { return null; }
    let type = String(p.get('open') || '').trim().toLowerCase();
    let id = String(p.get('id') || '').trim();
    if (!type && p.get('round')) { type = 'round'; id = String(p.get('round') || '').trim(); }
    if (!TYPES[type] || !id) return null;
    return { type: type, id: id };
  }

  const isAdmin = () => !!(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin());

  /* ---------- فتح الجولة: تاب «جولات الافتقاد» جوه «التواصل والافتقاد» ---------- */
  async function openRound(id) {
    if (!id) return false;
    try {
      const servant = !!(root.KTRole && root.KTRole.isServant && root.KTRole.isServant());
      if (servant && root.KTRoundsUI && root.KTRoundsUI.focus) { root.KTRoundsUI.focus(id); return true; }
      if (root.go) await root.go('outreach');
      const t = document.querySelector('#outTabs [data-otab="rounds"]');
      if (t) t.click();
      if (root.KTRoundsUI && root.KTRoundsUI.open) root.KTRoundsUI.open(id);
      return true;
    } catch (e) { console.warn('open round failed', e); return false; }
  }

  /* ---------- فتح الاجتماع: نفس اللي بيحصل لما تدوس على إشعار اجتماع ---------- */
  async function openMeeting(id) {
    if (!id) return false;
    try {
      const servant = !!(root.KTRole && root.KTRole.isServant && root.KTRole.isServant());
      if (servant && root.KTMeetingsUI) return !!(await root.KTMeetingsUI.openTab(id, 'attendance'));
      if (root.go) await root.go('plans');
      if (root.openPlan) root.openPlan(id, 'distribution');
      return true;
    } catch (e) { console.warn('open meeting failed', e); return false; }
  }

  /* ---------- فتح صفحة المخدوم ----------
     الخطوة الأولى: الروابط للأمين بس (قرار صريح)، والخادم بياخد نسخته بعد قرار
     «مين يشوف إيه». البوابة هنا، عند نقطة الفتح نفسها، مش على شكل الزرار بس. */
  function openStudent(id) {
    if (!id) return false;
    if (!isAdmin()) return false;
    try {
      if (root.KTQR && root.KTQR.openProfile) { root.KTQR.openProfile(id); return true; }
      if (root.openDetails) { root.openDetails(id); return true; }
      return false;
    } catch (e) { console.warn('open student failed', e); return false; }
  }

  async function openTarget(t) {
    if (!t || !TYPES[t.type]) return false;
    if (t.type === 'round') return openRound(t.id);
    if (t.type === 'meeting') return openMeeting(t.id);
    if (t.type === 'student') return openStudent(t.id);
    return false;
  }

  /* ---------- الوصول البارد ----------
     الإشعار بيفتح التطبيق على ?open=…&id=… (أو ?round= القديم). بننفّذ الهدف مرة
     واحدة بعد ما البيانات تجهز، وبنشيل الباراميتر من العنوان عشان إعادة التحميل
     ما تفتحهوش تاني. هدف ناقص أو مش موجود = نفضل في المكان اللي إحنا فيه. */
  async function openFromUrl() {
    let u;
    try { u = new URL(root.location.href); } catch (_) { return null; }
    const target = parseOpenTarget(u.search);
    const had = u.searchParams.has('open') || u.searchParams.has('id') || u.searchParams.has('round');
    if (had) {
      u.searchParams.delete('open'); u.searchParams.delete('id'); u.searchParams.delete('round');
      const q = u.searchParams.toString();
      try { root.history.replaceState(null, '', u.pathname + (q ? '?' + q : '') + u.hash); } catch (_) { /* تجاهل */ }
    }
    if (!target) return null;
    await openTarget(target);
    return target;
  }

  root.KTLink = { parseOpenTarget, openTarget, openRound, openMeeting, openStudent, openFromUrl };
})(window);
