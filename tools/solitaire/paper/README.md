# Paper and dataset

Main results: all 1,000,000 random standard deals (hand of 7) can be won when the draw order is known. A program that does not know the order (version 4)
won 3,456 of 10,000 sealed deals, 34.56% (95% interval 33.63% to 35.50%).

- `paper.md`: the paper. `dataset/`: the dataset as it would be given out (its `data/` folder is ignored by git).
- `confirm.py`: the second solver on a sample of the million and on every unwinnable deal. Answers in `results/`.
- `tables.py`: writes `results/tables.md` from `../data`. `pack.py`: writes `dataset/data` and the checksums from `../data`.
- `replay.ts`: lines through the game's engine. `solo_rules.py`: the million lines under the solo rules of The Game.

```sh
make -C ../checker
python3 confirm.py standard 3000 20261222
python3 confirm.py plain 1:29 1:59 1:79 1:99 2:59 2:79 2:99 3:59
python3 confirm.py unwinnable 3:59 3:79 3:99 4:79 4:99 5:99
python3 confirm.py report
python3 tables.py && python3 pack.py
# from the repository root
python3 tools/solitaire/paper/confirm.py lines 2500 20261223 | npx tsx tools/solitaire/paper/replay.ts
# the hidden-cards test of the robot (Section 6); its answers are in results/hidden-check-v4.txt: see eval/hidden-check.ts
# the deals left open (results/settled-later.csv), one at a time (8 to 25 minutes and about 1 GB each)
tools/solitaire/solver/target/release/solitaire-solver sample --hand 6 --first 1000000175 --count 1 --threads 1 --list 1 --widths 12000000
```

## Licence and place

By Ken Corless. The data and the paper are under CC BY 4.0, the code and the trained networks under MIT; `../LICENSE.md` says exactly what each covers. Neither
covers the rest of the UpNDown repository. The work stays in that repository, in `tools/solitaire`. The packed dataset is not in git: it
is one archive, attached to a GitHub release of the repository: <https://github.com/maccorless/UpNDown/releases/tag/solitaire-deals-v1>.
