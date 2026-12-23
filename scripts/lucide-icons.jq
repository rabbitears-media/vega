# The shapes of each icon a list entry names, from lucide-static's icon-nodes.json.
# An entry is `<icon>` or `<icon>:filled` and/or `:mirrored`, generated as `<icon>[-filled][-mirrored]`.
# Takes the entries as $entries and the lucide-static version as $want.

def num: . * 10000 | round / 10000;

# Closed: a rect, circle, ellipse or polygon, or a path whose every subpath ends in z.
def closed:
  if .[0] == "path" then
    [.[1].d | scan("[Mm][^Mm]*")] | length > 0 and all(test("[Zz]\\s*$"))
  else .[0] | IN("rect", "circle", "ellipse", "polygon")
  end;

# The shape that frames an icon whose filled form shades only part of it.
def frame: {contrast: "circle"};

def fill($icon):
  map(if closed and .[0] != frame[$icon] then [.[0], .[1] + {fill: "currentColor"}] else . end);

def flip: (24 - tonumber | num | tostring);
def flipRelative: (0 - tonumber | num | tostring);

# Arguments per command; the argument positions that are x coordinates.
def argc: {m: 2, l: 2, t: 2, h: 1, v: 1, c: 6, s: 4, q: 4, a: 7, z: 0}[ascii_downcase];

# One path argument [command, position, token] as mirrored across x = 12.
def mirrorArg:
  . as [$cmd, $k, $t]
  | ($cmd | ascii_downcase) as $c
  | ($cmd == $c) as $relative
  | (if $relative then ($t | flipRelative) else ($t | flip) end) as $x
  | if $c == "v" then $t
    elif $c == "h" then $x
    elif $c == "a" then
      if $k == 2 then ($t | flipRelative)
      elif $k == 3 then (if $t | IN("0", "1") then $t else error("compact arc flags in a path: \($t)") end)
      elif $k == 4 then (if $t | IN("0", "1") then (1 - ($t | tonumber) | tostring) else error("compact arc flags in a path: \($t)") end)
      elif $k == 5 then $x
      else $t end
    elif $k % 2 == 0 then $x
    else $t
    end;

def mirrorPath:
  [scan("[A-Za-z]|[-+]?(?:[0-9]+\\.?[0-9]*|\\.[0-9]+)(?:[eE][-+]?[0-9]+)?")]
  | reduce .[] as $t ({cmd: null, k: 0, out: []};
      if $t | test("^[A-Za-z]$") then .cmd = $t | .k = 0 | .out += [$t]
      else
        .out += [[.cmd, (.k % (.cmd | argc)), $t] | mirrorArg]
        | .k += 1
      end)
  | .out | join(" ");

def mirrorPoints:
  [scan("[-+]?(?:[0-9]+\\.?[0-9]*|\\.[0-9]+)")]
  | to_entries | map(if .key % 2 == 0 then .value | flip else .value end) | join(" ");

def mirror:
  . as [$tag, $a]
  | [$tag,
     if $tag == "circle" or $tag == "ellipse" then $a | .cx |= flip
     elif $tag == "rect" then $a | .x = (24 - ($a.x | tonumber) - ($a.width | tonumber) | num | tostring)
     elif $tag == "line" then $a | .x1 |= flip | .x2 |= flip
     elif $tag == "polyline" or $tag == "polygon" then $a | .points |= mirrorPoints
     elif $tag == "path" then $a | .d |= mirrorPath
     else error("cannot mirror a \($tag)") end];

. as $nodes
| $entries
| map(
    split(":") as $parts
    | $parts[0] as $icon
    | $parts[1:] as $mods
    | ($mods | all(IN("filled", "mirrored"))) as $known
    | if $known | not then error("unknown modifier in \($parts | join(":")); use filled or mirrored") else . end
    | {key: ($parts | join("-")),
       value: (($nodes[$icon] // error("lucide-static \($want) has no icon \($icon)"))
         | if $mods | index("filled") then fill($icon) else . end
         | if $mods | index("mirrored") then map(mirror) else . end)})
| from_entries
