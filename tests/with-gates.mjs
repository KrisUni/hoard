// Boards from before gates, through the conversion that Hoard runs on them at startup.
import {execFileSync} from 'node:child_process';

export const withGates = data => JSON.parse(execFileSync('python3',
  ['-c', 'import json,sys; from classic_boards import add_gates; data=json.load(sys.stdin); add_gates(data); print(json.dumps(data))'],
  {cwd: new URL('..', import.meta.url), input: JSON.stringify(data)}));
