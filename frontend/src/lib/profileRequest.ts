// One shared latest-wins channel for the active line profile. The profile is a
// single slot (`useStageInfo().profile`), but it is requested from two places:
// selecting a measure in the Inspector (MeasurePanel) and releasing a handle on
// the Stage (useMeasureRefresh). Each used to keep its own counter, so a slow,
// stale select result could land after a newer refresh result and overwrite it.
// Every profile request, wherever it starts, takes a ticket here; only the
// newest ticket may write the slot.

let latest = 0;

/** Take a ticket. The returned check is true only while no newer profile
 *  request has been started anywhere. */
export function beginProfileRequest(): () => boolean {
  const mine = ++latest;
  return () => mine === latest;
}
