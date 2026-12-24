# The shapes of each icon a list entry names, from lucide-static's icon-nodes.json.
# An entry is `<icon>`, then optionally `:filled`, then `:mirrored`, then `:wedge-N`, generated as
# `<icon>[-filled][-mirrored][-wedge-N]`. `:wedge-N`, N from 1 to 99, lays over the icon's first
# circle a filled wedge of the share a watch step of N leaves: the circle cleared clockwise from
# 12 o'clock through N percent of a turn.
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

# A coordinate as Lucide writes one: at most three decimals, no trailing zeros.
def coord: . * 1000 | round / 1000 | tostring;

# The filled wedge of circle $c that $step percent cleared clockwise from 12 o'clock leaves.
def wedge($spec; $step; $c):
  if $step < 1 or $step > 99 then error("\($spec): a wedge is 1 to 99") else . end
  | if $c == null then error("\($spec): a wedge needs a circle to lie over") else . end
  | ($c[1] | [.cx, .cy, .r] | map(tonumber)) as [$cx, $cy, $r]
  | (2 * (1 | atan * 4) * $step / 100) as $a
  | ["path", {
      d: "M\($cx | coord) \($cy | coord) L\($cx + $r * ($a | sin) | coord) \($cy - $r * ($a | cos) | coord) " +
        "A\($r | coord) \($r | coord) 0 \(if $step < 50 then 1 else 0 end) 1 \($cx | coord) \($cy - $r | coord) Z",
      fill: "currentColor"}];

. as $nodes
| $entries
| map(
    . as $spec
    | (capture("^(?<icon>[a-z0-9-]+)(?<filled>:filled)?(?<mirrored>:mirrored)?(:wedge-(?<wedge>[0-9]+))?$")
        // error("unknown modifier in \($spec); use filled, then mirrored, then wedge-N")) as $m
    | ($nodes[$m.icon] // error("lucide-static \($want) has no icon \($m.icon)")) as $shapes
    | {key: ($spec | gsub(":"; "-")),
       value: ($shapes
         | if $m.filled then fill($m.icon) else . end
         | if $m.mirrored then map(mirror) else . end
         | if $m.wedge then . + [wedge($spec; $m.wedge | tonumber; $shapes | map(select(.[0] == "circle")) | first)]
           else . end)})
| from_entries
