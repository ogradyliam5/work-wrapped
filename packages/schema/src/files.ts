import { z } from "zod";
import type { FileLocation } from "./records";

/**
 * File families: a friendly grouping of file types by extension. This is the one place
 * the extension mapping is defined; analytics (`files.byType`), the story planner and the
 * presentation engine all read it from here.
 */
export const FileFamily = z.enum(["word", "excel", "powerpoint", "pdf", "onenote", "loop", "visio", "image", "video", "other"]);
export type FileFamily = z.infer<typeof FileFamily>;

export interface FileFamilyInfo {
  /** Short label, e.g. "Word". */
  label: string;
  /** Plural noun for copy, e.g. "Word documents". */
  noun: string;
  /** Lower-case extensions without the dot. */
  extensions: readonly string[];
}

export const FILE_FAMILIES: Readonly<Record<FileFamily, FileFamilyInfo>> = {
  word: { label: "Word", noun: "Word documents", extensions: ["doc", "docx", "docm", "dot", "dotx", "dotm", "rtf"] },
  excel: { label: "Excel", noun: "Excel spreadsheets", extensions: ["xls", "xlsx", "xlsm", "xlsb", "xlt", "xltx", "xltm", "csv"] },
  powerpoint: { label: "PowerPoint", noun: "PowerPoint decks", extensions: ["ppt", "pptx", "pptm", "pps", "ppsx", "ppsm", "pot", "potx", "potm"] },
  pdf: { label: "PDF", noun: "PDFs", extensions: ["pdf"] },
  onenote: { label: "OneNote", noun: "OneNote notebooks", extensions: ["one", "onepkg", "onetoc2"] },
  loop: { label: "Loop", noun: "Loop pages", extensions: ["loop", "fluid"] },
  visio: { label: "Visio", noun: "Visio diagrams", extensions: ["vsd", "vsdx", "vsdm", "vss", "vssx", "vst", "vstx"] },
  image: { label: "Images", noun: "images", extensions: ["png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "heic", "heif", "webp", "svg"] },
  video: { label: "Video", noun: "videos", extensions: ["mp4", "mov", "m4v", "avi", "wmv", "mkv", "webm"] },
  other: { label: "Other", noun: "other files", extensions: [] },
};

const BY_EXTENSION: ReadonlyMap<string, FileFamily> = new Map(
  FileFamily.options.flatMap((f) => FILE_FAMILIES[f].extensions.map((ext) => [ext, f] as const)),
);

/** The family of a file, from the extension of its name. Unknown or missing extensions are "other". */
export function fileFamilyOf(name: string): FileFamily {
  const m = /\.([a-z0-9]{1,10})$/i.exec(name.trim());
  return (m && BY_EXTENSION.get(m[1]!.toLowerCase())) || "other";
}

/** Display names for where files live. */
export const FILE_LOCATION_LABELS: Readonly<Record<FileLocation, string>> = {
  onedrive: "OneDrive",
  sharepoint: "SharePoint",
  teams: "Teams",
  unknown: "Somewhere else",
};
