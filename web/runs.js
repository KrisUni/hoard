// A gate can have several runs at once. frame.run is an active one whenever there is one, so whatever only asks
// "is this gate busy?" reads that field alone, here and in gate_control.py. The others wait in frame.otherRuns.
export const runsOf = frame => frame?.run ? [frame.run, ...(frame.otherRuns || [])] : [];
export const findRun = (frame, job) => runsOf(frame).find(run => run.job === job);

export function setRuns(frame, runs) {
  const [run, ...others] = [...runs.filter(run => !run.error), ...runs.filter(run => run.error)];
  if (run) frame.run = run; else delete frame.run;
  if (others.length) frame.otherRuns = others; else delete frame.otherRuns;
}
export const dropRun = (frame, job) => setRuns(frame, runsOf(frame).filter(run => run.job !== job));
export function failRun(frame, job, error) {
  findRun(frame, job).error = error;
  setRuns(frame, runsOf(frame));
}
