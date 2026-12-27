import io
q = 'tools/gate/checks/flows2.mjs'
t = io.open(q, encoding='utf-8').read()
old = "      return { ok: shown.length === 4 && wiped && withCount, detail: JSON.stringify({ shown: shown.length, wiped, withCount, boxLen: html.length }) };"
new = "      return { ok: shown.length === 4 && wiped && withCount, detail: JSON.stringify({ shown: shown.length, wiped, withCount, boxLen: html.length, slice: html.slice(0, 400) }) };"
assert old in t
io.open(q, 'w', encoding='utf-8').write(t.replace(old, new, 1))
print('detail widened')
