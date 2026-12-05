export function createSaveQueue(save, {version} = {}) {
  let stopped;
  let generation = 0;
  let queued = null;
  let running = null;

  function flush() {
    if (stopped) return Promise.reject(stopped);
    if (running) return running;
    if (!queued) return Promise.resolve();

    const epoch = generation;
    let current = queued;
    queued = null;
    running = Promise.resolve().then(async () => {
      try {
        while (current) {
          const saved = await save(current.value, version);
          if (epoch !== generation) return;
          version = saved.version;
          current = queued;
          queued = null;
        }
      } catch (error) {
        // 이미 대기 중인 입력은 실패한 값보다 나중에 작성됐다.
        if (epoch !== generation) return;
        queued ??= current;
        if (error.status === 409) stopped = error;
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
    reset(nextVersion) {
      generation++;
      queued = null;
      stopped = undefined;
      version = nextVersion;
    },
    pending: () => Boolean(running || queued),
    version: () => version,
  };
}
