import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PayslipDto } from "@bahau/contracts";

const DIGITS_VI = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];

function readThreeDigitsVi(num: number, showZeroHundred: boolean): string {
  const hundred = Math.floor(num / 100);
  const ten = Math.floor((num % 100) / 10);
  const unit = num % 10;
  const parts: string[] = [];

  if (hundred > 0 || showZeroHundred) {
    parts.push(`${DIGITS_VI[hundred]} trăm`);
    if (ten === 0 && unit > 0) {
      parts.push("linh");
    }
  }

  if (ten > 1) {
    parts.push(`${DIGITS_VI[ten]} mươi`);
    if (unit === 1) {
      parts.push("mốt");
    } else if (unit === 4) {
      parts.push("tư");
    } else if (unit === 5) {
      parts.push("lăm");
    } else if (unit > 0) {
      parts.push(DIGITS_VI[unit]);
    }
  } else if (ten === 1) {
    parts.push("mười");
    if (unit === 5) {
      parts.push("lăm");
    } else if (unit > 0) {
      parts.push(DIGITS_VI[unit]);
    }
  } else if (unit > 0) {
    parts.push(DIGITS_VI[unit]);
  }

  return parts.join(" ");
}

/**
 * Đọc số tiền VNĐ thành chữ tiếng Việt chuẩn kế toán
 */
export function amountToVietnameseWords(amount: number): string {
  const rounded = Math.round(amount || 0);
  if (rounded === 0) return "Không đồng.";

  const isNegative = rounded < 0;
  let n = Math.abs(rounded);
  const scales = ["", "nghìn", "triệu", "tỷ", "nghìn tỷ"];
  const groups: number[] = [];

  while (n > 0) {
    groups.push(n % 1000);
    n = Math.floor(n / 1000);
  }

  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) continue;
    const showZeroHundred = i < groups.length - 1;
    const text = readThreeDigitsVi(g, showZeroHundred);
    const scale = scales[i] || "";
    parts.push(scale ? `${text} ${scale}` : text);
  }

  const raw = `${isNegative ? "Âm " : ""}${parts.join(" ")} đồng.`;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function getLastDayOfMonth(month: number, year: number): number {
  return new Date(year, month, 0).getDate();
}

interface FontBundle {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
  isUnicode: boolean;
}

async function loadVietnameseFonts(pdfDoc: PDFDocument): Promise<FontBundle> {
  const fontFamilies = [
    {
      regular: "C:/Windows/Fonts/times.ttf",
      bold: "C:/Windows/Fonts/timesbd.ttf",
      italic: "C:/Windows/Fonts/timesi.ttf",
      boldItalic: "C:/Windows/Fonts/timesbi.ttf",
    },
    {
      regular: "C:/Windows/Fonts/arial.ttf",
      bold: "C:/Windows/Fonts/arialbd.ttf",
      italic: "C:/Windows/Fonts/ariali.ttf",
      boldItalic: "C:/Windows/Fonts/arialbi.ttf",
    },
    {
      regular: "/System/Library/Fonts/Supplemental/Times New Roman.ttf",
      bold: "/System/Library/Fonts/Supplemental/Times New Roman Bold.ttf",
      italic: "/System/Library/Fonts/Supplemental/Times New Roman Italic.ttf",
      boldItalic: "/System/Library/Fonts/Supplemental/Times New Roman Bold Italic.ttf",
    },
    {
      regular: "/System/Library/Fonts/Supplemental/Arial.ttf",
      bold: "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
      italic: "/System/Library/Fonts/Supplemental/Arial Italic.ttf",
      boldItalic: "/System/Library/Fonts/Supplemental/Arial Bold Italic.ttf",
    },
    {
      regular: "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
      bold: "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
      italic: "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Italic.ttf",
      boldItalic: "/usr/share/fonts/truetype/dejavu/DejaVuSerif-BoldItalic.ttf",
    },
    {
      regular: "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
      bold: "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
      italic: "/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf",
      boldItalic: "/usr/share/fonts/truetype/dejavu/DejaVuSans-BoldOblique.ttf",
    },
    {
      regular: "/usr/share/fonts/truetype/liberation2/LiberationSerif-Regular.ttf",
      bold: "/usr/share/fonts/truetype/liberation2/LiberationSerif-Bold.ttf",
      italic: "/usr/share/fonts/truetype/liberation2/LiberationSerif-Italic.ttf",
      boldItalic: "/usr/share/fonts/truetype/liberation2/LiberationSerif-BoldItalic.ttf",
    },
    {
      regular: "/usr/share/fonts/truetype/noto/NotoSerif-Regular.ttf",
      bold: "/usr/share/fonts/truetype/noto/NotoSerif-Bold.ttf",
      italic: "/usr/share/fonts/truetype/noto/NotoSerif-Italic.ttf",
      boldItalic: "/usr/share/fonts/truetype/noto/NotoSerif-BoldItalic.ttf",
    },
  ];

  for (const family of fontFamilies) {
    try {
      if (fs.existsSync(family.regular)) {
        const regular = await pdfDoc.embedFont(fs.readFileSync(family.regular), { subset: true });
        const bold = fs.existsSync(family.bold)
          ? await pdfDoc.embedFont(fs.readFileSync(family.bold), { subset: true })
          : regular;
        const italic = fs.existsSync(family.italic)
          ? await pdfDoc.embedFont(fs.readFileSync(family.italic), { subset: true })
          : regular;
        const boldItalic = fs.existsSync(family.boldItalic)
          ? await pdfDoc.embedFont(fs.readFileSync(family.boldItalic), { subset: true })
          : bold;
        return { regular, bold, italic, boldItalic, isUnicode: true };
      }
    } catch {
      // Thử bộ font tiếp theo
    }
  }

  const regular = await pdfDoc.embedFont(StandardFonts.TimesRoman);
  const bold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const italic = await pdfDoc.embedFont(StandardFonts.TimesRomanItalic);
  const boldItalic = await pdfDoc.embedFont(StandardFonts.TimesRomanBoldItalic);
  return { regular, bold, italic, boldItalic, isUnicode: false };
}

/**
 * Xây dựng Phiếu Lương Điện Tử PDF theo Mẫu 1 (Chuẩn Hành Chính Trường Đại Học - A4)
 */
export async function buildOfficialPayslipPdf(payslip: PayslipDto): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const page = pdfDoc.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();
  const fonts = await loadVietnameseFonts(pdfDoc);
  const fallbackCharacters = fonts.isUnicode
    ? null
    : new Set(fonts.regular.getCharacterSet().map((codePoint) => String.fromCodePoint(codePoint)));

  const sanitize = (text: string): string => {
    const singleLineText = text.replace(/[\r\n\t\f\v]+/g, " ");
    if (!fallbackCharacters) return singleLineText.normalize("NFC");
    const latinText = singleLineText
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D");
    return Array.from(latinText, (character) =>
      fallbackCharacters.has(character) ? character : "?"
    ).join("");
  };

  const fmtNum = (val?: number | null): string =>
    Math.round(val || 0).toLocaleString("vi-VN");
  const fmtVnd = (val?: number | null): string => `${fmtNum(val)} VNĐ`;

  // Bảng màu chuẩn hành chính đại học
  const COLORS = {
    navy: rgb(0.086, 0.196, 0.361),       // #16325C
    gold: rgb(0.769, 0.545, 0.157),       // #C48B28
    ink: rgb(0.059, 0.09, 0.165),         // #0F172A
    slate: rgb(0.278, 0.333, 0.412),      // #475569
    muted: rgb(0.45, 0.50, 0.56),
    border: rgb(0.78, 0.82, 0.87),        // #C7D1DE
    borderDark: rgb(0.55, 0.62, 0.70),
    bgSoft: rgb(0.973, 0.98, 0.988),      // #F8FAFC
    bgBlue: rgb(0.918, 0.941, 0.973),     // #EAF0F8
    bgRose: rgb(0.992, 0.949, 0.949),     // #FDF2F2
    bgEmeraldSoft: rgb(0.925, 0.992, 0.961), // #ECFDF5
    emeraldBorder: rgb(0.655, 0.953, 0.816),
    emerald: rgb(0.059, 0.318, 0.196),    // #0F5132
    emeraldText: rgb(0.02, 0.47, 0.34),
    crimson: rgb(0.6, 0.106, 0.106),      // #991B1B
    white: rgb(1, 1, 1),
  };

  const marginX = 40;
  const contentWidth = 515;
  const rightEdge = marginX + contentWidth;

  const drawCentered = (
    p: PDFPage,
    text: string,
    centerX: number,
    yPos: number,
    size: number,
    font: PDFFont,
    color = COLORS.ink
  ) => {
    const safe = sanitize(text);
    const w = font.widthOfTextAtSize(safe, size);
    p.drawText(safe, { x: centerX - w / 2, y: yPos, size, font, color });
    return w;
  };

  const drawRight = (
    p: PDFPage,
    text: string,
    rightX: number,
    yPos: number,
    size: number,
    font: PDFFont,
    color = COLORS.ink
  ) => {
    const safe = sanitize(text);
    const w = font.widthOfTextAtSize(safe, size);
    p.drawText(safe, { x: rightX - w, y: yPos, size, font, color });
  };

  const truncateText = (text: string, maxWidth: number, size: number, font: PDFFont): string => {
    const safe = sanitize(text);
    if (font.widthOfTextAtSize(safe, size) <= maxWidth) return safe;
    let trimmed = safe;
    while (trimmed.length > 3 && font.widthOfTextAtSize(`${trimmed}...`, size) > maxWidth) {
      trimmed = trimmed.slice(0, -1);
    }
    return `${trimmed}...`;
  };

  // Tính toán số liệu đồng nhất
  const monthStr = String(payslip.month).padStart(2, "0");
  const lastDay = getLastDayOfMonth(payslip.month, payslip.year);
  const slipNo = `PL-${monthStr}${payslip.year}-${payslip.employeeCode || "CBGV"}`;

  const optionalDetailRows = [
    payslip.workDaysDeduction,
    payslip.achievementBonus,
    payslip.overtimeWorkPay,
    payslip.royaltyPayment,
    payslip.postgradHonorarium,
  ].filter((amount) => (amount ?? 0) > 0).length;
  const detailRowHeight = optionalDetailRows >= 3 ? 16 : 18;

  const section1Total =
    (payslip.baseSalary || 0) +
    (payslip.leadershipAllowance || 0) +
    (payslip.seniorityAllowance || 0) +
    (payslip.pedagogicalAllowance || 0) -
    (payslip.workDaysDeduction || 0);

  const section2Total =
    (payslip.kpiExtraIncome || 0) +
    (payslip.overtimeTeachingPay || 0) +
    (payslip.achievementBonus || 0) +
    (payslip.overtimeWorkPay || 0) +
    (payslip.royaltyPayment || 0) +
    (payslip.postgradHonorarium || 0);

  const totalDeductions =
    (payslip.totalInsurance || 0) + (payslip.personalIncomeTax || 0);

  const insuranceBase = payslip.insurableBase ?? null;
  const orgBhxh = insuranceBase === null ? null : Math.round(insuranceBase * 0.175);
  const orgBhyt = insuranceBase === null ? null : Math.round(insuranceBase * 0.03);
  // Nhà trường và người lao động đều đóng 1% trên cùng mức lương đóng BHTN.
  const orgBhtn = payslip.unemploymentInsurance ?? null;
  const orgInsTotal =
    orgBhxh === null || orgBhyt === null || orgBhtn === null ? null : orgBhxh + orgBhyt + orgBhtn;

  // =========================================================================
  // 1. TOP ACCENT BAR & HEADER HÀNH CHÍNH CHUẨN NGHỊ ĐỊNH 30/2020/NĐ-CP
  // =========================================================================
  page.drawRectangle({
    x: marginX,
    y: height - 24,
    width: contentWidth,
    height: 3,
    color: COLORS.navy,
  });
  page.drawRectangle({
    x: marginX,
    y: height - 27,
    width: contentWidth,
    height: 1,
    color: COLORS.gold,
  });

  const leftCenterX = marginX + 142;
  const rightCenterX = rightEdge - 135;

  // Nhúng Logo Trường Đại học Kiến trúc Đà Nẵng góc trên trái
  try {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const logoCandidates = [
      path.resolve(currentDir, "../../../web/public/dau-logo.png"),
      path.resolve(process.cwd(), "apps/web/public/dau-logo.png"),
      path.resolve(process.cwd(), "../web/public/dau-logo.png"),
    ];
    for (const logoPath of logoCandidates) {
      if (fs.existsSync(logoPath)) {
        const logoImage = await pdfDoc.embedPng(fs.readFileSync(logoPath));
        page.drawImage(logoImage, {
          x: marginX + 2,
          y: height - 76,
          width: 40,
          height: 40,
        });
        break;
      }
    }
  } catch {
    // Bỏ qua nếu không đọc được logo
  }

  // Cột trái: Cơ quan chủ quản & Trường
  drawCentered(page, "BỘ GIÁO DỤC VÀ ĐÀO TẠO", leftCenterX, height - 45, 9.5, fonts.regular, COLORS.slate);
  drawCentered(page, "TRƯỜNG ĐẠI HỌC KIẾN TRÚC ĐÀ NẴNG", leftCenterX, height - 59, 9.8, fonts.bold, COLORS.navy);
  page.drawLine({
    start: { x: leftCenterX - 56, y: height - 64 },
    end: { x: leftCenterX + 56, y: height - 64 },
    thickness: 0.8,
    color: COLORS.navy,
  });
  drawCentered(
    page,
    truncateText(`Số: ${slipNo}`, 210, 8.5, fonts.italic),
    leftCenterX,
    height - 77,
    8.5,
    fonts.italic,
    COLORS.slate
  );

  // Cột phải: Quốc hiệu & Tiêu ngữ
  drawCentered(
    page,
    "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM",
    rightCenterX,
    height - 45,
    9.5,
    fonts.bold,
    COLORS.ink
  );
  drawCentered(
    page,
    "Độc lập - Tự do - Hạnh phúc",
    rightCenterX,
    height - 59,
    10,
    fonts.bold,
    COLORS.ink
  );
  page.drawLine({
    start: { x: rightCenterX - 58, y: height - 64 },
    end: { x: rightCenterX + 58, y: height - 64 },
    thickness: 0.8,
    color: COLORS.ink,
  });
  drawCentered(
    page,
    `Đà Nẵng, ngày ${lastDay} tháng ${monthStr} năm ${payslip.year}`,
    rightCenterX,
    height - 77,
    8.5,
    fonts.italic,
    COLORS.slate
  );

  // =========================================================================
  // 2. TIÊU ĐỀ PHIẾU LƯƠNG
  // =========================================================================
  drawCentered(
    page,
    "PHIẾU LƯƠNG & THU NHẬP ĐIỆN TỬ",
    width / 2,
    height - 108,
    15,
    fonts.bold,
    COLORS.navy
  );
  drawCentered(
    page,
    `Kỳ thanh toán: Tháng ${monthStr} năm ${payslip.year}   •   Đơn vị tính: VNĐ`,
    width / 2,
    height - 123,
    9.5,
    fonts.italic,
    COLORS.slate
  );

  // =========================================================================
  // 3. KHUNG THÔNG TIN CÁN BỘ GIẢNG VIÊN (2 CỘT x 4 DÒNG)
  // =========================================================================
  let y = height - 135;
  const infoHeight = 76;
  const infoBottom = y - infoHeight;

  page.drawRectangle({
    x: marginX,
    y: infoBottom,
    width: contentWidth,
    height: infoHeight,
    color: COLORS.bgSoft,
    borderColor: COLORS.border,
    borderWidth: 0.8,
  });
  // Dải nhấn dọc màu xanh navy bên trái
  page.drawRectangle({
    x: marginX,
    y: infoBottom,
    width: 3,
    height: infoHeight,
    color: COLORS.navy,
  });
  // Đường kẻ phân chia giữa 2 cột thông tin
  const midInfoX = marginX + 275;
  page.drawLine({
    start: { x: midInfoX, y: y - 8 },
    end: { x: midInfoX, y: infoBottom + 8 },
    thickness: 0.5,
    color: COLORS.border,
  });

  const infoRows: Array<[string, string, string, string]> = [
    [
      "Họ và tên:",
      payslip.employeeName,
      "Mã số CBGV:",
      payslip.employeeCode,
    ],
    [
      "Đơn vị công tác:",
      payslip.departmentName,
      "Chức vụ / Chức danh:",
      payslip.positionName || "Cán bộ / Giảng viên",
    ],
    [
      "Hệ số lương:",
      `${Number(payslip.salaryCoefficient).toFixed(2)} (Cơ sở ${fmtNum(payslip.baseSalaryRate)} đ)`,
      "Ngày công thực tế:",
      `${payslip.actualWorkDays} / ${payslip.standardWorkDays} ngày${
        payslip.unpaidLeaveDays > 0 ? ` (Nghỉ KL: ${payslip.unpaidLeaveDays})` : ""
      }`,
    ],
    [
      "Xếp loại KPI tháng:",
      `Loại ${payslip.kpiRanking} (Hệ số ${payslip.kpiBonusCoefficient}x)`,
      "",
      "",
    ],
  ];

  infoRows.forEach(([lLabel, lVal, rLabel, rVal], idx) => {
    const rowY = y - 16 - idx * 17;
    page.drawText(sanitize(lLabel), {
      x: marginX + 12,
      y: rowY,
      size: 9,
      font: fonts.regular,
      color: COLORS.slate,
    });
    page.drawText(truncateText(lVal, 172, 9.2, fonts.bold), {
      x: marginX + 92,
      y: rowY,
      size: 9.2,
      font: idx === 0 ? fonts.bold : fonts.regular,
      color: idx === 0 ? COLORS.navy : COLORS.ink,
    });

    if (rLabel) {
      page.drawText(sanitize(rLabel), {
        x: midInfoX + 12,
        y: rowY,
        size: 9,
        font: fonts.regular,
        color: COLORS.slate,
      });
      page.drawText(truncateText(rVal, 128, 9.2, fonts.bold), {
        x: midInfoX + 108,
        y: rowY,
        size: 9.2,
        font: idx === 0 ? fonts.bold : fonts.regular,
        color: COLORS.ink,
      });
    }
  });

  // =========================================================================
  // 4. BẢNG KÊ CHI TIẾT 4 CỘT CHUẨN KẾ TOÁN
  // =========================================================================
  y = infoBottom - 12;

  const col1W = 34;   // STT
  const col2W = 266;  // Nội dung khoản mục
  const col3W = 109;  // Diễn giải / Tỷ lệ
  const col4W = contentWidth - col1W - col2W - col3W; // 110.28 - Số tiền (VNĐ)

  const col1X = marginX;
  const col2X = col1X + col1W;
  const col3X = col2X + col2W;
  const col4X = col3X + col3W;

  const drawTableGridRow = (opts: {
    rowH: number;
    fill?: ReturnType<typeof rgb>;
    borderColor?: ReturnType<typeof rgb>;
    stt: string;
    label: string;
    note: string;
    amount: string;
    bold?: boolean;
    textColor?: ReturnType<typeof rgb>;
    amountColor?: ReturnType<typeof rgb>;
    fontSize?: number;
  }) => {
    const {
      rowH,
      fill,
      borderColor = COLORS.border,
      stt,
      label,
      note,
      amount,
      bold = false,
      textColor = COLORS.ink,
      amountColor = textColor,
      fontSize = 9,
    } = opts;

    const topY = y;
    const bottomY = y - rowH;
    const textY = bottomY + (rowH - fontSize) / 2 + 1.5;
    const font = bold ? fonts.bold : fonts.regular;

    if (fill) {
      page.drawRectangle({
        x: marginX,
        y: bottomY,
        width: contentWidth,
        height: rowH,
        color: fill,
      });
    }

    // Khung bao + kẻ dọc các cột
    page.drawRectangle({
      x: marginX,
      y: bottomY,
      width: contentWidth,
      height: rowH,
      borderColor,
      borderWidth: 0.6,
    });
    for (const vx of [col2X, col3X, col4X]) {
      page.drawLine({
        start: { x: vx, y: topY },
        end: { x: vx, y: bottomY },
        thickness: 0.5,
        color: borderColor,
      });
    }

    // Cột 1: STT (căn giữa)
    drawCentered(page, stt, col1X + col1W / 2, textY, fontSize, font, textColor);
    // Cột 2: Nội dung (căn trái)
    page.drawText(truncateText(label, col2W - 14, fontSize, font), {
      x: col2X + 7,
      y: textY,
      size: fontSize,
      font,
      color: textColor,
    });
    // Cột 3: Diễn giải / Tỷ lệ (căn giữa)
    drawCentered(
      page,
      truncateText(note, col3W - 8, fontSize - 0.5, bold ? fonts.bold : fonts.italic),
      col3X + col3W / 2,
      textY,
      fontSize - 0.5,
      bold ? fonts.bold : fonts.italic,
      bold ? textColor : COLORS.slate
    );
    // Cột 4: Số tiền (căn phải thẳng tắp)
    drawRight(page, amount, rightEdge - 7, textY, fontSize, font, amountColor);

    y = bottomY;
  };

  // Header bảng (nền xanh nhạt sang trọng, viền xanh Navy đậm — không bị sọc GPU PDF viewer)
  const headerH = 23;
  page.drawRectangle({
    x: marginX,
    y: y - headerH,
    width: contentWidth,
    height: headerH,
    color: rgb(0.89, 0.925, 0.968),
    borderColor: COLORS.navy,
    borderWidth: 1,
  });
  for (const vx of [col2X, col3X, col4X]) {
    page.drawLine({
      start: { x: vx, y },
      end: { x: vx, y: y - headerH },
      thickness: 0.6,
      color: rgb(0.65, 0.74, 0.85),
    });
  }
  const hTextY = y - headerH + 7.5;
  drawCentered(page, "STT", col1X + col1W / 2, hTextY, 9, fonts.bold, COLORS.navy);
  page.drawText(sanitize("Nội dung khoản mục"), {
    x: col2X + 7,
    y: hTextY,
    size: 9,
    font: fonts.bold,
    color: COLORS.navy,
  });
  drawCentered(page, "Diễn giải / Tỷ lệ", col3X + col3W / 2, hTextY, 9, fonts.bold, COLORS.navy);
  drawRight(page, "Số tiền (VNĐ)", rightEdge - 7, hTextY, 9, fonts.bold, COLORS.navy);
  y -= headerH;

  // --- MỤC I: LƯƠNG NGẠCH BẬC & PHỤ CẤP ---
  drawTableGridRow({
    rowH: 19,
    fill: COLORS.bgBlue,
    stt: "I",
    label: "LƯƠNG NGẠCH BẬC & PHỤ CẤP NHÀ NƯỚC",
    note: "Cố định",
    amount: fmtNum(section1Total),
    bold: true,
    textColor: COLORS.navy,
  });

  drawTableGridRow({
    rowH: detailRowHeight,
    stt: "1",
    label: "Lương ngạch bậc cơ sở",
    note: `HS ${Number(payslip.salaryCoefficient).toFixed(2)} x ${fmtNum(payslip.baseSalaryRate)}`,
    amount: fmtNum(payslip.baseSalary),
  });
  drawTableGridRow({
    rowH: detailRowHeight,
    stt: "2",
    label: "Phụ cấp chức vụ lãnh đạo",
    note: payslip.leadershipAllowance > 0 ? "Theo chức vụ" : "—",
    amount: fmtNum(payslip.leadershipAllowance),
  });
  drawTableGridRow({
    rowH: detailRowHeight,
    stt: "3",
    label: "Phụ cấp thâm niên nghề giáo",
    note: payslip.seniorityAllowance > 0 ? "Theo thâm niên" : "—",
    amount: fmtNum(payslip.seniorityAllowance),
  });
  drawTableGridRow({
    rowH: detailRowHeight,
    stt: "4",
    label: "Phụ cấp ưu đãi đứng lớp nhà giáo",
    note: payslip.pedagogicalAllowance > 0 ? "30%" : "—",
    amount: fmtNum(payslip.pedagogicalAllowance),
  });
  if ((payslip.workDaysDeduction || 0) > 0) {
    drawTableGridRow({
      rowH: detailRowHeight,
      stt: "5",
      label: "Điều chỉnh lương theo ngày công",
      note: `${payslip.actualWorkDays}/${payslip.standardWorkDays} ngày công`,
      amount: `-${fmtNum(payslip.workDaysDeduction)}`,
      amountColor: COLORS.crimson,
    });
  }

  // --- MỤC II: THU NHẬP TĂNG THÊM (QUỸ TỰ CHỦ) ---
  drawTableGridRow({
    rowH: 19,
    fill: COLORS.bgBlue,
    stt: "II",
    label: "THU NHẬP TĂNG THÊM (QUỸ TỰ CHỦ)",
    note: "Theo hiệu quả",
    amount: fmtNum(section2Total),
    bold: true,
    textColor: COLORS.navy,
  });

  let sec2Idx = 1;
  drawTableGridRow({
    rowH: detailRowHeight,
    stt: String(sec2Idx++),
    label: "Thưởng hiệu quả công việc (KPI)",
    note: `Loại ${payslip.kpiRanking} (${payslip.kpiBonusCoefficient}x)`,
    amount: fmtNum(payslip.kpiExtraIncome),
  });
  drawTableGridRow({
    rowH: detailRowHeight,
    stt: String(sec2Idx++),
    label: "Thù lao vượt giờ giảng dạy / Studio Kiến trúc",
    note: `${payslip.overtimeTeachingHours || 0} giờ`,
    amount: fmtNum(payslip.overtimeTeachingPay),
  });
  if ((payslip.achievementBonus || 0) > 0) {
    drawTableGridRow({
      rowH: detailRowHeight,
      stt: String(sec2Idx++),
      label: "Khen thưởng thành tích & Đóng góp",
      note: "Thưởng đợt",
      amount: fmtNum(payslip.achievementBonus),
    });
  }
  if ((payslip.overtimeWorkPay || 0) > 0) {
    drawTableGridRow({
      rowH: detailRowHeight,
      stt: String(sec2Idx++),
      label: "Tiền công làm thêm giờ (OT)",
      note: `${payslip.overtimeWorkHours || 0} giờ`,
      amount: fmtNum(payslip.overtimeWorkPay),
    });
  }
  if ((payslip.royaltyPayment || 0) > 0) {
    drawTableGridRow({
      rowH: detailRowHeight,
      stt: String(sec2Idx++),
      label: "Thù lao NCKH & Nhuận bút thiết kế",
      note: "Nghiên cứu",
      amount: fmtNum(payslip.royaltyPayment),
    });
  }
  if ((payslip.postgradHonorarium || 0) > 0) {
    drawTableGridRow({
      rowH: detailRowHeight,
      stt: String(sec2Idx++),
      label: "Thù lao Hội đồng Sau đại học",
      note: "Hội đồng",
      amount: fmtNum(payslip.postgradHonorarium),
    });
  }

  // --- DÒNG TỔNG THU NHẬP (A) ---
  drawTableGridRow({
    rowH: 21,
    fill: rgb(0.945, 0.96, 0.976),
    borderColor: COLORS.borderDark,
    stt: "A",
    label: "TỔNG THU NHẬP TRƯỚC THUẾ (GROSS = I + II)",
    note: "Tổng cộng",
    amount: fmtNum(payslip.grossIncome),
    bold: true,
    textColor: COLORS.ink,
    amountColor: COLORS.navy,
    fontSize: 9.3,
  });

  // --- MỤC III: CÁC KHOẢN KHẤU TRỪ NGHĨA VỤ (B) ---
  drawTableGridRow({
    rowH: 19,
    fill: COLORS.bgRose,
    stt: "III",
    label: "CÁC KHOẢN KHẤU TRỪ NGHĨA VỤ (B)",
    note: "Trừ vào lương",
    amount: fmtNum(totalDeductions),
    bold: true,
    textColor: COLORS.crimson,
  });

  drawTableGridRow({
    rowH: detailRowHeight,
    stt: "1",
    label: "Bảo hiểm xã hội bắt buộc (BHXH)",
    note: "8,0%",
    amount: payslip.socialInsurance > 0 ? `-${fmtNum(payslip.socialInsurance)}` : "0",
    amountColor: payslip.socialInsurance > 0 ? COLORS.crimson : COLORS.slate,
  });
  drawTableGridRow({
    rowH: detailRowHeight,
    stt: "2",
    label: "Bảo hiểm y tế (BHYT)",
    note: "1,5%",
    amount: payslip.healthInsurance > 0 ? `-${fmtNum(payslip.healthInsurance)}` : "0",
    amountColor: payslip.healthInsurance > 0 ? COLORS.crimson : COLORS.slate,
  });
  drawTableGridRow({
    rowH: detailRowHeight,
    stt: "3",
    label: "Bảo hiểm thất nghiệp (BHTN)",
    note: "1,0%",
    amount: payslip.unemploymentInsurance > 0 ? `-${fmtNum(payslip.unemploymentInsurance)}` : "0",
    amountColor: payslip.unemploymentInsurance > 0 ? COLORS.crimson : COLORS.slate,
  });
  drawTableGridRow({
    rowH: detailRowHeight,
    stt: "4",
    label: "Thuế thu nhập cá nhân (TNCN)",
    note: "Lũy tiến 7 bậc",
    amount: payslip.personalIncomeTax > 0 ? `-${fmtNum(payslip.personalIncomeTax)}` : "0",
    amountColor: payslip.personalIncomeTax > 0 ? COLORS.crimson : COLORS.slate,
  });

  // =========================================================================
  // 5. KHỐI THỰC LĨNH (NET) + VIẾT BẰNG CHỮ (KHUNG VIỀN XANH SẠCH, KHÔNG SỌC)
  // =========================================================================
  y -= 8;
  const netRowH = 28;
  const wordsRowH = 21;
  const netTotalH = netRowH + wordsRowH;
  const netBottomY = y - netTotalH;

  // Khung ngoài viền xanh đậm + nền xanh ngọc nhạt sạch mắt
  page.drawRectangle({
    x: marginX,
    y: netBottomY,
    width: contentWidth,
    height: netTotalH,
    color: COLORS.bgEmeraldSoft,
    borderColor: COLORS.emerald,
    borderWidth: 1.3,
  });
  // Thanh nhấn dọc bên trái
  page.drawRectangle({
    x: marginX,
    y: netBottomY,
    width: 4.5,
    height: netTotalH,
    color: COLORS.emerald,
  });
  // Đường ngăn giữa dòng số tiền và dòng Bằng chữ
  page.drawLine({
    start: { x: marginX + 4.5, y: netBottomY + wordsRowH },
    end: { x: rightEdge, y: netBottomY + wordsRowH },
    thickness: 0.6,
    color: COLORS.emeraldBorder,
  });

  // Dòng Thực lĩnh
  page.drawText(sanitize("THỰC LĨNH CHUYỂN KHOẢN (NET = A - B):"), {
    x: marginX + 14,
    y: netBottomY + wordsRowH + 9.5,
    size: 10.5,
    font: fonts.bold,
    color: COLORS.emerald,
  });
  drawRight(
    page,
    fmtVnd(payslip.netSalary),
    rightEdge - 12,
    netBottomY + wordsRowH + 8.5,
    13.5,
    fonts.bold,
    COLORS.emerald
  );

  // Dòng Bằng chữ
  const wordsLabel = sanitize("Bằng chữ: ");
  const wordsLabelW = fonts.boldItalic.widthOfTextAtSize(wordsLabel, 8.8);
  page.drawText(wordsLabel, {
    x: marginX + 14,
    y: netBottomY + 6.5,
    size: 8.8,
    font: fonts.boldItalic,
    color: COLORS.emerald,
  });
  page.drawText(
    truncateText(
      amountToVietnameseWords(payslip.netSalary),
      contentWidth - 26 - wordsLabelW,
      8.8,
      fonts.italic
    ),
    {
      x: marginX + 14 + wordsLabelW,
      y: netBottomY + 6.5,
      size: 8.8,
      font: fonts.italic,
      color: COLORS.ink,
    }
  );
  y = netBottomY;

  // =========================================================================
  // 6. MỤC IV: CÁC KHOẢN BẢO HIỂM NHÀ TRƯỜNG ĐÓNG
  // =========================================================================
  y -= 9;
  const orgHeaderH = 18;
  const orgBodyH = 26;
  page.drawRectangle({
    x: marginX,
    y: y - orgHeaderH,
    width: contentWidth,
    height: orgHeaderH,
    color: COLORS.bgSoft,
    borderColor: COLORS.border,
    borderWidth: 0.6,
  });
  page.drawText(
    sanitize("IV. CÁC KHOẢN BẢO HIỂM NHÀ TRƯỜNG ĐÓNG (KHÔNG TRỪ VÀO LƯƠNG)"),
    {
      x: marginX + 8,
      y: y - orgHeaderH + 5.5,
      size: 8.1,
      font: fonts.bold,
      color: COLORS.navy,
    }
  );
  y -= orgHeaderH;

  page.drawRectangle({
    x: marginX,
    y: y - orgBodyH,
    width: contentWidth,
    height: orgBodyH,
    color: COLORS.white,
    borderColor: COLORS.border,
    borderWidth: 0.6,
  });

  const orgCols = [
    { title: "Lương đóng BHXH/BHYT:", amount: insuranceBase },
    { title: "BHXH (17,5%):", amount: orgBhxh },
    { title: "BHYT (3,0%):", amount: orgBhyt },
    { title: "BHTN (1,0%):", amount: orgBhtn },
    { title: "Tổng ĐV:", amount: orgInsTotal, bold: true },
  ];
  const orgStep = contentWidth / orgCols.length;
  orgCols.forEach((c, idx) => {
    const cx = marginX + idx * orgStep;
    if (idx > 0) {
      page.drawLine({
        start: { x: cx, y },
        end: { x: cx, y: y - orgBodyH },
        thickness: 0.5,
        color: COLORS.border,
      });
    }
    drawCentered(page, c.title, cx + orgStep / 2, y - 9.5, 7.3, fonts.regular, COLORS.slate);
    const formatAmount = c.bold ? fmtVnd : fmtNum;
    drawCentered(
      page,
      c.amount === null ? "—" : formatAmount(c.amount),
      cx + orgStep / 2,
      y - 20.5,
      8.4,
      c.bold ? fonts.bold : fonts.regular,
      c.bold ? COLORS.emeraldText : COLORS.ink
    );
  });
  y -= orgBodyH;

  // =========================================================================
  // 7. THÔNG TIN THUẾ THU NHẬP CÁ NHÂN
  // =========================================================================
  const taxBoxHeight = 22;
  const taxBoxTop = y - 8;
  const taxBoxBottom = taxBoxTop - taxBoxHeight;
  const familyDeduction = (payslip.personalDeduction ?? 11000000) + (payslip.dependentDeduction ?? 0);
  page.drawRectangle({
    x: marginX,
    y: taxBoxBottom,
    width: contentWidth,
    height: taxBoxHeight,
    color: COLORS.bgSoft,
    borderColor: COLORS.border,
    borderWidth: 0.6,
  });
  page.drawText(sanitize("THUẾ TNCN"), {
    x: marginX + 8,
    y: taxBoxBottom + 7.5,
    size: 8,
    font: fonts.bold,
    color: COLORS.navy,
  });
  const taxDetails = [
    `Giảm trừ gia cảnh: ${fmtNum(familyDeduction)} đ (${payslip.dependentCount ?? 0} NPT)`,
    `Thu nhập tính thuế: ${fmtNum(payslip.taxableIncome)} đ`,
  ];
  taxDetails.forEach((detail, index) => {
    page.drawText(truncateText(detail, 205, 8, fonts.regular), {
      x: marginX + 91 + index * 217,
      y: taxBoxBottom + 7.5,
      size: 8,
      font: fonts.regular,
      color: COLORS.slate,
    });
  });

  // =========================================================================
  // 8. KHU VỰC KÝ XÁC NHẬN
  // =========================================================================
  const sigTopY = taxBoxBottom - 16;
  const sigNameY = sigTopY - 72;
  const sigColWidth = contentWidth / 3;
  const signatureColumns = [
    { title: "NGƯỜI NHẬN LƯƠNG", note: "(Ký, ghi rõ họ tên)", name: payslip.employeeName },
    { title: "NGƯỜI LẬP BIỂU", note: "(Ký, ghi rõ họ tên)", name: "Chuyên viên Nhân sự - Tiền lương" },
    { title: "PHÒNG KẾ HOẠCH - TÀI CHÍNH", note: "(Ký, đóng dấu xác nhận)", name: "Trưởng phòng Kế hoạch - Tài chính" },
  ];

  signatureColumns.forEach(({ title, note, name }, index) => {
    const centerX = marginX + sigColWidth * (index + 0.5);
    drawCentered(page, title, centerX, sigTopY, 9, fonts.bold, COLORS.ink);
    drawCentered(page, note, centerX, sigTopY - 12, 8, fonts.italic, COLORS.slate);
    page.drawLine({
      start: { x: centerX - 48, y: sigNameY + 14 },
      end: { x: centerX + 48, y: sigNameY + 14 },
      thickness: 0.5,
      dashArray: [2, 2],
      color: COLORS.borderDark,
    });
    drawCentered(
      page,
      truncateText(name, sigColWidth - 14, 8.5, fonts.bold),
      centerX,
      sigNameY,
      8.5,
      fonts.bold,
      COLORS.ink
    );
  });

  // =========================================================================
  // 9. CHÂN TRANG
  // =========================================================================
  page.drawLine({
    start: { x: marginX, y: 36 },
    end: { x: rightEdge, y: 36 },
    thickness: 0.5,
    color: COLORS.border,
  });
  page.drawText(
    sanitize(
      "Phiếu lương do Hệ thống Quản trị Nhân sự Trường Đại học Kiến trúc Đà Nẵng (DAU HRMS) lập tự động. Chưa ký số."
    ),
    {
      x: marginX,
      y: 23,
      size: 7.5,
      font: fonts.italic,
      color: COLORS.muted,
    }
  );
  drawRight(page, "Trang 1 / 1", rightEdge, 23, 7.5, fonts.regular, COLORS.muted);

  return await pdfDoc.save();
}
