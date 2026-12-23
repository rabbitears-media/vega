# The open-source list from license-checker's JSON of the production tree ($tree), and Lucide
# ($lucide, of $lucideVersion): one entry per package, versions with the same license and
# text together, sorted by name. A README is no license text, so a package with no license
# file has none.
def spdx: if type == "array" then join(" AND ") else . end
  | sub("\\*$"; "")
  | if startswith("Custom") then "Custom" elif . == "Apache 2.0" then "Apache-2.0" else . end;
def text: if ((.licenseFile // "") | test("(?i)readme")) then "" else (.licenseText // "") end;

(($tree[0] | to_entries | map(.value | {name, version, license: (.licenses | spdx), text: text}))
  + [{name: "Lucide", version: $lucideVersion, license: "ISC", text: $lucide}])
| group_by([.name, .license, .text])
| map(.[0] + {version: (map(.version) | sort | join(", "))})
| sort_by(.name | ascii_downcase)
