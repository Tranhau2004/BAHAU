import { DOMAIN_EVENTS } from "@bahau/contracts";
import type {
  DomainEvent,
  TenureAppointedPayload,
  CandidateAppointedPayload,
  RdProjectApprovedPayload,
  PostgradDegreeAwardedPayload,
  RewardApprovedPayload,
  OvertimeApprovedPayload,
} from "@bahau/contracts";
import { DomainEventBus } from "../domain-event-bus.js";
import { PayrollService } from "../../services/payroll.service.js";

const MAX_DEDUP_CACHE_SIZE = 10_000;

const processedTenureDispatches = new Set<string>();
const processedCandidateDispatches = new Set<string>();
const processedRoyaltyDispatches = new Set<string>();
const processedHonorariumDispatches = new Set<string>();
let isPayrollSubscriberRegistered = false;

function trackBoundedDedup(cache: Set<string>, key: string): void {
  if (cache.size >= MAX_DEDUP_CACHE_SIZE) {
    const oldest = cache.values().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.add(key);
}

export function resetPayrollSubscriberState(): void {
  processedTenureDispatches.clear();
  processedCandidateDispatches.clear();
  processedRoyaltyDispatches.clear();
  processedHonorariumDispatches.clear();
  isPayrollSubscriberRegistered = false;
}

/**
 * Subscriber phụ trách phân hệ Tiền lương & Thu nhập (Payroll Engine)
 * Lắng nghe các Domain Event phát sinh từ toàn hệ thống và đồng bộ thu nhập/ngạch bậc.
 */
export function registerPayrollSubscribers(): void {
  if (isPayrollSubscriberRegistered) {
    return;
  }
  isPayrollSubscriberRegistered = true;

  const bus = DomainEventBus.getInstance();

  // 1. Thăng hạng chức danh & Bổ nhiệm GS/PGS (Nghị định 115 & Thông tư 40)
  bus.subscribe<TenureAppointedPayload>(
    DOMAIN_EVENTS.TENURE_APPOINTED,
    (event: DomainEvent<TenureAppointedPayload>) => {
      try {
        const payload = event?.payload;
        if (!payload) return;
        const empKey = payload.employeeId || payload.employeeCode;
        if (!empKey || !Number.isFinite(payload.newSalaryCoefficient) || payload.newSalaryCoefficient <= 0) {
          console.warn("[PayrollSubscriber] Invalid TENURE_APPOINTED payload skipped:", event?.id);
          return;
        }
        const dedupKey = `${event.id || event.aggregateId}:${empKey}`;
        if (processedTenureDispatches.has(dedupKey)) return;

        if (payload.employeeId) {
          PayrollService.updateFacultyCareerClass(
            payload.employeeId,
            payload.newAcademicTitle as any,
            payload.newSalaryCoefficient,
            payload.academicRank
          );
        }
        if (payload.employeeCode && payload.employeeCode !== payload.employeeId) {
          PayrollService.updateFacultyCareerClass(
            payload.employeeCode,
            payload.newAcademicTitle as any,
            payload.newSalaryCoefficient,
            payload.academicRank
          );
        }
        trackBoundedDedup(processedTenureDispatches, dedupKey);
      } catch (err) {
        console.error("[PayrollSubscriber] Error handling TENURE_APPOINTED:", err);
      }
    }
  );

  // 2. Tuyển dụng & Bổ nhiệm tập sự Giảng viên (Nghị định 115, Điều 23)
  bus.subscribe<CandidateAppointedPayload>(
    DOMAIN_EVENTS.CANDIDATE_APPOINTED,
    (event: DomainEvent<CandidateAppointedPayload>) => {
      try {
        const payload = event?.payload;
        if (
          !payload ||
          !payload.appointedEmployeeCode ||
          !payload.fullName ||
          !Number.isFinite(payload.probationSalaryCoeff) ||
          payload.probationSalaryCoeff <= 0
        ) {
          console.warn("[PayrollSubscriber] Invalid CANDIDATE_APPOINTED payload skipped:", event?.id);
          return;
        }
        const dedupKey = `${payload.candidateId || event.aggregateId || event.id}:${payload.appointedEmployeeCode}`;
        if (processedCandidateDispatches.has(dedupKey)) return;

        PayrollService.registerProbationaryFaculty({
          employeeId: `${payload.appointedEmployeeCode}-ID`,
          employeeCode: payload.appointedEmployeeCode,
          fullName: payload.fullName,
          departmentName: payload.targetDepartment || "DAU",
          degree: payload.degree as any,
          salaryCoefficient: payload.probationSalaryCoeff,
        });
        trackBoundedDedup(processedCandidateDispatches, dedupKey);
      } catch (err) {
        console.error("[PayrollSubscriber] Error handling CANDIDATE_APPOINTED:", err);
      }
    }
  );

  // 3. Đề tài NCKH, Dự án Tư vấn Thiết kế & Nhuận bút Tác giả (Nghị định 109 & 99)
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
            const amount = Number(member.allocatedAmount);
            const empKey = member.employeeCode || member.employeeId;
            if (!empKey || !Number.isFinite(amount) || amount <= 0) continue;

            const dedupKey = `${sourceId}:${empKey}`;
            if (processedRoyaltyDispatches.has(dedupKey)) continue;

            if (member.employeeCode) {
              PayrollService.addRoyaltyPayment(member.employeeCode, amount);
            }
            if (member.employeeId && member.employeeId !== member.employeeCode) {
              PayrollService.addRoyaltyPayment(member.employeeId, amount);
            }
            trackBoundedDedup(processedRoyaltyDispatches, dedupKey);
          } catch (memberErr) {
            console.error("[PayrollSubscriber] Error processing RD_PROJECT_APPROVED member:", memberErr);
          }
        }
      } catch (err) {
        console.error("[PayrollSubscriber] Error handling RD_PROJECT_APPROVED:", err);
      }
    }
  );

  // 4. Hội đồng Bảo vệ Luận văn / Luận án & Học vị ThS/TS (Thông tư 18, 23 & QC Chi tiêu nội bộ)
  bus.subscribe<PostgradDegreeAwardedPayload>(
    DOMAIN_EVENTS.POSTGRAD_DEGREE_AWARDED,
    (event: DomainEvent<PostgradDegreeAwardedPayload>) => {
      try {
        const payload = event?.payload;
        if (!payload || !Array.isArray(payload.defenseMembers)) return;
        const sourceId = payload.studentId || event.aggregateId || event.id;
        for (const member of payload.defenseMembers) {
          try {
            if (!member) continue;
            const amount = Number(member.honorariumAmount);
            const empKey = member.employeeCode || member.employeeId;
            if (!empKey || !Number.isFinite(amount) || amount <= 0) continue;

            const dedupKey = `${sourceId}:${empKey}`;
            if (processedHonorariumDispatches.has(dedupKey)) continue;

            if (member.employeeCode) {
              PayrollService.addPostgradCouncilHonorarium(member.employeeCode, amount);
            }
            if (member.employeeId && member.employeeId !== member.employeeCode) {
              PayrollService.addPostgradCouncilHonorarium(member.employeeId, amount);
            }
            trackBoundedDedup(processedHonorariumDispatches, dedupKey);
          } catch (memberErr) {
            console.error("[PayrollSubscriber] Error processing POSTGRAD_DEGREE_AWARDED member:", memberErr);
          }
        }
      } catch (err) {
        console.error("[PayrollSubscriber] Error handling POSTGRAD_DEGREE_AWARDED:", err);
      }
    }
  );

  // 5. Phần thưởng Thành tích & Khen thưởng được phê duyệt -> làm mới kỳ lương DRAFT
  bus.subscribe<RewardApprovedPayload>(
    DOMAIN_EVENTS.REWARD_APPROVED,
    (event: DomainEvent<RewardApprovedPayload>) => {
      const payload = event.payload;
      return PayrollService.invalidateDraftPeriod(payload.month, payload.year);
    }
  );

  // 6. Đơn Tăng ca (OT) được phê duyệt -> làm mới kỳ lương DRAFT
  bus.subscribe<OvertimeApprovedPayload>(
    DOMAIN_EVENTS.OVERTIME_APPROVED,
    (event: DomainEvent<OvertimeApprovedPayload>) => {
      const payload = event.payload;
      return PayrollService.invalidateDraftPeriod(payload.month, payload.year);
    }
  );
}
