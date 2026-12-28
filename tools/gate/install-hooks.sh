#!/bin/sh
# تركيب بوابة ما قبل الدفع: ترفض دفع كوميت إصداره غير موحّد.
# البوابة بتقرا الملفات نفسها ومن HEAD، مش بتعتمد على git status (ذاكرة الـstat هنا بتخبّي ملفات).
set -e
cd "$(git rev-parse --show-toplevel)"
mkdir -p .git/hooks
cat > .git/hooks/pre-push <<'HOOK'
#!/bin/sh
exec node tools/gate/check-version-unified.mjs
HOOK
chmod +x .git/hooks/pre-push
# كوميت مش خلصان غير لما البلوب المتحفظ يتقرا تاني. pre-commit بيقرا الـindex،
# و post-commit بيقرا HEAD وبيشغّل git fsck: التلف في المحتوى حاجة، وتلف الأوبجكت حاجة تانية.
cat > .git/hooks/pre-commit <<'HOOK'
#!/bin/sh
exec node tools/gate/verify-blobs.mjs index
HOOK
cat > .git/hooks/post-commit <<'HOOK'
#!/bin/sh
node tools/gate/verify-blobs.mjs head || {
  echo "post-commit: البلوب المتحفظ مش سليم — اعمل amend قبل أي push" >&2
  exit 1
}
HOOK
chmod +x .git/hooks/pre-commit .git/hooks/post-commit
echo "pre-push, pre-commit, post-commit installed"
