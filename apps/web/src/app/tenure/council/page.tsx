"use client";

import { getAuthHeaders } from "../../../lib/security";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Award,
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronLeft,
  Download,
  FileCheck,
  FileText,
  Key,
  Lock,
  Scale,
  ShieldAlert,
  ShieldCheck,

  Users,
  Vote,
  XCircle,
  X,
} from "lucide-react";
import { AuthGuard } from "../../../components/AuthGuard";
import { useAuth } from "../../../context/AuthContext";
import type {
  TenureApplicationDto,
  TenureCouncilVoteInput,
  AppointTenureWithPkiInput,
} from "@bahau/contracts";

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const json = await res.json();
    return json?.error?.message || json?.message || `${fallback} (HTTP ${res.status})`;
  } catch {
    return `${fallback} (HTTP ${res.status})`;
  }
}

async function downloadPdfBlob(url: string, filename: string): Promise<void> {
  const res = await fetch(url, {
    headers: getAuthHeaders(),
    credentials: "include",
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, "Không thể tải Quyết định PDF"));
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objUrl);
}

const INITIAL_COUNCIL_APPLICATIONS: TenureApplicationDto[] = [
  {
    id: "tenure-dau-001",
    employeeId: "DAU260001-ID",
    employeeCode: "DAU260001",
    employeeName: "PGS.TS. Trần Thị Bình",
    unitName: "Khoa Kiến trúc",
    currentDegree: "DOCTOR",
    currentCareerClass: "PRINCIPAL_LECTURER",
    currentAcademicRank: "ASSOCIATE_PROFESSOR",
    currentSalaryCoeff: 6.78,
    targetCareerClass: "SENIOR_LECTURER",
    targetAcademicRank: "PROFESSOR",
    teachingYears: 16,
    status: "VOTED",
    totalScientificScore: 23.5,
    requiredScientificScore: 20.0,
    works: [
      {
        id: "w-01",
        workType: "SCOPUS_WOS_PAPER",
        title: "Sustainable Vernacular Architecture in Central Vietnam Coastal Region",
        publishedYear: 2023,
        role: "MAIN_AUTHOR",
        convertedScore: 3.0,
      },
      {
        id: "w-02",
        workType: "ARCHITECTURAL_AWARD",
        title: "Trung tâm Văn hóa Cộng đồng Hòa Vang - Giải Bạc Giải thưởng Kiến trúc Quốc gia 2022",
        publishedYear: 2022,
        role: "PRINCIPAL_DESIGNER",
        convertedScore: 3.0,
      },
      {
        id: "w-03",
        workType: "BOOK_ISBN",
        title: "Giáo trình Nguyên lý Thiết kế Kiến trúc Đô thị Sinh thái",
        publishedYear: 2024,
        role: "MAIN_AUTHOR",
        convertedScore: 2.0,
      },
    ],
    councilVote: {
      votesYes: 15,
      votesNo: 0,
      totalVoters: 15,
      approvalRatio: 100.0,
      isPassed: true,
      votedDate: "2026-10-01T09:30:00.000Z",
      councilNotes: "Hội đồng nhất trí 15/15 phiếu (100%) đề nghị Hiệu trưởng bổ nhiệm chức danh Giáo sư.",
      foreignLanguagePass: true,
    },
    appointmentResolutionNumber: null,
    appointedSalaryCoeff: null,
    pkiSignature: null,
    pkiSignedAt: null,
    createdAt: "2026-09-01T08:00:00.000Z",
    updatedAt: "2026-10-01T10:00:00.000Z",
  },
  {
    id: "tenure-dau-002",
    employeeId: "DAU260002-ID",
    employeeCode: "DAU260002",
    employeeName: "TS. Lê Hoàng Nam",
    unitName: "Khoa Xây dựng",
    currentDegree: "DOCTOR",
    currentCareerClass: "PRINCIPAL_LECTURER",
    currentAcademicRank: "NONE",
    currentSalaryCoeff: 5.64,
    targetCareerClass: "SENIOR_LECTURER",
    targetAcademicRank: "ASSOCIATE_PROFESSOR",
    teachingYears: 10,
    status: "IN_REVIEW",
    totalScientificScore: 12.0,
    requiredScientificScore: 10.0,
    works: [
      {
        id: "w-11",
        workType: "SCOPUS_WOS_PAPER",
        title: "Seismic Performance of Concrete Structures with Recycled Aggregate",
        publishedYear: 2023,
        role: "MAIN_AUTHOR",
        convertedScore: 3.0,
      },
      {
        id: "w-12",
        workType: "SCOPUS_WOS_PAPER",
        title: "Finite Element Modeling of Prestressed Composite Slabs under Fire Conditions",
        publishedYear: 2024,
        role: "MAIN_AUTHOR",
        convertedScore: 3.0,
      },
    ],
    councilVote: null,
    appointmentResolutionNumber: null,
    appointedSalaryCoeff: null,
    pkiSignature: null,
    pkiSignedAt: null,
    createdAt: "2026-09-05T08:00:00.000Z",
    updatedAt: "2026-09-05T08:00:00.000Z",
  },
  {
    id: "tenure-dau-003",
    employeeId: "DAU260003-ID",
    employeeCode: "DAU260003",
    employeeName: "ThS. Nguyễn Văn An",
    unitName: "Khoa Kiến trúc",
    currentDegree: "MASTER",
    currentCareerClass: "LECTURER",
    currentAcademicRank: "NONE",
    currentSalaryCoeff: 4.98,
    targetCareerClass: "PRINCIPAL_LECTURER",
    targetAcademicRank: "NONE",
    teachingYears: 7,
    status: "SUBMITTED",
    totalScientificScore: 6.5,
    requiredScientificScore: 4.0,
    works: [
      {
        id: "w-20",
        workType: "ARCHITECTURAL_AWARD",
        title: "Nhà cộng đồng thôn Cẩm Phú - Giải Đồng Kiến trúc Xanh Quốc gia 2023",
        publishedYear: 2023,
        role: "PRINCIPAL_DESIGNER",
        convertedScore: 3.0,
      },
    ],
    councilVote: null,
    appointmentResolutionNumber: null,
    appointedSalaryCoeff: null,
    pkiSignature: null,
    pkiSignedAt: null,
    createdAt: "2026-09-10T10:00:00.000Z",
    updatedAt: "2026-10-01T10:00:00.000Z",
  },
];

export default function TenureCouncilPage() {
  const { user } = useAuth();
  const canSign = user?.roles.includes("ROLE_RECTOR");
  const [applications, setApplications] = useState<TenureApplicationDto[]>([]);
  const [selectedApp, setSelectedApp] = useState<TenureApplicationDto | null>(null);

  // Voting Modal State
  const [showVoteModal, setShowVoteModal] = useState(false);
  const [totalVoters, setTotalVoters] = useState(15);
  const [councilSize, setCouncilSize] = useState(15);
  const [votesYes, setVotesYes] = useState(14);
  const [foreignLangPass, setForeignLangPass] = useState(true);
  const [councilNotes, setCouncilNotes] = useState("");

  // PKI Signing Modal State
  const [showPkiModal, setShowPkiModal] = useState(false);
  const [resolutionNum, setResolutionNum] = useState("105/QĐ-ĐHKTĐN");
  const [newSalaryCoeff, setNewSalaryCoeff] = useState(6.20);
  const [signerName, setSignerName] = useState("GS.TS. Nguyễn Hiệu Trưởng");

  const [isProcessing, setIsProcessing] = useState(false);
  const [alertMsg, setAlertMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    async function fetchApplications() {
      try {
        const res = await fetch("/api/v1/tenure/applications", {
          headers: getAuthHeaders(),
          credentials: "include",
        });
        if (!res.ok) {
          setAlertMsg({
            type: "error",
            text: await parseErrorMessage(res, "Không thể tải danh sách hồ sơ Hội đồng xét chức danh"),
          });
          return;
        }
        const json = await res.json();
        if (json.success && Array.isArray(json.data)) {
          setApplications(json.data);
        }
      } catch (err) {
        setAlertMsg({
          type: "error",
          text: err instanceof Error ? err.message : "Lỗi kết nối máy chủ khi tải hồ sơ Hội đồng.",
        });
      }
    }
    fetchApplications();
  }, []);

  const handleDownloadPdf = async (appId: string, employeeCode?: string) => {
    try {
      await downloadPdfBlob(
        `/api/v1/tenure/applications/${appId}/resolution/pdf`,
        `quyet-dinh-bo-nhiem-${employeeCode || appId}.pdf`
      );
    } catch (err) {
      setAlertMsg({
        type: "error",
        text: err instanceof Error ? err.message : "Không thể tải Quyết định Bổ nhiệm PDF.",
      });
    }
  };

  const openVoteModal = (app: TenureApplicationDto) => {
    setSelectedApp(app);
    setAlertMsg(null);
    setTotalVoters(15);
    setCouncilSize(15);
    setVotesYes(14);
    setForeignLangPass(true);
    setCouncilNotes(`Hội đồng nhất trí đề nghị bổ nhiệm cho ứng viên ${app.employeeName}.`);
    setShowVoteModal(true);
  };

  const handleExecuteVote = async () => {
    if (!selectedApp) return;
    if (!Number.isInteger(totalVoters) || !Number.isInteger(councilSize) ||
      totalVoters < 5 || councilSize > 50 || totalVoters > councilSize || totalVoters * 3 < councilSize * 2) {
      setAlertMsg({
        type: "error",
        text: "Cần ít nhất 5 người có mặt và đủ hai phần ba hội đồng. Tổng quy mô hội đồng tối đa 50 người.",
      });
      return;
    }
    if (!Number.isInteger(votesYes) || votesYes < 0 || votesYes > totalVoters) {
      setAlertMsg({
        type: "error",
        text: "Số phiếu tán thành không hợp lệ (phải từ 0 đến tổng số thành viên biểu quyết).",
      });
      return;
    }

    setAlertMsg(null);
    setIsProcessing(true);

    const votePayload: TenureCouncilVoteInput = {
      votesYes,
      totalVoters,
      councilSize,
      foreignLanguagePass: foreignLangPass,
      councilNotes,
    };

    try {
      const res = await fetch(`/api/v1/tenure/applications/${selectedApp.id}/vote`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        credentials: "include",
        body: JSON.stringify(votePayload),
      });

      if (!res.ok) {
        setAlertMsg({
          type: "error",
          text: await parseErrorMessage(res, "Không thể ghi nhận kết quả biểu quyết Hội đồng"),
        });
        setShowVoteModal(false);
        return;
      }

      const json = await res.json();
      if (!json.success || !json.data) {
        setAlertMsg({
          type: "error",
          text: "Phản hồi biểu quyết không hợp lệ từ máy chủ.",
        });
        setShowVoteModal(false);
        return;
      }

      setApplications((prev) => prev.map((a) => (a.id === selectedApp.id ? json.data : a)));
      setShowVoteModal(false);
      const ratio = json.data.councilVote?.approvalRatio;
      const passed = json.data.councilVote?.isPassed;
      setAlertMsg({
        type: passed ? "success" : "error",
        text: passed
          ? `Biểu quyết thành công: Tán thành ${ratio}% (>= 66.7%). Đủ điều kiện đề nghị Hiệu trưởng ban hành quyết định!`
          : `Kết quả không đạt. Tỷ lệ tán thành ${ratio}%. ${foreignLangPass ? "Chưa đủ hai phần ba phiếu tán thành." : "Ứng viên chưa đạt yêu cầu ngoại ngữ."}`,
      });
    } catch (err) {
      setAlertMsg({
        type: "error",
        text: err instanceof Error ? err.message : "Lỗi kết nối máy chủ khi ghi nhận biểu quyết Hội đồng.",
      });
      setShowVoteModal(false);
    } finally {
      setIsProcessing(false);
    }
  };

  const openPkiSignModal = (app: TenureApplicationDto) => {
    setSelectedApp(app);
    setAlertMsg(null);
    setResolutionNum(`${Math.floor(100 + Math.random() * 900)}/QĐ-ĐHKTĐN`);
    const coeff =
      app.targetCareerClass === "SENIOR_LECTURER"
        ? Math.max(6.20, Math.round((app.currentSalaryCoeff + 0.32) * 100) / 100)
        : Math.max(4.40, Math.round((app.currentSalaryCoeff + 0.32) * 100) / 100);
    setNewSalaryCoeff(coeff);
    setSignerName("GS.TS. Nguyễn Hiệu Trưởng");
    setShowPkiModal(true);
  };

  const handleExecutePkiSign = async () => {
    if (!selectedApp) return;
    setIsProcessing(true);

    const signPayload: AppointTenureWithPkiInput = {
      signerName,
      resolutionNumber: resolutionNum,
      newSalaryCoeff,
    };

    try {
      const res = await fetch(`/api/v1/tenure/applications/${selectedApp.id}/appoint`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        credentials: "include",
        body: JSON.stringify(signPayload),
      });

      if (!res.ok) {
        setAlertMsg({
          type: "error",
          text: await parseErrorMessage(res, "Không thể ký số PKI ban hành Quyết định Bổ nhiệm"),
        });
        setShowPkiModal(false);
        return;
      }

      const json = await res.json();
      if (!json.success || !json.data) {
        setAlertMsg({
          type: "error",
          text: "Phản hồi ký số PKI không hợp lệ từ máy chủ.",
        });
        setShowPkiModal(false);
        return;
      }

      setApplications((prev) => prev.map((a) => (a.id === selectedApp.id ? json.data : a)));
      setShowPkiModal(false);
      setAlertMsg({
        type: "success",
        text: `Hiệu trưởng đã ký số RSA-2048 ban hành QĐ số ${json.data.appointmentResolutionNumber}. Ngạch bậc đã đồng bộ sang Bảng lương và Giờ chuẩn!`,
      });
    } catch (err) {
      setAlertMsg({
        type: "error",
        text: err instanceof Error ? err.message : "Lỗi kết nối máy chủ khi ký số PKI.",
      });
      setShowPkiModal(false);
    } finally {
      setIsProcessing(false);
    }
  };

  const calculatedRatio = Math.round((votesYes / (totalVoters || 1)) * 1000) / 10;
  const isThresholdMet = votesYes * 3 >= totalVoters * 2 && totalVoters > 0;

  return (
    <AuthGuard
      allowedRoles={["UNIT_HEAD", "DEAN", "COUNCIL_MEMBER", "HR_SPECIALIST", "RECTOR"]}
      moduleName="Hội đồng Xét Chức danh & Thăng hạng"
    >
      <div className="space-y-6">
        {/* Navigation & Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-stone-200 pb-5">
          <div>
            <Link
              href="/tenure"
              className="inline-flex items-center gap-1.5 text-xs text-stone-500 hover:text-stone-900 mb-2 transition"
            >
              <ChevronLeft size={14} />
              Quay lại danh mục e-Portfolio
            </Link>
            <div className="flex items-center gap-2 mb-1">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-purple-50 text-purple-800 border border-purple-200">
                <Vote size={12} />
                QĐ 37/2018/QĐ-TTg Điều 16
              </span>
              <span className="text-xs text-stone-500">
                Rào chắn Biểu quyết Kín &ge; 2/3 (66.7%) Thành viên Hội đồng
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-stone-900 font-serif">
              Phiên Họp Hội Đồng Cơ Sở Xét Chức Danh & Thăng Hạng
            </h1>
            <p className="text-sm text-stone-600 mt-0.5">
              Bỏ phiếu tín nhiệm kín, kiểm tra rào chắn pháp lý và ký số PKI RSA-2048 ban hành Quyết định Bổ nhiệm
            </p>
          </div>
        </div>

        {alertMsg && (
          <div
            className={`p-4 rounded-xl border text-xs flex items-center justify-between ${
              alertMsg.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900 font-medium"
                : "bg-rose-50 border-rose-200 text-rose-900 font-medium"
            }`}
          >
            <span>{alertMsg.text}</span>
            <button
              onClick={() => setAlertMsg(null)}
              className="text-xs font-bold underline ml-4 hover:opacity-80"
            >
              Đóng
            </button>
          </div>
        )}

        {/* Council Metrics Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs">
            <span className="text-xs text-stone-500 block">Tổng số Ứng viên</span>
            <span className="text-2xl font-bold text-stone-900 font-serif mt-1 block">
              {applications.length}
            </span>
            <span className="text-[11px] text-stone-400">Hồ sơ thẩm định</span>
          </div>

          <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs">
            <span className="text-xs text-stone-500 block">Đã Biểu Quyết Tín Nhiệm</span>
            <span className="text-2xl font-bold text-purple-700 font-serif mt-1 block">
              {applications.filter((a) => a.status === "VOTED" || a.status === "APPOINTED").length}
            </span>
            <span className="text-[11px] text-purple-600 font-medium">Đạt tỷ lệ &ge; 2/3</span>
          </div>

          <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs">
            <span className="text-xs text-stone-500 block">Đã Ký Số Bổ Nhiệm (PKI)</span>
            <span className="text-2xl font-bold text-emerald-700 font-serif mt-1 block">
              {applications.filter((a) => a.status === "APPOINTED").length}
            </span>
            <span className="text-[11px] text-emerald-600 font-medium">Chuẩn NĐ 30/2020/NĐ-CP</span>
          </div>

          <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs">
            <span className="text-xs text-stone-500 block">Rào chắn Tán thành</span>
            <span className="text-2xl font-bold text-stone-900 font-serif mt-1 block">
              &ge; 66.7%
            </span>
            <span className="text-[11px] text-stone-400">Luật định (2/3 phiếu kín)</span>
          </div>
        </div>

        {/* Danh sách Ứng viên biểu quyết */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-stone-900 font-serif flex items-center gap-2">
            <Users size={18} className="text-stone-700" />
            Danh Sách Ứng Viên Cần Biểu Quyết & Phê Duyệt Bổ Nhiệm
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {applications.map((app) => {
              const isAppointed = app.status === "APPOINTED";
              const isVoted = app.status === "VOTED";
              const isPassed = app.councilVote?.isPassed;

              return (
                <div
                  key={app.id}
                  className="bg-white rounded-xl border border-stone-200 p-5 shadow-xs flex flex-col justify-between space-y-4 hover:border-stone-300 transition"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-bold text-stone-900 text-base">{app.employeeName}</h3>
                        <p className="text-xs text-stone-500 font-mono">
                          {app.employeeCode} | {app.unitName}
                        </p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                          isAppointed
                            ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                            : isVoted
                            ? "bg-purple-50 text-purple-700 border-purple-300"
                            : "bg-amber-50 text-amber-700 border-amber-300"
                        }`}
                      >
                        {isAppointed
                          ? "Đã Bổ nhiệm (PKI)"
                          : isVoted
                          ? "Đã Biểu quyết"
                          : "Chờ Biểu quyết"}
                      </span>
                    </div>

                    <div className="p-3 rounded-lg bg-stone-50 border border-stone-100 text-xs space-y-1">
                      <div className="flex justify-between">
                        <span className="text-stone-500">Chức danh đăng ký:</span>
                        <strong className="text-stone-900">
                          {app.targetAcademicRank !== "NONE"
                            ? app.targetAcademicRank === "PROFESSOR"
                              ? "Giáo sư (GS)"
                              : "Phó Giáo sư (PGS)"
                            : "Giảng viên chính"}
                        </strong>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-stone-500">Điểm quy đổi:</span>
                        <span className="font-bold text-emerald-700">
                          {app.totalScientificScore} / {app.requiredScientificScore} điểm
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-stone-500">Số công trình:</span>
                        <span className="text-stone-800 font-medium">{app.works.length} công trình/bài báo</span>
                      </div>
                    </div>

                    {/* Council Vote Result if available */}
                    {app.councilVote && (
                      <div className="p-3 rounded-lg bg-stone-50 border border-stone-200 text-xs space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-stone-500">Tỷ lệ phiếu tán thành:</span>
                          <span
                            className={`font-bold ${
                              app.councilVote.isPassed ? "text-emerald-700" : "text-rose-700"
                            }`}
                          >
                            {app.councilVote.approvalRatio}% ({app.councilVote.votesYes}/{app.councilVote.totalVoters})
                          </span>
                        </div>
                        <div className="text-[11px] text-stone-500">
                          Ngoại ngữ: {app.councilVote.foreignLanguagePass ? "Đạt chuẩn" : "Chưa đạt"}
                        </div>
                      </div>
                    )}

                    {/* PKI signature details if appointed */}
                    {isAppointed && (
                      <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-emerald-900">
                          <ShieldCheck size={14} className="text-emerald-700" />
                          QĐ Số: {app.appointmentResolutionNumber}
                        </div>
                        <div className="text-emerald-800">
                          Hệ số lương mới: <strong>{app.appointedSalaryCoeff?.toFixed(2)}</strong> (Đã cập nhật Bảng lương)
                        </div>
                        <div className="text-stone-500 truncate font-mono text-[10px]">
                          Chữ ký PKI RSA: {app.pkiSignature?.slice(0, 32)}...
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="pt-3 border-t border-stone-100 flex flex-col gap-2">
                    {!isVoted && !isAppointed && (
                      <button
                        onClick={() => openVoteModal(app)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-stone-900 text-white hover:bg-stone-800 transition shadow-xs"
                      >
                        <Vote size={14} />
                        Bỏ Phiếu Kín Tín Nhiệm (HĐCS)
                      </button>
                    )}

                    {canSign && isVoted && isPassed && !isAppointed && (
                      <button
                        onClick={() => openPkiSignModal(app)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 transition shadow-xs"
                      >
                        <Key size={14} />
                        Ký Số PKI Ban Hành QĐ Bổ Nhiệm
                      </button>
                    )}

                    {isAppointed && (
                      <button
                        type="button"
                        onClick={() => handleDownloadPdf(app.id, app.employeeCode)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-stone-900 text-white hover:bg-stone-800 transition"
                      >
                        <Download size={14} />
                        Tải Quyết định Bổ nhiệm (PDF)
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* MODAL 1: BỎ PHIẾU TÍN NHIỆM KÍN */}
        {showVoteModal && selectedApp && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
            <div className="bg-white rounded-xl border border-stone-300 max-w-md w-full p-6 shadow-xl space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-stone-200">
                <div>
                  <h3 className="font-bold text-stone-900 text-base">
                    Biểu Quyết Tín Nhiệm Kín (Hội Đồng Cơ Sở)
                  </h3>
                  <p className="text-xs text-stone-500">
                    Ứng viên: {selectedApp.employeeName} ({selectedApp.employeeCode})
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Đóng hộp thoại biểu quyết tín nhiệm"
                  onClick={() => setShowVoteModal(false)}
                  className="text-stone-400 hover:text-stone-600 p-1 rounded-lg hover:bg-stone-100"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="space-y-3.5 text-xs">
                {alertMsg?.type === "error" && (
                  <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-rose-800">
                    {alertMsg.text}
                  </p>
                )}
                <div>
                  <label htmlFor="tenure-council-size" className="block text-stone-700 font-semibold mb-1">
                    Tổng số thành viên Hội đồng theo quyết định:
                  </label>
                  <input
                    id="tenure-council-size"
                    type="number"
                    min={5}
                    max={50}
                    value={councilSize}
                    onChange={(e) => setCouncilSize(Number(e.target.value))}
                    className="w-full p-2 rounded-lg border border-stone-300"
                  />
                </div>
                <div>
                  <label htmlFor="tenure-council-total-voters" className="block text-stone-700 font-semibold mb-1">
                    Tổng số thành viên Hội đồng có mặt:
                  </label>
                  <input
                    id="tenure-council-total-voters"
                    type="number"
                    min={5}
                    max={councilSize}
                    value={totalVoters}
                    onChange={(e) => setTotalVoters(Number(e.target.value))}
                    className="w-full p-2 rounded-lg border border-stone-300"
                  />
                </div>

                <div>
                  <label htmlFor="tenure-council-votes-yes" className="block text-stone-700 font-semibold mb-1">
                    Số phiếu tán thành (Đồng ý đề nghị bổ nhiệm):
                  </label>
                  <input
                    id="tenure-council-votes-yes"
                    type="number"
                    min={0}
                    max={totalVoters}
                    value={votesYes}
                    onChange={(e) => setVotesYes(Number(e.target.value))}
                    className="w-full p-2 rounded-lg border border-stone-300"
                  />
                </div>

                {/* Tỷ lệ tính toán và Rào chắn pháp lý */}
                <div
                  className={`p-3 rounded-lg border ${
                    isThresholdMet
                      ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                      : "bg-rose-50 border-rose-200 text-rose-900"
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span>Tỷ lệ tán thành:</span>
                    <span className="text-sm">
                      {calculatedRatio}% ({votesYes}/{totalVoters} phiếu)
                    </span>
                  </div>
                  <div className="text-[11px] mt-1">
                    {isThresholdMet ? (
                      <span className="flex items-center gap-1 font-semibold text-emerald-700">
                        <CheckCircle2 size={13} />
                        ĐẠT RÀO CHẮN PHÁP LÝ (Yêu cầu &ge; 66.7% theo Điều 16 QĐ 37)
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 font-semibold text-rose-700">
                        <XCircle size={13} />
                        CHƯA ĐẠT RÀO CHẮN PHÁP LÝ (Dưới ngưỡng 2/3 tổng số phiếu)
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    id="chk-lang"
                    checked={foreignLangPass}
                    onChange={(e) => setForeignLangPass(e.target.checked)}
                    className="rounded border-stone-300 text-stone-900"
                  />
                  <label htmlFor="chk-lang" className="text-stone-700 font-medium">
                    Ứng viên đạt năng lực ngoại ngữ chuyên môn theo quy định
                  </label>
                </div>

                <div>
                  <label htmlFor="tenure-council-notes" className="block text-stone-700 font-semibold mb-1">
                    Ghi chú / Nhận xét của Hội đồng:
                  </label>
                  <textarea
                    id="tenure-council-notes"
                    rows={2}
                    value={councilNotes}
                    onChange={(e) => setCouncilNotes(e.target.value)}
                    className="w-full p-2 rounded-lg border border-stone-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-stone-900"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-stone-200 flex justify-end gap-2">
                <button
                  onClick={() => setShowVoteModal(false)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-stone-300 text-stone-700 hover:bg-stone-50"
                >
                  Đóng
                </button>
                <button
                  onClick={handleExecuteVote}
                  disabled={isProcessing}
                  className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-stone-900 text-white hover:bg-stone-800 disabled:opacity-50"
                >
                  {isProcessing ? "Đang xử lý..." : "Xác nhận Kết quả Biểu quyết"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL 2: HIỆU TRƯỞNG KÝ SỐ PKI RSA-2048 */}
        {showPkiModal && selectedApp && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
            <div className="bg-white rounded-xl border border-stone-300 max-w-lg w-full p-6 shadow-xl space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-stone-200">
                <div className="flex items-center gap-2">
                  <Key size={18} className="text-emerald-700" />
                  <h3 className="font-bold text-stone-900 text-base">
                    Hiệu Trưởng Ký Số PKI Ban Hành Quyết Định
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Đóng hộp thoại ký số ban hành quyết định"
                  onClick={() => setShowPkiModal(false)}
                  className="text-stone-400 hover:text-stone-600 p-1 rounded-lg hover:bg-stone-100"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="space-y-3.5 text-xs">
                <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200 text-emerald-900 space-y-1">
                  <div className="font-bold">Ứng viên: {selectedApp.employeeName} ({selectedApp.employeeCode})</div>
                  <div>Chức danh bổ nhiệm: {selectedApp.targetCareerClass} {selectedApp.targetAcademicRank !== "NONE" && `(${selectedApp.targetAcademicRank})`}</div>
                  <div>Kết quả biểu quyết Hội đồng: {selectedApp.councilVote?.approvalRatio}% ({selectedApp.councilVote?.votesYes}/{selectedApp.councilVote?.totalVoters} phiếu tán thành)</div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="tenure-council-resolution-num" className="block text-stone-700 font-semibold mb-1">
                      Số Quyết định ban hành:
                    </label>
                    <input
                      id="tenure-council-resolution-num"
                      type="text"
                      value={resolutionNum}
                      onChange={(e) => setResolutionNum(e.target.value)}
                      className="w-full p-2 rounded-lg border border-stone-300 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="tenure-council-salary-coeff" className="block text-stone-700 font-semibold mb-1">
                      Hệ số lương mới (NĐ 204/2004 &amp; TT 40):
                    </label>
                    <input
                      id="tenure-council-salary-coeff"
                      type="number"
                      step={0.01}
                      value={newSalaryCoeff}
                      onChange={(e) => setNewSalaryCoeff(Number(e.target.value))}
                      className="w-full p-2 rounded-lg border border-stone-300 font-bold"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="tenure-council-signer-name" className="block text-stone-700 font-semibold mb-1">
                    Cơ quan &amp; Người ký số chứng thư:
                  </label>
                  <input
                    id="tenure-council-signer-name"
                    type="text"
                    value={signerName}
                    onChange={(e) => setSignerName(e.target.value)}
                    className="w-full p-2 rounded-lg border border-stone-300"
                  />
                </div>

                <div className="p-3 rounded-lg bg-stone-50 border border-stone-200 space-y-1.5 text-[11px] text-stone-600">
                  <div className="font-semibold text-stone-800 flex items-center gap-1">
                    <ShieldCheck size={13} className="text-emerald-600" />
                    Hiệu ứng tự động của Quyết định:
                  </div>
                  <div>1. Tự động nâng ngạch và hệ số lương sang <strong>PayrollService</strong>.</div>
                  <div>2. Tự động áp dụng định mức giờ chuẩn <strong>216h/năm</strong> và thù lao vượt giờ <strong>200.000đ/h</strong> sang <strong>WorkloadService</strong>.</div>
                  <div>3. Sinh file Quyết định PDF có gắn <strong>Dấu số đỏ PKI RSA-2048</strong> chuẩn Nghị định 30/2020/NĐ-CP.</div>
                </div>
              </div>

              <div className="pt-3 border-t border-stone-200 flex justify-end gap-2">
                <button
                  onClick={() => setShowPkiModal(false)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-stone-300 text-stone-700 hover:bg-stone-50"
                >
                  Hủy
                </button>
                <button
                  onClick={handleExecutePkiSign}
                  disabled={isProcessing}
                  className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50 flex items-center gap-1.5"
                >
                  <Key size={14} />
                  {isProcessing ? "Đang ký số RSA..." : "Ký Số PKI Ban Hành"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AuthGuard>
  );
}
