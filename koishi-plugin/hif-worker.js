'use strict';

const { Worker, parentPort, workerData } = require('node:worker_threads');
const planner = require('./hif-planner');

const DEFAULT_SOLVE_TIMEOUT_MS = 30_000;

if (parentPort && workerData?.role === 'hif-solver') {
  let engine = null;
  let support = undefined;
  parentPort.on('message', ({ id, hasEngine, cards, hasCatalog, catalog, idol, box, options }) => {
    let phase = 'init';
    try {
      if (hasEngine) {
        engine = null;
        engine = planner.buildHifEngineFromData({ cards });
      }
      if (hasCatalog) {
        support = catalog;
      }
      if (!engine) {
        throw new Error('HIF worker engine is not initialized');
      }
      phase = 'solve';
      parentPort.postMessage({ id, result: planner.solveBestHifDeck(idol, box, engine, support, options) });
    } catch (error) {
      parentPort.postMessage({
        id,
        error: error && error.message ? error.message : String(error),
        stack: error && error.stack ? String(error.stack) : undefined,
        initError: phase === 'init',
      });
    }
  });
}

class HifWorker {
  constructor(options = {}) {
    this.pending = new Map();
    this.sequence = 0;
    this.closed = false;
    this.dispatchedEngine = null;
    this.dispatchedCatalog = undefined;
    this.catalogDispatched = false;
    this.headTimer = null;
    this.headJobId = null;
    this.timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_SOLVE_TIMEOUT_MS;
  }

  resetDispatchState() {
    this.dispatchedEngine = null;
    this.dispatchedCatalog = undefined;
    this.catalogDispatched = false;
  }

  clearHeadTimer() {
    if (this.headTimer) {
      clearTimeout(this.headTimer);
      this.headTimer = null;
    }
    this.headJobId = null;
  }

  armHeadTimer() {
    this.clearHeadTimer();
    const first = this.pending.entries().next();
    if (first.done) return;
    const [headId, headJob] = first.value;
    this.headJobId = headId;
    const activeWorker = this.worker;
    this.headTimer = setTimeout(() => {
      this.handleHeadTimeout(activeWorker, headId, headJob);
    }, this.timeoutMs);
    if (typeof this.headTimer.unref === 'function') this.headTimer.unref();
  }

  ensureWorker() {
    if (this.worker) return this.worker;
    const worker = new Worker(__filename, { workerData: { role: 'hif-solver' } });
    this.worker = worker;
    worker.on('message', ({ id, result, error, stack, initError }) => {
      if (this.worker !== worker) return;
      const job = this.pending.get(id);
      if (!job) return;
      this.pending.delete(id);
      if (this.headJobId === id) this.clearHeadTimer();
      if (error && initError) {
        this.resetDispatchState();
      }
      if (this.pending.size === 0) {
        worker.unref();
      } else {
        this.armHeadTimer();
      }
      if (error) {
        const err = new Error(error);
        if (stack) err.workerStack = stack;
        job.reject(err);
      } else {
        job.resolve(result);
      }
    });
    worker.on('error', (error) => this.reset(worker, error));
    worker.on('exit', (code) => this.reset(worker, new Error('HIF worker exited (' + code + ')')));
    return worker;
  }

  dispatchToWorker(worker, job) {
    const validEngine = Boolean(job.engine && typeof job.engine === 'object');
    const canReuseEngine = Boolean(validEngine && job.engine === this.dispatchedEngine);
    const canReuseCatalog = Boolean(
      canReuseEngine &&
      this.catalogDispatched &&
      job.catalog === this.dispatchedCatalog
    );
    const snapshot = {};
    if (!canReuseEngine) {
      snapshot.hasEngine = true;
      snapshot.cards = job.engine && job.engine.cards;
    }
    if (!canReuseCatalog) {
      snapshot.hasCatalog = true;
      snapshot.catalog = job.catalog;
    }
    worker.ref();
    worker.postMessage({
      id: job.id,
      ...snapshot,
      idol: job.idol,
      box: job.box,
      options: job.options,
    });
    if (!canReuseEngine) {
      this.dispatchedEngine = validEngine ? job.engine : null;
    }
    if (!canReuseCatalog) {
      this.dispatchedCatalog = job.catalog;
      this.catalogDispatched = true;
    }
  }

  handleHeadTimeout(worker, headId, headJob) {
    if (!worker || this.worker !== worker) return;
    this.clearHeadTimer();
    this.pending.delete(headId);
    const remaining = Array.from(this.pending.values());
    this.worker = null;
    this.resetDispatchState();
    worker.terminate().catch(() => {});
    headJob.reject(new Error('HIF worker timed out (' + this.timeoutMs + 'ms)'));

    if (this.closed || remaining.length === 0) return;
    let nextWorker;
    try {
      nextWorker = this.ensureWorker();
    } catch (err) {
      for (const job of remaining) {
        this.pending.delete(job.id);
        job.reject(err);
      }
      return;
    }
    for (const job of remaining) {
      try {
        this.dispatchToWorker(nextWorker, job);
      } catch (err) {
        this.pending.delete(job.id);
        job.reject(err);
      }
    }
    if (this.pending.size === 0) {
      nextWorker.unref();
    } else {
      this.armHeadTimer();
    }
  }

  solve(idol, box, engine, catalog, options) {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new Error('HIF worker disposed'));
        return;
      }
      let worker;
      try {
        worker = this.ensureWorker();
      } catch (error) {
        reject(error);
        return;
      }
      const id = ++this.sequence;
      const job = { id, idol, box, engine, catalog, options, resolve, reject };
      this.pending.set(id, job);
      try {
        this.dispatchToWorker(worker, job);
        if (this.pending.size === 1) this.armHeadTimer();
      } catch (error) {
        this.pending.delete(id);
        if (this.pending.size === 0) {
          this.clearHeadTimer();
          worker.unref();
        }
        reject(error);
      }
    });
  }

  reset(worker, error) {
    if (!worker || this.worker !== worker) return;
    this.clearHeadTimer();
    this.worker = null;
    this.resetDispatchState();
    for (const job of this.pending.values()) {
      job.reject(error);
    }
    this.pending.clear();
    worker.terminate().catch(() => {});
  }

  close() {
    this.closed = true;
    const worker = this.worker;
    this.reset(worker, new Error('HIF worker disposed'));
  }
}

module.exports = { HifWorker, DEFAULT_SOLVE_TIMEOUT_MS };
