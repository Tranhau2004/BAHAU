import { WorkerQueue } from "./worker-queue.js";

export class JobScheduler {
  private static instance: JobScheduler;
  private pollerTimer: NodeJS.Timeout | null = null;
  private intervalMs = 15000; // Mặc định 15 giây quét Outbox 1 lần
  private isRunning = false;
  private isTriggering = false;

  private constructor() {}

  public static getInstance(): JobScheduler {
    if (!JobScheduler.instance) {
      JobScheduler.instance = new JobScheduler();
    }
    return JobScheduler.instance;
  }

  /**
   * Khởi động scheduler quét Outbox nền tự động
   */
  public start(intervalMs?: number): void {
    if (this.isRunning) return;

    if (intervalMs && intervalMs >= 1000) {
      this.intervalMs = Math.floor(intervalMs);
    }

    this.isRunning = true;

    // Trigger ngay lần đầu
    void this.triggerOutboxPoll();

    this.pollerTimer = setInterval(() => {
      if (!this.isRunning) return;
      void this.triggerOutboxPoll();
    }, this.intervalMs);

    if (typeof this.pollerTimer.unref === "function") {
      this.pollerTimer.unref();
    }
  }

  /**
   * Dừng scheduler
   */
  public stop(): void {
    this.isRunning = false;
    if (this.pollerTimer) {
      clearInterval(this.pollerTimer);
      this.pollerTimer = null;
    }
  }

  public getStatus(): { isRunning: boolean; intervalMs: number } {
    return {
      isRunning: this.isRunning,
      intervalMs: this.intervalMs,
    };
  }

  /**
   * Kích hoạt quét Outbox thông qua WorkerQueue với deduplication key
   */
  public async triggerOutboxPoll(batchLimit = 50): Promise<void> {
    if (this.isTriggering) return;
    this.isTriggering = true;
    const queue = WorkerQueue.getInstance();
    try {
      const safeLimit = Math.min(100, Math.max(1, Math.floor(batchLimit || 50)));
      await queue.enqueue({
        type: "OUTBOX_POLL",
        priority: "HIGH",
        payload: { batchLimit: safeLimit },
        deduplicationKey: "daemon-outbox-poll",
        maxAttempts: 3,
      });
    } catch (err) {
      console.warn("[JobScheduler] Không thể enqueue OUTBOX_POLL:", err);
    } finally {
      this.isTriggering = false;
    }
  }
}
