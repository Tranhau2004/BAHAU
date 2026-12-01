import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError } from "../middlewares/error.middleware.js";
import type {
  OfficialResolutionResponse,
  DigitalSignatureInfo,
  ResolutionVerificationResponse,
} from "@bahau/contracts";

export interface PkiSignerActor {
  id?: string;
  employeeId?: string | null;
  fullName?: string | null;
  roles?: string[];
  role?: string;
}

export interface CertificateRecord {
  serial: string;
  subject: string;
  issuer: string;
  validFrom: string;
  validTo: string;
  status: "ACTIVE" | "REVOKED" | "EXPIRED";
  keyType: "RSA-2048";
}

export class PkiService {
  // Cặp khóa mật mã RSA 2048-bit của Ban Giám hiệu Trường ĐH Kiến trúc Đà Nẵng
  private static keyPair: { publicKey: string; privateKey: string } | null = null;
  private static rectorCertSerial = "VN-DAU-CA-8899A1-2026";
  private static certificates = new Map<string, CertificateRecord>([
    [
      "VN-DAU-CA-8899A1-2026",
      {
        serial: "VN-DAU-CA-8899A1-2026",
        subject: "CN=Ban Giam hieu Truong Dai hoc Kien truc Da Nang, O=DAU, C=VN",
        issuer: "CN=VNPT SmartCA Root CA, O=VNPT-CA, C=VN",
        validFrom: "2025-01-01T00:00:00.000Z",
        validTo: "2030-12-31T23:59:59.999Z",
        status: "ACTIVE",
        keyType: "RSA-2048",
      },
    ],
  ]);
  // Lưu vết chữ ký đã phát hành theo số quyết định để chống replay / tráo chữ ký
  private static issuedResolutionSignatures = new Map<
    string,
    { documentHash: string; signatureValue: string; certificateSerial: string; signedAt: string }
  >();

  private static normalizePersonName(name: string): string {
    return name
      .replace(/^(GS\.?\s*TS\.?|PGS\.?\s*TS\.?|TS\.?|ThS\.?|KTS\.?|CN\.?)\s*/gi, "")
      .replace(/^(GS\.?\s*TS\.?|PGS\.?\s*TS\.?|TS\.?|ThS\.?|KTS\.?|CN\.?)\s*/gi, "")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
  }

  public static verifySignerIdentity(
    signerName: string,
    actor?: PkiSignerActor,
    allowedRoles: string[] = ["ROLE_RECTOR"]
  ): void {
    if (!actor) return;
    if (!actor.id) {
      throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập để thực hiện ký số PKI.");
    }
    if (actor.roles && actor.roles.length > 0) {
      const hasRole = actor.roles.some((r) => allowedRoles.includes(r));
      if (!hasRole) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Tài khoản hiện tại không có thẩm quyền ký số chứng thư này."
        );
      }
    } else if (actor.role) {
      const normalizedRole = actor.role.startsWith("ROLE_") ? actor.role : `ROLE_${actor.role}`;
      if (!allowedRoles.includes(normalizedRole)) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Tài khoản hiện tại không có thẩm quyền ký số chứng thư này."
        );
      }
    }

    if (actor.fullName && signerName) {
      const expected = this.normalizePersonName(actor.fullName);
      const actual = this.normalizePersonName(signerName);
      if (expected && actual && expected !== actual && !actual.includes(expected)) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Danh tính người ký số không khớp với người dùng đang xác thực."
        );
      }
    }
  }

  public static validateCertificateStatus(
    certificateSerial: string,
    atTime: Date = new Date()
  ): { valid: boolean; reason?: string; certificate?: CertificateRecord } {
    const cert = this.certificates.get(certificateSerial);
    if (!cert) {
      return { valid: false, reason: "Chứng thư số không tồn tại trong hệ thống tin cậy." };
    }
    if (cert.status === "REVOKED") {
      return { valid: false, reason: "Chứng thư số đã bị thu hồi.", certificate: cert };
    }
    if (cert.status === "EXPIRED") {
      return { valid: false, reason: "Chứng thư số đã hết hạn.", certificate: cert };
    }
    const validFrom = new Date(cert.validFrom).getTime();
    const validTo = new Date(cert.validTo).getTime();
    const ts = atTime.getTime();
    if (Number.isNaN(ts) || ts < validFrom || ts > validTo) {
      return {
        valid: false,
        reason: "Thời điểm ký nằm ngoài thời hạn hiệu lực của chứng thư số.",
        certificate: cert,
      };
    }
    return { valid: true, certificate: cert };
  }

  public static registerCertificate(cert: CertificateRecord): void {
    this.certificates.set(cert.serial, cert);
  }

  public static revokeCertificate(serial: string): void {
    const existing = this.certificates.get(serial);
    if (existing) {
      this.certificates.set(serial, { ...existing, status: "REVOKED" });
    }
  }

  private static validateRsaKeyPair(publicKeyPem: string, privateKeyPem: string): void {
    const privKeyObj = crypto.createPrivateKey(privateKeyPem);
    const pubKeyObj = crypto.createPublicKey(publicKeyPem);
    if (privKeyObj.asymmetricKeyType !== "rsa" || pubKeyObj.asymmetricKeyType !== "rsa") {
      throw new Error("PKI keypair must use RSA algorithm.");
    }
    const modulusLength = privKeyObj.asymmetricKeyDetails?.modulusLength ?? 0;
    if (modulusLength > 0 && modulusLength < 2048) {
      throw new Error(`RSA key size ${modulusLength} is below 2048-bit minimum.`);
    }
    const derivedPub = crypto
      .createPublicKey(privKeyObj)
      .export({ type: "spki", format: "pem" })
      .toString()
      .trim();
    const providedPub = pubKeyObj.export({ type: "spki", format: "pem" }).toString().trim();
    if (derivedPub !== providedPub) {
      throw new Error("PKI public key does not match private key.");
    }
  }

  private static getKeyPairFilePath(): string {
    if (process.env.PKI_KEYPAIR_PATH) {
      const raw = process.env.PKI_KEYPAIR_PATH;
      if (raw.includes("\0")) {
        throw new AppError(400, "BAD_REQUEST", "Đường dẫn khóa PKI không hợp lệ.");
      }
      return path.resolve(raw);
    }
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    return path.resolve(currentDir, "../../../../storage/pki/dau-keypair.json");
  }

  /**
   * Khởi tạo hoặc nạp cặp khóa ký số RSA-2048 của Hiệu trưởng từ env hoặc storage/pki/dau-keypair.json
   */
  public static getKeyPair(): { publicKey: string; privateKey: string } {
    if (this.keyPair) {
      return this.keyPair;
    }

    const envPrivate = process.env.PKI_PRIVATE_KEY_PEM?.replace(/\\n/g, "\n").trim();
    const envPublic = process.env.PKI_PUBLIC_KEY_PEM?.replace(/\\n/g, "\n").trim();
    if (envPrivate) {
      const publicKey =
        envPublic ||
        crypto
          .createPublicKey(envPrivate)
          .export({ type: "spki", format: "pem" })
          .toString();
      this.validateRsaKeyPair(publicKey, envPrivate);
      this.keyPair = { publicKey, privateKey: envPrivate };
      return this.keyPair;
    }

    const keyFilePath = this.getKeyPairFilePath();
    try {
      if (fs.existsSync(keyFilePath)) {
        const raw = fs.readFileSync(keyFilePath, "utf8");
        const parsed = JSON.parse(raw) as { publicKey?: string; privateKey?: string };
        if (parsed.publicKey && parsed.privateKey) {
          this.validateRsaKeyPair(parsed.publicKey, parsed.privateKey);
          this.keyPair = { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
          return this.keyPair;
        }
      }
    } catch (err) {
      console.warn("[PkiService] Không thể đọc/xác thực keypair từ storage/pki, sẽ tạo mới:", err);
    }

    // Khởi tạo cặp khóa RSA 2048-bit chuẩn PKCS#8 / SPKI và lưu lại để tái sử dụng qua các lần restart
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: {
        type: "spki",
        format: "pem",
      },
      privateKeyEncoding: {
        type: "pkcs8",
        format: "pem",
      },
    });

    this.keyPair = { publicKey, privateKey };

    try {
      fs.mkdirSync(path.dirname(keyFilePath), { recursive: true });
      fs.writeFileSync(
        keyFilePath,
        JSON.stringify({ publicKey, privateKey, createdAt: new Date().toISOString() }, null, 2),
        { encoding: "utf8", mode: 0o600 }
      );
    } catch (err) {
      console.warn("[PkiService] Không thể ghi keypair xuống storage/pki:", err);
    }

    return this.keyPair;
  }

  /**
   * Tạo chuỗi JSON chuẩn hóa (Canonical Payload) từ toàn bộ nội dung quyết định để băm,
   * tránh tấn công chèn dấu phân cách (delimiter injection) giữa các trường.
   */
  public static getCanonicalPayload(doc: OfficialResolutionResponse): string {
    return JSON.stringify({
      v: 2,
      resolutionNumber: String(doc.resolutionNumber ?? ""),
      organizationName: String(doc.organizationName ?? ""),
      signDate: String(doc.signDate ?? ""),
      signAuthority: String(doc.signAuthority ?? ""),
      signerName: String(doc.signerName ?? ""),
      title: String(doc.title ?? ""),
      legalGrounds: Array.isArray(doc.legalGrounds) ? doc.legalGrounds.map(String) : [],
      articles: Array.isArray(doc.articles)
        ? doc.articles.map((a) => ({
            articleNumber: Number(a.articleNumber),
            title: String(a.title ?? ""),
            content: String(a.content ?? ""),
          }))
        : [],
      recipients: Array.isArray(doc.recipients) ? doc.recipients.map(String) : [],
      fullFormattedDocument: String(doc.fullFormattedDocument ?? ""),
    });
  }

  /**
   * Tạo mã băm SHA-256 của văn bản
   */
  public static computeHash(canonicalText: string): string {
    return crypto.createHash("sha256").update(canonicalText, "utf8").digest("hex");
  }

  /**
   * Ký số điện tử bằng khóa bí mật RSA của Hiệu trưởng (SHA256withRSA)
   */
  public static signResolution(
    doc: OfficialResolutionResponse,
    signerName = "GS.TS. Nguyễn Hiệu Trưởng",
    signerPosition = "Hiệu trưởng",
    actor?: PkiSignerActor
  ): DigitalSignatureInfo {
    const resolvedSignerName = signerName || doc.signerName || "GS.TS. Nguyễn Hiệu Trưởng";
    this.verifySignerIdentity(resolvedSignerName, actor, ["ROLE_RECTOR"]);

    const now = new Date();
    const certCheck = this.validateCertificateStatus(this.rectorCertSerial, now);
    if (!certCheck.valid) {
      throw new AppError(
        403,
        "CERTIFICATE_INVALID",
        certCheck.reason || "Chứng thư số ký duyệt không hợp lệ hoặc đã bị thu hồi."
      );
    }

    const { privateKey } = this.getKeyPair();
    const canonicalText = this.getCanonicalPayload(doc);
    const documentHash = this.computeHash(canonicalText);

    const existingIssued = this.issuedResolutionSignatures.get(doc.resolutionNumber);
    if (existingIssued && existingIssued.documentHash !== documentHash) {
      throw new AppError(
        409,
        "CONFLICT_STATE",
        `Quyết định số ${doc.resolutionNumber} đã được ký số trước đó với nội dung khác, không thể ghi đè chữ ký.`
      );
    }

    const signer = crypto.createSign("SHA256");
    signer.update(canonicalText, "utf8");
    signer.end();

    const signatureValue = signer.sign(privateKey, "base64");
    const signedAt = now.toISOString();

    this.issuedResolutionSignatures.set(doc.resolutionNumber, {
      documentHash,
      signatureValue,
      certificateSerial: this.rectorCertSerial,
      signedAt,
    });

    return {
      signerName: resolvedSignerName,
      signerPosition,
      organization: "Trường Đại học Kiến trúc Đà Nẵng",
      certificateSerial: this.rectorCertSerial,
      signatureAlgorithm: "SHA256withRSA",
      signatureValue,
      signedAt,
      documentHash,
      isInstitutionalSealApplied: true,
    };
  }

  /**
   * Ký số bất kỳ chuỗi dữ liệu nào bằng RSA-2048 / SHA-256 (ví dụ: Quyết toán kỳ lương, bổ nhiệm)
   */
  public static signData(
    text: string,
    actor?: PkiSignerActor,
    signerName?: string
  ): {
    signatureValue: string;
    documentHash: string;
    certificateSerial: string;
    signedAt: string;
  } {
    if (actor) {
      this.verifySignerIdentity(signerName || actor.fullName || "", actor, [
        "ROLE_RECTOR",
        "ROLE_HR_OFFICER",
      ]);
    }

    const now = new Date();
    const certCheck = this.validateCertificateStatus(this.rectorCertSerial, now);
    if (!certCheck.valid) {
      throw new AppError(
        403,
        "CERTIFICATE_INVALID",
        certCheck.reason || "Chứng thư số ký duyệt không hợp lệ hoặc đã bị thu hồi."
      );
    }

    const { privateKey } = this.getKeyPair();
    const documentHash = this.computeHash(text);
    const signer = crypto.createSign("SHA256");
    signer.update(text, "utf8");
    signer.end();
    const signatureValue = signer.sign(privateKey, "base64");
    return {
      signatureValue,
      documentHash,
      certificateSerial: this.rectorCertSerial,
      signedAt: now.toISOString(),
    };
  }

  /**
   * Xác minh chữ ký số cho chuỗi dữ liệu tổng quát
   */
  public static verifyData(
    text: string,
    signatureValue: string,
    certificateSerial = this.rectorCertSerial,
    signedAt?: string
  ): { isValid: boolean; documentHash: string; reason?: string } {
    const documentHash = this.computeHash(text);
    const checkTime = signedAt ? new Date(signedAt) : new Date();
    if (Number.isNaN(checkTime.getTime()) || checkTime.getTime() > Date.now() + 5 * 60 * 1000) {
      return { isValid: false, documentHash, reason: "Thời điểm ký không hợp lệ." };
    }

    const certCheck = this.validateCertificateStatus(certificateSerial, checkTime);
    if (!certCheck.valid) {
      return { isValid: false, documentHash, reason: certCheck.reason };
    }

    try {
      const { publicKey } = this.getKeyPair();
      const verifier = crypto.createVerify("SHA256");
      verifier.update(text, "utf8");
      verifier.end();
      const isCryptoValid = verifier.verify(publicKey, signatureValue, "base64");
      return {
        isValid: isCryptoValid,
        documentHash,
        ...(isCryptoValid ? {} : { reason: "Chữ ký mật mã RSA không khớp với nội dung." }),
      };
    } catch {
      return { isValid: false, documentHash, reason: "Định dạng chữ ký số không hợp lệ." };
    }
  }

  /**
   * Kiểm tra tính hợp lệ và nguyên vẹn của chữ ký số (Chống can thiệp sửa đổi, replay & chứng thư thu hồi)
   */
  public static verifyResolution(
    doc: OfficialResolutionResponse,
    signature: DigitalSignatureInfo
  ): ResolutionVerificationResponse {
    const { publicKey } = this.getKeyPair();
    const canonicalText = this.getCanonicalPayload(doc);
    const currentHash = this.computeHash(canonicalText);

    // 1. Kiểm tra thuật toán, mã băm, chứng thư số và thời gian ký
    const isAlgValid = signature.signatureAlgorithm === "SHA256withRSA";
    const isHashMatch =
      typeof signature.documentHash === "string" &&
      signature.documentHash.length === 64 &&
      currentHash === signature.documentHash;

    const signedAtDate = new Date(signature.signedAt);
    const isSignedAtValid =
      !Number.isNaN(signedAtDate.getTime()) &&
      signedAtDate.getTime() <= Date.now() + 5 * 60 * 1000;

    const certCheck = isSignedAtValid
      ? this.validateCertificateStatus(signature.certificateSerial, signedAtDate)
      : { valid: false, reason: "Thời điểm ký số không hợp lệ." };

    const isSignerConsistent =
      !doc.signerName ||
      this.normalizePersonName(doc.signerName) === this.normalizePersonName(signature.signerName);

    const issuedRecord = this.issuedResolutionSignatures.get(doc.resolutionNumber);
    const isReplayConsistent =
      !issuedRecord ||
      (issuedRecord.documentHash === currentHash &&
        issuedRecord.signatureValue === signature.signatureValue &&
        issuedRecord.certificateSerial === signature.certificateSerial);

    // 2. Xác minh chữ ký mật mã
    let isCryptoValid = false;
    if (isAlgValid && isHashMatch && isSignedAtValid && certCheck.valid) {
      try {
        const verifier = crypto.createVerify("SHA256");
        verifier.update(canonicalText, "utf8");
        verifier.end();
        isCryptoValid = verifier.verify(publicKey, signature.signatureValue, "base64");
      } catch {
        isCryptoValid = false;
      }
    }

    const isValid =
      isAlgValid &&
      isHashMatch &&
      isSignedAtValid &&
      certCheck.valid &&
      isSignerConsistent &&
      isReplayConsistent &&
      isCryptoValid;
    const isTampered = !isValid;

    const message = isValid
      ? "Văn bản điện tử hợp lệ 100%. Chữ ký số và Mộc dấu điện tử của Trường Đại học Kiến trúc Đà Nẵng còn nguyên vẹn."
      : !certCheck.valid && certCheck.reason
      ? `CẢNH BÁO: ${certCheck.reason}`
      : "CẢNH BÁO: Văn bản đã bị can thiệp sửa đổi nội dung sau khi ký số! Chữ ký không còn giá trị pháp lý.";

    return {
      isValid,
      isTampered,
      resolutionNumber: doc.resolutionNumber,
      organizationName: doc.organizationName,
      title: doc.title,
      signDate: doc.signDate,
      signerName: signature.signerName,
      signerPosition: signature.signerPosition,
      certificateSerial: signature.certificateSerial,
      signedAt: signature.signedAt,
      documentHash: currentHash,
      verificationUrl: `${(process.env.WEB_BASE_URL || "http://localhost:3000").replace(/\/+$/, "")}/verify/${encodeURIComponent(doc.resolutionNumber)}`,
      message,
    };
  }
}
