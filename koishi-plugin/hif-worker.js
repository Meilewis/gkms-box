'use strict';

const { Worker, parentPort, workerData } = require('node:worker_threads');
const planner = require('./hif-planner');

const DEFAULT_SOLVE_TIMEOUT_MS = 30_000;

if (parentPort && workerData?.role === 'hif-solver') {
  let engine;
  let support;
  parentPort.on('message', ({ id, cards, catalog, idol, box, options }) => {
    try {
      if (cards) {
        engine = planner.buildHifEngineFromData({ cards });
        support = catalog;
      } else if (catalog !== undefined) {
        support = catalog;
      }
      parentPort.postMessage({ id, result: planner.solveBestHifDeck(idol, box, engine, support, options) });
    } catch (error) {
      parentPort.postMessage({ id, error: error && error.message ? error.message : String(error) });
    }
  });
}

class HifWorker {
  constructor(options = {}) {
    this.pending = new Map();
    this.sequence = 0;
    this.closed = false;
    this.engine = null;
    this.catalog = null;
    this.headTimer = null;
    this.headJobId = null;
    this.timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_SOLVE_TIMEOUT_MS;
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
    worker.on('message', ({ id, result, error }) => {
      if (this.worker !== worker) return;
      const job = this.pending.get(id);
      if (!job) return;
      this.pending.delete(id);
      if (this.headJobId === id) this.clearHeadTimer();
      if (this.pending.size === 0) {
        worker.unref();
      } else {
        this.armHeadTimer();
      }
      if (error) job.reject(new Error(error));
      else job.resolve(result);
    });
    worker.on('error', (error) => this.reset(worker, error));
    worker.on('exit', (code) => this.reset(worker, new Error('HIF worker exited (' + code + ')')));
    return worker;
  }

  dispatchToWorker(worker, job) {
    const snapshot = job.engine !== this.engine
      ? { cards: job.engine && job.engine.cards, catalog: job.catalog }
      : job.catalog !== this.catalog
        ? { catalog: job.catalog }
        : {};
    worker.ref();
    worker.postMessage({
      id: job.id,
      ...snapshot,
      idol: job.idol,
      box: job.box,
      options: job.options,
    });
    this.engine = job.engine;
    this.catalog = job.catalog;
  }

  handleHeadTimeout(worker, headId, headJob) {
    if (!worker || this.worker !== worker) return;
    this.clearHeadTimer();
    this.pending.delete(headId);
    const remaining = Array.from(this.pending.values());
    this.worker = null;
    this.engine = null;
    this.catalog = null;
    worker.terminate().catch(() => {});
    headJob.reject(new Error('HIF worker timed out (' + this.timeoutMs + 'ms)'));

    if (this.closed || remaining.length === 0) return;
    const nextWorker = this.ensureWorker();
    for (const job of remaining) {
      try {
        this.dispatchToWorker(nextWorker, job);
      } catch (err) {
        this.reset(nextWorker, err);
        return;
      }
    }
    this.armHeadTimer();
  }

  solve(idol, box, engine, catalog, options) {
    if (this.closed) throw new Error('HIF worker disposed');
    const worker = this.ensureWorker();
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const job = { id, idol, box, engine, catalog, options, resolve, reject };
      this.pending.set(id, job);
      try {
        this.dispatchToWorker(worker, job);
        if (this.pending.size === 1) this.armHeadTimer();
      } catch (error) {
        this.reset(worker, error);
      }
    });
  }

  reset(worker, error) {
    if (!worker || this.worker !== worker) return;
    this.clearHeadTimer();
    this.worker = null;
    this.engine = null;
    this.catalog = null;
    for (const job of this.pending.values()) {
      job.reject(error);
    }
    this.pending.clear();
    worker.terminate().catch(() => {});
  }

  close() {
    this.closed = true;
    this.reset(this.worker, new Error('HIF worker disposed'));
  }
}

module.exports = { HifWorker, DEFAULT_SOLVE_TIMEOUT_MS };
