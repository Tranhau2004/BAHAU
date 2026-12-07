import { DOMAIN_EVENTS } from "@bahau/contracts";
import type {
  DomainEvent,
  TenureAppointedPayload,
  CandidateAppointedPayload,
  RdProjectApprovedPayload,
  PostgradDegreeAwardedPayload,
} from "@bahau/contracts";
import { DomainEventBus } from "../domain-event-bus.js";
import { WorkloadService } from "../../services/workload.service.js";

const MAX_DEDUP_CACHE_SIZE = 10_000;

const processedTenureEvents = new Set<string>();
const processedCandidateEvents = new Set<string>();
const processedResearchHours = new Set<string>();
const processedSupervisionHours = new Set<string>();
let isWorkloadSubscriberRegistered = false;

function trackBoundedDedup(cache: Set<string>, key: string): void {
  if (cache.size >= MAX_DEDUP_CACHE_SIZE) {
    const oldest = cache.values().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.add(key);
}

export function resetWorkloadSubscriberState(): void {
  processedTenureEvents.clear();
  processedCandidateEvents.clear();
  processedResearchHours.clear();
  processedSupervisionHours.clear();
  isWorkloadSubscriberRegistered = false;
}

/**
 * Subscriber phụ trách phân hệ Định mức Giờ chuẩn & Khối lượng Công tác Giảng dạy (Workload Engine)
 * Lắng nghe các Domain Event để tự động điều chỉnh định mức giờ chuẩn (216h, 50% tập sự, giờ NCKH, giờ hướng dẫn SĐH).
 */
export function registerWorkloadSubscribers(): void {
  if (isWorkloadSubscriberRegistered) {
    return;
  }
  isWorkloadSubscriberRegistered = true;

  const bus = DomainEventBus.getInstance();

  // 1. Thăng hạng chức danh GS/PGS (Định mức 216h, vượt giờ 200.000đ/h)
  bus.subscribe<TenureAppointedPayload>(
    DOMAIN_EVENTS.TENURE_APPOINTED,
    (event: DomainEvent<TenureAppointedPayload>) => {
      try {
        const payload = event?.payload;
        if (!payload) return;
        const empKey = payload.employeeId || payload.employeeCode;
        if (!empKey) return;

        const dedupKey = `${event.id || event.aggregateId}:${empKey}`;
        if (processedTenureEvents.has(dedupKey)) return;

        if (payload.employeeId) {
          WorkloadService.markAsSeniorOrProf(payload.employeeId);
        }
        if (payload.employeeCode && payload.employeeCode !== payload.employeeId) {
          WorkloadService.markAsSeniorOrProf(payload.employeeCode);
        }
        trackBoundedDedup(processedTenureEvents, dedupKey);
      } catch (err) {
        console.error("[WorkloadSubscriber] Error handling TENURE_APPOINTED:", err);
      }
    }
  );

  // 2. Tuyển dụng & Bổ nhiệm tập sự Giảng viên (Giảm 50% định mức giờ giảng theo TT 20/2020)
  bus.subscribe<CandidateAppointedPayload>(
    DOMAIN_EVENTS.CANDIDATE_APPOINTED,
    (event: DomainEvent<CandidateAppointedPayload>) => {
      try {
        const payload = event?.payload;
        if (!payload || !payload.appointedEmployeeCode) return;

        const dedupKey = `${payload.candidateId || event.aggregateId || event.id}:${payload.appointedEmployeeCode}`;
        if (processedCandidateEvents.has(dedupKey)) return;

        WorkloadService.registerProbationaryFaculty(`${payload.appointedEmployeeCode}-ID`);
        WorkloadService.registerProbationaryFaculty(payload.appointedEmployeeCode);
        trackBoundedDedup(processedCandidateEvents, dedupKey);
      } catch (err) {
        console.error("[WorkloadSubscriber] Error handling CANDIDATE_APPOINTED:", err);
      }
    }
  );

  // 3. Đề tài NCKH, Dự án Tư vấn Kiến trúc & Quy đổi giờ NCKH bù trừ định mức (Nghị định 109 & 99)
  bus.subscribe<RdProjectApprovedPayload>(
    DOMAIN_EVENTS.RD_PROJECT_APPROVED,
    (event: DomainEvent<RdProjectApprovedPayload>) => {
      try {
        const payload = event?.payload;
        if (!payload || !Array.isArray(payload.members)) return;
        const sourceId = payload.projectId || event.aggregateId || event.id;
        for (const member of payload.members) {
          try {
            if (!member) continue;
            const hours = Number(member.convertedResearchHours);
            const empKey = member.employeeCode || member.employeeId;
            if (!empKey || !Number.isFinite(hours) || hours <= 0) continue;

            const dedupKey = `${sourceId}:${empKey}`;
            if (processedResearchHours.has(dedupKey)) continue;

            if (member.employeeCode) {
              void WorkloadService.addResearchHours(member.employeeCode, hours);
            }
            if (member.employeeId && member.employeeId !== member.employeeCode) {
              void WorkloadService.addResearchHours(member.employeeId, hours);
            }
            trackBoundedDedup(processedResearchHours, dedupKey);
          } catch (memberErr) {
            console.error("[WorkloadSubscriber] Error processing RD_PROJECT_APPROVED member:", memberErr);
          }
        }
      } catch (err) {
        console.error("[WorkloadSubscriber] Error handling RD_PROJECT_APPROVED:", err);
      }
    }
  );

  // 4. Hướng dẫn Luận văn Thạc sĩ / Luận án Tiến sĩ quy đổi giờ giảng dạy Sau đại học
  bus.subscribe<PostgradDegreeAwardedPayload>(
    DOMAIN_EVENTS.POSTGRAD_DEGREE_AWARDED,
    (event: DomainEvent<PostgradDegreeAwardedPayload>) => {
      try {
        const payload = event?.payload;
        if (!payload || !Array.isArray(payload.supervisors)) return;
        const sourceId = payload.studentId || event.aggregateId || event.id;
        for (const supervisor of payload.supervisors) {
          try {
            if (!supervisor) continue;
            const hours = Number(supervisor.convertedHours);
            const empKey = supervisor.employeeCode || supervisor.employeeId;
            if (!empKey || !Number.isFinite(hours) || hours <= 0) continue;

            const dedupKey = `${sourceId}:${empKey}`;
            if (processedSupervisionHours.has(dedupKey)) continue;

            if (supervisor.employeeCode) {
              void WorkloadService.addSupervisionHours(supervisor.employeeCode, hours);
            }
            if (supervisor.employeeId && supervisor.employeeId !== supervisor.employeeCode) {
              void WorkloadService.addSupervisionHours(supervisor.employeeId, hours);
            }
            trackBoundedDedup(processedSupervisionHours, dedupKey);
          } catch (supErr) {
            console.error("[WorkloadSubscriber] Error processing POSTGRAD_DEGREE_AWARDED supervisor:", supErr);
          }
        }
      } catch (err) {
        console.error("[WorkloadSubscriber] Error handling POSTGRAD_DEGREE_AWARDED:", err);
      }
    }
  );
}
