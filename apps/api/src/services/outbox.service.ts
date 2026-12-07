import crypto from "node:crypto";
import { prisma } from "@bahau/database";
import {
  NotificationDto,
  NotificationListResponse,
  ProcessOutboxBatchResponse,
  OutboxEventDto,
  OutboxFilterQuery,
  OutboxListResponse,
  DomainEvent,
  DOMAIN_EVENTS,
} from "@bahau/contracts";
import { AppError } from "../middlewares/error.middleware.js";

export class OutboxService {
  private static readonly MAX_RETRIES = 3;
  private static readonly MAX_MEMORY_OUTBOX = 1000;
  private static readonly MAX_NOTIFS_PER_USER = 200;
  private static readonly MAX_DISPATCHED_KEYS = 5000;

  // In-memory persistent cache đảm bảo Zero-Crash Resilience khi DB không kết nối
  private static memoryOutbox = new Map<string, OutboxEventDto>();
  private static memoryNotifications = new Map<string, any[]>();
  private static customDispatchHandlers = new Map<string, Array<(event: any) => Promise<void> | void>>();
  private static retryAfterMap = new Map<string, number>();
  private static processingStartedAt = new Map<string, number>();
  private static inFlightEventIds = new Set<string>();
  private static dispatchedNotificationKeys = new Set<string>();

  public static getNextRunAt(id: string): string | null {
    const ts = this.retryAfterMap.get(id);
    return ts ? new Date(ts).toISOString() : null;
  }

  private static evictMemoryOutboxIfNeeded(): void {
    if (this.memoryOutbox.size <= this.MAX_MEMORY_OUTBOX) return;
    for (const [id, evt] of this.memoryOutbox.entries()) {
      if (this.memoryOutbox.size <= this.MAX_MEMORY_OUTBOX) break;
      if ((evt.status === "PROCESSED" || evt.status === "FAILED") && !this.inFlightEventIds.has(id)) {
        this.memoryOutbox.delete(id);
        this.retryAfterMap.delete(id);
        this.processingStartedAt.delete(id);
      }
    }
  }

  private static rememberDispatchedKey(key: string): boolean {
    if (this.dispatchedNotificationKeys.has(key)) {
      return false;
    }
    this.dispatchedNotificationKeys.add(key);
    if (this.dispatchedNotificationKeys.size > this.MAX_DISPATCHED_KEYS) {
      const oldest = this.dispatchedNotificationKeys.values().next().value;
      if (oldest !== undefined) {
        this.dispatchedNotificationKeys.delete(oldest);
      }
    }
    return true;
  }

  private static mapDbOutboxToDto(e: any): OutboxEventDto {
    return {
      id: e.id,
      aggregateType: e.aggregateType,
      aggregateId: e.aggregateId,
      eventType: e.eventType,
      payload: e.payload as any,
      idempotencyKey: e.idempotencyKey,
      status: e.status as any,
      retryCount: e.retryCount,
      lastError: e.lastError,
      createdAt: e.createdAt instanceof Date ? e.createdAt.toISOString() : String(e.createdAt),
      processedAt: e.processedAt
        ? e.processedAt instanceof Date
          ? e.processedAt.toISOString()
          : String(e.processedAt)
        : null,
    };
  }

  /**
   * Tạo một Transactional Outbox Event mới (hỗ trợ cả DB và In-Memory Fallback, đảm bảo idempotency)
   */
  public static async createOutboxEvent(input: {
    aggregateType: string;
    aggregateId: string;
    eventType: string;
    payload: any;
    idempotencyKey?: string;
    status?: "PENDING" | "PROCESSING" | "PROCESSED" | "FAILED";
  }): Promise<OutboxEventDto> {
    if (input.idempotencyKey) {
      for (const existing of this.memoryOutbox.values()) {
        if (existing.idempotencyKey === input.idempotencyKey) {
          return existing;
        }
      }
    }

    const id = `outbox-${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
    const idempotencyKey = input.idempotencyKey || `idem-${id}`;
    const status = input.status || "PENDING";
    const now = new Date().toISOString();

    const dto: OutboxEventDto = {
      id,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      eventType: input.eventType,
      payload: input.payload,
      idempotencyKey,
      status,
      retryCount: 0,
      lastError: null,
      createdAt: now,
      processedAt: status === "PROCESSED" ? now : null,
    };

    // 1. Thử lưu vào Prisma OutboxEvent nếu có DB (lấy DB id chuẩn khi thành công)
    try {
      const created = await prisma.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          aggregateType: dto.aggregateType,
          aggregateId: dto.aggregateId,
          eventType: dto.eventType,
          payload: dto.payload,
          idempotencyKey: dto.idempotencyKey,
          status: dto.status as any,
          retryCount: dto.retryCount,
          createdAt: new Date(dto.createdAt),
          processedAt: dto.processedAt ? new Date(dto.processedAt) : null,
        },
      });
      dto.id = created.id;
      dto.createdAt = created.createdAt.toISOString();
    } catch (err: any) {
      // Nếu trùng idempotencyKey trong DB (P2002), trả về bản ghi đã tồn tại
      if (err?.code === "P2002") {
        try {
          const existing = await prisma.outboxEvent.findUnique({
            where: { idempotencyKey: dto.idempotencyKey },
          });
          if (existing) {
            const existingDto = this.mapDbOutboxToDto(existing);
            this.memoryOutbox.set(existingDto.id, existingDto);
            return existingDto;
          }
        } catch {}
      }
      // Resilience fallback khi database offline (Zero-Crash Principle)
    }

    // 2. Lưu vào Memory Cache theo id thực tế (có giới hạn bộ nhớ)
    this.memoryOutbox.set(dto.id, dto);
    this.evictMemoryOutboxIfNeeded();

    return dto;
  }

  /**
   * Ghi nhận một Domain Event vào kho lưu trữ Outbox Event & Audit Trail
   */
  public static async recordDomainEvent(
    event: DomainEvent,
    status: "PENDING" | "PROCESSED" = "PROCESSED"
  ): Promise<OutboxEventDto> {
    return this.createOutboxEvent({
      aggregateType: event.metadata?.source || "BAHAU_DOMAIN_EVENT",
      aggregateId: event.aggregateId,
      eventType: event.name,
      payload: event.payload,
      idempotencyKey: event.id,
      status,
    });
  }

  /**
   * Đăng ký Custom Dispatch Handler cho các sự kiện Outbox (hữu ích cho unit testing và mở rộng)
   */
  public static registerCustomHandler(
    eventType: string,
    handler: (event: any) => Promise<void> | void
  ): void {
    if (!this.customDispatchHandlers.has(eventType)) {
      this.customDispatchHandlers.set(eventType, []);
    }
    this.customDispatchHandlers.get(eventType)!.push(handler);
  }

  /**
   * Quét và xử lý các sự kiện hàng đợi Transactional Outbox (Batch Processing & Worker Dispatch)
   */
  public static async processBatch(
    limit = 10,
    options?: { respectBackoff?: boolean }
  ): Promise<ProcessOutboxBatchResponse> {
    const startTime = Date.now();
    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit || 10)));
    const respectBackoff = Boolean(options?.respectBackoff);
    const staleThresholdMs = 5 * 60 * 1000;
    const results: Array<{
      id: string;
      eventType: string;
      status: "PROCESSED" | "FAILED" | "PENDING";
      retryCount: number;
      error?: string | null;
    }> = [];

    let processedCount = 0;
    let failedCount = 0;
    let pendingEvents: Array<any> = [];
    let isDbAvailable = false;

    // 1. Thử phục hồi PROCESSING bị kẹt (loại trừ sự kiện đang chạy in-flight) & lấy danh sách PENDING từ DB
    try {
      const nowMs = Date.now();
      const staleBefore = new Date(nowMs - staleThresholdMs);
      const activeLocalIds = new Set<string>(this.inFlightEventIds);
      for (const [id, startedAt] of this.processingStartedAt.entries()) {
        if (nowMs - startedAt <= staleThresholdMs) {
          activeLocalIds.add(id);
        }
      }
      const excludedIds = Array.from(activeLocalIds);

      await prisma.outboxEvent.updateMany({
        where: {
          status: "PROCESSING",
          createdAt: { lt: staleBefore },
          ...(excludedIds.length > 0 ? { id: { notIn: excludedIds } } : {}),
        },
        data: { status: "PENDING" },
      });

      const fetched = await prisma.outboxEvent.findMany({
        where: {
          status: "PENDING",
          ...(excludedIds.length > 0 ? { id: { notIn: excludedIds } } : {}),
        },
        orderBy: { createdAt: "asc" },
        take: respectBackoff ? Math.min(200, Math.max(safeLimit * 3, safeLimit)) : safeLimit,
      });
      pendingEvents = fetched
        .filter(
          (e) =>
            !this.inFlightEventIds.has(e.id) &&
            (!respectBackoff || (this.retryAfterMap.get(e.id) || 0) <= Date.now())
        )
        .slice(0, safeLimit);
      isDbAvailable = true;
    } catch {
      // Phục hồi PROCESSING bị kẹt trong memory (không đụng sự kiện đang chạy in-flight)
      const nowMs = Date.now();
      for (const evt of this.memoryOutbox.values()) {
        if (evt.status === "PROCESSING" && !this.inFlightEventIds.has(evt.id)) {
          const startedAt = this.processingStartedAt.get(evt.id);
          if (startedAt && nowMs - startedAt > staleThresholdMs) {
            evt.status = "PENDING";
            this.processingStartedAt.delete(evt.id);
          }
        }
      }
      // Fallback lấy từ memoryOutbox
      pendingEvents = Array.from(this.memoryOutbox.values())
        .filter(
          (e) =>
            e.status === "PENDING" &&
            !this.inFlightEventIds.has(e.id) &&
            (!respectBackoff || (this.retryAfterMap.get(e.id) || 0) <= nowMs)
        )
        .slice(0, safeLimit);
    }

    // 2. Claim nguyên tử và dispatch từng sự kiện trong lô
    for (const event of pendingEvents) {
      if (this.inFlightEventIds.has(event.id)) {
        continue;
      }
      if (respectBackoff && (this.retryAfterMap.get(event.id) || 0) > Date.now()) {
        continue;
      }

      if (isDbAvailable) {
        this.inFlightEventIds.add(event.id);
        try {
          const claim = await prisma.outboxEvent.updateMany({
            where: { id: event.id, status: "PENDING" },
            data: { status: "PROCESSING" },
          });
          if (claim.count === 0) {
            this.inFlightEventIds.delete(event.id);
            continue; // Worker khác đã claim sự kiện này
          }
        } catch {
          this.inFlightEventIds.delete(event.id);
          continue;
        }
      } else {
        const memCheck = this.memoryOutbox.get(event.id);
        if (!memCheck || memCheck.status !== "PENDING") {
          continue;
        }
        memCheck.status = "PROCESSING";
        this.inFlightEventIds.add(event.id);
      }

      const memEvt = this.memoryOutbox.get(event.id);
      if (memEvt) {
        memEvt.status = "PROCESSING";
      }
      this.processingStartedAt.set(event.id, Date.now());

      try {
        await this.handleOutboxEvent(event);

        const now = new Date();
        if (isDbAvailable) {
          try {
            await prisma.outboxEvent.update({
              where: { id: event.id },
              data: { status: "PROCESSED", processedAt: now },
            });
          } catch {}
        }

        if (memEvt) {
          memEvt.status = "PROCESSED";
          memEvt.processedAt = now.toISOString();
        }
        this.retryAfterMap.delete(event.id);
        this.processingStartedAt.delete(event.id);
        this.evictMemoryOutboxIfNeeded();

        processedCount++;
        results.push({
          id: event.id,
          eventType: event.eventType,
          status: "PROCESSED",
          retryCount: event.retryCount || 0,
        });
      } catch (err: any) {
        const nextRetry = (event.retryCount || 0) + 1;
        const isPermanentlyFailed = nextRetry >= this.MAX_RETRIES;
        const newStatus = isPermanentlyFailed ? "FAILED" : "PENDING";
        const errorMessage = err?.message || "Outbox dispatch error";
        this.processingStartedAt.delete(event.id);

        if (!isPermanentlyFailed) {
          const backoffMs = Math.min(60_000, 1000 * Math.pow(2, nextRetry - 1));
          this.retryAfterMap.set(event.id, Date.now() + backoffMs);
        } else {
          this.retryAfterMap.delete(event.id);
        }

        if (isDbAvailable) {
          try {
            await prisma.outboxEvent.update({
              where: { id: event.id },
              data: {
                status: newStatus as any,
                retryCount: nextRetry,
                lastError: errorMessage,
              },
            });
          } catch {}
        }

        if (memEvt) {
          memEvt.status = newStatus;
          memEvt.retryCount = nextRetry;
          memEvt.lastError = errorMessage;
        }

        if (isPermanentlyFailed) {
          failedCount++;
        }

        results.push({
          id: event.id,
          eventType: event.eventType,
          status: newStatus,
          retryCount: nextRetry,
          error: errorMessage,
        });
      } finally {
        this.inFlightEventIds.delete(event.id);
      }
    }

    return {
      processedCount,
      failedCount,
      durationMs: Date.now() - startTime,
      events: results,
    };
  }

  /**
   * Giải quyết danh sách người nhận thông báo cho sự kiện outbox.
   * Luôn kiểm tra payload trước, DB lookup khi online, fallback aggregateId khi offline/mock.
   */
  private static async resolveNotificationRecipients(event: {
    id: string;
    aggregateType: string;
    aggregateId: string;
    eventType: string;
    payload: any;
  }): Promise<string[]> {
    const payload = event.payload || {};

    // Explicit recipient arrays take highest priority
    if (Array.isArray(payload.recipientUserIds) && payload.recipientUserIds.length) {
      return payload.recipientUserIds as string[];
    }

    switch (event.eventType) {
      case "LEAVE_REQUEST_SUBMITTED": {
        // Notify approver(s), not the requester
        if (Array.isArray(payload.approverUserIds) && payload.approverUserIds.length) return payload.approverUserIds as string[];
        if (payload.approverUserId) return [String(payload.approverUserId)];
        if (payload.approverEmployeeId) return [String(payload.approverEmployeeId)];
        // DB lookup: leave request → employee → active manager
        try {
          const lr = await prisma.leaveRequest.findUnique({
            where: { id: event.aggregateId },
            select: { employeeId: true },
          });
          if (lr?.employeeId) {
            const asgn = await (prisma as any).employmentAssignment?.findFirst?.({
              where: { employeeId: lr.employeeId, status: "ACTIVE" },
              select: { managerId: true },
            });
            if (asgn?.managerId) return [String(asgn.managerId)];
          }
        } catch {}
        return [event.aggregateId];
      }

      case "LEAVE_REQUEST_APPROVED": {
        // Notify the leave owner (prefer User.id; Employee.id also OK — createSystemNotification resolves it)
        if (payload.userId) return [String(payload.userId)];
        if (payload.requesterUserId) return [String(payload.requesterUserId)];
        try {
          const lr = await prisma.leaveRequest.findUnique({
            where: { id: event.aggregateId },
            select: {
              employeeId: true,
              employee: { select: { userId: true } },
            },
          });
          if (lr?.employee?.userId) return [lr.employee.userId];
          if (lr?.employeeId) return [lr.employeeId];
        } catch {}
        if (payload.employeeId) return [String(payload.employeeId)];
        return [event.aggregateId];
      }

      case "CONTRACT_EXPIRING_WARNING": {
        // Notify the contract holder
        if (payload.userId) return [String(payload.userId)];
        if (payload.employeeId) return [String(payload.employeeId)];
        try {
          const contract = await (prisma as any).employmentContract?.findUnique?.({
            where: { id: event.aggregateId },
            select: { employeeId: true },
          });
          if (contract?.employeeId) return [contract.employeeId];
        } catch {}
        return [event.aggregateId];
      }

      case DOMAIN_EVENTS.RD_PROJECT_APPROVED: {
        // Notify every project member
        if (Array.isArray(payload.members) && payload.members.length) {
          const ids = (payload.members as any[])
            .map((m) => m.employeeId || m.employeeCode)
            .filter(Boolean) as string[];
          if (ids.length) return ids;
        }
        return [payload.principalInvestigatorId || event.aggregateId];
      }

      case DOMAIN_EVENTS.POSTGRAD_DEGREE_AWARDED: {
        // Notify supervisors + defense council members (deduplicated)
        const recipients: string[] = [];
        if (Array.isArray(payload.supervisors)) {
          for (const s of payload.supervisors as any[]) {
            const id = s.employeeId || s.employeeCode;
            if (id) recipients.push(String(id));
          }
        }
        if (Array.isArray(payload.defenseMembers)) {
          for (const m of payload.defenseMembers as any[]) {
            const id = m.employeeId || m.employeeCode;
            if (id) recipients.push(String(id));
          }
        }
        if (recipients.length) return [...new Set(recipients)];
        return [payload.studentId || event.aggregateId];
      }

      case DOMAIN_EVENTS.CANDIDATE_APPOINTED: {
        return [payload.appointedEmployeeCode || payload.employeeId || payload.candidateId || event.aggregateId];
      }

      case DOMAIN_EVENTS.KPI_PERIOD_FINALIZED: {
        if (Array.isArray(payload.employeeIds) && payload.employeeIds.length) return payload.employeeIds as string[];
        return [event.aggregateId];
      }

      default:
        return [payload.userId || payload.employeeId || event.aggregateId];
    }
  }

  /**
   * Xử lý dispatch nghiệp vụ tương ứng theo eventType và sinh Notification
   */
  public static async handleOutboxEvent(event: {
    id: string;
    aggregateType: string;
    aggregateId: string;
    eventType: string;
    payload: any;
  }): Promise<void> {
    const payload = event.payload || {};

    // 1. Kích hoạt custom handlers nếu có (snapshot array tránh mutation khi chạy)
    const customHandlers = [...(this.customDispatchHandlers.get(event.eventType) || [])];
    for (const h of customHandlers) {
      await h(event);
    }

    // 2. Dispatch theo loại nghiệp vụ (kèm outboxEventId để đảm bảo idempotency khi tạo thông báo)
    switch (event.eventType) {
      case "LEAVE_REQUEST_SUBMITTED": {
        const recipients = await this.resolveNotificationRecipients(event);
        for (const userId of recipients) {
          await this.createSystemNotification({
            outboxEventId: event.id,
            userId,
            title: "Đơn xin nghỉ phép mới cần phê duyệt",
            content: `CBGV đã nộp đơn nghỉ phép: ${payload.reason || "Việc cá nhân"}. Vui lòng xem xét phê duyệt.`,
            type: "WORKFLOW",
          });
        }
        break;
      }

      case "LEAVE_REQUEST_APPROVED": {
        const recipients = await this.resolveNotificationRecipients(event);
        for (const userId of recipients) {
          await this.createSystemNotification({
            outboxEventId: event.id,
            userId,
            title: "Đơn xin nghỉ phép đã được phê duyệt",
            content: "Đơn xin nghỉ phép của bạn đã được Lãnh đạo phê duyệt và cập nhật vào sổ cái nghỉ phép.",
            type: "WORKFLOW",
          });
        }
        break;
      }

      case "CONTRACT_EXPIRING_WARNING": {
        const recipients = await this.resolveNotificationRecipients(event);
        for (const userId of recipients) {
          await this.createSystemNotification({
            outboxEventId: event.id,
            userId,
            title: "Thông báo Hợp đồng lao động sắp hết hạn",
            content: `Hợp đồng số ${payload.contractNumber || "HDLD"} của bạn sắp hết hạn. Vui lòng liên hệ Phòng TCHC.`,
            type: "CONTRACT",
          });
        }
        break;
      }

      case DOMAIN_EVENTS.TENURE_APPOINTED: {
        const tenureRecipients = [
          payload.userId,
          payload.employeeId,
          event.aggregateId,
        ].filter(Boolean) as string[];
        await this.createSystemNotification({
          outboxEventId: event.id,
          userId: tenureRecipients[0],
          title: "Quyết định Bổ nhiệm chức danh GS/PGS",
          content: `Chúc mừng ${payload.fullName} đã được Hiệu trưởng ký Quyết định ${payload.resolutionNumber} bổ nhiệm chức danh ${payload.newAcademicTitle} (Hệ số lương: ${payload.newSalaryCoefficient}).`,
          type: "ALERT",
        });
        break;
      }

      case DOMAIN_EVENTS.CANDIDATE_APPOINTED: {
        const recipients = await this.resolveNotificationRecipients(event);
        for (const userId of recipients) {
          await this.createSystemNotification({
            outboxEventId: event.id,
            userId,
            title: "Quyết định Tuyển dụng & Bổ nhiệm tập sự Giảng viên",
            content: `Chào mừng ${payload.fullName} gia nhập Trường ĐH Kiến trúc Đà Nẵng với Mã CBGV: ${payload.appointedEmployeeCode}. Áp dụng chế độ tập sự theo Nghị định 115/2020/NĐ-CP.`,
            type: "ALERT",
          });
        }
        break;
      }

      case DOMAIN_EVENTS.RD_PROJECT_APPROVED: {
        const recipients = await this.resolveNotificationRecipients(event);
        for (const userId of recipients) {
          await this.createSystemNotification({
            outboxEventId: event.id,
            userId,
            title: "Nghiệm thu Đề tài NCKH & Chi trả Nhuận bút",
            content: `Đề tài/Dự án "${payload.title}" đã được nghiệm thu (Quyết định ${payload.resolutionNumber}). Quỹ nhuận bút: ${Number(payload.royaltyFundAmount || 0).toLocaleString("vi-VN")} VNĐ.`,
            type: "ALERT",
          });
        }
        break;
      }

      case DOMAIN_EVENTS.POSTGRAD_DEGREE_AWARDED: {
        const recipients = await this.resolveNotificationRecipients(event);
        for (const userId of recipients) {
          await this.createSystemNotification({
            outboxEventId: event.id,
            userId,
            title: "Quyết định Công nhận học vị ThS/TS & Chi trả thù lao Hội đồng",
            content: `Chúc mừng ${payload.fullName} đã được công nhận học vị ${payload.degreeLevel} (Quyết định ${payload.resolutionNumber}). Thù lao Hội đồng chấm bảo vệ đã được phê duyệt.`,
            type: "ALERT",
          });
        }
        break;
      }

      case DOMAIN_EVENTS.KPI_PERIOD_FINALIZED: {
        const recipients = await this.resolveNotificationRecipients(event);
        for (const userId of recipients) {
          await this.createSystemNotification({
            outboxEventId: event.id,
            userId,
            title: "Quyết toán KPI & Xếp loại thi đua CBGV",
            content: `Kỳ đánh giá KPI ${payload.periodName || ""} đã được phê duyệt chính thức theo Quyết định ${payload.resolutionNumber}.`,
            type: "KPI",
          });
        }
        break;
      }

      default: {
        console.log(`[Outbox Dispatcher] Handled event ${event.eventType} for aggregate ${event.aggregateId}`);
      }
    }
  }

  /**
   * Tạo thông báo hệ thống an toàn & idempotent (DB + In-memory fallback)
   */
  private static async createSystemNotification(notif: {
    outboxEventId?: string;
    userId: string;
    title: string;
    content: string;
    type: string;
  }): Promise<void> {
    if (notif.outboxEventId) {
      const dedupKey = `${notif.outboxEventId}:${notif.userId}:${notif.title}`;
      if (!this.rememberDispatchedKey(dedupKey)) {
        return; // Idempotent skip: thông báo cho sự kiện này đã được phát trước đó
      }
    }

    const list = this.memoryNotifications.get(notif.userId) || [];
    list.unshift({
      id: `notif-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
      userId: notif.userId,
      title: notif.title,
      content: notif.content,
      type: notif.type,
      metadata: notif.outboxEventId ? { outboxEventId: notif.outboxEventId } : null,
      isRead: false,
      createdAt: new Date().toISOString(),
    });
    if (list.length > this.MAX_NOTIFS_PER_USER) {
      list.length = this.MAX_NOTIFS_PER_USER;
    }
    this.memoryNotifications.set(notif.userId, list);

    try {
      let resolvedUserId: string | null = null;
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        notif.userId
      );

      if (isUuid) {
        const directUser = await prisma.user.findUnique({
          where: { id: notif.userId },
          select: { id: true },
        });
        if (directUser) {
          resolvedUserId = directUser.id;
        }
      }

      if (!resolvedUserId) {
        const emp = await prisma.employee.findFirst({
          where: isUuid
            ? { OR: [{ id: notif.userId }, { userId: notif.userId }, { employeeCode: notif.userId }] }
            : { employeeCode: notif.userId },
          select: { userId: true },
        });
        if (emp?.userId) {
          resolvedUserId = emp.userId;
        }
      }

      if (resolvedUserId) {
        await prisma.notification.create({
          data: {
            id: crypto.randomUUID(),
            userId: resolvedUserId,
            title: notif.title,
            content: notif.content,
            type: notif.type as any,
            metadata: notif.outboxEventId ? { outboxEventId: notif.outboxEventId } : undefined,
            isRead: false,
          },
        });
      } else {
        console.warn(
          `[OutboxService] Skip DB notification insert: cannot resolve User.id for "${notif.userId}"`
        );
      }
    } catch {}
  }

  /**
   * Tra cứu danh sách sự kiện Outbox (hỗ trợ phân trang, lọc status, eventType)
   */
  public static async getOutboxEvents(query?: OutboxFilterQuery): Promise<OutboxListResponse> {
    const page = Number(query?.page || 1);
    const limit = Number(query?.limit || 20);
    const skip = (page - 1) * limit;

    try {
      const where: any = {};
      if (query?.status) where.status = query.status;
      if (query?.eventType) where.eventType = query.eventType;
      if (query?.aggregateType) where.aggregateType = query.aggregateType;

      const [dbEvents, total] = await Promise.all([
        prisma.outboxEvent.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip,
          take: limit,
        }),
        prisma.outboxEvent.count({ where }),
      ]);

      return {
        events: dbEvents.map((e) => ({
          id: e.id,
          aggregateType: e.aggregateType,
          aggregateId: e.aggregateId,
          eventType: e.eventType,
          payload: e.payload as any,
          idempotencyKey: e.idempotencyKey,
          status: e.status as any,
          retryCount: e.retryCount,
          lastError: e.lastError,
          createdAt: e.createdAt.toISOString(),
          processedAt: e.processedAt ? e.processedAt.toISOString() : null,
        })),
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      };
    } catch {
      // Memory fallback
      let all = Array.from(this.memoryOutbox.values());
      if (query?.status) all = all.filter((e) => e.status === query.status);
      if (query?.eventType) all = all.filter((e) => e.eventType === query.eventType);
      if (query?.aggregateType) all = all.filter((e) => e.aggregateType === query.aggregateType);

      const total = all.length;
      const paginated = all.slice(skip, skip + limit);

      return {
        events: paginated,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      };
    }
  }

  /**
   * Lấy chi tiết một Outbox Event theo ID
   */
  public static async getOutboxEventById(id: string): Promise<OutboxEventDto | null> {
    try {
      const found = await prisma.outboxEvent.findUnique({ where: { id } });
      if (found) {
        return {
          id: found.id,
          aggregateType: found.aggregateType,
          aggregateId: found.aggregateId,
          eventType: found.eventType,
          payload: found.payload as any,
          idempotencyKey: found.idempotencyKey,
          status: found.status as any,
          retryCount: found.retryCount,
          lastError: found.lastError,
          createdAt: found.createdAt.toISOString(),
          processedAt: found.processedAt ? found.processedAt.toISOString() : null,
        };
      }
    } catch {}

    return this.memoryOutbox.get(id) || null;
  }

  /**
   * Kích hoạt retry một sự kiện Outbox (chỉ cho phép khi sự kiện đang ở trạng thái FAILED)
   */
  public static async retryOutboxEvent(id: string): Promise<OutboxEventDto> {
    if (this.inFlightEventIds.has(id)) {
      throw new AppError(409, "CONFLICT_STATE", "Sự kiện đang được xử lý, không thể retry đồng thời.");
    }

    let dbChecked = false;
    try {
      const existing = await prisma.outboxEvent.findUnique({ where: { id } });
      dbChecked = true;
      if (existing) {
        if (existing.status !== "FAILED") {
          throw new AppError(
            409,
            "INVALID_STATE",
            `Chỉ có thể retry sự kiện đã FAILED (Trạng thái hiện tại: ${existing.status}).`
          );
        }
        const updated = await prisma.outboxEvent.update({
          where: { id },
          data: { status: "PENDING", retryCount: 0, lastError: null },
        });
        this.retryAfterMap.delete(id);
        this.processingStartedAt.delete(id);
        const dto = this.mapDbOutboxToDto(updated);
        this.memoryOutbox.set(id, dto);
        return dto;
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
    }

    const mem = this.memoryOutbox.get(id);
    if (!mem) {
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy sự kiện Outbox.");
    }
    if (dbChecked && mem.status !== "FAILED") {
      throw new AppError(
        409,
        "INVALID_STATE",
        `Chỉ có thể retry sự kiện đã FAILED (Trạng thái hiện tại: ${mem.status}).`
      );
    }
    if (mem.status !== "FAILED") {
      throw new AppError(
        409,
        "INVALID_STATE",
        `Chỉ có thể retry sự kiện đã FAILED (Trạng thái hiện tại: ${mem.status}).`
      );
    }

    this.retryAfterMap.delete(id);
    this.processingStartedAt.delete(id);
    mem.status = "PENDING";
    mem.retryCount = 0;
    mem.lastError = null;
    return mem;
  }

  /**
   * Lấy danh sách thông báo của người dùng đăng nhập
   */
  public static async getMyNotifications(userId: string, limit = 30): Promise<NotificationListResponse> {
    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit || 30)));
    try {
      const [notifications, unreadCount] = await Promise.all([
        prisma.notification.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          take: safeLimit,
        }),
        prisma.notification.count({
          where: { userId, isRead: false },
        }),
      ]);

      return {
        notifications: notifications.map((n) => ({
          id: n.id,
          userId: n.userId,
          title: n.title,
          content: n.content,
          type: n.type as any,
          isRead: n.isRead,
          metadata: n.metadata as any,
          createdAt: n.createdAt.toISOString(),
        })),
        unreadCount,
      };
    } catch {
      const list = this.memoryNotifications.get(userId) || [];
      return {
        notifications: list.slice(0, safeLimit).map((n) => ({
          id: n.id,
          userId: n.userId,
          title: n.title,
          content: n.content,
          type: n.type as any,
          isRead: n.isRead,
          metadata: null,
          createdAt: n.createdAt,
        })),
        unreadCount: list.filter((n) => !n.isRead).length,
      };
    }
  }

  /**
   * Đánh dấu một thông báo đã đọc
   */
  public static async markAsRead(notificationId: string, userId: string): Promise<NotificationDto> {
    try {
      const notif = await prisma.notification.findUnique({
        where: { id: notificationId },
      });

      if (!notif) {
        throw new AppError(404, "NOT_FOUND", "Không tìm thấy thông báo tương ứng.");
      }

      if (notif.userId !== userId) {
        throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thao tác trên thông báo này.");
      }

      const updated = await prisma.notification.update({
        where: { id: notificationId },
        data: { isRead: true },
      });

      return {
        id: updated.id,
        userId: updated.userId,
        title: updated.title,
        content: updated.content,
        type: updated.type as any,
        isRead: updated.isRead,
        metadata: updated.metadata as any,
        createdAt: updated.createdAt.toISOString(),
      };
    } catch (err: any) {
      if (err instanceof AppError) throw err;
      const list = this.memoryNotifications.get(userId) || [];
      const item = list.find((n) => n.id === notificationId);
      if (item) {
        item.isRead = true;
        return item;
      }
      throw new AppError(404, "NOT_FOUND", "Không tìm thấy thông báo tương ứng.");
    }
  }

  /**
   * Đánh dấu toàn bộ thông báo của người dùng là đã đọc
   */
  public static async markAllAsRead(userId: string): Promise<{ count: number }> {
    try {
      const result = await prisma.notification.updateMany({
        where: { userId, isRead: false },
        data: { isRead: true },
      });
      return { count: result.count };
    } catch {
      const list = this.memoryNotifications.get(userId) || [];
      let count = 0;
      for (const item of list) {
        if (!item.isRead) {
          item.isRead = true;
          count++;
        }
      }
      return { count };
    }
  }

  /**
   * Xóa kho lưu trữ memory (phục vụ unit test cleanup)
   */
  public static clearMemoryStore(): void {
    this.memoryOutbox.clear();
    this.memoryNotifications.clear();
    this.customDispatchHandlers.clear();
    this.retryAfterMap.clear();
    this.processingStartedAt.clear();
    this.inFlightEventIds.clear();
    this.dispatchedNotificationKeys.clear();
  }
}
