/** Longest run of consecutive correct answers in a list of results. */
export function longestCorrectRun(results: readonly boolean[]): number {
  let longest = 0;
  let run = 0;
  for (const correct of results) {
    run = correct ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}
