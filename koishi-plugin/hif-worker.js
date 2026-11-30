'use strict';

const { Worker, parentPort, workerData } = require('node:worker_threads');
const planner = require('./hif-planner');

const DEFAULT_SOLVE_TIMEOUT_MS = 30_000;

if (parentPort && workerData?.role === 'hif-solver') {
  let engine;
  let support;
  parentPort.on('message', ({ id, cards, catalog, idol, box, options }) => {
    if (cards) {
      engine = planner.buildHifEngineFromData({ cards });
      support = catalog;
    } else if (catalog !== undefined) {
      support = catalog;
    }
    try {
      parentPort.postMessage({ id, result: planner.solveBestHifDeck(idol, box, engine, support, options) });
    } catch (error) {
      parentPort.postMessage({ id, error: error.message || String(error) });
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
    this.timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_SOLVE_TIMEOUT_MS;
  }

  solve(idol, box, engine, catalog, options) {
    if (this.closed) throw new Error('HIF worker disposed');
    if (!this.worker) {
      const worker = new Worker(__filename, { workerData: { role: 'hif-solver' } });
      this.worker = worker;
      worker.on('message', ({ id, result, error }) => {
        const job = this.pending.get(id);
        if (!job) return;
        this.pending.delete(id);
        if (job.timer) clearTimeout(job.timer);
        if (this.pending.size === 0) worker.unref();
        if (error) job.reject(new Error(error));
        else job.resolve(result);
      });
      worker.on('error', (error) => this.reset(worker, error));
      worker.on('exit', (code) => this.reset(worker, new Error('HIF worker exited (' + code + ')')));
    }
    const worker = this.worker;
    const id = ++this.sequence;
    // 单线程按消息顺序处理。引擎或目录引用变更时随消息携带最新快照。
    const snapshot = engine !== this.engine
      ? { cards: engine.cards, catalog }
      : catalog !== this.catalog
        ? { catalog }
        : {};
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.reset(worker, new Error('HIF worker timed out (' + this.timeoutMs + 'ms)'));
      }, this.timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      worker.ref();
      try {
        worker.postMessage({ id, ...snapshot, idol, box, options });
        this.engine = engine;
        this.catalog = catalog;
      } catch (error) {
        this.reset(worker, error);
      }
    });
  }

  reset(worker, error) {
    if (!worker || this.worker !== worker) return;
    this.worker = null;
    this.engine = null;
    this.catalog = null;
    for (const job of this.pending.values()) {
      if (job.timer) clearTimeout(job.timer);
      job.reject(error);
    }
    this.pending.clear();
    void worker.terminate();
  }

  close() {
    this.closed = true;
    this.reset(this.worker, new Error('HIF worker disposed'));
  }
}

module.exports = { HifWorker, DEFAULT_SOLVE_TIMEOUT_MS };
