import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";
import { compress, decompress } from "lzutf8-light";
import type { AppState } from "./context/AppContext";
import type { CollectionState } from "./CollectionContext";
import { isStrings } from "./utils";

export type ImportData = AppState & CollectionState;

export const MIN_PASSWORD_LENGTH = 6;
/** Byte capacity of a version 35-L QR code; denser codes scan poorly */
export const MAX_QR_LENGTH = 2303;

/**
 * Encrypted payload: prefix + base64url(salt | iv | AES-GCM ciphertext).
 * "_" never appears in the legacy payload, so the prefix is unambiguous.
 */
const ENCRYPTED_PREFIX = "v2_";
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const PBKDF2_ITERATIONS = 600_000;

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
};

const fromBase64Url = (str: string): Uint8Array =>
  Uint8Array.from(atob(str.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
    c.charCodeAt(0)
  );

const deriveKey = async (
  password: string,
  salt: Uint8Array
): Promise<CryptoKey> => {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    // the same password may be composed differently across keyboards
    strToU8(password.normalize("NFKC")),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
};

export const encryptExport = async (
  data: unknown,
  password: string
): Promise<string> => {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error("Password is too short");
  }
  const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const key = await deriveKey(password, salt);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      deflateSync(strToU8(JSON.stringify(data)), { level: 9 })
    )
  );
  const bytes = new Uint8Array(SALT_LENGTH + IV_LENGTH + ciphertext.length);
  bytes.set(salt);
  bytes.set(iv, SALT_LENGTH);
  bytes.set(ciphertext, SALT_LENGTH + IV_LENGTH);
  return ENCRYPTED_PREFIX + toBase64Url(bytes);
};

/** Throws if the password is wrong or the payload is damaged */
export const decryptExport = async (
  payload: string,
  password: string
): Promise<ImportData> => {
  const bytes = fromBase64Url(payload.slice(ENCRYPTED_PREFIX.length));
  const key = await deriveKey(password, bytes.subarray(0, SALT_LENGTH));
  const compressed = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: bytes.subarray(SALT_LENGTH, SALT_LENGTH + IV_LENGTH),
    },
    key,
    bytes.subarray(SALT_LENGTH + IV_LENGTH)
  );
  return validateImport(
    JSON.parse(strFromU8(inflateSync(new Uint8Array(compressed))))
  );
};

/** Accepts a full export URL or a bare payload */
export const extractPayload = (text: string): string =>
  text
    .trim()
    .replace(/[?#].*$/s, "")
    .replace(/\/+$/, "")
    .split("/")
    .pop() ?? "";

export const isEncryptedPayload = (payload: string): boolean =>
  /^v2_[\w-]+$/.test(payload) &&
  payload.length >
    ENCRYPTED_PREFIX.length +
      Math.ceil(((SALT_LENGTH + IV_LENGTH + TAG_LENGTH) * 4) / 3);

/** Original (v1) format without password, readable by every app version */
export const encodeLegacy = (data: unknown): string =>
  encodeURIComponent(
    compress(JSON.stringify(data), { outputEncoding: "Base64" }).replace(
      /\//g,
      "-"
    )
  );

/** Throws if the payload is invalid */
export const decodeLegacy = (payload: string): ImportData =>
  validateImport(
    JSON.parse(
      decompress(decodeURIComponent(payload).replace(/-/g, "/"), {
        inputEncoding: "Base64",
      })
    )
  );

const isTime = (input: any): boolean =>
  typeof input.hour === "number" && typeof input.minute === "number";

export const validateImport = (obj: any): ImportData => {
  if (!Array.isArray(obj.savedStops) || !isStrings(obj.savedStops)) {
    throw new Error("Error in parsing savedStops");
  }
  if (!Array.isArray(obj.savedEtas) || !isStrings(obj.savedEtas)) {
    throw new Error("Error in parsing savedEtas");
  }
  if (!Array.isArray(obj.collections)) {
    throw new Error("Error in parsing collections");
  }
  for (const { name, list, schedules } of obj.collections) {
    if (
      typeof name !== "string" ||
      !Array.isArray(list) ||
      !isStrings(list) ||
      !Array.isArray(schedules) ||
      !schedules.every(
        ({ day, start, end }) =>
          typeof day === "number" && isTime(start) && isTime(end)
      )
    ) {
      throw new Error("Error in parsing collections");
    }
  }
  return obj;
};

/** Opens the share menu if files can be shared, otherwise downloads */
export const saveFile = async (file: File): Promise<void> => {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      console.error("cannot share file, download instead", e);
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
