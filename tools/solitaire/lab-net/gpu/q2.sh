#!/bin/zsh
cd "$(dirname "$0")/.."; export NOBENCH=1
W=(--chunks 4 --every 4 --np 2 --pos-after 1797955 --flat 0.2)
gpu/run.sh s-r1 1 $W --lr 1e-3 --lr-rows 1e-3
gpu/run.sh s-r3 1 $W --lr 1e-3 --lr-rows 3e-3
gpu/run.sh s-r3small 1 $W --lr 1e-3 --lr-rows 3e-3 --bs 2048 --gs 340
gpu/run.sh s-r3nog 1 $W --lr 1e-3 --lr-rows 3e-3 --ng 0
