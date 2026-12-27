#!/bin/sh
# Every check this repo has: the shared modules' copies, `herdr-app check` and `tsc` on each mod, and each mod's checks in a fake herdr.
# They run from an installed Herdr App home, where some look for the shipped icons.
set -u
# Run as a git hook (pre-commit), git's own variables point every git call at this repository, even in the throwaway
# repositories some checks make, which can re-initialise it as bare. They go.
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_PREFIX GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
src=$(cd "$(dirname "$0")/.." && pwd)
app=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
cd "$src"
fail=0
logs=$(mktemp -d) || exit 1
trap 'rm -rf "$logs"' EXIT

# Gallery skips recipes over 64 KB; leave room in both translations.
for recipe in RECIPE.md RECIPE.zh-CN.md; do
  bytes=$(wc -c < "$recipe") || exit 1
  [ "$bytes" -le 60000 ] || { echo "FAIL $recipe is $bytes bytes; maximum 60000 for Gallery"; exit 1; }
done

# shared/ holds the one source; scripts/sync.sh makes the copies.
out=$({ cksum shared/*.js; find mods extras/mods -name '*.js' -exec cksum {} +; } | awk '
  { n = split($3, p, "/"); b = p[n] }
  $3 ~ /^shared\// { sum[b] = $1 " " $2; next }
  (b in sum) && sum[b] != $1 " " $2 { print "FAIL " $3 " differs from shared/" b ": edit that one, then run scripts/sync.sh" }' | sort)
[ -z "$out" ] || { echo "$out"; fail=1; }

# What scripts/vendor.sh bundles has to run in a mod: no npm or Node imports and none of what Herdr's runtime lacks.
for f in $(find mods extras/mods -path '*/vendor/*.js'); do
  grep -nE "(^|[^.])\b(import|from) *[\"'][^./]|require\(|\bprocess\.|\bBuffer\b|\bset(Timeout|Interval)\b|\bWorker\b|WebAssembly|__dirname" "$f" \
    && { echo "FAIL $f uses what a mod can't (above): bundle it differently in scripts/vendor.sh"; fail=1; }
done

# The options live here, not in each mod's jsconfig.json: that file is gpui-shell's, gitignored and written fresh by
# `herdr-app check` with defaults that fail these mods. These are the ones its notes explain, plus skipLibCheck, which a
# jsconfig.json implies. --noUnusedLocals: an import or local nobody reads fails, so dead code doesn't pile up between rounds.
ts="--noUnusedLocals --noEmit --allowJs --checkJs --target ES2022 --module ES2022 --moduleResolution bundler --lib ES2022 --strict
  --strictNullChecks false --noImplicitAny false --useUnknownInCatchVariables false --skipLibCheck"
# The `herdr-app check` runs are independent (each writes only its own gpui-kit.d.ts and jsconfig.json): run them together, report in order.
i=0 pids=
for d in mods/t3-*/ mods/claude-usage/ mods/my-worktree/ mods/assistant/ extras/mods/*/; do
  i=$((i + 1))
  (herdr-app check "$d" >"$logs/app.$i" 2>&1; echo $? >"$logs/app.$i.rc") &
  pids="$pids $!"
done
wait $pids
i=0
for d in mods/t3-*/ mods/claude-usage/ mods/my-worktree/ mods/assistant/ extras/mods/*/; do
  i=$((i + 1))
  [ "$(cat "$logs/app.$i.rc")" = 0 ] || { echo "FAIL herdr-app check $d"; tail -20 "$logs/app.$i"; fail=1; }
  # gpui-kit.d.ts is the API `herdr-app check` just wrote.
  out=$(bunx -p typescript tsc $ts "$d"*.js "$d"gpui-kit.d.ts types/*.d.ts 2>&1) || { echo "FAIL tsc $d"; echo "$out" | tail -20; fail=1; }
done

# The slowest checks only read this checkout and use their own temp homes: start them now, report at the end. Not before the loop
# above, whose `herdr-app check` rewrites each mod's gpui-kit.d.ts and jsconfig.json while check-update.sh copies the mods.
scripts/check-update.sh >"$logs/update" 2>&1 &
update_pid=$!
scripts/check-demo.sh >"$logs/demo" 2>&1 &
demo_pid=$!

# A wrong icon path draws nothing and raises nothing. Paths built at runtime aren't caught here.
for p in $(grep -rhoE --include='*.js' --exclude=gpui-kit.d.ts 'mods/(t3-[a-z-]+|review|pulls-review)/[a-z0-9/-]+\.svg' shared mods extras/mods | sort -u); do
  [ -f "$p" ] || [ -f "extras/$p" ] || { echo "FAIL no such icon: $p"; fail=1; }
done

# UI icons are Lucide's 24 grid at one 1.75 stroke (docs/internals/t3-tokens.md「规则」P4): a currentColor stroke at any other
# width, or at Lucide's default 2 by leaving it out, fails. Pierre's vendored set and the Windows caption glyphs (1px) are drawn so.
files=$(grep -rl --include='*.svg' 'stroke="currentColor"' shared/icons mods extras/mods | grep -vE '/icons/(pierre|cat)/|/win-[a-z]+\.svg$')
if [ -n "$files" ]; then
  # A file with no stroke-width at all, or any width but 1.75, is bad.
  bad=$({ grep -L 'stroke-width="[^"]*"' $files; grep -Ho 'stroke-width="[^"]*"' $files | grep -v ':stroke-width="1\.75"$' | cut -d: -f1; } | sort -u)
  for f in $bad; do echo "FAIL $f: a UI icon's stroke is 1.75"; fail=1; done
fi
# The same for what a mod borrows from Herdr's shipped workspace-chrome: read where Herdr ships it. A borrowed path built at
# runtime would escape this, so it fails too.
grep -rnE --include='*.js' --exclude=gpui-kit.d.ts 'mods/workspace-chrome/\$\{' shared mods extras/mods && { echo "FAIL a borrowed icon's path is built at runtime (above): name it whole, or use the mod's own"; fail=1; }
for p in $(grep -rhoE --include='*.js' --exclude=gpui-kit.d.ts 'mods/workspace-chrome/[a-z0-9-]+\.svg' shared mods extras/mods | sort -u); do
  f=$app/$p
  [ -f "$f" ] || { echo "FAIL no such shipped icon: $p"; fail=1; continue; }
  ! grep -q 'stroke="currentColor"' "$f" || [ "$(grep -o 'stroke-width="[^"]*"' "$f" | sort -u)" = 'stroke-width="1.75"' ] \
    || { echo "FAIL $p is borrowed at Herdr's stroke, not 1.75 (t3-tokens P4): give the mod its own copy"; fail=1; }
done

# A theme color at a share of its opacity goes through shared/color.js alpha: a color with its own alpha (#rrggbbaa, which
# Herdr's themes take) plus two more digits is 10, which the host refuses, and #rgb plus two is 5.
grep -rnE --include='*.js' --exclude=gpui-kit.d.ts --exclude=color.js \
    -e '\+ *"[0-9a-fA-F]{2}"' -e '\+ *\([^)]*\? *"[0-9a-fA-F]{2}" *:' -e '`\$\{[^}]+\}[0-9a-fA-F]{2}`' shared mods extras/mods | grep -v '/vendor/' \
  && { echo "FAIL a color + two hex digits (above): use color.js alpha(color, share)"; fail=1; }

# accent is the focus ring's and emphasis's color, never a button's fill (docs/internals/t3-tokens.md「按钮」): its foreground
# only goes on the few non-buttons filled with it, listed here.
for f in $(grep -rlE --include='*.js' --exclude=gpui-kit.d.ts 'accent_foreground' shared mods extras/mods); do
  case $f in extras/mods/review/controls.js) ;; *) echo "FAIL $f uses accent_foreground: a button takes shared/button.js's colors"; fail=1 ;; esac
done

# Herdr closes an open dialog or popup on a key bound to tab.close or pane.close; ours are bound to t3-tabs, so each mod that
# opens as one needs its own `mod:` section, or cmd-w closes the tab behind it. `mod: MOD` is the file's own folder. A mod
# whose own close (`<mod>.close`) closes its popups first, as Files', may bind that instead.
# Mods whose section closes them with cmd-w or ctrl-shift-w (jq prints CRLF on Windows: tr).
okmods=" $(jq -r '[to_entries[] | select(.key | startswith("mod:")) | (.key | ltrimstr("mod:")) as $m | (.value["cmd-w"] // .value["ctrl-shift-w"]) as $k | select($k == "overlay.close" or $k == $m + ".close") | $m] | join(" ")' keys.json | tr -d '\r') "
for f in $(grep -rlE --include='*.js' --exclude=gpui-kit.d.ts 'openOverlay|mod\.open' mods extras/mods); do
  own=${f%/*}; own=${own##*/}
  for m in $(grep -hoE 'openOverlay\(\{ *mod: *("[a-z0-9-]+"|MOD)|mod\.open", *\{ *name: *"[a-z0-9-]+"|"mod\.open:[a-z0-9-]+"' "$f" \
      | sed -E "s/.*MOD$/$own/; s/.*[\":]([a-z0-9-]+)\"?$/\1/" | sort -u); do
    case $okmods in *" $m "*) ;; *) echo "FAIL keys.json has no mod:$m section closing it with cmd-w or ctrl-shift-w ($f opens it)"; fail=1 ;; esac
  done
done

# render-guard.cjs: what Herdr refuses while a view draws (cx.notify and the rest) fails the check, as it would in the app.
# Independent, each in its own temp roots: sixteen at a time, reported in find order. Every check ends by printing its ok line:
# one waiting on a promise that never settles exits 0 without it, the rest of its cases unrun.
checks=$(find shared mods extras/mods -name 'check*.cjs')
i=0 pids=
for f in $checks; do
  i=$((i + 1))
  (cd "$app" && node -r "$src/scripts/render-guard.cjs" "$src/$f" >"$logs/check.$i" 2>&1; echo $? >"$logs/check.$i.rc") &
  pids="$pids $!"
  [ $((i % 16)) != 0 ] || { wait $pids; pids=; }
done
[ -z "$pids" ] || wait $pids
i=0
for f in $checks; do
  i=$((i + 1))
  [ "$(cat "$logs/check.$i.rc")" = 0 ] || { echo "FAIL $f"; tail -20 "$logs/check.$i"; fail=1; continue; }
  [ -s "$logs/check.$i" ] || { echo "FAIL $f stopped before its end: it printed nothing"; fail=1; }
done

wait "$update_pid" || fail=1
cat "$logs/update"
wait "$demo_pid" || fail=1
cat "$logs/demo"

[ "$fail" = 0 ] && echo "all checks passed"
exit "$fail"
