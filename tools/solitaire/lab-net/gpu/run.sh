#!/bin/zsh
# run.sh name nb flags...: one experiment, then 20,000 deals by the network alone. Appends to runs/log.txt
cd "$(dirname "$0")/.."; n=$1; nb=$2; shift 2
{ echo "== $n"; nice -n 15 ./venv/bin/python gpu/fit.py --out runs/$n.net --nb $nb "$@"
[ -x runs/bench-nb$nb ] && [ -z "$NOBENCH" ] && nice -n 15 ./runs/bench-nb$nb --net runs/$n.net --width 0 --exact 0 --deals 20000 --first 100000 --threads 1 --save runs/$n.alone 2>/dev/null; } >> runs/log.txt 2>&1
