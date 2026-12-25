#!/usr/bin/env bash
# Checks that the pages' language list (web/languages.js) is the same as the database's (migration 080).
set -euo pipefail
cd "$(dirname "$0")/../.."
a=$(node --input-type=module -e 'import { readFileSync } from "node:fs"; const { LANGUAGES } = await import("data:text/javascript," + encodeURIComponent(readFileSync("web/languages.js", "utf8"))); console.log(Object.entries(LANGUAGES).map((x) => x.join(" ")).sort().join("\n"))')
b=$(sed -n '/^insert into languages/,/^on conflict/p' supabase/migrations/080_driver_languages.sql | grep -oE "\('[a-z]+', '[A-Za-z]+'" | tr -d "(',"  | grep -v '^en ' | sort)
[ "$a" = "$b" ] && echo "ok: $(echo "$a" | wc -l) languages in both" || { diff <(echo "$a") <(echo "$b"); exit 1; }
