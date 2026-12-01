import { DOMAIN_EVENTS } from "@bahau/contracts";
import type {
  DomainEvent,
  RdProjectApprovedPayload,
  PostgradDegreeAwardedPayload,
} from "@bahau/contracts";
import { DomainEventBus } from "../domain-event-bus.js";
import { KpiService } from "../../services/kpi.service.js";

const processedResearchKpi = new Set<string>();
const processedSupervisionKpi = new Set<string>();
const processedEventIds = new Set<string>();
let registeredBus: DomainEventBus | null = null;

export function resetKpiSubscriberState(): void {
  processedResearchKpi.clear();
  processedSupervisionKpi.clear();
  processedEventIds.clear();
  registeredBus = null;
}

/**
 * Subscriber phụ trách phân hệ Đánh giá Hiệu quả Công việc & KPI Giảng viên (KPI Engine)
 * Lắng nghe các Domain Event để tự động tích lũy điểm KPI Trụ cột II (NCKH, Thiết kế) và Trụ cột I & II (Hướng dẫn SĐH).
 */
export function registerKpiSubscribers(): void {
  const bus = DomainEventBus.getInstance();
  // Tránh đăng ký trùng lặp listener trên cùng một bus instance; vẫn cho phép đăng ký lại nếu bus bị reset
  if (registeredBus === bus && bus.getSubscriberCount() > 0) {
    return;
  }
  registeredBus = bus;

  // 1. Đề tài NCKH, Dự án Tư vấn Kiến trúc & Điểm KPI Trụ cột II
  bus.subscribe<RdProjectApprovedPayload>(
    DOMAIN_EVENTS.RD_PROJECT_APPROVED,
    (event: DomainEvent<RdProjectApprovedPayload>) => {
      if (!event?.payload || !Array.isArray(event.payload.members)) return;
      if (event.id && processedEventIds.has(`RD:${event.id}`)) return;
      if (event.id) processedEventIds.add(`RD:${event.id}`);

      const payload = event.payload;
      const sourceId = payload.projectId || event.aggregateId || event.id;
      if (!sourceId) return;

      for (const member of payload.members) {
        const isLead =
          member.role === "PRINCIPAL_INVESTIGATOR" ||
          member.role === "LEAD_ARCHITECT";
        const points = member.kpiPoints ?? (isLead ? 35 : 20);
        if (!Number.isFinite(points) || points <= 0) continue;

        const codeKey = member.employeeCode ? `${sourceId}:${member.employeeCode}` : null;
        const idKey = member.employeeId ? `${sourceId}:${member.employeeId}` : null;
        if (
          (codeKey && processedResearchKpi.has(codeKey)) ||
          (idKey && processedResearchKpi.has(idKey))
        ) {
          continue;
        }
        if (codeKey) processedResearchKpi.add(codeKey);
        if (idKey) processedResearchKpi.add(idKey);

        if (member.employeeCode) {
          KpiService.addResearchKpiPoints(member.employeeCode, points);
        }
        if (member.employeeId && member.employeeId !== member.employeeCode) {
          KpiService.addResearchKpiPoints(member.employeeId, points);
        }
      }
    }
  );

  // 2. Hướng dẫn Luận văn Thạc sĩ / Luận án Tiến sĩ & Điểm KPI Trụ cột I & II
  bus.subscribe<PostgradDegreeAwardedPayload>(
    DOMAIN_EVENTS.POSTGRAD_DEGREE_AWARDED,
    (event: DomainEvent<PostgradDegreeAwardedPayload>) => {
      if (!event?.payload || !Array.isArray(event.payload.supervisors)) return;
      if (event.id && processedEventIds.has(`PG:${event.id}`)) return;
      if (event.id) processedEventIds.add(`PG:${event.id}`);

      const payload = event.payload;
      const sourceId = payload.studentId || event.aggregateId || event.id;
      if (!sourceId) return;

      for (const supervisor of payload.supervisors) {
        if (!Number.isFinite(supervisor.kpiPoints) || supervisor.kpiPoints <= 0) {
          continue;
        }
        const codeKey = supervisor.employeeCode ? `${sourceId}:${supervisor.employeeCode}` : null;
        const idKey = supervisor.employeeId ? `${sourceId}:${supervisor.employeeId}` : null;
        if (
          (codeKey && processedSupervisionKpi.has(codeKey)) ||
          (idKey && processedSupervisionKpi.has(idKey))
        ) {
          continue;
        }
        if (codeKey) processedSupervisionKpi.add(codeKey);
        if (idKey) processedSupervisionKpi.add(idKey);

        if (supervisor.employeeCode) {
          KpiService.addSupervisionKpiPoints(supervisor.employeeCode, supervisor.kpiPoints);
        }
        if (supervisor.employeeId && supervisor.employeeId !== supervisor.employeeCode) {
          KpiService.addSupervisionKpiPoints(supervisor.employeeId, supervisor.kpiPoints);
        }
      }
    }
  );
}
