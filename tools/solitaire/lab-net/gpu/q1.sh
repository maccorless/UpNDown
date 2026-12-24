#!/bin/zsh
cd "$(dirname "$0")/.."; while pgrep -qf gen-v3; do sleep 5; done
W=(--frm runs/v3.net --chunks 12 --every 12 --avg 0.3 --pos-after 1797956)
gpu/run.sh a-today 1 $W --np 2 --ng 0
gpu/run.sh b-plays 1 $W
gpu/run.sh c-nb8 8 $W
NOBENCH=1 gpu/run.sh d-rich 1 $W --rich 1
gpu/run.sh e-norank 1 $W --rank 0 --value 1
