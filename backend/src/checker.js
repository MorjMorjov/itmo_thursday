/** Checks every site that is due. Safe to run in several replicas at once. */
export async function runDueChecks(store, probe, intervalSec) {
  const due = await store.claimDue(intervalSec);
  await Promise.all(due.map(async (site) => {
    await store.saveResult(site.id, await probe(site.url));
  }));
  return due.length;
}

export function startChecker(store, probe, { intervalSec = 30, tickMs = 2000 } = {}) {
  let busy = false;
  return setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await runDueChecks(store, probe, intervalSec);
    } catch (e) {
      console.error('check failed:', e.message);
    } finally {
      busy = false;
    }
  }, tickMs);
}
