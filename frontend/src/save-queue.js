export function createSaveQueue(save) {
  let version;
  let queued = null;
  let running = null;

  function flush() {
    if (running) return running;
    if (!queued) return Promise.resolve();

    let current = queued;
    queued = null;
    running = Promise.resolve().then(async () => {
      try {
        while (current) {
          ({version} = await save(current.value, version));
          current = queued;
          queued = null;
        }
      } catch (error) {
        // 이미 대기 중인 입력은 실패한 값보다 나중에 작성됐다.
        queued ??= current;
        throw error;
      } finally {
        running = null;
      }
    });
    return running;
  }

  return {
    push(value) {
      queued = {value};
      return flush();
    },
    flush,
    pending: () => Boolean(running || queued),
  };
}
