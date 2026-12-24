#!/bin/sh
# The winnability table: the same seeds with other hand sizes and decks. Quick cells first, slow ones last.
#   sh variants.sh <solver binary> <output folder>      safe to stop and run again (finished shards are kept)
set -eu
solver=$1; out=$2
cell() { # max hand deals shard widths
  nice -n 15 "$solver" run --max "$1" --hand "$2" --count "$3" --shard "$4" --widths "$5" --threads 2 --out "$out"
}
narrow=16,64,256,2048,16384,131072
# Wide enough that a layer is hardly ever cut, so nearly every deal is settled one way or the other.
full=$narrow,1500000
for c in "29 9" "59 8" "79 9" "79 7" "99 8" "99 9" "99 11" \
         "29 1" "29 2" "29 3" "59 1" "59 2" "59 3" "59 4" "59 5" \
         "79 1" "79 2" "79 5" "79 6" "99 1" "99 2" "99 3" "79 3"; do
  cell $c 10000 1000 $narrow
done
cell 79 4 10000 500 $full
cell 99 6 10000 500 $narrow
cell 99 4 1000 50 $full
cell 99 5 500 10 $full
