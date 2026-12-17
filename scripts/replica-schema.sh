#!/usr/bin/env bash
# Regenerates test/resources/replica/ and src/sync/shipped.ts, the
# schema a launch holds the replica to, from the snapshot the server at
# the core package's version builds of its seeded test fixture (household 201 of
# internal/replica's twoHouseholds). Run it whenever the sync schema changes.
# Needs Go and sqlite3.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
server="$("$here/scripts/server-source.sh")"
resources="$here/test/resources/replica"
mkdir -p "$resources"
shipped="$here/src/sync/shipped.ts"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Laid over the server's own test package, which the checkout keeps as it is.
cat >"$tmp/export_test.go" <<'EOF'
package replica_test

import (
	"context"
	"database/sql"
	"os"
	"slices"
	"strings"
	"testing"

	"__MODULE__/internal/uid"
)

func TestExportSnapshot(t *testing.T) {
	f, err := syncOf(t, twoHouseholds(t)).Snapshot(context.Background(), uid.N(201))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	b, err := os.ReadFile(f.Path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(os.Getenv("REPLICA_SNAPSHOT"), b, 0o644); err != nil {
		t.Fatal(err)
	}
	r, err := sql.Open("sqlite", "file:"+f.Path+"?mode=ro")
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	var out []string
	for _, view := range strs(t, r, `SELECT name FROM sqlite_schema WHERE type = 'view' ORDER BY name`) {
		var quoted []string
		for _, c := range strs(t, r, `SELECT name FROM pragma_table_info(?) ORDER BY cid`, view) {
			quoted = append(quoted, `quote("`+c+`")`)
		}
		rows := strs(t, r, `SELECT `+strings.Join(quoted, ` || '|' || `)+` FROM "`+view+`"`)
		slices.Sort(rows)
		for _, row := range rows {
			out = append(out, view+"\t"+row)
		}
	}
	if err := os.WriteFile(os.Getenv("REPLICA_VIEWS"), []byte(strings.Join(out, "\n")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}
EOF
# The server's Go module path differs between releases; the overlay imports whichever one this checkout has.
sed -i.bak "s#__MODULE__#$(sed -n 's/^module //p' "$server/server/go.mod")#" "$tmp/export_test.go"
printf '{"Replace":{"%s":"%s"}}' "$server/server/internal/replica/zz_export_test.go" "$tmp/export_test.go" >"$tmp/overlay.json"
(cd "$server/server" && REPLICA_SNAPSHOT="$tmp/snapshot.sqlite" REPLICA_VIEWS="$resources/views.txt" \
    go test -count=1 -overlay "$tmp/overlay.json" -run '^TestExportSnapshot$' ./internal/replica >/dev/null)

gzip -9 -n -c "$tmp/snapshot.sqlite" >"$resources/snapshot.sqlite.gz"
sqlite3 "$tmp/snapshot.sqlite" .schema >"$resources/v1.sql"
sqlite3 "$tmp/snapshot.sqlite" .dump | grep '^INSERT INTO' >"$resources/sample.sql"

"$here/scripts/shipped.sh" "$tmp/snapshot.sqlite" >"$shipped"
