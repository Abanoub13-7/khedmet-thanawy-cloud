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
echo "pre-push installed"
